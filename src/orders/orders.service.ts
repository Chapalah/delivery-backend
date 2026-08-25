import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
  OnModuleInit,
} from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { DataSource, FindOptionsWhere, Repository } from 'typeorm';

import { CitiesService } from '../cities/cities.service';
import { CustomersService } from '../customers/customers.service';
import { OverpaymentAction } from '../ledger/ledger-entry.entity';
import {
  emptyPaidAgg,
  LedgerService,
  PaidAgg,
  PaymentAllocation,
} from '../ledger/ledger.service';
import { OrderNote } from '../order-notes/order-note.entity';
import { paginate, Paginated } from '../common/pagination';
import { SettingsService } from '../settings/settings.service';
import { Tariff } from '../tariffs/tariff.entity';
import { TariffsService } from '../tariffs/tariffs.service';
import { BatchCreateOrdersDto } from './dto/batch-create-orders.dto';
import { CreateOrderDto } from './dto/create-order.dto';
import { CreatePaymentDto, ReplacePaymentDto } from './dto/payment.dto';
import { ListOrdersDto } from './dto/list-orders.dto';
import { OrderPositionDto } from './dto/order-position.dto';
import { UpdateOrderDto } from './dto/update-order.dto';
import { OrderPosition, PositionStatus } from './order-position.entity';
import {
  Order,
  OrderStatus,
  PaymentMethod,
  PaymentState,
} from './order.entity';
import { calculateOrderMoney } from './order-money';

// Округление денег до копеек — чтобы не вылезали 0.1+0.2 артефакты float.
const round2 = (v: number) => Math.round(v * 100) / 100;

// Результат батч-создания: построчно (валидные создаём, кривые — в errors).
export interface BatchResult {
  created: Order[];
  errors: { row: number; reason: string }[];
}

// Общий контекст на пачку заказов — тянем тарифы и минимум ОДИН раз, а не на каждый.
interface CreateCtx {
  tariffs: Tariff[];
  minCharge: number;
}

@Injectable()
export class OrdersService implements OnModuleInit {
  constructor(
    @InjectRepository(Order)
    private readonly orders: Repository<Order>,
    @InjectRepository(OrderPosition)
    private readonly positions: Repository<OrderPosition>,
    @InjectRepository(OrderNote)
    private readonly orderNotes: Repository<OrderNote>,
    private readonly dataSource: DataSource,
    private readonly customers: CustomersService,
    private readonly cities: CitiesService,
    private readonly tariffs: TariffsService,
    private readonly settings: SettingsService,
    private readonly ledger: LedgerService,
  ) {}

  // Разовый бэкофилл реестра из старой модели. Старый paidAmount > 0 переносим
  // подтверждённой оплатой и только для такого заказа активируем charge.
  // Заказы без оплат больше не получают долг при старте приложения.
  // Идемпотентно: проверяем наличие движений перед вставкой.
  async onModuleInit() {
    const all = await this.orders.find({ relations: { positions: true } });
    for (const o of all) {
      const legacyUpdatedAt = o.updatedAt;
      let positionsChanged = false;
      for (const position of o.positions ?? []) {
        const freightCost = this.positionFreightCost(position);
        if (position.freightCost !== freightCost) {
          position.freightCost = freightCost;
          positionsChanged = true;
        }
      }
      if (positionsChanged) await this.positions.save(o.positions);

      const freight = this.freight(o.positions ?? [], o.minChargeSnapshot);
      const normalized = calculateOrderMoney(
        freight + o.deliveryCost + o.loaderCost,
        o.paymentMethod,
      );
      if (
        o.freightCost !== freight ||
        o.totalCost !== normalized.totalCost ||
        o.cashlessFee !== normalized.cashlessFee ||
        o.roundingAdjustment !== normalized.roundingAdjustment
      ) {
        o.freightCost = freight;
        o.totalCost = normalized.totalCost;
        o.cashlessFee = normalized.cashlessFee;
        o.roundingAdjustment = normalized.roundingAdjustment;
        await this.orders.save(o);
      }
      if (!o.customerId) continue;
      const due = normalized.amountDue;
      let hasPayment = await this.ledger.hasPaymentForOrder(o.id);
      if (o.paidAmount > 0 && !hasPayment) {
        const allocation = this.allocatePayment(
          o.paidAmount,
          due,
          0,
          OverpaymentAction.BALANCE,
        );
        await this.ledger.addPayment({
          customerId: o.customerId,
          orderId: o.id,
          amount: o.paidAmount,
          method: null,
          allocation,
          confirmedAt: legacyUpdatedAt ?? new Date(), // старые оплаты считаем подтверждёнными
        });
        hasPayment = true;
      }
      const hasCharge = await this.ledger.hasChargeForOrder(o.id);
      if (hasPayment || hasCharge) {
        await this.ledger.upsertCharge(o.id, o.customerId, -due);
      }
    }
  }

  async create(dto: CreateOrderDto, ctx?: CreateCtx): Promise<Order> {
    await this.customers.findOne(dto.customerId); // 404, если клиента нет
    if (dto.cityId) await this.cities.findOne(dto.cityId); // 404, если город указан, но его нет

    // ctx передаётся при батче (тарифы/минимум уже подгружены) — иначе тянем сами.
    const min = ctx?.minCharge ?? (await this.settings.get()).minCharge;
    const tariffs = ctx?.tariffs ?? (await this.tariffs.findAll());
    const positions = this.buildPositions(dto.positions, tariffs); // тариф+ставка на каждую

    const delivery = dto.deliveryCost ?? 0;
    const loader = dto.loaderCost ?? 0;
    const freight = this.freight(positions, min);
    const method = dto.paymentMethod ?? null;
    const money = calculateOrderMoney(freight + delivery + loader, method);

    const order = this.orders.create({
      customerId: dto.customerId,
      cityId: dto.cityId ?? null,
      addressText: dto.addressText ?? null,
      minChargeSnapshot: min,
      freightCost: freight,
      deliveryCost: delivery,
      loaderCost: loader,
      totalCost: money.totalCost,
      paymentMethod: method,
      cashlessFee: money.cashlessFee,
      roundingAdjustment: money.roundingAdjustment,
      status: dto.status ?? OrderStatus.PENDING,
      positions,
    });
    const saved = await this.orders.save(order); // cascade сохранит позиции; долг пока не возникает
    return this.findOne(saved.id);
  }

  // Батч-создание заказов (по отрезолвленным фронтом строкам). Построчно.
  async batchCreate(dto: BatchCreateOrdersDto): Promise<BatchResult> {
    const created: Order[] = [];
    const errors: { row: number; reason: string }[] = [];

    // Тарифы и минимум — один раз на всю пачку (вместо запроса на каждый заказ).
    const ctx: CreateCtx = {
      tariffs: await this.tariffs.findAll(),
      minCharge: (await this.settings.get()).minCharge,
    };

    for (let i = 0; i < dto.orders.length; i++) {
      try {
        created.push(await this.create(dto.orders[i], ctx));
      } catch (e) {
        errors.push({
          row: i,
          reason: e instanceof Error ? e.message : 'неизвестная ошибка',
        });
      }
    }
    return { created, errors };
  }

  // GET /orders — постранично, с фильтрами. Позиции грузим через relations:
  // findAndCount тянет коллекцию отдельным запросом, поэтому take/skip не ломаются.
  async list(params: ListOrdersDto): Promise<Paginated<Order>> {
    const { page, limit } = params;

    const where: FindOptionsWhere<Order> = {};
    if (params.customerId) where.customerId = params.customerId;
    if (params.cityId) where.cityId = params.cityId;
    if (params.status) where.status = params.status;

    const [data, total] = await this.orders.findAndCount({
      where,
      relations: { customer: true, city: true, positions: true },
      order: { createdAt: 'DESC' },
      skip: (page - 1) * limit,
      take: limit,
    });

    await this.hydrateOrders(data); // суммы оплат + баланс клиента в каждый заказ
    return paginate(data, total, page, limit);
  }

  async findOne(id: string): Promise<Order> {
    const order = await this.orders.findOne({
      where: { id },
      relations: { customer: true, city: true, positions: true },
    });
    if (!order) {
      throw new NotFoundException(`Заказ ${id} не найден`);
    }
    await this.hydrateOrders([order]);
    order.payments = await this.ledger.paymentsForOrder(id); // история оплат (detail)
    return order;
  }

  async update(id: string, dto: UpdateOrderDto): Promise<Order> {
    const order = await this.getOr404(id, { positions: true, customer: true });

    if (dto.cityId !== undefined && dto.cityId !== order.cityId) {
      // Синхроним и объект связи (иначе save() перезапишет FK старым городом).
      order.city = await this.cities.findOne(dto.cityId);
      order.cityId = dto.cityId;
    }
    if (dto.addressText !== undefined) order.addressText = dto.addressText;
    if (dto.deliveryCost !== undefined) order.deliveryCost = dto.deliveryCost;
    if (dto.loaderCost !== undefined) order.loaderCost = dto.loaderCost;
    if (dto.paymentMethod !== undefined)
      order.paymentMethod = dto.paymentMethod;
    if (dto.status !== undefined) order.status = dto.status;

    // Позиции переданы -> полностью заменяем (старые сносим, новые вставляем с тарифами).
    if (dto.positions !== undefined) {
      const tariffs = await this.tariffs.findAll();
      const positions = this.buildPositions(dto.positions, tariffs, id);
      await this.positions.delete({ orderId: id });
      order.positions = positions;
    }

    // Пересчёт: ставки из слепков позиций, минимум — из слепка заказа, надбавка — из метода.
    this.applyMoney(order);
    await this.orders.save(order);
    await this.syncChargeIfActivated(order);
    return this.findOne(id);
  }

  async remove(id: string): Promise<void> {
    // Движения реестра (charge/payment) уходят каскадом по FK orderId.
    const result = await this.orders.delete(id);
    if (!result.affected) {
      throw new NotFoundException(`Заказ ${id} не найден`);
    }
  }

  // Сменить статус позиции (отмена/восстановление) и пересчитать деньги заказа.
  async setPositionStatus(
    orderId: string,
    positionId: string,
    status: PositionStatus,
  ): Promise<Order> {
    const order = await this.getOr404(orderId, { positions: true });
    const position = order.positions.find((p) => p.id === positionId);
    if (!position) {
      throw new NotFoundException(`Позиция ${positionId} не найдена в заказе`);
    }
    position.status = status;
    await this.positions.save(position);

    // Пересчёт: отменённая позиция выпадает из веса -> перевозка/итог/надбавка меняются.
    this.applyMoney(order);
    await this.orders.save(order);
    await this.syncChargeIfActivated(order);
    return this.findOne(orderId);
  }

  // --- Оплаты заказа ---

  // Записать оплату и в этот момент активировать начисление за заказ.
  // Наличка засчитывается сразу, безнал ждёт подтверждения прихода.
  // markDelivered переводит заказ в delivered в той же транзакции.
  async addPayment(
    orderId: string,
    dto: CreatePaymentDto,
    userId?: string,
  ): Promise<Order> {
    if (dto.amount === 0 && !dto.markDelivered) {
      throw new BadRequestException(
        'Нулевая оплата допустима только при завершении доставки',
      );
    }

    await this.dataSource.transaction(async (manager) => {
      const orderRepo = manager.getRepository(Order);
      const order = await orderRepo.findOne({
        where: { id: orderId },
        lock: { mode: 'pessimistic_write' },
      });
      if (!order) {
        throw new NotFoundException(`Заказ ${orderId} не найден`);
      }
      if (!order.customerId) {
        throw new BadRequestException(
          'У заказа нет клиента — оплату записать нельзя',
        );
      }
      if (dto.markDelivered && order.status === OrderStatus.DELIVERED) {
        throw new ConflictException('Заказ уже доставлен');
      }

      const method = dto.method ?? order.paymentMethod ?? null;
      const autoConfirm = method === PaymentMethod.CASH;
      const chargeActivated = await this.ledger.hasChargeForOrder(
        order.id,
        manager,
      );

      // Первая оплата может одновременно выбрать способ оплаты заказа. Это важно
      // для cashless: до фиксации charge применяем надбавку 10%.
      if (!chargeActivated && dto.method !== undefined) {
        order.paymentMethod = dto.method;
        this.applyPaymentMethod(order, dto.method);
      }
      const amountDue = order.amountDue;
      const paidConfirmed = await this.ledger.confirmedAppliedToOrder(
        order.id,
        manager,
      );
      const allocation = this.allocatePayment(
        dto.amount,
        amountDue,
        paidConfirmed,
        dto.overpaymentAction ?? OverpaymentAction.BALANCE,
      );

      // Ровно одна charge-строка на заказ. Повторные оплаты её не дублируют.
      await this.ledger.upsertCharge(
        order.id,
        order.customerId,
        -amountDue,
        manager,
      );
      // amount = 0 означает, что клиент ничего не передал: фиксируем только
      // начисление и доставку, не создавая фиктивную payment-строку.
      if (dto.amount > 0) {
        await this.ledger.addPayment(
          {
            customerId: order.customerId,
            orderId,
            amount: dto.amount,
            method,
            createdById: userId ?? null,
            confirmedAt: autoConfirm ? new Date() : null,
            confirmedById: autoConfirm ? (userId ?? null) : null,
            allocation,
          },
          manager,
        );
      }

      if (dto.markDelivered) {
        order.status = OrderStatus.DELIVERED;
      }
      if (dto.markDelivered || (!chargeActivated && dto.method !== undefined)) {
        await orderRepo.save(order);
      }
    });
    return this.findOne(orderId);
  }

  // Подтвердить оплату (менеджер увидел приход) → сумма вливается в баланс.
  async confirmPayment(
    orderId: string,
    paymentId: string,
    userId: string,
  ): Promise<Order> {
    await this.dataSource.transaction(async (manager) => {
      const order = await manager.getRepository(Order).findOne({
        where: { id: orderId },
        lock: { mode: 'pessimistic_write' },
      });
      if (!order) {
        throw new NotFoundException(`Заказ ${orderId} не найден`);
      }
      const payment = await this.ledger.paymentForUpdate(
        orderId,
        paymentId,
        manager,
      );
      const paidConfirmed = await this.ledger.confirmedAppliedToOrder(
        orderId,
        manager,
      );
      const allocation = this.allocatePayment(
        payment.amount,
        order.amountDue,
        paidConfirmed,
        payment.overpaymentAction ?? OverpaymentAction.BALANCE,
      );
      await this.ledger.confirmPaymentEntry(
        payment,
        allocation,
        userId,
        manager,
      );
    });
    return this.findOne(orderId);
  }

  async cancelPayment(
    orderId: string,
    paymentId: string,
    userId: string,
    reason: string,
  ): Promise<Order> {
    await this.dataSource.transaction(async (manager) => {
      const order = await manager.getRepository(Order).findOne({
        where: { id: orderId },
        lock: { mode: 'pessimistic_write' },
      });
      if (!order) {
        throw new NotFoundException(`Заказ ${orderId} не найден`);
      }
      const payment = await this.ledger.paymentForUpdate(
        orderId,
        paymentId,
        manager,
      );
      await this.ledger.cancelPaymentEntry(payment, userId, reason, manager);
    });
    return this.findOne(orderId);
  }

  async replacePayment(
    orderId: string,
    paymentId: string,
    userId: string,
    dto: ReplacePaymentDto,
  ): Promise<Order> {
    await this.dataSource.transaction(async (manager) => {
      const orderRepo = manager.getRepository(Order);
      const order = await orderRepo.findOne({
        where: { id: orderId },
        lock: { mode: 'pessimistic_write' },
      });
      if (!order) {
        throw new NotFoundException(`Заказ ${orderId} не найден`);
      }
      if (!order.customerId) {
        throw new BadRequestException('У заказа нет клиента');
      }
      const oldPayment = await this.ledger.paymentForUpdate(
        orderId,
        paymentId,
        manager,
      );
      await this.ledger.cancelPaymentEntry(
        oldPayment,
        userId,
        dto.reason,
        manager,
      );

      order.paymentMethod = dto.method;
      this.applyPaymentMethod(order, dto.method);
      await orderRepo.save(order);
      await this.ledger.upsertCharge(
        order.id,
        order.customerId,
        -order.amountDue,
        manager,
      );

      const paidConfirmed = await this.ledger.confirmedAppliedToOrder(
        orderId,
        manager,
      );
      const allocation = this.allocatePayment(
        dto.amount,
        order.amountDue,
        paidConfirmed,
        dto.overpaymentAction ?? OverpaymentAction.BALANCE,
      );
      const autoConfirm = dto.method === PaymentMethod.CASH;
      const replacement = await this.ledger.addPayment(
        {
          customerId: order.customerId,
          orderId,
          amount: dto.amount,
          method: dto.method,
          createdById: userId,
          confirmedAt: autoConfirm ? new Date() : null,
          confirmedById: autoConfirm ? userId : null,
          allocation,
          replacesPaymentId: oldPayment.id,
        },
        manager,
      );
      await this.ledger.linkReplacement(oldPayment, replacement.id, manager);
    });
    return this.findOne(orderId);
  }

  // Удалить не подтверждённую оплату.
  async removePayment(orderId: string, paymentId: string): Promise<Order> {
    await this.getOr404(orderId);
    await this.ledger.deletePayment(orderId, paymentId);
    return this.findOne(orderId);
  }

  // --- helpers ---

  private async getOr404(
    id: string,
    relations?: { positions?: boolean; customer?: boolean; city?: boolean },
  ): Promise<Order> {
    const order = await this.orders.findOne({ where: { id }, relations });
    if (!order) {
      throw new NotFoundException(`Заказ ${id} не найден`);
    }
    return order;
  }

  // После первой оплаты charge уже активирован и должен следовать за пересчётом заказа.
  // До первой оплаты изменение заказа не создаёт клиенту долг.
  private async syncChargeIfActivated(order: Order): Promise<void> {
    if (!order.customerId) return;
    if (!(await this.ledger.hasChargeForOrder(order.id))) return;
    await this.ledger.upsertCharge(
      order.id,
      order.customerId,
      -order.amountDue,
    );
  }

  // Пересчитать деньги уже загруженного заказа (из его позиций/метода/слепка минимума).
  private allocatePayment(
    amount: number,
    amountDue: number,
    paidConfirmed: number,
    action: OverpaymentAction,
  ): PaymentAllocation {
    const remaining = Math.max(0, round2(amountDue - paidConfirmed));
    const appliedToOrder = round2(Math.min(amount, remaining));
    const excess = round2(amount - appliedToOrder);
    return {
      appliedToOrder,
      appliedToBalance: action === OverpaymentAction.BALANCE ? excess : 0,
      tipAmount: action === OverpaymentAction.TIP ? excess : 0,
      overpaymentAction: action,
    };
  }

  private applyMoney(order: Order): void {
    const freight = this.freight(order.positions, order.minChargeSnapshot);
    const money = calculateOrderMoney(
      freight + order.deliveryCost + order.loaderCost,
      order.paymentMethod,
    );
    order.freightCost = freight;
    order.totalCost = money.totalCost;
    order.cashlessFee = money.cashlessFee;
    order.roundingAdjustment = money.roundingAdjustment;
  }

  private applyPaymentMethod(order: Order, method: PaymentMethod | null): void {
    const money = calculateOrderMoney(order.totalCost, method);
    order.cashlessFee = money.cashlessFee;
    order.roundingAdjustment = money.roundingAdjustment;
  }

  // Перевозка: Σ фактической стоимости активных позиций, минимум ОДИН на весь заказ.
  // Позиция использует ручную сумму либо вес×ставка + объём×ставка.
  // Нет активных позиций (всё отменено) -> перевозка 0 (везти нечего).
  private freight(
    positions: {
      freightCost: number;
      status?: PositionStatus;
    }[],
    min: number,
  ): number {
    const active = positions.filter(
      (p) => p.status !== PositionStatus.CANCELLED,
    );
    if (!active.length) return 0;
    const base = active.reduce((s, p) => s + p.freightCost, 0);
    return round2(Math.max(base, min));
  }

  private positionFreightCost(position: {
    weightKg: number;
    volumeM3: number | null;
    rateSnapshot: number;
    volumeRateSnapshot: number | null;
    freightCostOverride: number | null;
  }): number {
    if (position.freightCostOverride !== null) {
      return round2(position.freightCostOverride);
    }
    return round2(
      position.weightKg * position.rateSnapshot +
        (position.volumeM3 ?? 0) * (position.volumeRateSnapshot ?? 0),
    );
  }

  // Проставить в заказы виртуальные поля оплаты + баланс клиента (пачкой, без N+1).
  // Публичный метод нужен другим представлениям живых заказов, например handouts.
  async hydrateOrders(list: Order[]): Promise<Map<string, PaidAgg>> {
    if (!list.length) return new Map();
    const orderIds = list.map((o) => o.id);
    const customerIds = list
      .map((o) => o.customerId)
      .filter((v): v is string => !!v);

    const [paid, balances, noteCounts, latestNotes] = await Promise.all([
      this.ledger.paidByOrders(orderIds),
      this.ledger.balancesFor(customerIds),
      this.orderNotes
        .createQueryBuilder('note')
        .select('note.orderId', 'orderId')
        .addSelect('COUNT(*)', 'count')
        .where('note.orderId IN (:...orderIds)', { orderIds })
        .groupBy('note.orderId')
        .getRawMany<{ orderId: string; count: string }>(),
      this.orderNotes
        .createQueryBuilder('note')
        .distinctOn(['note.orderId'])
        .leftJoinAndSelect('note.author', 'author')
        .where('note.orderId IN (:...orderIds)', { orderIds })
        .orderBy('note.orderId', 'ASC')
        .addOrderBy('note.createdAt', 'DESC')
        .addOrderBy('note.id', 'DESC')
        .getMany(),
    ]);
    const noteCountByOrder = new Map(
      noteCounts.map((row) => [row.orderId, Number(row.count)]),
    );
    const latestNoteByOrder = new Map(
      latestNotes.map((note) => [note.orderId, note]),
    );

    for (const o of list) {
      const p = paid.get(o.id) ?? emptyPaidAgg();
      o.paidConfirmed = p.confirmed;
      o.paidPending = p.pending;
      o.tipsTotal = p.tips;
      o.remaining = round2(o.amountDue - p.confirmed);
      o.paymentState = this.paymentState(o.amountDue, p.confirmed, p.pending);
      o.latestNote = latestNoteByOrder.get(o.id) ?? null;
      o.notesCount = noteCountByOrder.get(o.id) ?? 0;
      if (o.customer && o.customerId) {
        o.customer.balance = balances.get(o.customerId) ?? 0;
      }
    }
    return paid;
  }

  private paymentState(
    due: number,
    confirmed: number,
    pending: number,
  ): PaymentState {
    if (due <= 0 || confirmed >= due) return 'paid';
    if (pending > 0) return 'awaiting';
    if (confirmed > 0) return 'partial';
    return 'unpaid';
  }

  // Собираем позиции-сущности, проставляя тариф и слепок ставки.
  // Тариф не указан -> дефолтный (первый в списке тарифов). tariffs передаём снаружи
  // (в create/batch/update — один запрос), поэтому метод синхронный.
  private buildPositions(
    dtos: OrderPositionDto[],
    tariffs: Tariff[],
    orderId?: string,
  ): OrderPosition[] {
    const def = tariffs[0] ?? null;
    const byId = new Map(tariffs.map((t) => [t.id, t]));

    return dtos.map((p) => {
      const weightKg = p.weightKg ?? 0;
      const volumeM3 = p.volumeM3 ?? 0;
      if (weightKg <= 0 && volumeM3 <= 0) {
        throw new BadRequestException(
          'У позиции должен быть указан положительный вес или объём',
        );
      }
      const tariff = p.tariffId ? byId.get(p.tariffId) : def;
      if (p.tariffId && !tariff) {
        throw new NotFoundException(`Тариф ${p.tariffId} не найден`);
      }
      const position = this.positions.create({
        orderId,
        name: p.name,
        receivedAt: p.receivedAt,
        weightKg,
        volumeM3: p.volumeM3 ?? null,
        placesCount: p.placesCount ?? null,
        tariffId: tariff?.id ?? null,
        rateSnapshot: tariff?.ratePerKg ?? 0,
        volumeRateSnapshot:
          p.volumeM3 === undefined ? null : (tariff?.ratePerM3 ?? 0),
        freightCostOverride: p.freightCostOverride ?? null,
      });
      position.freightCost = this.positionFreightCost(position);
      return position;
    });
  }
}

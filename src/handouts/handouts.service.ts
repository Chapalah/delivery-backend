import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { DataSource, EntityManager, In, Repository } from 'typeorm';

import { CitiesService } from '../cities/cities.service';
import { paginate, Paginated } from '../common/pagination';
import { LedgerService, PaidAgg } from '../ledger/ledger.service';
import { PositionStatus } from '../orders/order-position.entity';
import { OrderStatus, Order } from '../orders/order.entity';
import { OrdersService } from '../orders/orders.service';
import { CreateHandoutDto } from './dto/create-handout.dto';
import { ListHandoutsDto } from './dto/list-handouts.dto';
import { HandoutExpense } from './handout-expense.entity';
import { HandoutLine } from './handout-line.entity';
import { Handout, HandoutStatus, HandoutSummary } from './handout.entity';

const round2 = (v: number) => Math.round(v * 100) / 100;
const round3 = (v: number) => Math.round(v * 1000) / 1000;

// Сумма к оплате по заказу (с надбавкой за безнал).
const amountDueOf = (o: Order) => o.amountDue;

@Injectable()
export class HandoutsService {
  constructor(
    @InjectRepository(Handout)
    private readonly handouts: Repository<Handout>,
    @InjectRepository(HandoutLine)
    private readonly lines: Repository<HandoutLine>,
    @InjectRepository(HandoutExpense)
    private readonly expenses: Repository<HandoutExpense>,
    @InjectRepository(Order)
    private readonly orders: Repository<Order>,
    private readonly dataSource: DataSource,
    private readonly cities: CitiesService,
    private readonly ledger: LedgerService,
    private readonly ordersService: OrdersService,
  ) {}

  async create(dto: CreateHandoutDto): Promise<Handout> {
    await this.cities.findOne(dto.cityId); // 404, если города нет
    const handout = this.handouts.create({
      cityId: dto.cityId,
      date: dto.date,
      status: HandoutStatus.OPEN,
    });
    const saved = await this.handouts.save(handout);
    return this.findOne(saved.id);
  }

  async list(params: ListHandoutsDto): Promise<Paginated<Handout>> {
    const { page, limit } = params;
    const qb = this.handouts
      .createQueryBuilder('h')
      .leftJoinAndSelect('h.city', 'city');

    if (params.cityId)
      qb.andWhere('h.cityId = :cityId', { cityId: params.cityId });
    if (params.status)
      qb.andWhere('h.status = :status', { status: params.status });

    const [data, total] = await qb
      .orderBy('h.date', 'DESC')
      .addOrderBy('h.createdAt', 'DESC')
      .skip((page - 1) * limit)
      .take(limit)
      .getManyAndCount();

    // Открытым выдачам считаем сводку на лету; закрытые берут замороженную из БД.
    const openIds = data
      .filter((h) => h.status === HandoutStatus.OPEN)
      .map((h) => h.id);
    const closed = data.filter((h) => h.status === HandoutStatus.CLOSED);
    const [live, closedFinancial] = await Promise.all([
      this.liveSummaries(openIds),
      this.closedFinancialSummaries(closed),
    ]);
    for (const h of data) {
      if (h.status === HandoutStatus.OPEN) {
        h.summary = live.get(h.id) ?? this.emptySummary();
      } else {
        h.summary = closedFinancial.get(h.id) ?? h.summary;
      }
    }

    return paginate(data, total, page, limit);
  }

  // Детальный вид: open -> живые заказы + сводка на лету; closed -> слепок строк + сохранённая сводка.
  async findOne(id: string): Promise<Handout> {
    const handout = await this.handouts.findOne({
      where: { id },
      relations: { city: true, closedBy: true },
    });
    if (!handout) {
      throw new NotFoundException(`Выдача ${id} не найдена`);
    }

    handout.expenses = await this.expenses.find({
      where: { handoutId: id },
      relations: { createdBy: true },
      order: { createdAt: 'ASC' },
    });
    const expensesSum = round2(
      handout.expenses.reduce((sum, expense) => sum + expense.amount, 0),
    );

    if (handout.status === HandoutStatus.OPEN) {
      const orders = await this.orders.find({
        where: { handoutId: id },
        relations: { customer: true, city: true, positions: true },
        order: { handoutPosition: 'ASC', createdAt: 'ASC' },
      });
      handout.orders = orders;
      const orderIds = orders.map((o) => o.id);
      const [paid, charged] = await Promise.all([
        this.ordersService.hydrateOrders(orders),
        this.ledger.chargedOrderIds(orderIds),
      ]);
      handout.summary = this.summarize(orders, paid, charged); // на лету, в БД не пишем
      handout.summary.expensesSum = expensesSum;
      handout.summary.netCashSum = round2(
        handout.summary.cashConfirmedSum - expensesSum,
      );
    } else {
      handout.lines = await this.lines.find({
        where: { handoutId: id },
        order: { handoutPosition: 'ASC', createdAt: 'ASC' },
      });
      handout.summary =
        (await this.closedFinancialSummaries([handout])).get(handout.id) ??
        handout.summary;
    }
    return handout;
  }

  // Путь 1: привязать выбранные заказы к открытой выдаче, добавляя их в конец
  // в том порядке, в котором пришли orderIds.
  async assignOrders(id: string, orderIds: string[]): Promise<Handout> {
    await this.dataSource.transaction(async (manager) => {
      await this.getOpen(id, manager);
      const repo = manager.getRepository(Order);
      const requested = await repo.find({ where: { id: In(orderIds) } });
      if (requested.length !== orderIds.length) {
        throw new NotFoundException('Один или несколько заказов не найдены');
      }

      const raw = await repo
        .createQueryBuilder('o')
        .select('COALESCE(MAX(o.handoutPosition), -1)', 'max')
        .where('o.handoutId = :id', { id })
        .getRawOne<{ max: string }>();
      let next = Number(raw?.max ?? -1) + 1;
      const byId = new Map(requested.map((o) => [o.id, o]));
      const changed: Order[] = [];
      for (const orderId of orderIds) {
        const order = byId.get(orderId)!;
        if (order.handoutId === id && order.handoutPosition !== null) continue;
        order.handoutId = id;
        order.handoutPosition = next++;
        changed.push(order);
      }
      if (changed.length) await repo.save(changed);
    });
    return this.findOne(id);
  }

  // Drag&drop присылает полный список: это не даёт потерять или незаметно
  // добавить заказ при конкурентном/устаревшем состоянии фронта.
  async reorderOrders(id: string, orderIds: string[]): Promise<Handout> {
    await this.dataSource.transaction(async (manager) => {
      await this.getOpen(id, manager);
      const repo = manager.getRepository(Order);
      const current = await repo.find({ where: { handoutId: id } });
      const currentIds = new Set(current.map((o) => o.id));
      if (
        current.length !== orderIds.length ||
        orderIds.some((orderId) => !currentIds.has(orderId))
      ) {
        throw new BadRequestException(
          'orderIds должен содержать все заказы выдачи ровно по одному разу',
        );
      }

      const byId = new Map(current.map((o) => [o.id, o]));
      const ordered = orderIds.map((orderId, position) => {
        const order = byId.get(orderId)!;
        order.handoutPosition = position;
        return order;
      });
      if (ordered.length) await repo.save(ordered);
    });
    return this.findOne(id);
  }

  async unassignOrder(id: string, orderId: string): Promise<void> {
    await this.getOpen(id);
    await this.orders.update(
      { id: orderId, handoutId: id },
      { handoutId: null, handoutPosition: null },
    );
  }

  // Закрыть выдачу — заморозить состав и суммы слепком.
  async close(id: string, userId: string): Promise<Handout> {
    const handout = await this.getOpen(id);

    const orders = await this.orders.find({
      where: { handoutId: id },
      relations: { customer: true, positions: true },
      order: { handoutPosition: 'ASC', createdAt: 'ASC' },
    });
    const orderIds = orders.map((o) => o.id);
    const [paid, charged] = await Promise.all([
      this.ledger.paidByOrders(orderIds),
      this.ledger.chargedOrderIds(orderIds),
    ]);

    // Слепок строк — неизменяемый снимок каждого заказа на момент закрытия.
    const lines = orders.map((o, position) => {
      const due = amountDueOf(o);
      const confirmed = paid.get(o.id)?.confirmed ?? 0;
      return this.lines.create({
        handoutId: id,
        orderId: o.id,
        handoutPosition: position,
        customerName: o.customer?.fullName ?? null,
        customerPhone: o.customer?.phone ?? null,
        addressText: o.addressText,
        weightKg: round2(
          (o.positions ?? [])
            .filter((p) => p.status !== PositionStatus.CANCELLED)
            .reduce((s, p) => s + p.weightKg, 0),
        ),
        volumeM3: round3(
          (o.positions ?? [])
            .filter((p) => p.status !== PositionStatus.CANCELLED)
            .reduce((s, p) => s + (p.volumeM3 ?? 0), 0),
        ),
        totalCost: due, // к оплате с надбавкой (слепок)
        status: o.status,
        paymentStatus: this.payState(due, confirmed), // слепок состояния оплаты
      });
    });
    if (lines.length) await this.lines.save(lines);

    handout.summary = this.summarize(orders, paid, charged);
    handout.status = HandoutStatus.CLOSED;
    handout.closedAt = new Date();
    handout.closedById = userId;
    await this.handouts.save(handout);

    return this.findOne(id);
  }

  async remove(id: string): Promise<void> {
    if (!(await this.handouts.exists({ where: { id } }))) {
      throw new NotFoundException(`Выдача ${id} не найдена`);
    }
    await this.dataSource.transaction(async (manager) => {
      await manager
        .getRepository(Order)
        .update({ handoutId: id }, { handoutId: null, handoutPosition: null });
      await manager.getRepository(Handout).delete(id);
    });
  }

  // --- helpers ---

  // Загрузить выдачу и убедиться, что она открыта (закрытую не трогаем).
  private async getOpen(id: string, manager?: EntityManager): Promise<Handout> {
    const repo = manager?.getRepository(Handout) ?? this.handouts;
    const handout = await repo.findOne({
      where: { id },
      ...(manager ? { lock: { mode: 'pessimistic_write' as const } } : {}),
    });
    if (!handout) {
      throw new NotFoundException(`Выдача ${id} не найдена`);
    }
    if (handout.status === HandoutStatus.CLOSED) {
      throw new ConflictException('Выдача закрыта — изменять нельзя');
    }
    return handout;
  }

  private emptySummary(): HandoutSummary {
    return {
      ordersCount: 0,
      deliveredCount: 0,
      totalWeight: 0,
      totalVolumeM3: 0,
      totalPlaces: 0,
      totalSum: 0,
      paidSum: 0,
      cashConfirmedSum: 0,
      cashlessConfirmedSum: 0,
      cashlessPendingSum: 0,
      appliedToOrdersSum: 0,
      balanceRepaymentSum: 0,
      tipsSum: 0,
      expensesSum: 0,
      netCashSum: 0,
      debtSum: 0,
      debtCount: 0,
    };
  }

  // Состояние оплаты для слепка (без «ожидает» — в закрытой выдаче только подтверждённые).
  private payState(due: number, confirmed: number): string {
    if (due <= 0 || confirmed >= due) return 'paid';
    if (confirmed > 0) return 'partial';
    return 'unpaid';
  }

  // Сводка по загруженным заказам. Долг — положительный остаток только по тем
  // заказам, где charge уже активирован записью оплаты.
  private summarize(
    orders: Order[],
    paid: Map<string, PaidAgg>,
    charged: Set<string>,
  ): HandoutSummary {
    const s = this.emptySummary();
    s.ordersCount = orders.length;
    for (const o of orders) {
      if (o.status === OrderStatus.DELIVERED) s.deliveredCount++;
      const due = amountDueOf(o);
      const payment = paid.get(o.id);
      const confirmed = payment?.confirmed ?? 0;
      s.totalSum += due;
      s.cashConfirmedSum += payment?.cashConfirmed ?? 0;
      s.cashlessConfirmedSum += payment?.cashlessConfirmed ?? 0;
      s.cashlessPendingSum += payment?.cashlessPending ?? 0;
      s.appliedToOrdersSum += confirmed;
      s.balanceRepaymentSum += payment?.appliedToBalance ?? 0;
      s.tipsSum += payment?.tips ?? 0;
      const rem = due - confirmed;
      if (charged.has(o.id) && rem > 0) {
        s.debtSum += rem;
        s.debtCount++;
      }
      for (const p of o.positions ?? []) {
        if (p.status !== PositionStatus.CANCELLED) {
          s.totalWeight += p.weightKg;
          s.totalVolumeM3 += p.volumeM3 ?? 0;
          s.totalPlaces += p.placesCount ?? 0;
        }
      }
    }
    s.totalWeight = round2(s.totalWeight);
    s.totalVolumeM3 = round3(s.totalVolumeM3);
    s.totalSum = round2(s.totalSum);
    s.cashConfirmedSum = round2(s.cashConfirmedSum);
    s.cashlessConfirmedSum = round2(s.cashlessConfirmedSum);
    s.cashlessPendingSum = round2(s.cashlessPendingSum);
    s.paidSum = round2(s.cashConfirmedSum + s.cashlessConfirmedSum);
    s.appliedToOrdersSum = round2(s.appliedToOrdersSum);
    s.balanceRepaymentSum = round2(s.balanceRepaymentSum);
    s.tipsSum = round2(s.tipsSum);
    s.netCashSum = round2(s.cashConfirmedSum - s.expensesSum);
    s.debtSum = round2(s.debtSum);
    return s;
  }

  // Живые сводки для набора выдач (для списка открытых) — двумя агрегат-запросами,
  // чтобы деньги (по заказам) и вес/мест (по позициям) не задваивались при join.
  private async liveSummaries(
    ids: string[],
  ): Promise<Map<string, HandoutSummary>> {
    const map = new Map<string, HandoutSummary>();
    if (!ids.length) return map;
    const orders = await this.orders.find({
      where: { handoutId: In(ids) },
      relations: { positions: true },
    });
    const orderIds = orders.map((order) => order.id);
    const [paid, charged, expenses] = await Promise.all([
      this.ledger.paidByOrders(orderIds),
      this.ledger.chargedOrderIds(orderIds),
      this.expensesByHandouts(ids),
    ]);
    const byHandout = new Map<string, Order[]>();
    for (const order of orders) {
      if (!order.handoutId) continue;
      const list = byHandout.get(order.handoutId) ?? [];
      list.push(order);
      byHandout.set(order.handoutId, list);
    }
    for (const id of ids) {
      const summary = this.summarize(byHandout.get(id) ?? [], paid, charged);
      summary.expensesSum = expenses.get(id) ?? 0;
      summary.netCashSum = round2(
        summary.cashConfirmedSum - summary.expensesSum,
      );
      map.set(id, summary);
    }
    return map;
  }

  private async closedFinancialSummaries(
    handouts: Handout[],
  ): Promise<Map<string, HandoutSummary>> {
    const result = new Map<string, HandoutSummary>();
    const ids = handouts.map((handout) => handout.id);
    if (!ids.length) return result;

    const lines = await this.lines.find({ where: { handoutId: In(ids) } });
    const orderIds = lines
      .map((line) => line.orderId)
      .filter((id): id is string => id != null);
    const [paid, charged, expenses] = await Promise.all([
      this.ledger.paidByOrders(orderIds),
      this.ledger.chargedOrderIds(orderIds),
      this.expensesByHandouts(ids),
    ]);
    const byHandout = new Map<string, HandoutLine[]>();
    for (const line of lines) {
      const list = byHandout.get(line.handoutId) ?? [];
      list.push(line);
      byHandout.set(line.handoutId, list);
    }

    for (const handout of handouts) {
      const summary: HandoutSummary = {
        ...this.emptySummary(),
        ...(handout.summary ?? {}),
      };
      summary.paidSum = 0;
      summary.cashConfirmedSum = 0;
      summary.cashlessConfirmedSum = 0;
      summary.cashlessPendingSum = 0;
      summary.appliedToOrdersSum = 0;
      summary.balanceRepaymentSum = 0;
      summary.tipsSum = 0;
      summary.debtSum = 0;
      summary.debtCount = 0;

      for (const line of byHandout.get(handout.id) ?? []) {
        if (!line.orderId) continue;
        const payment = paid.get(line.orderId);
        const confirmed = payment?.confirmed ?? 0;
        summary.cashConfirmedSum += payment?.cashConfirmed ?? 0;
        summary.cashlessConfirmedSum += payment?.cashlessConfirmed ?? 0;
        summary.cashlessPendingSum += payment?.cashlessPending ?? 0;
        summary.appliedToOrdersSum += confirmed;
        summary.balanceRepaymentSum += payment?.appliedToBalance ?? 0;
        summary.tipsSum += payment?.tips ?? 0;
        const remaining = round2(line.totalCost - confirmed);
        if (charged.has(line.orderId) && remaining > 0) {
          summary.debtSum += remaining;
          summary.debtCount++;
        }
      }

      summary.cashConfirmedSum = round2(summary.cashConfirmedSum);
      summary.cashlessConfirmedSum = round2(summary.cashlessConfirmedSum);
      summary.cashlessPendingSum = round2(summary.cashlessPendingSum);
      summary.paidSum = round2(
        summary.cashConfirmedSum + summary.cashlessConfirmedSum,
      );
      summary.appliedToOrdersSum = round2(summary.appliedToOrdersSum);
      summary.balanceRepaymentSum = round2(summary.balanceRepaymentSum);
      summary.tipsSum = round2(summary.tipsSum);
      summary.debtSum = round2(summary.debtSum);
      summary.expensesSum = expenses.get(handout.id) ?? 0;
      summary.netCashSum = round2(
        summary.cashConfirmedSum - summary.expensesSum,
      );
      result.set(handout.id, summary);
    }
    return result;
  }

  private async expensesByHandouts(
    handoutIds: string[],
  ): Promise<Map<string, number>> {
    const result = new Map<string, number>();
    if (!handoutIds.length) return result;
    const rows = await this.expenses
      .createQueryBuilder('expense')
      .select('expense.handoutId', 'handoutId')
      .addSelect('COALESCE(SUM(expense.amount), 0)', 'amount')
      .where('expense.handoutId IN (:...handoutIds)', { handoutIds })
      .andWhere('expense.deletedAt IS NULL')
      .groupBy('expense.handoutId')
      .getRawMany<{ handoutId: string; amount: string }>();
    for (const row of rows) {
      result.set(row.handoutId, round2(Number(row.amount)));
    }
    return result;
  }

  private async legacyLiveSummaries(
    ids: string[],
  ): Promise<Map<string, HandoutSummary>> {
    const map = new Map<string, HandoutSummary>();
    if (!ids.length) return map;
    for (const id of ids) map.set(id, this.emptySummary());

    // К оплате = totalCost + надбавка; оплачено = подтверждённые payment из реестра.
    const due = `(o."totalCost" + o."cashlessFee" + o."roundingAdjustment")`;
    const paidExpr = `COALESCE((SELECT SUM(l.amount) FROM customer_ledger l WHERE l."orderId" = o.id AND l.type = 'payment' AND l."confirmedAt" IS NOT NULL), 0)`;
    const chargedExpr = `EXISTS (SELECT 1 FROM customer_ledger c WHERE c."orderId" = o.id AND c.type = 'charge')`;

    const orderRows = await this.orders
      .createQueryBuilder('o')
      .select('o.handoutId', 'hid')
      .addSelect('COUNT(*)', 'ordersCount')
      .addSelect(
        `COUNT(*) FILTER (WHERE o.status = '${OrderStatus.DELIVERED}')`,
        'deliveredCount',
      )
      .addSelect(`COALESCE(SUM(${due}), 0)`, 'totalSum')
      .addSelect(`COALESCE(SUM(${paidExpr}), 0)`, 'paidSum')
      .addSelect(
        `COALESCE(SUM(CASE WHEN ${chargedExpr} AND ${due} - ${paidExpr} > 0 THEN ${due} - ${paidExpr} ELSE 0 END), 0)`,
        'debtSum',
      )
      .addSelect(
        `COUNT(*) FILTER (WHERE ${chargedExpr} AND ${due} - ${paidExpr} > 0)`,
        'debtCount',
      )
      .where('o.handoutId IN (:...ids)', { ids })
      .groupBy('o.handoutId')
      .getRawMany<{
        hid: string;
        ordersCount: string;
        deliveredCount: string;
        totalSum: string;
        paidSum: string;
        debtSum: string;
        debtCount: string;
      }>();

    const posRows = await this.orders
      .createQueryBuilder('o')
      .innerJoin('o.positions', 'p')
      .select('o.handoutId', 'hid')
      .addSelect('COALESCE(SUM(p."weightKg"), 0)', 'totalWeight')
      .addSelect('COALESCE(SUM(COALESCE(p."volumeM3", 0)), 0)', 'totalVolumeM3')
      .addSelect(
        'COALESCE(SUM(COALESCE(p."placesCount", 0)), 0)',
        'totalPlaces',
      )
      .where('o.handoutId IN (:...ids)', { ids })
      .andWhere('p.status != :cancelled', {
        cancelled: PositionStatus.CANCELLED,
      })
      .groupBy('o.handoutId')
      .getRawMany<{
        hid: string;
        totalWeight: string;
        totalVolumeM3: string;
        totalPlaces: string;
      }>();

    const pos = new Map<string, { w: number; v: number; pl: number }>();
    for (const r of posRows) {
      pos.set(r.hid, {
        w: Number(r.totalWeight),
        v: Number(r.totalVolumeM3),
        pl: Number(r.totalPlaces),
      });
    }

    for (const r of orderRows) {
      const p = pos.get(r.hid) ?? { w: 0, v: 0, pl: 0 };
      map.set(r.hid, {
        ...this.emptySummary(),
        ordersCount: Number(r.ordersCount),
        deliveredCount: Number(r.deliveredCount),
        totalWeight: round2(p.w),
        totalVolumeM3: round3(p.v),
        totalPlaces: Number(p.pl),
        totalSum: round2(Number(r.totalSum)),
        paidSum: round2(Number(r.paidSum)),
        debtSum: round2(Number(r.debtSum)),
        debtCount: Number(r.debtCount),
      });
    }
    return map;
  }
}

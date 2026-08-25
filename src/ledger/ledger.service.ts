import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
  OnModuleInit,
} from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { EntityManager, Repository } from 'typeorm';

import { paginate, Paginated } from '../common/pagination';
import { PaymentMethod } from '../orders/order.entity';
import { ListPaymentsDto } from './dto/list-payments.dto';
import {
  LedgerEntry,
  LedgerType,
  OverpaymentAction,
  PaymentStatus,
} from './ledger-entry.entity';

const round2 = (value: number) => Math.round(value * 100) / 100;

export interface PaymentAllocation {
  appliedToOrder: number;
  appliedToBalance: number;
  tipAmount: number;
  overpaymentAction: OverpaymentAction;
}

export interface PaidAgg {
  confirmed: number;
  pending: number;
  tips: number;
  cashConfirmed: number;
  cashlessConfirmed: number;
  cashlessPending: number;
  appliedToBalance: number;
}

export const emptyPaidAgg = (): PaidAgg => ({
  confirmed: 0,
  pending: 0,
  tips: 0,
  cashConfirmed: 0,
  cashlessConfirmed: 0,
  cashlessPending: 0,
  appliedToBalance: 0,
});

@Injectable()
export class LedgerService implements OnModuleInit {
  constructor(
    @InjectRepository(LedgerEntry)
    private readonly repo: Repository<LedgerEntry>,
  ) {}

  /**
   * Backfill for synchronize-based dev/demo databases. Production receives the
   * same transformation from the checked-in migration before application start.
   */
  async onModuleInit(): Promise<void> {
    await this.repo.query(`
      WITH payments AS (
        SELECT
          l.id,
          l.amount,
          GREATEST(
            (o."totalCost" + COALESCE(o."cashlessFee", 0)
              + COALESCE(o."roundingAdjustment", 0))
              - COALESCE(
                  SUM(l.amount) OVER (
                    PARTITION BY l."orderId"
                    ORDER BY l."createdAt", l.id
                    ROWS BETWEEN UNBOUNDED PRECEDING AND 1 PRECEDING
                  ),
                  0
                ),
            0
          ) AS remaining
        FROM customer_ledger l
        JOIN orders o ON o.id = l."orderId"
        WHERE l.type = 'payment'
          AND l.status IS NULL
      )
      UPDATE customer_ledger l
      SET
        status = CASE
          WHEN l."confirmedAt" IS NULL THEN 'pending'
          ELSE 'confirmed'
        END,
        "appliedToOrder" = LEAST(p.amount, p.remaining),
        "appliedToBalance" = p.amount - LEAST(p.amount, p.remaining),
        "tipAmount" = 0,
        "overpaymentAction" = 'balance'
      FROM payments p
      WHERE l.id = p.id
    `);
  }

  async balanceOf(customerId: string): Promise<number> {
    const map = await this.balancesFor([customerId]);
    return map.get(customerId) ?? 0;
  }

  async balancesFor(customerIds: string[]): Promise<Map<string, number>> {
    const map = new Map<string, number>();
    const ids = [...new Set(customerIds.filter(Boolean))];
    if (!ids.length) return map;

    const rows = await this.repo
      .createQueryBuilder('l')
      .select('l.customerId', 'cid')
      .addSelect(
        `COALESCE(SUM(CASE
          WHEN l.type = '${LedgerType.PAYMENT}' AND l.status = '${PaymentStatus.CONFIRMED}'
            THEN l."appliedToOrder" + l."appliedToBalance"
          WHEN l.type <> '${LedgerType.PAYMENT}' THEN l.amount
          ELSE 0
        END), 0)`,
        'balance',
      )
      .where('l.customerId IN (:...ids)', { ids })
      .groupBy('l.customerId')
      .getRawMany<{ cid: string; balance: string }>();

    for (const row of rows) {
      map.set(row.cid, round2(Number(row.balance)));
    }
    return map;
  }

  async paidForOrder(orderId: string): Promise<PaidAgg> {
    const map = await this.paidByOrders([orderId]);
    return map.get(orderId) ?? emptyPaidAgg();
  }

  async paidByOrders(orderIds: string[]): Promise<Map<string, PaidAgg>> {
    const map = new Map<string, PaidAgg>();
    const ids = [...new Set(orderIds.filter(Boolean))];
    if (!ids.length) return map;

    const rows = await this.repo
      .createQueryBuilder('l')
      .select('l.orderId', 'orderId')
      .addSelect(
        `COALESCE(SUM(l."appliedToOrder") FILTER (WHERE l.status = '${PaymentStatus.CONFIRMED}'), 0)`,
        'confirmed',
      )
      .addSelect(
        `COALESCE(SUM(l."appliedToOrder") FILTER (WHERE l.status = '${PaymentStatus.PENDING}'), 0)`,
        'pending',
      )
      .addSelect(
        `COALESCE(SUM(l."tipAmount") FILTER (WHERE l.status = '${PaymentStatus.CONFIRMED}'), 0)`,
        'tips',
      )
      .addSelect(
        `COALESCE(SUM(l.amount) FILTER (WHERE l.status = '${PaymentStatus.CONFIRMED}' AND l.method = '${PaymentMethod.CASH}'), 0)`,
        'cashConfirmed',
      )
      .addSelect(
        `COALESCE(SUM(l.amount) FILTER (WHERE l.status = '${PaymentStatus.CONFIRMED}' AND (l.method = '${PaymentMethod.CASHLESS}' OR l.method IS NULL)), 0)`,
        'cashlessConfirmed',
      )
      .addSelect(
        `COALESCE(SUM(l.amount) FILTER (WHERE l.status = '${PaymentStatus.PENDING}' AND (l.method = '${PaymentMethod.CASHLESS}' OR l.method IS NULL)), 0)`,
        'cashlessPending',
      )
      .addSelect(
        `COALESCE(SUM(l."appliedToBalance") FILTER (WHERE l.status = '${PaymentStatus.CONFIRMED}'), 0)`,
        'appliedToBalance',
      )
      .where('l.type = :type', { type: LedgerType.PAYMENT })
      .andWhere('l.orderId IN (:...ids)', { ids })
      .groupBy('l.orderId')
      .getRawMany<Record<string, string>>();

    for (const row of rows) {
      map.set(row.orderId, {
        confirmed: round2(Number(row.confirmed)),
        pending: round2(Number(row.pending)),
        tips: round2(Number(row.tips)),
        cashConfirmed: round2(Number(row.cashConfirmed)),
        cashlessConfirmed: round2(Number(row.cashlessConfirmed)),
        cashlessPending: round2(Number(row.cashlessPending)),
        appliedToBalance: round2(Number(row.appliedToBalance)),
      });
    }
    return map;
  }

  entriesForCustomer(customerId: string): Promise<LedgerEntry[]> {
    return this.repo.find({
      where: { customerId },
      relations: { createdBy: true, confirmedBy: true, cancelledBy: true },
      order: { createdAt: 'DESC' },
    });
  }

  paymentsForOrder(orderId: string): Promise<LedgerEntry[]> {
    return this.repo.find({
      where: { orderId, type: LedgerType.PAYMENT },
      relations: { createdBy: true, confirmedBy: true, cancelledBy: true },
      order: { createdAt: 'ASC' },
    });
  }

  async listPayments(params: ListPaymentsDto): Promise<Paginated<LedgerEntry>> {
    const { page, limit } = params;
    const qb = this.repo
      .createQueryBuilder('payment')
      .leftJoinAndSelect('payment.customer', 'customer')
      .leftJoinAndSelect('payment.order', 'order')
      .leftJoinAndSelect('payment.createdBy', 'createdBy')
      .leftJoinAndSelect('payment.confirmedBy', 'confirmedBy')
      .leftJoinAndSelect('payment.cancelledBy', 'cancelledBy')
      .where('payment.type = :type', { type: LedgerType.PAYMENT });

    if (params.method) {
      qb.andWhere('payment.method = :method', { method: params.method });
    }
    if (params.confirmed === true) {
      qb.andWhere('payment.status = :confirmed', {
        confirmed: PaymentStatus.CONFIRMED,
      });
    } else if (params.confirmed === false) {
      qb.andWhere('payment.status = :pending', {
        pending: PaymentStatus.PENDING,
      });
    }
    if (params.status) {
      qb.andWhere('payment.status = :status', { status: params.status });
    }

    const search = params.search?.trim();
    if (search) {
      qb.andWhere(
        '(customer.fullName ILIKE :search OR customer.phone ILIKE :search)',
        { search: `%${search}%` },
      );
    }
    if (params.dateFrom) {
      qb.andWhere('payment.createdAt >= :dateFrom', {
        dateFrom: params.dateFrom,
      });
    }
    if (params.dateTo) {
      qb.andWhere('payment.createdAt <= :dateTo', { dateTo: params.dateTo });
    }

    const [data, total] = await qb
      .orderBy('payment.createdAt', 'DESC')
      .skip((page - 1) * limit)
      .take(limit)
      .getManyAndCount();

    return paginate(data, total, page, limit);
  }

  async upsertCharge(
    orderId: string,
    customerId: string,
    amount: number,
    manager?: EntityManager,
  ): Promise<void> {
    const repo = manager?.getRepository(LedgerEntry) ?? this.repo;
    const existing = await repo.findOne({
      where: { orderId, type: LedgerType.CHARGE },
    });
    if (existing) {
      existing.amount = round2(amount);
      existing.customerId = customerId;
      await repo.save(existing);
      return;
    }
    await repo.save(
      repo.create({
        orderId,
        customerId,
        type: LedgerType.CHARGE,
        amount: round2(amount),
      }),
    );
  }

  hasChargeForOrder(
    orderId: string,
    manager?: EntityManager,
  ): Promise<boolean> {
    const repo = manager?.getRepository(LedgerEntry) ?? this.repo;
    return repo.exists({ where: { orderId, type: LedgerType.CHARGE } });
  }

  async chargedOrderIds(orderIds: string[]): Promise<Set<string>> {
    const ids = [...new Set(orderIds.filter(Boolean))];
    if (!ids.length) return new Set();
    const rows = await this.repo
      .createQueryBuilder('l')
      .select('l.orderId', 'orderId')
      .where('l.type = :type', { type: LedgerType.CHARGE })
      .andWhere('l.orderId IN (:...ids)', { ids })
      .getRawMany<{ orderId: string }>();
    return new Set(rows.map((row) => row.orderId));
  }

  addPayment(
    params: {
      customerId: string;
      orderId: string;
      amount: number;
      method?: PaymentMethod | null;
      createdById?: string | null;
      confirmedAt?: Date | null;
      confirmedById?: string | null;
      allocation?: PaymentAllocation;
      replacesPaymentId?: string | null;
    },
    manager?: EntityManager,
  ): Promise<LedgerEntry> {
    const repo = manager?.getRepository(LedgerEntry) ?? this.repo;
    const amount = round2(params.amount);
    const allocation = params.allocation ?? {
      appliedToOrder: amount,
      appliedToBalance: 0,
      tipAmount: 0,
      overpaymentAction: OverpaymentAction.BALANCE,
    };
    this.assertAllocation(amount, allocation);
    const confirmed = params.confirmedAt != null;

    return repo.save(
      repo.create({
        customerId: params.customerId,
        orderId: params.orderId,
        type: LedgerType.PAYMENT,
        amount,
        method: params.method ?? null,
        status: confirmed ? PaymentStatus.CONFIRMED : PaymentStatus.PENDING,
        appliedToOrder: round2(allocation.appliedToOrder),
        appliedToBalance: round2(allocation.appliedToBalance),
        tipAmount: round2(allocation.tipAmount),
        overpaymentAction: allocation.overpaymentAction,
        createdById: params.createdById ?? null,
        confirmedAt: params.confirmedAt ?? null,
        confirmedById: params.confirmedById ?? null,
        replacesPaymentId: params.replacesPaymentId ?? null,
      }),
    );
  }

  hasPaymentForOrder(orderId: string): Promise<boolean> {
    return this.repo.exists({
      where: { orderId, type: LedgerType.PAYMENT },
    });
  }

  async confirmedAppliedToOrder(
    orderId: string,
    manager: EntityManager,
  ): Promise<number> {
    const row = await manager
      .getRepository(LedgerEntry)
      .createQueryBuilder('payment')
      .select('COALESCE(SUM(payment.appliedToOrder), 0)', 'amount')
      .where('payment.orderId = :orderId', { orderId })
      .andWhere('payment.type = :type', { type: LedgerType.PAYMENT })
      .andWhere('payment.status = :status', {
        status: PaymentStatus.CONFIRMED,
      })
      .getRawOne<{ amount: string }>();
    return round2(Number(row?.amount ?? 0));
  }

  async paymentForUpdate(
    orderId: string,
    paymentId: string,
    manager: EntityManager,
  ): Promise<LedgerEntry> {
    const payment = await manager.getRepository(LedgerEntry).findOne({
      where: { id: paymentId, orderId, type: LedgerType.PAYMENT },
      lock: { mode: 'pessimistic_write' },
    });
    if (!payment) {
      throw new NotFoundException(
        `Оплата ${paymentId} не найдена в заказе ${orderId}`,
      );
    }
    return payment;
  }

  async confirmPaymentEntry(
    payment: LedgerEntry,
    allocation: PaymentAllocation,
    userId: string,
    manager: EntityManager,
  ): Promise<void> {
    if (payment.status === PaymentStatus.CANCELLED) {
      throw new ConflictException('Отменённую оплату нельзя подтвердить');
    }
    if (payment.status === PaymentStatus.CONFIRMED) {
      throw new ConflictException('Оплата уже подтверждена');
    }
    this.assertAllocation(payment.amount, allocation);
    payment.appliedToOrder = round2(allocation.appliedToOrder);
    payment.appliedToBalance = round2(allocation.appliedToBalance);
    payment.tipAmount = round2(allocation.tipAmount);
    payment.overpaymentAction = allocation.overpaymentAction;
    payment.status = PaymentStatus.CONFIRMED;
    payment.confirmedAt = new Date();
    payment.confirmedById = userId;
    await manager.getRepository(LedgerEntry).save(payment);
  }

  async cancelPaymentEntry(
    payment: LedgerEntry,
    userId: string,
    reason: string,
    manager: EntityManager,
  ): Promise<void> {
    if (payment.status === PaymentStatus.CANCELLED) {
      throw new ConflictException('Оплата уже отменена или заменена');
    }
    payment.status = PaymentStatus.CANCELLED;
    payment.cancelledAt = new Date();
    payment.cancelledById = userId;
    payment.cancelReason = reason;
    await manager.getRepository(LedgerEntry).save(payment);
  }

  async linkReplacement(
    oldPayment: LedgerEntry,
    replacementId: string,
    manager: EntityManager,
  ): Promise<void> {
    oldPayment.replacedByPaymentId = replacementId;
    await manager.getRepository(LedgerEntry).save(oldPayment);
  }

  async deletePayment(orderId: string, paymentId: string): Promise<void> {
    const entry = await this.repo.findOne({
      where: { id: paymentId, orderId, type: LedgerType.PAYMENT },
    });
    if (!entry) {
      throw new NotFoundException(
        `Оплата ${paymentId} не найдена в заказе ${orderId}`,
      );
    }
    if (entry.status !== PaymentStatus.PENDING) {
      throw new BadRequestException(
        'Удалить можно только ожидающую оплату; для подтверждённой используйте отмену',
      );
    }
    await this.repo.delete(entry.id);
  }

  addAdjustment(params: {
    customerId: string;
    amount: number;
    comment: string;
    createdById?: string | null;
  }): Promise<LedgerEntry> {
    return this.repo.save(
      this.repo.create({
        customerId: params.customerId,
        orderId: null,
        type: LedgerType.ADJUSTMENT,
        amount: round2(params.amount),
        comment: params.comment,
        createdById: params.createdById ?? null,
      }),
    );
  }

  private assertAllocation(
    amount: number,
    allocation: Pick<
      PaymentAllocation,
      'appliedToOrder' | 'appliedToBalance' | 'tipAmount'
    >,
  ): void {
    const allocated = round2(
      allocation.appliedToOrder +
        allocation.appliedToBalance +
        allocation.tipAmount,
    );
    if (allocated !== round2(amount)) {
      throw new BadRequestException(
        'Распределение оплаты не совпадает с фактически полученной суммой',
      );
    }
  }
}

import { Expose } from 'class-transformer';
import {
  Column,
  CreateDateColumn,
  Entity,
  Index,
  JoinColumn,
  ManyToOne,
  PrimaryGeneratedColumn,
  UpdateDateColumn,
} from 'typeorm';

import { Customer } from '../customers/customer.entity';
import { Order } from '../orders/order.entity';
import { PaymentMethod } from '../orders/order.entity';
import { User } from '../users/user.entity';

// Тип движения по счёту клиента:
//  charge     — начисление за заказ (минус), ровно одна строка на заказ;
//  payment    — оплата (плюс), учитывается в балансе только после подтверждения;
//  adjustment — ручная корректировка менеджером (со знаком).
export enum LedgerType {
  CHARGE = 'charge',
  PAYMENT = 'payment',
  ADJUSTMENT = 'adjustment',
}

export enum PaymentStatus {
  PENDING = 'pending',
  CONFIRMED = 'confirmed',
  CANCELLED = 'cancelled',
}

export enum OverpaymentAction {
  BALANCE = 'balance',
  TIP = 'tip',
}

const numeric = {
  to: (value: number) => value,
  from: (value: string | null) => (value === null ? 0 : parseFloat(value)),
};

// Движение по лицевому счёту клиента. Баланс клиента = Σ amount, где payment
// учитывается только с проставленным confirmedAt. Минус = долг, плюс = кредит.
@Entity('customer_ledger')
@Index('IDX_customer_ledger_payment_queue', [
  'type',
  'method',
  'status',
  'createdAt',
])
export class LedgerEntry {
  @PrimaryGeneratedColumn('uuid')
  id: string;

  // Владелец счёта. Удалили клиента — его движения уходят вместе с ним.
  @ManyToOne(() => Customer, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'customerId' })
  customer: Customer;

  @Index()
  @Column({ type: 'uuid' })
  customerId: string;

  // Заказ-источник (для charge/payment). Удалили заказ — его движения уходят с ним
  // (баланс остаётся корректным). Для ручной корректировки — null.
  @ManyToOne(() => Order, { onDelete: 'CASCADE', nullable: true })
  @JoinColumn({ name: 'orderId' })
  order: Order | null;

  @Index()
  @Column({ type: 'uuid', nullable: true })
  orderId: string | null;

  @Column({ type: 'varchar' })
  type: LedgerType;

  // Сумма со знаком: charge < 0, payment > 0, adjustment — любой знак.
  @Column({ type: 'numeric', precision: 10, scale: 2, transformer: numeric })
  amount: number;

  // Способ оплаты (только для payment): cash | cashless.
  @Column({ type: 'varchar', nullable: true })
  method: PaymentMethod | null;

  @Index()
  @Column({ type: 'varchar', nullable: true })
  status: PaymentStatus | null;

  @Column({
    type: 'numeric',
    precision: 10,
    scale: 2,
    transformer: numeric,
    default: 0,
  })
  appliedToOrder: number;

  @Column({
    type: 'numeric',
    precision: 10,
    scale: 2,
    transformer: numeric,
    default: 0,
  })
  appliedToBalance: number;

  @Column({
    type: 'numeric',
    precision: 10,
    scale: 2,
    transformer: numeric,
    default: 0,
  })
  tipAmount: number;

  @Column({ type: 'varchar', nullable: true })
  overpaymentAction: OverpaymentAction | null;

  // Комментарий (обязателен для adjustment).
  @Column({ type: 'text', nullable: true })
  comment: string | null;

  // Кто создал запись (сотрудник).
  @ManyToOne(() => User, { onDelete: 'SET NULL', nullable: true })
  @JoinColumn({ name: 'createdById' })
  createdBy: User | null;

  @Column({ type: 'uuid', nullable: true })
  createdById: string | null;

  // --- Подтверждение (только для payment) ---
  // Пока confirmedAt = null — оплата НЕ учитывается в балансе (ждёт подтверждения).
  @Column({ type: 'timestamptz', nullable: true })
  confirmedAt: Date | null;

  @ManyToOne(() => User, { onDelete: 'SET NULL', nullable: true })
  @JoinColumn({ name: 'confirmedById' })
  confirmedBy: User | null;

  @Column({ type: 'uuid', nullable: true })
  confirmedById: string | null;

  @Column({ type: 'timestamptz', nullable: true })
  cancelledAt: Date | null;

  @ManyToOne(() => User, { onDelete: 'SET NULL', nullable: true })
  @JoinColumn({ name: 'cancelledById' })
  cancelledBy: User | null;

  @Column({ type: 'uuid', nullable: true })
  cancelledById: string | null;

  @Column({ type: 'text', nullable: true })
  cancelReason: string | null;

  @Index()
  @Column({ type: 'uuid', nullable: true })
  replacesPaymentId: string | null;

  @Index()
  @Column({ type: 'uuid', nullable: true })
  replacedByPaymentId: string | null;

  // Удобный флаг для фронта: оплата подтверждена?
  @Expose()
  get confirmed(): boolean {
    return this.status === PaymentStatus.CONFIRMED;
  }

  @CreateDateColumn()
  createdAt: Date;

  @UpdateDateColumn()
  updatedAt: Date;
}

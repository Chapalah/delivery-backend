import { Exclude, Expose } from 'class-transformer';
import { ApiPropertyOptional } from '@nestjs/swagger';
import {
  Column,
  CreateDateColumn,
  Entity,
  Index,
  JoinColumn,
  ManyToOne,
  OneToMany,
  PrimaryGeneratedColumn,
  UpdateDateColumn,
} from 'typeorm';

import { City } from '../cities/city.entity';
import { Customer } from '../customers/customer.entity';
import { Handout } from '../handouts/handout.entity';
import { OrderNote } from '../order-notes/order-note.entity';
import { OrderPosition } from './order-position.entity';

// Этап заказа (линия жизни). Прогрессия: pending -> picked_up -> delivered.
// cancelled — терминальное состояние сбоку.
export enum OrderStatus {
  PENDING = 'pending', // в ожидании
  PICKED_UP = 'picked_up', // забрали
  DELIVERED = 'delivered', // доставлен
  CANCELLED = 'cancelled', // отменён
}

// Способ оплаты. cashless (безнал) добавляет 10% к сумме (cashlessFee).
// null — способ ещё не выбран.
export enum PaymentMethod {
  CASH = 'cash', // нал
  CASHLESS = 'cashless', // безнал (+10%)
}

// Состояние оплаты — ВЫЧИСЛЯЕМОЕ (не колонка), считает сервис из реестра:
//  unpaid — оплат нет; partial — оплачено частично; paid — покрыто полностью;
//  awaiting — есть записанные, но не подтверждённые оплаты.
export type PaymentState = 'unpaid' | 'partial' | 'paid' | 'awaiting';

// numeric в Postgres приходит строкой — трансформер возвращает number
const numeric = {
  to: (value: number) => value,
  from: (value: string | null) => (value === null ? 0 : parseFloat(value)),
};

@Entity('orders')
export class Order {
  @PrimaryGeneratedColumn('uuid')
  id: string;

  // --- Клиент (кто заказал) ---
  // onDelete SET NULL: удалили клиента — заказ (финансовая история) остаётся, ссылка обнуляется.
  @ManyToOne(() => Customer, { onDelete: 'SET NULL', nullable: true })
  @JoinColumn({ name: 'customerId' })
  customer: Customer | null;

  @Index()
  @Column({ type: 'uuid', nullable: true })
  customerId: string | null;

  // --- Город (ось выдачи: заказы группируются по городу) ---
  @ManyToOne(() => City, { onDelete: 'SET NULL', nullable: true })
  @JoinColumn({ name: 'cityId' })
  city: City | null;

  @Index()
  @Column({ type: 'uuid', nullable: true })
  cityId: string | null;

  // Слепок адреса: заказ помнит, КУДА реально везли, даже если клиент потом сменит адрес.
  @Column({ type: 'text', nullable: true })
  addressText: string | null;

  // --- Груз: позиции (у заказа их может быть несколько) ---
  // cascade — сохраняются/вставляются вместе с заказом.
  @OneToMany(() => OrderPosition, (position) => position.order, {
    cascade: true,
  })
  positions: OrderPosition[];

  // --- Деньги ---
  // Слепок минимального чека (из Settings) на момент создания заказа.
  // Ставки — на позициях (rateSnapshot у каждой).
  @Column({ type: 'numeric', precision: 10, scale: 2, transformer: numeric })
  minChargeSnapshot: number;

  // Перевозка (авто): max(Σ (вес активной позиции × её rateSnapshot), minChargeSnapshot).
  // Минимум применяется ОДИН раз на весь заказ.
  @Column({ type: 'numeric', precision: 10, scale: 2, transformer: numeric })
  freightCost: number;

  // Доставка — вводится руками. По умолчанию 0.
  @Column({
    type: 'numeric',
    precision: 10,
    scale: 2,
    transformer: numeric,
    default: 0,
  })
  deliveryCost: number;

  // Грузчик — вводится руками. По умолчанию 0.
  @Column({
    type: 'numeric',
    precision: 10,
    scale: 2,
    transformer: numeric,
    default: 0,
  })
  loaderCost: number;

  // Итого по услугам (авто): freightCost + deliveryCost + loaderCost. БЕЗ надбавки за безнал.
  @Column({ type: 'numeric', precision: 10, scale: 2, transformer: numeric })
  totalCost: number;

  // Способ оплаты. Безнал добавляет 10% (cashlessFee). null — ещё не выбран.
  @Column({ type: 'varchar', nullable: true })
  paymentMethod: PaymentMethod | null;

  // Надбавка за безнал: 10% от totalCost, если способ cashless; иначе 0. Считает сервис.
  @Column({
    type: 'numeric',
    precision: 10,
    scale: 2,
    transformer: numeric,
    default: 0,
  })
  cashlessFee: number;

  // Корректировка округления финальной суммы вверх до ближайших 50 рублей.
  // Хранится отдельно, чтобы cashlessFee оставался ровно 10% от totalCost.
  @Column({
    type: 'numeric',
    precision: 10,
    scale: 2,
    transformer: numeric,
    default: 0,
  })
  roundingAdjustment: number;

  // К оплате (вычисляемое): totalCost + cashlessFee + roundingAdjustment.
  @Expose()
  get amountDue(): number {
    return (
      Math.round(
        ((this.totalCost ?? 0) +
          (this.cashlessFee ?? 0) +
          (this.roundingAdjustment ?? 0)) *
          100,
      ) / 100
    );
  }

  // @deprecated Оплаты переехали в реестр (customer_ledger). Поле оставлено ТОЛЬКО
  // для разового бэкофилла старых оплат в реестр; в ответах скрыто (@Exclude).
  @Exclude()
  @Column({
    type: 'numeric',
    precision: 10,
    scale: 2,
    transformer: numeric,
    default: 0,
  })
  paidAmount: number;

  // --- Виртуальные поля оплаты (НЕ колонки): считает сервис из реестра ---
  paidConfirmed?: number; // Σ подтверждённых оплат по заказу
  paidPending?: number; // Σ записанных, но не подтверждённых
  @ApiPropertyOptional()
  tipsTotal?: number;
  remaining?: number; // max(amountDue − paidConfirmed, 0); переплата разнесена отдельно
  paymentState?: PaymentState;
  payments?: unknown[]; // история оплат (кладём в детальном ответе)
  @ApiPropertyOptional({ type: () => OrderNote, nullable: true })
  latestNote?: OrderNote | null;

  @ApiPropertyOptional()
  notesCount?: number;

  // --- Этап заказа ---
  @Index()
  @Column({ type: 'varchar', default: OrderStatus.PENDING })
  status: OrderStatus;

  // --- Выдача, в которую входит заказ (пока она открыта) ---
  // onDelete SET NULL: удалили/раскрыли выдачу — заказ остаётся, привязка обнуляется.
  @ManyToOne(() => Handout, { onDelete: 'SET NULL', nullable: true })
  @JoinColumn({ name: 'handoutId' })
  handout: Handout | null;

  @Index()
  @Column({ type: 'uuid', nullable: true })
  handoutId: string | null;

  // Позиция заказа внутри открытой выдачи. Управляется HandoutsService;
  // null означает, что заказ не привязан к выдаче.
  @Column({ type: 'int', nullable: true })
  handoutPosition: number | null;

  @CreateDateColumn()
  createdAt: Date;

  @UpdateDateColumn()
  updatedAt: Date;
}

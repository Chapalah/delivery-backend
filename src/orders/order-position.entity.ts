import {
  Column,
  CreateDateColumn,
  Entity,
  Index,
  JoinColumn,
  ManyToOne,
  PrimaryGeneratedColumn,
} from 'typeorm';

import { Tariff } from '../tariffs/tariff.entity';
import { Order } from './order.entity';

// Статус позиции: active — в игре (считается в деньги/выдачу),
// cancelled — отменена (её вес выпадает из расчёта).
export enum PositionStatus {
  ACTIVE = 'active',
  CANCELLED = 'cancelled',
}

const numeric = {
  to: (value: number) => value,
  from: (value: string | null) => (value === null ? 0 : parseFloat(value)),
};

const nullableNumeric = {
  to: (value: number | null) => value,
  from: (value: string | null) => (value === null ? null : parseFloat(value)),
};

// Позиция заказа (груз). У заказа их может быть несколько.
// name — название позиции (та самая колонка 1 из таблицы склада, НЕ имя клиента).
@Entity('order_positions')
export class OrderPosition {
  @PrimaryGeneratedColumn('uuid')
  id: string;

  @ManyToOne(() => Order, (order) => order.positions, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'orderId' })
  order: Order;

  @Index()
  @Column({ type: 'uuid' })
  orderId: string;

  @Column({ type: 'text' })
  name: string;

  // Дата приёмки груза на склад (бизнес-дата из Excel/ввода оператора, только день).
  // На API обязательна; nullable в БД — лишь ради старых строк, заведённых до её ввода.
  // Не путать с createdAt — та техническая (когда запись попала в БД).
  @Column({ type: 'date', nullable: true })
  receivedAt: string | null;

  @Column({
    type: 'numeric',
    precision: 10,
    scale: 2,
    transformer: numeric,
    default: 0,
  })
  weightKg: number;

  // Объём можно передавать вместе с весом или вместо него.
  @Column({
    type: 'numeric',
    precision: 10,
    scale: 3,
    transformer: nullableNumeric,
    nullable: true,
  })
  volumeM3: number | null;

  // Кол-во мест (коробок). Опционально.
  @Column({ type: 'int', nullable: true })
  placesCount: number | null;

  // --- Тариф позиции ---
  // Удалили тариф — позиция остаётся, ссылка обнуляется; расчёт держит слепок ставки.
  @ManyToOne(() => Tariff, { onDelete: 'SET NULL', nullable: true })
  @JoinColumn({ name: 'tariffId' })
  tariff: Tariff | null;

  @Column({ type: 'uuid', nullable: true })
  tariffId: string | null;

  // Слепок ставки тарифа на момент создания (поднимут тариф — позиция не поедет).
  @Column({
    type: 'numeric',
    precision: 10,
    scale: 2,
    transformer: numeric,
    default: 0,
  })
  rateSnapshot: number;

  // Слепок ставки за м³. null у позиции без объёма.
  @Column({
    type: 'numeric',
    precision: 10,
    scale: 2,
    transformer: nullableNumeric,
    nullable: true,
  })
  volumeRateSnapshot: number | null;

  // Ручная стоимость имеет приоритет над расчётом по весу и объёму.
  @Column({
    type: 'numeric',
    precision: 12,
    scale: 2,
    transformer: nullableNumeric,
    nullable: true,
  })
  freightCostOverride: number | null;

  // Фактическая стоимость позиции: override либо расчёт по слепкам ставок.
  @Column({
    type: 'numeric',
    precision: 12,
    scale: 2,
    transformer: numeric,
    default: 0,
  })
  freightCost: number;

  @Column({ type: 'varchar', default: PositionStatus.ACTIVE })
  status: PositionStatus;

  @CreateDateColumn()
  createdAt: Date;
}

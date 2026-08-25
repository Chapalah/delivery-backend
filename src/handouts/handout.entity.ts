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
import { ApiProperty } from '@nestjs/swagger';

import { City } from '../cities/city.entity';
import { Order } from '../orders/order.entity';
import { User } from '../users/user.entity';
import { HandoutExpense } from './handout-expense.entity';
import { HandoutLine } from './handout-line.entity';

export enum HandoutStatus {
  OPEN = 'open', // черновик: заказы втекают/вытекают, суммы живые
  CLOSED = 'closed', // документ: состав и суммы заморожены слепком
}

// Сводка выдачи. Пока open — считается на лету; при close — сохраняется в summary.
export class HandoutSummary {
  @ApiProperty()
  ordersCount: number; // всего заказов (N)
  @ApiProperty()
  deliveredCount: number; // доставлено (X) — прогресс X/N
  @ApiProperty()
  totalWeight: number; // вес активных позиций, кг
  @ApiProperty()
  totalVolumeM3: number; // объём активных позиций, м³
  @ApiProperty()
  totalPlaces: number; // мест (коробок)
  @ApiProperty()
  totalSum: number; // оборот (Σ итого)
  @ApiProperty()
  paidSum: number; // вся фактически полученная подтверждённая сумма
  @ApiProperty()
  cashConfirmedSum: number;
  @ApiProperty()
  cashlessConfirmedSum: number;
  @ApiProperty()
  cashlessPendingSum: number;
  @ApiProperty()
  appliedToOrdersSum: number;
  @ApiProperty()
  balanceRepaymentSum: number;
  @ApiProperty()
  tipsSum: number;
  @ApiProperty()
  expensesSum: number;
  @ApiProperty()
  netCashSum: number;
  @ApiProperty()
  debtSum: number; // долг деньгами (Σ положительных остатков)
  @ApiProperty()
  debtCount: number; // по скольким заказам есть долг
}

// Выдача — документ за конкретный город и день. Открывается, наполняется, закрывается.
@Entity('handouts')
export class Handout {
  @PrimaryGeneratedColumn('uuid')
  id: string;

  @ManyToOne(() => City, { onDelete: 'SET NULL', nullable: true })
  @JoinColumn({ name: 'cityId' })
  city: City | null;

  @Index()
  @Column({ type: 'uuid', nullable: true })
  cityId: string | null;

  // День выдачи (без времени).
  @Column({ type: 'date' })
  date: string;

  @Index()
  @Column({ type: 'varchar', default: HandoutStatus.OPEN })
  status: HandoutStatus;

  // --- Заполняется при закрытии (заморозка) ---
  @Column({ type: 'timestamptz', nullable: true })
  closedAt: Date | null;

  @ManyToOne(() => User, { onDelete: 'SET NULL', nullable: true })
  @JoinColumn({ name: 'closedById' })
  closedBy: User | null;

  @Column({ type: 'uuid', nullable: true })
  closedById: string | null;

  // Замороженная сводка (jsonb). Пока выдача открыта — null, считается на лету.
  @Column({ type: 'jsonb', nullable: true })
  @ApiProperty({ type: () => HandoutSummary, nullable: true })
  summary: HandoutSummary | null;

  // Живая привязка заказов (пока open). После close правда — в lines-слепке.
  @OneToMany(() => Order, (order) => order.handout)
  orders: Order[];

  @OneToMany(() => HandoutLine, (line) => line.handout)
  lines: HandoutLine[];

  @OneToMany(() => HandoutExpense, (expense) => expense.handout)
  expenses: HandoutExpense[];

  @CreateDateColumn()
  createdAt: Date;

  @UpdateDateColumn()
  updatedAt: Date;
}

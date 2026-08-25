import {
  Column,
  CreateDateColumn,
  Entity,
  Index,
  JoinColumn,
  ManyToOne,
  PrimaryGeneratedColumn,
} from 'typeorm';

import { Order } from '../orders/order.entity';
import { Handout } from './handout.entity';

const numeric = {
  to: (value: number) => value,
  from: (value: string | null) => (value === null ? 0 : parseFloat(value)),
};

// Строка закрытой выдачи — НЕИЗМЕНЯЕМЫЙ снимок заказа на момент закрытия.
// Даже если заказ потом отредактируют/перекинут — документ помнит, как было.
@Entity('handout_lines')
export class HandoutLine {
  @PrimaryGeneratedColumn('uuid')
  id: string;

  @ManyToOne(() => Handout, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'handoutId' })
  handout: Handout;

  @Index()
  @Column({ type: 'uuid' })
  handoutId: string;

  // Ссылка на исходный заказ (для перехода). Заказ удалят — снимок останется, ссылка обнулится.
  @ManyToOne(() => Order, { onDelete: 'SET NULL', nullable: true })
  @JoinColumn({ name: 'orderId' })
  order: Order | null;

  @Column({ type: 'uuid', nullable: true })
  orderId: string | null;

  // Замороженный порядок заказа на момент закрытия выдачи.
  @Column({ type: 'int' })
  handoutPosition: number;

  // --- Снимок данных заказа ---
  @Column({ type: 'text', nullable: true })
  customerName: string | null;

  @Column({ type: 'text', nullable: true })
  customerPhone: string | null;

  @Column({ type: 'text', nullable: true })
  addressText: string | null;

  @Column({ type: 'numeric', precision: 10, scale: 2, transformer: numeric })
  weightKg: number;

  @Column({ type: 'numeric', precision: 10, scale: 3, transformer: numeric })
  volumeM3: number;

  @Column({ type: 'numeric', precision: 10, scale: 2, transformer: numeric })
  totalCost: number;

  @Column({ type: 'varchar' })
  status: string;

  @Column({ type: 'varchar' })
  paymentStatus: string;

  @CreateDateColumn()
  createdAt: Date;
}

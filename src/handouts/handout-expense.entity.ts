import {
  Column,
  CreateDateColumn,
  DeleteDateColumn,
  Entity,
  Index,
  JoinColumn,
  ManyToOne,
  PrimaryGeneratedColumn,
  UpdateDateColumn,
} from 'typeorm';

import { User } from '../users/user.entity';
import { Handout } from './handout.entity';

export enum HandoutExpenseCategory {
  FUEL = 'fuel',
  TIRE_SERVICE = 'tire_service',
  REPAIR = 'repair',
  PARKING = 'parking',
  OTHER = 'other',
}

const numeric = {
  to: (value: number) => value,
  from: (value: string | null) => (value === null ? 0 : Number(value)),
};

@Entity('handout_expenses')
export class HandoutExpense {
  @PrimaryGeneratedColumn('uuid')
  id: string;

  @ManyToOne(() => Handout, (handout) => handout.expenses, {
    onDelete: 'CASCADE',
  })
  @JoinColumn({ name: 'handoutId' })
  handout: Handout;

  @Index()
  @Column({ type: 'uuid' })
  handoutId: string;

  @Column({ type: 'varchar' })
  category: HandoutExpenseCategory;

  @Column({
    type: 'numeric',
    precision: 10,
    scale: 2,
    transformer: numeric,
  })
  amount: number;

  @Column({ type: 'text', nullable: true })
  comment: string | null;

  @ManyToOne(() => User, { onDelete: 'SET NULL', nullable: true })
  @JoinColumn({ name: 'createdById' })
  createdBy: User | null;

  @Column({ type: 'uuid', nullable: true })
  createdById: string | null;

  @CreateDateColumn()
  createdAt: Date;

  @UpdateDateColumn()
  updatedAt: Date;

  @DeleteDateColumn({ type: 'timestamptz', nullable: true })
  deletedAt: Date | null;

  @ManyToOne(() => User, { onDelete: 'SET NULL', nullable: true })
  @JoinColumn({ name: 'deletedById' })
  deletedBy: User | null;

  @Column({ type: 'uuid', nullable: true })
  deletedById: string | null;
}

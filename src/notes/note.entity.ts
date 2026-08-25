import {
  Column,
  CreateDateColumn,
  Entity,
  Index,
  JoinColumn,
  ManyToOne,
  PrimaryGeneratedColumn,
} from 'typeorm';

import { Customer } from '../customers/customer.entity';
import { User } from '../users/user.entity';

// Заметка-лента: одна строка = одна заметка. Append-only (не редактируем историю).
@Entity('notes')
export class Note {
  @PrimaryGeneratedColumn('uuid')
  id: string;

  @Column({ type: 'text' })
  body: string;

  // --- Автор (сотрудник, который написал) ---
  // onDelete SET NULL: удалили сотрудника — заметка (история) остаётся, автор обнуляется.
  @ManyToOne(() => User, { onDelete: 'SET NULL', nullable: true })
  @JoinColumn({ name: 'authorId' })
  author: User | null;

  // Явная FK-колонка рядом с relation — чтобы фильтровать без join и задавать при create.
  @Column({ type: 'uuid', nullable: true })
  authorId: string | null;

  // --- Владелец заметки (клиент) ---
  // onDelete CASCADE: удалили клиента — его заметки уходят вместе с ним.
  @ManyToOne(() => Customer, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'customerId' })
  customer: Customer;

  @Index()
  @Column({ type: 'uuid' })
  customerId: string;

  // Только дата создания — заметки не редактируются, значит updatedAt не нужен.
  @CreateDateColumn()
  createdAt: Date;
}

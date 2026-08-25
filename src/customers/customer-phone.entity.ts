import {
  Column,
  CreateDateColumn,
  Entity,
  Index,
  JoinColumn,
  ManyToOne,
  PrimaryGeneratedColumn,
} from 'typeorm';

import { Customer } from './customer.entity';

// Телефон клиента. У клиента их может быть несколько, ровно один — основной.
// Источник правды по номерам: глобальная уникальность phoneDigits живёт ЗДЕСЬ
// (один физический номер принадлежит одному клиенту). На customer.phone/phoneDigits
// держим зеркало основного номера — для быстрого показа/сортировки/снимков.
@Entity('customer_phones')
export class CustomerPhone {
  @PrimaryGeneratedColumn('uuid')
  id: string;

  // Удалили клиента — его номера уходят вместе с ним.
  @ManyToOne(() => Customer, (c) => c.phones, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'customerId' })
  customer: Customer;

  @Index()
  @Column({ type: 'uuid' })
  customerId: string;

  // Как ввёл оператор (для показа).
  @Column()
  phone: string;

  // Канон: последние 10 цифр (РФ, без кода страны 7/8). Глобально уникален.
  @Index()
  @Column({ type: 'varchar', length: 10, unique: true })
  phoneDigits: string;

  // Ровно один телефон клиента — основной. Инвариант поддерживает сервис.
  @Column({ type: 'boolean', default: false })
  isPrimary: boolean;

  @CreateDateColumn()
  createdAt: Date;
}

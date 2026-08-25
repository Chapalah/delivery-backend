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
import type { LedgerEntry } from '../ledger/ledger-entry.entity';
import { Order } from '../orders/order.entity';
import { CustomerPhone } from './customer-phone.entity';

// Клиент — отдельная от User сущность. Не логинится, без пароля и роли.
// Основной адрес хранится прямо на клиенте (город из справочника + свободный текст).
// Заказ при создании возьмёт этот адрес и снимет с него слепок.
@Entity('customers')
export class Customer {
  @PrimaryGeneratedColumn('uuid')
  id: string;

  // ФИО одной строкой
  @Column()
  fullName: string;

  // Зеркало ОСНОВНОГО номера (для показа/сортировки/снимков). Все номера клиента —
  // в связи phones; уникальность и матчинг идут по таблице customer_phones.
  @Column()
  phone: string;

  // Зеркало последних 10 цифр основного номера. Служебное, БЕЗ unique
  // (уникальность номеров теперь на customer_phones). nullable — ради старых строк.
  @Index()
  @Column({ type: 'varchar', length: 10, nullable: true })
  phoneDigits: string | null;

  // Все телефоны клиента (основной + дополнительные). cascade — создаём вместе с клиентом.
  @OneToMany(() => CustomerPhone, (p) => p.customer, { cascade: true })
  phones: CustomerPhone[];

  // --- Основной адрес клиента (опционально: клиента можно завести без адреса) ---
  @ManyToOne(() => City, { onDelete: 'SET NULL', nullable: true })
  @JoinColumn({ name: 'cityId' })
  city: City | null;

  @Index()
  @Column({ type: 'uuid', nullable: true })
  cityId: string | null;

  @Column({ type: 'text', nullable: true })
  address: string | null;

  // Обратная связь на заказы. Сами заказы обычно не грузим — нужна для счётчика.
  @OneToMany(() => Order, (order) => order.customer)
  orders: Order[];

  // Виртуальное поле: кол-во заказов. Заполняется loadRelationCountAndMap в сервисе,
  // это не колонка в БД. Приезжает в ответах вместе с клиентом.
  ordersCount?: number;

  // --- Лицевой счёт (виртуальные поля, не колонки; заполняет сервис из реестра) ---
  // Баланс: < 0 долг, > 0 кредит (переплата), 0 ровно.
  balance?: number;

  // Движения по счёту (выписка) — кладём в детальном ответе (карточка клиента).
  ledger?: LedgerEntry[];

  @CreateDateColumn()
  createdAt: Date;

  @UpdateDateColumn()
  updatedAt: Date;
}

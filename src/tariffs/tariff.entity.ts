import {
  Column,
  CreateDateColumn,
  Entity,
  PrimaryGeneratedColumn,
  UpdateDateColumn,
} from 'typeorm';

const numeric = {
  to: (value: number) => value,
  from: (value: string | null) => (value === null ? 0 : parseFloat(value)),
};

// Тариф — именованные ставки за кг и м³. Выбирается на позиции заказа.
// Минимум чека тут НЕ хранится — он один на систему (см. Settings).
@Entity('tariffs')
export class Tariff {
  @PrimaryGeneratedColumn('uuid')
  id: string;

  // default нужен только чтобы существующая строка получила имя при миграции.
  @Column({ type: 'varchar', default: 'Обычный' })
  name: string;

  // Ставка за кг веса
  @Column({ type: 'numeric', precision: 10, scale: 2, transformer: numeric })
  ratePerKg: number;

  // Ставка за кубический метр объёма.
  @Column({
    type: 'numeric',
    precision: 10,
    scale: 2,
    transformer: numeric,
    default: 6500,
  })
  ratePerM3: number;

  @CreateDateColumn()
  createdAt: Date;

  @UpdateDateColumn()
  updatedAt: Date;
}

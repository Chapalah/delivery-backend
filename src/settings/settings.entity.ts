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

// Глобальные настройки системы — единственная строка.
// Пока держит минимальный чек заказа (один на всю систему, не зависит от тарифов).
@Entity('settings')
export class Settings {
  @PrimaryGeneratedColumn('uuid')
  id: string;

  // Минимальный чек за заказ: freight = max(Σ вес×ставка, minCharge).
  @Column({
    type: 'numeric',
    precision: 10,
    scale: 2,
    transformer: numeric,
    default: 0,
  })
  minCharge: number;

  @CreateDateColumn()
  createdAt: Date;

  @UpdateDateColumn()
  updatedAt: Date;
}

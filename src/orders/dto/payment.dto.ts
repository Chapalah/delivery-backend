import { Transform } from 'class-transformer';
import {
  IsBoolean,
  IsEnum,
  IsNotEmpty,
  IsNumber,
  IsOptional,
  IsString,
  MaxLength,
  Min,
} from 'class-validator';

import { OverpaymentAction } from '../../ledger/ledger-entry.entity';
import { PaymentMethod } from '../order.entity';

// Записать оплату по заказу. Ноль означает полную задолженность и разрешён
// только вместе с markDelivered; payment-строка в этом случае не создаётся.
export class CreatePaymentDto {
  @IsNumber({ maxDecimalPlaces: 2 })
  @Min(0)
  amount: number;

  // Способ оплаты этой суммы (нал/безнал). Не обязателен.
  @IsOptional()
  @IsEnum(PaymentMethod)
  method?: PaymentMethod;

  // Флаг пользовательского действия водителя: вместе с записью оплаты
  // атомарно переводим заказ в delivered.
  @IsOptional()
  @IsBoolean()
  markDelivered?: boolean;

  @IsOptional()
  @IsEnum(OverpaymentAction)
  overpaymentAction?: OverpaymentAction;
}

export class CancelPaymentDto {
  @Transform(({ value }: { value: unknown }) =>
    typeof value === 'string' ? value.trim() : value,
  )
  @IsString()
  @IsNotEmpty()
  @MaxLength(1000)
  reason: string;
}

export class ReplacePaymentDto {
  @IsNumber({ maxDecimalPlaces: 2 })
  @Min(0.01)
  amount: number;

  @IsEnum(PaymentMethod)
  method: PaymentMethod;

  @IsOptional()
  @IsEnum(OverpaymentAction)
  overpaymentAction?: OverpaymentAction;

  @Transform(({ value }: { value: unknown }) =>
    typeof value === 'string' ? value.trim() : value,
  )
  @IsString()
  @IsNotEmpty()
  @MaxLength(1000)
  reason: string;
}

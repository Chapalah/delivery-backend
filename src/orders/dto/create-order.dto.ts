import { Type } from 'class-transformer';
import {
  ArrayNotEmpty,
  IsArray,
  IsEnum,
  IsNumber,
  IsOptional,
  IsString,
  IsUUID,
  MaxLength,
  Min,
  ValidateNested,
} from 'class-validator';

import { OrderStatus, PaymentMethod } from '../order.entity';
import { OrderPositionDto } from './order-position.dto';

export class CreateOrderDto {
  // Кто заказал. Клиент должен существовать (иначе 404).
  @IsUUID()
  customerId: string;

  // Город — опционально. Группировка по городу теперь живёт в выдаче, а не в заказе.
  @IsOptional()
  @IsUUID()
  cityId?: string;

  // Слепок адреса (свободный текст).
  @IsOptional()
  @IsString()
  @MaxLength(500)
  addressText?: string;

  // Позиции заказа — хотя бы одна. Вес считается по сумме позиций.
  @IsArray()
  @ArrayNotEmpty()
  @ValidateNested({ each: true })
  @Type(() => OrderPositionDto)
  positions: OrderPositionDto[];

  // --- Ручные деньги (опциональны, по умолчанию 0) ---
  @IsOptional()
  @IsNumber({ maxDecimalPlaces: 2 })
  @Min(0)
  deliveryCost?: number;

  @IsOptional()
  @IsNumber({ maxDecimalPlaces: 2 })
  @Min(0)
  loaderCost?: number;

  // Способ оплаты. cashless (безнал) добавит 10% к сумме. Можно задать позже через PATCH.
  @IsOptional()
  @IsEnum(PaymentMethod)
  paymentMethod?: PaymentMethod;

  @IsOptional()
  @IsEnum(OrderStatus)
  status?: OrderStatus;
}

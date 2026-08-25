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

// Всё опционально. customerId менять нельзя.
// Если передан positions — полностью ЗАМЕНЯЕТ позиции заказа (и пересчитывает деньги).
export class UpdateOrderDto {
  @IsOptional()
  @IsUUID()
  cityId?: string;

  @IsOptional()
  @IsString()
  @MaxLength(500)
  addressText?: string;

  @IsOptional()
  @IsArray()
  @ArrayNotEmpty()
  @ValidateNested({ each: true })
  @Type(() => OrderPositionDto)
  positions?: OrderPositionDto[];

  @IsOptional()
  @IsNumber({ maxDecimalPlaces: 2 })
  @Min(0)
  deliveryCost?: number;

  @IsOptional()
  @IsNumber({ maxDecimalPlaces: 2 })
  @Min(0)
  loaderCost?: number;

  // Способ оплаты (нал/безнал). Смена пересчитает надбавку и «к оплате».
  @IsOptional()
  @IsEnum(PaymentMethod)
  paymentMethod?: PaymentMethod;

  @IsOptional()
  @IsEnum(OrderStatus)
  status?: OrderStatus;
}

import { Type } from 'class-transformer';
import {
  ArrayMaxSize,
  ArrayNotEmpty,
  IsArray,
  IsNumber,
  IsOptional,
  IsString,
  IsUUID,
  MaxLength,
  Min,
  ValidateNested,
} from 'class-validator';

import { OrderPositionDto } from './order-position.dto';

// Одна строка батча = один заказ (с уже отрезолвленным клиентом и его позициями).
// Несколько одинаковых номеров склеиваются фронтом в один заказ с несколькими позициями.
export class BatchOrderDto {
  @IsUUID()
  customerId: string;

  // Город — опционально (в таблице склада города нет; группировка — в выдаче).
  @IsOptional()
  @IsUUID()
  cityId?: string;

  @IsOptional()
  @IsString()
  @MaxLength(500)
  addressText?: string;

  @IsArray()
  @ArrayNotEmpty()
  @ValidateNested({ each: true })
  @Type(() => OrderPositionDto)
  positions: OrderPositionDto[];

  @IsOptional()
  @IsNumber({ maxDecimalPlaces: 2 })
  @Min(0)
  deliveryCost?: number;

  @IsOptional()
  @IsNumber({ maxDecimalPlaces: 2 })
  @Min(0)
  loaderCost?: number;
}

export class BatchCreateOrdersDto {
  @IsArray()
  @ArrayNotEmpty()
  @ArrayMaxSize(200)
  @ValidateNested({ each: true })
  @Type(() => BatchOrderDto)
  orders: BatchOrderDto[];
}

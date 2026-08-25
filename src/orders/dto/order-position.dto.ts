import {
  IsInt,
  IsNotEmpty,
  IsNumber,
  IsOptional,
  IsString,
  IsUUID,
  Matches,
  MaxLength,
  Min,
} from 'class-validator';

// Одна позиция заказа (груз).
export class OrderPositionDto {
  @IsString()
  @IsNotEmpty()
  @MaxLength(300)
  name: string;

  // Дата приёмки груза на склад (обязательна, только день). Формат YYYY-MM-DD.
  @IsString()
  @Matches(/^\d{4}-\d{2}-\d{2}$/, {
    message: 'receivedAt: ожидается дата в формате YYYY-MM-DD',
  })
  receivedAt: string;

  @IsOptional()
  @IsNumber({ maxDecimalPlaces: 2 })
  @Min(0)
  weightKg?: number;

  @IsOptional()
  @IsNumber({ maxDecimalPlaces: 3 })
  @Min(0)
  volumeM3?: number;

  @IsOptional()
  @IsInt()
  @Min(0)
  placesCount?: number;

  // Тариф позиции. Не передан → берётся дефолтный (первый в списке тарифов).
  @IsOptional()
  @IsUUID()
  tariffId?: string;

  // Цена из импортированной таблицы. Если указана, расчёт по тарифу не применяется.
  @IsOptional()
  @IsNumber({ maxDecimalPlaces: 2 })
  @Min(0.01)
  freightCostOverride?: number;
}

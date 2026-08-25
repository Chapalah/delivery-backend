import { Transform } from 'class-transformer';
import {
  IsEnum,
  IsNumber,
  IsOptional,
  IsString,
  MaxLength,
  Min,
} from 'class-validator';

import { HandoutExpenseCategory } from '../handout-expense.entity';

export class CreateHandoutExpenseDto {
  @IsEnum(HandoutExpenseCategory)
  category: HandoutExpenseCategory;

  @IsNumber({ maxDecimalPlaces: 2 })
  @Min(0.01)
  amount: number;

  @IsOptional()
  @Transform(({ value }: { value: unknown }) =>
    typeof value === 'string' ? value.trim() || null : value,
  )
  @IsString()
  @MaxLength(1000)
  comment?: string | null;
}

export class UpdateHandoutExpenseDto {
  @IsOptional()
  @IsEnum(HandoutExpenseCategory)
  category?: HandoutExpenseCategory;

  @IsOptional()
  @IsNumber({ maxDecimalPlaces: 2 })
  @Min(0.01)
  amount?: number;

  @IsOptional()
  @Transform(({ value }: { value: unknown }) =>
    typeof value === 'string' ? value.trim() || null : value,
  )
  @IsString()
  @MaxLength(1000)
  comment?: string | null;
}

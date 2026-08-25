import { Transform } from 'class-transformer';
import {
  IsBoolean,
  IsEnum,
  IsOptional,
  IsString,
  IsUUID,
} from 'class-validator';
import { PaginationQueryDto } from '../../common/dto/pagination-query.dto';

// Query-параметр приходит строкой — приводим 'true'/'false' к boolean.
const toBool = ({ value }: { value: unknown }) => value === true || value === 'true';

// По какому полю сортировать список клиентов.
export enum CustomerSort {
  NAME = 'name', // по ФИО (по алфавиту)
  ORDERS = 'orders', // по количеству заказов
  CREATED = 'created', // по дате добавления
}

export enum SortDir {
  ASC = 'asc',
  DESC = 'desc',
}

// Параметры GET /customers: поиск + фильтр по городу + сортировка + пагинация.
export class ListCustomersDto extends PaginationQueryDto {
  @IsOptional()
  @IsString()
  search?: string;

  @IsOptional()
  @IsUUID()
  cityId?: string;

  // Только клиенты без города (город не проставлен).
  @IsOptional()
  @Transform(toBool)
  @IsBoolean()
  noCity?: boolean;

  // Только должники — у кого есть заказ со статусом debt.
  @IsOptional()
  @Transform(toBool)
  @IsBoolean()
  hasDebt?: boolean;

  @IsOptional()
  @IsEnum(CustomerSort)
  sort?: CustomerSort;

  @IsOptional()
  @IsEnum(SortDir)
  order?: SortDir;
}

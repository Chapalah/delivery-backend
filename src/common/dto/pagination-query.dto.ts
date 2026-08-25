import { Type } from 'class-transformer';
import { IsInt, IsOptional, Max, Min } from 'class-validator';

// Базовый DTO пагинации — другие list-DTO наследуются от него.
export class PaginationQueryDto {
  // @Type нужен: query-параметры приходят строками, приводим к числу.
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  page: number = 1;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(100) // потолок размера страницы — чтобы не выкачивали всю таблицу разом
  limit: number = 20;
}

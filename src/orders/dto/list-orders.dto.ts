import { IsEnum, IsOptional, IsUUID } from 'class-validator';

import { PaginationQueryDto } from '../../common/dto/pagination-query.dto';
import { OrderStatus } from '../order.entity';

// Параметры GET /orders: пагинация + фильтры для вида выдачи.
// Главный фильтр — cityId (выдача по конкретному городу), плюс статусы.
export class ListOrdersDto extends PaginationQueryDto {
  // Заказы конкретного клиента (для карточки клиента). meta.total = кол-во заказов.
  @IsOptional()
  @IsUUID()
  customerId?: string;

  @IsOptional()
  @IsUUID()
  cityId?: string;

  @IsOptional()
  @IsEnum(OrderStatus)
  status?: OrderStatus;
}

import { IsEnum, IsOptional, IsUUID } from 'class-validator';

import { PaginationQueryDto } from '../../common/dto/pagination-query.dto';
import { HandoutStatus } from '../handout.entity';

export class ListHandoutsDto extends PaginationQueryDto {
  @IsOptional()
  @IsUUID()
  cityId?: string;

  @IsOptional()
  @IsEnum(HandoutStatus)
  status?: HandoutStatus;
}

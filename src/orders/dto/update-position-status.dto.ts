import { IsEnum } from 'class-validator';

import { PositionStatus } from '../order-position.entity';

export class UpdatePositionStatusDto {
  @IsEnum(PositionStatus)
  status: PositionStatus;
}

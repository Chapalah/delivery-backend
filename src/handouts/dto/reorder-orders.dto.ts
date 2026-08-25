import { ArrayUnique, IsArray, IsUUID } from 'class-validator';

// Полный список заказов открытой выдачи в новом порядке.
export class ReorderOrdersDto {
  @IsArray()
  @ArrayUnique()
  @IsUUID('4', { each: true })
  orderIds: string[];
}

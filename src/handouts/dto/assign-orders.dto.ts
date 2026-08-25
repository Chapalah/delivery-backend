import { ArrayNotEmpty, ArrayUnique, IsArray, IsUUID } from 'class-validator';

// Путь 1: привязать к выдаче уже существующие заказы (выбранные из списка).
export class AssignOrdersDto {
  @IsArray()
  @ArrayNotEmpty()
  @ArrayUnique()
  @IsUUID('4', { each: true })
  orderIds: string[];
}

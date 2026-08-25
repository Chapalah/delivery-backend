import { IsNotEmpty, IsNumber, IsString, MaxLength } from 'class-validator';

// Ручная корректировка баланса клиента (менеджер).
// amount со знаком: + кредит/списание долга, − доначисление. 0 не имеет смысла.
export class CreateAdjustmentDto {
  @IsNumber({ maxDecimalPlaces: 2 })
  amount: number;

  @IsString()
  @IsNotEmpty()
  @MaxLength(500)
  comment: string;
}

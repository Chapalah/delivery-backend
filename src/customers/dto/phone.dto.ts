import { IsBoolean, IsNotEmpty, IsOptional, IsString } from 'class-validator';

// Добавление телефона клиенту.
export class AddPhoneDto {
  @IsString()
  @IsNotEmpty()
  phone: string;

  // Сразу сделать основным (перевесит текущий primary). По умолчанию — дополнительный.
  @IsOptional()
  @IsBoolean()
  isPrimary?: boolean;
}

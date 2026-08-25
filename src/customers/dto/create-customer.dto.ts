import {
  ArrayMaxSize,
  IsArray,
  IsNotEmpty,
  IsOptional,
  IsString,
  IsUUID,
  MaxLength,
} from 'class-validator';

export class CreateCustomerDto {
  @IsString()
  @IsNotEmpty()
  fullName: string;

  // Основной телефон клиента (станет primary).
  @IsString()
  @IsNotEmpty()
  phone: string;

  // Дополнительные телефоны (опционально). Дубли между собой отбрасываются.
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(20)
  @IsString({ each: true })
  extraPhones?: string[];

  // Основной адрес — опционально (можно завести клиента без адреса,
  // добавить позже). Если задаёшь адрес — логично передать и город.
  @IsOptional()
  @IsUUID()
  cityId?: string;

  @IsOptional()
  @IsString()
  @MaxLength(500)
  address?: string;
}

import {
  IsEmail,
  IsEnum,
  IsNotEmpty,
  IsOptional,
  IsString,
  MinLength,
} from 'class-validator';
import { UserRole } from '../user.entity';

export class CreateUserDto {
  @IsString()
  @IsNotEmpty()
  name: string;

  @IsEmail()
  email: string;

  @IsString()
  @MinLength(6)
  password: string;

  // Роль опциональна: если не передали — по умолчанию 'user' (ставится в сервисе).
  // Админ через POST /users может сразу завести пользователя с нужной ролью.
  @IsOptional()
  @IsEnum(UserRole)
  role?: UserRole;
}

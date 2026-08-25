import { Injectable, UnauthorizedException } from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import * as bcrypt from 'bcryptjs';

import { User, UserRole } from '../users/user.entity';
import { UsersService } from '../users/users.service';
import { LoginDto } from './dto/login.dto';
import { RegisterDto } from './dto/register.dto';

@Injectable()
export class AuthService {
  constructor(
    private readonly users: UsersService,
    private readonly jwt: JwtService,
  ) {}

  async register(dto: RegisterDto) {
    // Бутстрап: ПЕРВЫЙ зарегистрированный — админ (чтобы было кому управлять),
    // все последующие — обычные user. Так self-registration не раздаёт админку всем.
    // Дальше админов заводит админ через POST /users.
    const role =
      (await this.users.count()) === 0 ? UserRole.ADMIN : UserRole.USER;
    const user = await this.users.create({ ...dto, role });
    return this.sign(user);
  }

  async login(dto: LoginDto) {
    const user = await this.users.findByEmail(dto.email);
    // Одинаковая ошибка и на «нет юзера», и на «неверный пароль» —
    // чтобы не палить, какие email зарегистрированы.
    if (!user || !(await bcrypt.compare(dto.password, user.password))) {
      throw new UnauthorizedException('Неверный email или пароль');
    }
    return this.sign(user);
  }

  // Собираем JWT. В payload кладём id/email/role — этого хватает гвардам.
  private sign(user: User) {
    const payload = { sub: user.id, email: user.email, role: user.role };
    return {
      access_token: this.jwt.sign(payload),
      user, // password вырежет глобальный ClassSerializerInterceptor (@Exclude)
    };
  }
}

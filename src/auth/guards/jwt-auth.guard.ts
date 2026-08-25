import { Injectable } from '@nestjs/common';
import { AuthGuard } from '@nestjs/passport';

// Запускает JwtStrategy: проверяет токен и кладёт юзера в req.user.
// Нет/невалидный токен → 401 Unauthorized.
@Injectable()
export class JwtAuthGuard extends AuthGuard('jwt') {}

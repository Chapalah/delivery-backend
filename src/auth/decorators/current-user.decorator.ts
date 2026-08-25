import { createParamDecorator, ExecutionContext } from '@nestjs/common';
import { UserRole } from '../../users/user.entity';

// То, что JwtStrategy.validate() положил в req.user
export interface AuthUser {
  userId: string;
  email: string;
  role: UserRole;
}

// Достаёт текущего юзера из запроса: handler(@CurrentUser() user: AuthUser)
export const CurrentUser = createParamDecorator(
  (_data: unknown, ctx: ExecutionContext): AuthUser => {
    const request = ctx.switchToHttp().getRequest();
    return request.user;
  },
);

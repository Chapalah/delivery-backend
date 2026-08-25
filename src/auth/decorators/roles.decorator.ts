import { SetMetadata } from '@nestjs/common';
import { UserRole } from '../../users/user.entity';

export const ROLES_KEY = 'roles';

// Вешаем на роут/контроллер: @Roles(UserRole.ADMIN)
// RolesGuard потом читает эти метаданные и решает — пускать или нет.
export const Roles = (...roles: UserRole[]) => SetMetadata(ROLES_KEY, roles);

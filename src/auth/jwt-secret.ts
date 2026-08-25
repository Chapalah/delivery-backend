import { ConfigService } from '@nestjs/config';

// Публичный дефолт из примера — с ним прод запускать нельзя.
const WEAK_DEFAULT = 'dev_super_secret_change_me';

// Единая точка получения JWT-секрета. Падаем на старте, если секрета нет
// или он равен известному слабому дефолту — чтобы не крутиться на публичном ключе.
export function getJwtSecret(config: ConfigService): string {
  const secret = config.get<string>('JWT_SECRET');
  if (!secret || secret === WEAK_DEFAULT) {
    throw new Error(
      'JWT_SECRET не задан или равен слабому дефолту. Сгенерируй свой: ' +
        'node -e "console.log(require(\'crypto\').randomBytes(48).toString(\'hex\'))"',
    );
  }
  return secret;
}

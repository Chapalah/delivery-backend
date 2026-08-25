import { Module } from '@nestjs/common';
import { ConfigModule, ConfigService } from '@nestjs/config';
import { TypeOrmModule } from '@nestjs/typeorm';

import { AppController } from './app.controller';
import { AppService } from './app.service';
import { AuthModule } from './auth/auth.module';
import { CitiesModule } from './cities/cities.module';
import { CustomersModule } from './customers/customers.module';
import { HandoutsModule } from './handouts/handouts.module';
import { HealthModule } from './health/health.module';
import { NotesModule } from './notes/notes.module';
import { OrderNotesModule } from './order-notes/order-notes.module';
import { OrdersModule } from './orders/orders.module';
import { SettingsModule } from './settings/settings.module';
import { TariffsModule } from './tariffs/tariffs.module';
import { UsersModule } from './users/users.module';

@Module({
  imports: [
    // Глобальный конфиг: читает .env, доступен во всех модулях без повторного импорта
    ConfigModule.forRoot({ isGlobal: true }),

    // Подключение к Postgres. Параметры берём из env через ConfigService.
    TypeOrmModule.forRootAsync({
      inject: [ConfigService],
      useFactory: (config: ConfigService) => ({
        type: 'postgres',
        host: config.get<string>('POSTGRES_HOST', 'localhost'),
        port: Number(config.get('POSTGRES_PORT', 5432)),
        username: config.get<string>('POSTGRES_USER', 'delivery'),
        password: config.get<string>('POSTGRES_PASSWORD', 'delivery_secret'),
        database: config.get<string>('POSTGRES_DB', 'delivery'),
        // Сущности подхватываются автоматически из зарегистрированных модулей
        autoLoadEntities: true,
        migrations: [__dirname + '/database/migrations/*{.ts,.js}'],
        migrationsRun:
          config.get<string>('DB_MIGRATIONS_RUN', 'false') === 'true',
        // Автосоздание таблиц по сущностям — удобно для демо/дева.
        // В реальном проде выключить и перейти на миграции.
        synchronize: config.get<string>('DB_SYNCHRONIZE', 'true') === 'true',
        // Полный сброс схемы при старте — ТОЛЬКО для e2e-тестов (чистый прогон).
        // По умолчанию выключено; прод/дев его никогда не включают.
        dropSchema: config.get<string>('DB_DROP_SCHEMA', 'false') === 'true',
      }),
    }),

    HealthModule,
    UsersModule,
    CustomersModule,
    NotesModule,
    CitiesModule,
    TariffsModule,
    SettingsModule,
    OrdersModule,
    OrderNotesModule,
    HandoutsModule,
    AuthModule,
  ],
  controllers: [AppController],
  providers: [AppService],
})
export class AppModule {}

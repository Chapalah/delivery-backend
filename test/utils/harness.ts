import {
  ClassSerializerInterceptor,
  INestApplication,
  ValidationPipe,
} from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { Test } from '@nestjs/testing';
import request from 'supertest';

import { AppModule } from '../../src/app.module';

// Поднять тестовое приложение против БД delivery_test с ПОЛНЫМ сбросом схемы.
// Каждый спек-файл вызывает это в beforeAll -> стартует с чистого листа
// (seed-данные тарифа/минимума/городов создаются заново в onModuleInit).
export async function createTestApp(): Promise<INestApplication> {
  // Переключаем на тест-БД и просим TypeORM пересоздать схему. Ставим ДО compile(),
  // dotenv не перетирает уже заданные process.env.
  process.env.POSTGRES_DB = 'delivery_test';
  process.env.DB_SYNCHRONIZE = 'true';
  process.env.DB_DROP_SCHEMA = 'true';

  const moduleRef = await Test.createTestingModule({
    imports: [AppModule],
  }).compile();

  const app = moduleRef.createNestApplication();
  // Тот же конвейер, что в main.ts (иначе валидация/сериализация в тестах разойдутся с продом).
  app.useGlobalPipes(new ValidationPipe({ whitelist: true, transform: true }));
  app.useGlobalInterceptors(new ClassSerializerInterceptor(app.get(Reflector)));
  await app.init();
  return app;
}

// supertest-агент к приложению.
export const api = (app: INestApplication) => request(app.getHttpServer());

// Заголовок авторизации.
export const bearer = (token: string) => ({ Authorization: `Bearer ${token}` });

export interface AuthedUser {
  token: string;
  user: { id: string; email: string; name: string; role: string };
  email: string;
  password: string;
}

// Уникальные email/города в рамках файла (схема сбрасывается между файлами).
let userSeq = 0;
let citySeq = 0;

// Зарегистрировать + залогинить пользователя. ПЕРВЫЙ в чистой схеме получает роль admin.
export async function registerAndLogin(
  app: INestApplication,
  opts: { email?: string; password?: string; name?: string } = {},
): Promise<AuthedUser> {
  const email = opts.email ?? `user${++userSeq}@test.local`;
  const password = opts.password ?? 'password123';
  const name = opts.name ?? `User ${userSeq}`;
  await api(app).post('/auth/register').send({ email, password, name });
  const res = await api(app).post('/auth/login').send({ email, password });
  return { token: res.body.access_token, user: res.body.user, email, password };
}

// --- Фикстуры (через реальные эндпоинты) ---

export async function createCity(
  app: INestApplication,
  token: string,
  name?: string,
): Promise<{ id: string; name: string }> {
  const res = await api(app)
    .post('/cities')
    .set(bearer(token))
    .send({ name: name ?? `City ${++citySeq}` });
  return res.body;
}

export async function createCustomer(
  app: INestApplication,
  token: string,
  body: Record<string, unknown>,
): Promise<any> {
  const res = await api(app)
    .post('/customers')
    .set(bearer(token))
    .send(body);
  return res.body;
}

// Создать заказ. positions по умолчанию — одна позиция с датой приёмки.
export async function createOrder(
  app: INestApplication,
  token: string,
  body: Record<string, unknown>,
): Promise<any> {
  const res = await api(app)
    .post('/orders')
    .set(bearer(token))
    .send({
      positions: [{ name: 'Груз', weightKg: 1, receivedAt: '2026-07-01' }],
      ...body,
    });
  return res.body;
}

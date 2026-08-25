import { INestApplication } from '@nestjs/common';

import { api, bearer, createTestApp, registerAndLogin } from './utils/harness';

describe('Settings (e2e)', () => {
  let app: INestApplication;
  let adminToken: string;
  let userToken: string;

  beforeAll(async () => {
    app = await createTestApp();
    // Первый пользователь в чистой схеме => admin, второй => обычный сотрудник.
    adminToken = (await registerAndLogin(app)).token;
    userToken = (await registerAndLogin(app)).token;
  });

  afterAll(async () => {
    await app.close();
  });

  describe('GET /settings', () => {
    it('401 без токена', async () => {
      const res = await api(app).get('/settings');
      expect(res.status).toBe(401);
    });

    it('админ читает seed-настройки (minCharge 1000)', async () => {
      const res = await api(app).get('/settings').set(bearer(adminToken));
      expect(res.status).toBe(200);
      expect(res.body.minCharge).toBe(1000);
      expect(typeof res.body.id).toBe('string');
    });

    it('обычный сотрудник тоже может читать настройки', async () => {
      const res = await api(app).get('/settings').set(bearer(userToken));
      expect(res.status).toBe(200);
      expect(res.body.minCharge).toBe(1000);
    });
  });

  describe('PATCH /settings — авторизация', () => {
    it('401 без токена', async () => {
      const res = await api(app).patch('/settings').send({ minCharge: 500 });
      expect(res.status).toBe(401);
    });

    it('403 обычному сотруднику (только админ меняет)', async () => {
      const res = await api(app)
        .patch('/settings')
        .set(bearer(userToken))
        .send({ minCharge: 500 });
      expect(res.status).toBe(403);
    });

    it('изменение не применилось после 403 (всё ещё 1000)', async () => {
      const res = await api(app).get('/settings').set(bearer(adminToken));
      expect(res.body.minCharge).toBe(1000);
    });
  });

  describe('PATCH /settings — валидация (400)', () => {
    it('отрицательный minCharge отклоняется', async () => {
      const res = await api(app)
        .patch('/settings')
        .set(bearer(adminToken))
        .send({ minCharge: -1 });
      expect(res.status).toBe(400);
    });

    it('minCharge не число отклоняется', async () => {
      const res = await api(app)
        .patch('/settings')
        .set(bearer(adminToken))
        .send({ minCharge: 'not-a-number' });
      expect(res.status).toBe(400);
    });

    it('minCharge с более чем 2 знаками после запятой отклоняется', async () => {
      const res = await api(app)
        .patch('/settings')
        .set(bearer(adminToken))
        .send({ minCharge: 1000.123 });
      expect(res.status).toBe(400);
    });

    it('невалидные значения не изменили настройки (всё ещё 1000)', async () => {
      const res = await api(app).get('/settings').set(bearer(adminToken));
      expect(res.body.minCharge).toBe(1000);
    });
  });

  describe('PATCH /settings — успешное обновление', () => {
    it('админ обновляет minCharge и читает обратно', async () => {
      const patch = await api(app)
        .patch('/settings')
        .set(bearer(adminToken))
        .send({ minCharge: 1500 });
      expect(patch.status).toBe(200);
      expect(patch.body.minCharge).toBe(1500);

      const read = await api(app).get('/settings').set(bearer(adminToken));
      expect(read.status).toBe(200);
      expect(read.body.minCharge).toBe(1500);
    });

    it('принимает значение с 2 знаками после запятой', async () => {
      const res = await api(app)
        .patch('/settings')
        .set(bearer(adminToken))
        .send({ minCharge: 1234.56 });
      expect(res.status).toBe(200);
      expect(res.body.minCharge).toBe(1234.56);
    });

    it('принимает minCharge 0', async () => {
      const res = await api(app)
        .patch('/settings')
        .set(bearer(adminToken))
        .send({ minCharge: 0 });
      expect(res.status).toBe(200);
      expect(res.body.minCharge).toBe(0);
    });

    it('пустое тело валидно и возвращает текущие настройки без изменений', async () => {
      const res = await api(app)
        .patch('/settings')
        .set(bearer(adminToken))
        .send({});
      expect(res.status).toBe(200);
      // Последнее установленное значение сохраняется (0 из предыдущего теста).
      expect(res.body.minCharge).toBe(0);
    });
  });
});

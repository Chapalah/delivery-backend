import { INestApplication } from '@nestjs/common';

import { api, bearer, createTestApp, registerAndLogin } from './utils/harness';

// Тарифы: читать может любой сотрудник, менять — только админ.
// Схема сбрасывается на файл, состояние живёт между it() в этом файле,
// поэтому дефолтный тариф «Обычный» намеренно НЕ трогаем/не удаляем.
describe('Tariffs (e2e)', () => {
  let app: INestApplication;
  let adminToken: string;
  let userToken: string;
  let defaultTariffId: string;

  beforeAll(async () => {
    app = await createTestApp();
    // Первый зарегистрированный в чистой схеме — admin, второй — обычный user.
    adminToken = (
      await registerAndLogin(app, { email: 'admin-tariff@test.local' })
    ).token;
    userToken = (
      await registerAndLogin(app, { email: 'user-tariff@test.local' })
    ).token;

    const res = await api(app).get('/tariffs').set(bearer(adminToken));
    defaultTariffId = res.body[0].id;
  });

  afterAll(async () => {
    await app.close();
  });

  describe('auth', () => {
    it('GET /tariffs -> 401 without token', async () => {
      const res = await api(app).get('/tariffs');
      expect(res.status).toBe(401);
    });

    it('POST /tariffs -> 401 without token', async () => {
      const res = await api(app)
        .post('/tariffs')
        .send({ name: 'X', ratePerKg: 10 });
      expect(res.status).toBe(401);
    });
  });

  describe('GET /tariffs', () => {
    it('returns array with default tariff first (Обычный, 42)', async () => {
      const res = await api(app).get('/tariffs').set(bearer(userToken));
      expect(res.status).toBe(200);
      expect(Array.isArray(res.body)).toBe(true);
      expect(res.body.length).toBeGreaterThanOrEqual(1);
      expect(res.body[0].name).toBe('Обычный');
      expect(res.body[0].ratePerKg).toBe(42);
      expect(res.body[0].ratePerM3).toBe(6500);
    });

    it('GET /tariffs/:id returns the tariff by id (rate is a number)', async () => {
      const res = await api(app)
        .get(`/tariffs/${defaultTariffId}`)
        .set(bearer(userToken));
      expect(res.status).toBe(200);
      expect(res.body.id).toBe(defaultTariffId);
      expect(res.body.name).toBe('Обычный');
      expect(res.body.ratePerKg).toBe(42);
      expect(res.body.ratePerM3).toBe(6500);
    });

    it('GET /tariffs/:id -> 400 for a non-uuid id', async () => {
      const res = await api(app)
        .get('/tariffs/not-a-uuid')
        .set(bearer(userToken));
      expect(res.status).toBe(400);
    });

    it('GET /tariffs/:id -> 404 for an unknown uuid', async () => {
      const res = await api(app)
        .get('/tariffs/00000000-0000-0000-0000-000000000000')
        .set(bearer(userToken));
      expect(res.status).toBe(404);
    });
  });

  describe('POST /tariffs (admin only)', () => {
    it('admin creates a tariff -> 201, and it is appended after the default (order stable)', async () => {
      const res = await api(app)
        .post('/tariffs')
        .set(bearer(adminToken))
        .send({ name: 'Экспресс', ratePerKg: 88.5 });
      expect(res.status).toBe(201);
      expect(res.body.id).toBeDefined();
      expect(res.body.name).toBe('Экспресс');
      expect(res.body.ratePerKg).toBe(88.5);
      expect(res.body.ratePerM3).toBe(6500);

      const list = await api(app).get('/tariffs').set(bearer(adminToken));
      expect(list.body[0].name).toBe('Обычный'); // дефолт остаётся первым
      const names = list.body.map((t: { name: string }) => t.name);
      expect(names).toContain('Экспресс');
    });

    it('user cannot create -> 403', async () => {
      const res = await api(app)
        .post('/tariffs')
        .set(bearer(userToken))
        .send({ name: 'Запрещённый', ratePerKg: 10 });
      expect(res.status).toBe(403);
    });

    it('400 when name is missing', async () => {
      const res = await api(app)
        .post('/tariffs')
        .set(bearer(adminToken))
        .send({ ratePerKg: 10 });
      expect(res.status).toBe(400);
    });

    it('400 when name is empty', async () => {
      const res = await api(app)
        .post('/tariffs')
        .set(bearer(adminToken))
        .send({ name: '', ratePerKg: 10 });
      expect(res.status).toBe(400);
    });

    it('400 when name exceeds 100 chars', async () => {
      const res = await api(app)
        .post('/tariffs')
        .set(bearer(adminToken))
        .send({ name: 'x'.repeat(101), ratePerKg: 10 });
      expect(res.status).toBe(400);
    });

    it('400 when ratePerKg is missing', async () => {
      const res = await api(app)
        .post('/tariffs')
        .set(bearer(adminToken))
        .send({ name: 'Без ставки' });
      expect(res.status).toBe(400);
    });

    it('400 when ratePerKg is negative', async () => {
      const res = await api(app)
        .post('/tariffs')
        .set(bearer(adminToken))
        .send({ name: 'Минусовой', ratePerKg: -1 });
      expect(res.status).toBe(400);
    });

    it('400 when ratePerKg has more than 2 decimal places', async () => {
      const res = await api(app)
        .post('/tariffs')
        .set(bearer(adminToken))
        .send({ name: 'Дробный', ratePerKg: 10.123 });
      expect(res.status).toBe(400);
    });

    it('400 when ratePerKg is not a number', async () => {
      const res = await api(app)
        .post('/tariffs')
        .set(bearer(adminToken))
        .send({ name: 'Строковый', ratePerKg: 'abc' });
      expect(res.status).toBe(400);
    });
  });

  describe('PATCH /tariffs/:id (admin only)', () => {
    let editableId: string;

    beforeAll(async () => {
      const res = await api(app)
        .post('/tariffs')
        .set(bearer(adminToken))
        .send({ name: 'Редактируемый', ratePerKg: 50, ratePerM3: 7000 });
      editableId = res.body.id;
    });

    it('admin updates name and ratePerKg -> 200 with new values', async () => {
      const res = await api(app)
        .patch(`/tariffs/${editableId}`)
        .set(bearer(adminToken))
        .send({ name: 'Обновлённый', ratePerKg: 77.25, ratePerM3: 7200 });
      expect(res.status).toBe(200);
      expect(res.body.id).toBe(editableId);
      expect(res.body.name).toBe('Обновлённый');
      expect(res.body.ratePerKg).toBe(77.25);
      expect(res.body.ratePerM3).toBe(7200);
    });

    it('user cannot update -> 403', async () => {
      const res = await api(app)
        .patch(`/tariffs/${editableId}`)
        .set(bearer(userToken))
        .send({ ratePerKg: 5 });
      expect(res.status).toBe(403);
    });

    it('400 for invalid ratePerKg (negative)', async () => {
      const res = await api(app)
        .patch(`/tariffs/${editableId}`)
        .set(bearer(adminToken))
        .send({ ratePerKg: -10 });
      expect(res.status).toBe(400);
    });

    it('404 when updating an unknown uuid', async () => {
      const res = await api(app)
        .patch('/tariffs/00000000-0000-0000-0000-000000000000')
        .set(bearer(adminToken))
        .send({ ratePerKg: 5 });
      expect(res.status).toBe(404);
    });
  });

  describe('DELETE /tariffs/:id (admin only)', () => {
    it('user cannot delete -> 403', async () => {
      const created = await api(app)
        .post('/tariffs')
        .set(bearer(adminToken))
        .send({ name: 'Для отказа', ratePerKg: 12 });
      const res = await api(app)
        .delete(`/tariffs/${created.body.id}`)
        .set(bearer(userToken));
      expect(res.status).toBe(403);
    });

    it('admin deletes a tariff -> 204, and it is gone afterwards', async () => {
      const created = await api(app)
        .post('/tariffs')
        .set(bearer(adminToken))
        .send({ name: 'На удаление', ratePerKg: 15 });
      const del = await api(app)
        .delete(`/tariffs/${created.body.id}`)
        .set(bearer(adminToken));
      expect(del.status).toBe(204);

      const after = await api(app)
        .get(`/tariffs/${created.body.id}`)
        .set(bearer(adminToken));
      expect(after.status).toBe(404);
    });

    it('404 when deleting an unknown uuid', async () => {
      const res = await api(app)
        .delete('/tariffs/00000000-0000-0000-0000-000000000000')
        .set(bearer(adminToken));
      expect(res.status).toBe(404);
    });

    it('default tariff (Обычный) still exists and stays first after all mutations', async () => {
      const res = await api(app).get('/tariffs').set(bearer(adminToken));
      expect(res.status).toBe(200);
      expect(res.body[0].name).toBe('Обычный');
      expect(res.body[0].ratePerKg).toBe(42);
    });
  });
});

import { INestApplication } from '@nestjs/common';

import {
  api,
  bearer,
  createTestApp,
  registerAndLogin,
  AuthedUser,
} from './utils/harness';

// Валидный, но заведомо отсутствующий UUID — для проверок 404.
const MISSING_UUID = '00000000-0000-4000-8000-000000000000';

describe('Cities (e2e)', () => {
  let app: INestApplication;
  let admin: AuthedUser; // первый зарегистрированный => роль admin
  let staff: AuthedUser; // последующий => роль user (не админ)

  beforeAll(async () => {
    app = await createTestApp();
    admin = await registerAndLogin(app); // admin
    staff = await registerAndLogin(app); // обычный сотрудник
  });

  afterAll(async () => {
    await app.close();
  });

  describe('GET /cities', () => {
    it('401 без токена', async () => {
      const res = await api(app).get('/cities');
      expect(res.status).toBe(401);
    });

    it('возвращает засеянный справочник (Адлер, Сочи), отсортированный по имени', async () => {
      const res = await api(app).get('/cities').set(bearer(staff.token));
      expect(res.status).toBe(200);
      expect(Array.isArray(res.body)).toBe(true);
      const names = res.body.map((c: any) => c.name);
      expect(names).toEqual(expect.arrayContaining(['Адлер', 'Сочи']));
      // find() отдаёт order: name ASC — Адлер раньше Сочи.
      expect(names.indexOf('Адлер')).toBeLessThan(names.indexOf('Сочи'));
      const adler = res.body.find((c: any) => c.name === 'Адлер');
      expect(adler).toMatchObject({ name: 'Адлер', isActive: true });
      expect(typeof adler.id).toBe('string');
    });
  });

  describe('GET /cities/:id', () => {
    it('возвращает один город по id', async () => {
      const list = await api(app).get('/cities').set(bearer(staff.token));
      const seeded = list.body[0];
      const res = await api(app)
        .get(`/cities/${seeded.id}`)
        .set(bearer(staff.token));
      expect(res.status).toBe(200);
      expect(res.body).toMatchObject({ id: seeded.id, name: seeded.name });
    });

    it('401 без токена', async () => {
      const res = await api(app).get(`/cities/${MISSING_UUID}`);
      expect(res.status).toBe(401);
    });

    it('404 для несуществующего (валидного) UUID', async () => {
      const res = await api(app)
        .get(`/cities/${MISSING_UUID}`)
        .set(bearer(staff.token));
      expect(res.status).toBe(404);
    });

    it('400 для невалидного UUID (ParseUUIDPipe)', async () => {
      const res = await api(app)
        .get('/cities/not-a-uuid')
        .set(bearer(staff.token));
      expect(res.status).toBe(400);
    });
  });

  describe('POST /cities', () => {
    it('админ создаёт город (201) с isActive:true по умолчанию', async () => {
      const res = await api(app)
        .post('/cities')
        .set(bearer(admin.token))
        .send({ name: 'Краснодар' });
      expect(res.status).toBe(201);
      expect(res.body).toMatchObject({ name: 'Краснодар', isActive: true });
      expect(typeof res.body.id).toBe('string');
    });

    it('409 при дублирующемся имени', async () => {
      await api(app)
        .post('/cities')
        .set(bearer(admin.token))
        .send({ name: 'Анапа' });
      const res = await api(app)
        .post('/cities')
        .set(bearer(admin.token))
        .send({ name: 'Анапа' });
      expect(res.status).toBe(409);
    });

    it('409 при дубле засеянного города (Сочи)', async () => {
      const res = await api(app)
        .post('/cities')
        .set(bearer(admin.token))
        .send({ name: 'Сочи' });
      expect(res.status).toBe(409);
    });

    it('400 при пустом name', async () => {
      const res = await api(app)
        .post('/cities')
        .set(bearer(admin.token))
        .send({ name: '' });
      expect(res.status).toBe(400);
    });

    it('400 при отсутствии name', async () => {
      const res = await api(app)
        .post('/cities')
        .set(bearer(admin.token))
        .send({});
      expect(res.status).toBe(400);
    });

    it('400 при name не-строке', async () => {
      const res = await api(app)
        .post('/cities')
        .set(bearer(admin.token))
        .send({ name: 123 });
      expect(res.status).toBe(400);
    });

    it('403 для обычного сотрудника', async () => {
      const res = await api(app)
        .post('/cities')
        .set(bearer(staff.token))
        .send({ name: 'Геленджик' });
      expect(res.status).toBe(403);
    });

    it('401 без токена', async () => {
      const res = await api(app).post('/cities').send({ name: 'Туапse' });
      expect(res.status).toBe(401);
    });
  });

  describe('PATCH /cities/:id', () => {
    let cityId: string;

    beforeEach(async () => {
      const res = await api(app)
        .post('/cities')
        .set(bearer(admin.token))
        .send({ name: `Патч-${Date.now()}-${Math.random()}` });
      cityId = res.body.id;
    });

    it('админ переименовывает город (200)', async () => {
      const newName = `Переименован-${Date.now()}-${Math.random()}`;
      const res = await api(app)
        .patch(`/cities/${cityId}`)
        .set(bearer(admin.token))
        .send({ name: newName });
      expect(res.status).toBe(200);
      expect(res.body).toMatchObject({ id: cityId, name: newName });
    });

    it('админ переключает isActive (200)', async () => {
      const res = await api(app)
        .patch(`/cities/${cityId}`)
        .set(bearer(admin.token))
        .send({ isActive: false });
      expect(res.status).toBe(200);
      expect(res.body).toMatchObject({ id: cityId, isActive: false });
    });

    it('409 при переименовании в уже существующее имя', async () => {
      const other = await api(app)
        .post('/cities')
        .set(bearer(admin.token))
        .send({ name: `Занятое-${Date.now()}-${Math.random()}` });
      const res = await api(app)
        .patch(`/cities/${cityId}`)
        .set(bearer(admin.token))
        .send({ name: other.body.name });
      expect(res.status).toBe(409);
    });

    it('400 при isActive не-булевом значении', async () => {
      const res = await api(app)
        .patch(`/cities/${cityId}`)
        .set(bearer(admin.token))
        .send({ isActive: 'nope' });
      expect(res.status).toBe(400);
    });

    it('400 при пустом name', async () => {
      const res = await api(app)
        .patch(`/cities/${cityId}`)
        .set(bearer(admin.token))
        .send({ name: '' });
      expect(res.status).toBe(400);
    });

    it('404 для несуществующего UUID', async () => {
      const res = await api(app)
        .patch(`/cities/${MISSING_UUID}`)
        .set(bearer(admin.token))
        .send({ name: `Ничей-${Date.now()}` });
      expect(res.status).toBe(404);
    });

    it('400 для невалидного UUID', async () => {
      const res = await api(app)
        .patch('/cities/not-a-uuid')
        .set(bearer(admin.token))
        .send({ name: 'X' });
      expect(res.status).toBe(400);
    });

    it('403 для обычного сотрудника', async () => {
      const res = await api(app)
        .patch(`/cities/${cityId}`)
        .set(bearer(staff.token))
        .send({ name: 'Что угодно' });
      expect(res.status).toBe(403);
    });

    it('401 без токена', async () => {
      const res = await api(app)
        .patch(`/cities/${cityId}`)
        .send({ name: 'Что угодно' });
      expect(res.status).toBe(401);
    });
  });

  describe('DELETE /cities/:id', () => {
    let cityId: string;

    beforeEach(async () => {
      const res = await api(app)
        .post('/cities')
        .set(bearer(admin.token))
        .send({ name: `Удаляемый-${Date.now()}-${Math.random()}` });
      cityId = res.body.id;
    });

    it('админ удаляет город (204) — после чего GET по id даёт 404', async () => {
      const res = await api(app)
        .delete(`/cities/${cityId}`)
        .set(bearer(admin.token));
      expect(res.status).toBe(204);
      const after = await api(app)
        .get(`/cities/${cityId}`)
        .set(bearer(admin.token));
      expect(after.status).toBe(404);
    });

    it('404 для несуществующего UUID', async () => {
      const res = await api(app)
        .delete(`/cities/${MISSING_UUID}`)
        .set(bearer(admin.token));
      expect(res.status).toBe(404);
    });

    it('400 для невалидного UUID', async () => {
      const res = await api(app)
        .delete('/cities/not-a-uuid')
        .set(bearer(admin.token));
      expect(res.status).toBe(400);
    });

    it('403 для обычного сотрудника (город остаётся)', async () => {
      const res = await api(app)
        .delete(`/cities/${cityId}`)
        .set(bearer(staff.token));
      expect(res.status).toBe(403);
      const still = await api(app)
        .get(`/cities/${cityId}`)
        .set(bearer(admin.token));
      expect(still.status).toBe(200);
    });

    it('401 без токена', async () => {
      const res = await api(app).delete(`/cities/${cityId}`);
      expect(res.status).toBe(401);
    });
  });
});

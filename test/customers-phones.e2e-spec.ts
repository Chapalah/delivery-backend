import { INestApplication } from '@nestjs/common';

import {
  api,
  bearer,
  createCustomer,
  createTestApp,
  registerAndLogin,
} from './utils/harness';

// Канон номера: последние 10 цифр (как в сервисе).
const canon = (raw: string) => raw.replace(/\D/g, '').slice(-10);

// Генератор глобально-уникальных валидных номеров в рамках файла
// ('+7 900 555 10XX' -> canon '90055510XX').
let phoneSeq = 0;
const uniquePhone = () =>
  `+7 900 555 ${String(1000 + ++phoneSeq).padStart(4, '0')}`;

// Валидный, но заведомо несуществующий UUID (для 404).
const MISSING_UUID = '00000000-0000-4000-8000-000000000000';

const primaryOf = (cust: any) => cust.phones.find((p: any) => p.isPrimary);
const phoneByRaw = (cust: any, raw: string) =>
  cust.phones.find((p: any) => p.phoneDigits === canon(raw));

describe('customers phones (e2e)', () => {
  let app: INestApplication;
  let token: string; // admin (первый в чистой схеме)

  beforeAll(async () => {
    app = await createTestApp();
    ({ token } = await registerAndLogin(app, {
      email: 'admin-phones@test.local',
    }));
  });

  afterAll(async () => {
    await app.close();
  });

  // --- Создание с несколькими номерами ---

  it('creates a customer with extraPhones: first is primary, GET returns phones[] with exactly one isPrimary', async () => {
    const p1 = uniquePhone();
    const p2 = uniquePhone();
    const p3 = uniquePhone();

    const res = await api(app)
      .post('/customers')
      .set(bearer(token))
      .send({ fullName: 'Мультифон Иванов', phone: p1, extraPhones: [p2, p3] });

    expect(res.status).toBe(201);
    expect(res.body.phones).toHaveLength(3);
    expect(res.body.phones.filter((p: any) => p.isPrimary)).toHaveLength(1);
    // Первый номер стал основным + зеркало на клиенте.
    expect(primaryOf(res.body).phoneDigits).toBe(canon(p1));
    expect(res.body.phoneDigits).toBe(canon(p1));
    // Основной идёт первым (order: isPrimary DESC, createdAt ASC).
    expect(res.body.phones[0].isPrimary).toBe(true);

    const got = await api(app)
      .get(`/customers/${res.body.id}`)
      .set(bearer(token));
    expect(got.status).toBe(200);
    expect(got.body.phones).toHaveLength(3);
    expect(got.body.phones.filter((p: any) => p.isPrimary)).toHaveLength(1);
    const digits = got.body.phones.map((p: any) => p.phoneDigits).sort();
    expect(digits).toEqual([canon(p1), canon(p2), canon(p3)].sort());
  });

  it('deduplicates identical numbers inside the create payload', async () => {
    const p1 = uniquePhone();
    const p2 = uniquePhone();

    const cust = await createCustomer(app, token, {
      fullName: 'Дубли Петров',
      phone: p1,
      extraPhones: [p1, p2, p2],
    });

    expect(cust.phones).toHaveLength(2);
    expect(cust.phones.map((p: any) => p.phoneDigits).sort()).toEqual(
      [canon(p1), canon(p2)].sort(),
    );
  });

  it('rejects create when a number already belongs to another customer -> 409', async () => {
    const taken = uniquePhone();
    await createCustomer(app, token, { fullName: 'Занял Номер', phone: taken });

    const res = await api(app)
      .post('/customers')
      .set(bearer(token))
      .send({ fullName: 'Конфликт', phone: taken });

    expect(res.status).toBe(409);
  });

  it('rejects create with an invalid (too short) extra phone -> 400', async () => {
    const res = await api(app)
      .post('/customers')
      .set(bearer(token))
      .send({ fullName: 'Плохой Номер', phone: uniquePhone(), extraPhones: ['123'] });

    expect(res.status).toBe(400);
  });

  // --- POST /customers/:id/phones ---

  it('adds a secondary phone: primary unchanged, mirror unchanged', async () => {
    const p1 = uniquePhone();
    const p2 = uniquePhone();
    const cust = await createCustomer(app, token, { fullName: 'Вторичный', phone: p1 });

    const res = await api(app)
      .post(`/customers/${cust.id}/phones`)
      .set(bearer(token))
      .send({ phone: p2 });

    expect(res.status).toBe(201);
    expect(res.body.phones).toHaveLength(2);
    expect(res.body.phones.filter((p: any) => p.isPrimary)).toHaveLength(1);
    // Добавленный номер — НЕ основной, основной остался прежним.
    expect(primaryOf(res.body).phoneDigits).toBe(canon(p1));
    expect(phoneByRaw(res.body, p2).isPrimary).toBe(false);
    expect(res.body.phoneDigits).toBe(canon(p1));
  });

  it('adds a phone with isPrimary:true -> promotes it and demotes the old primary, syncs mirror', async () => {
    const p1 = uniquePhone();
    const p2 = uniquePhone();
    const cust = await createCustomer(app, token, { fullName: 'Промоушен', phone: p1 });

    const res = await api(app)
      .post(`/customers/${cust.id}/phones`)
      .set(bearer(token))
      .send({ phone: p2, isPrimary: true });

    expect(res.status).toBe(201);
    expect(res.body.phones).toHaveLength(2);
    expect(res.body.phones.filter((p: any) => p.isPrimary)).toHaveLength(1);
    expect(primaryOf(res.body).phoneDigits).toBe(canon(p2));
    expect(phoneByRaw(res.body, p1).isPrimary).toBe(false);
    // Зеркало основного номера на клиенте синхронизировано.
    expect(res.body.phoneDigits).toBe(canon(p2));
    expect(res.body.phone).toBe(p2);
  });

  it('rejects adding a number the customer already has (own duplicate) -> 409', async () => {
    const p1 = uniquePhone();
    const cust = await createCustomer(app, token, { fullName: 'Свой дубль', phone: p1 });

    const res = await api(app)
      .post(`/customers/${cust.id}/phones`)
      .set(bearer(token))
      .send({ phone: p1 });

    expect(res.status).toBe(409);
  });

  it('rejects adding a number owned by another customer -> 409', async () => {
    const shared = uniquePhone();
    await createCustomer(app, token, { fullName: 'Владелец', phone: shared });
    const other = await createCustomer(app, token, {
      fullName: 'Захватчик',
      phone: uniquePhone(),
    });

    const res = await api(app)
      .post(`/customers/${other.id}/phones`)
      .set(bearer(token))
      .send({ phone: shared });

    expect(res.status).toBe(409);
  });

  it('rejects add phone with missing phone field -> 400', async () => {
    const cust = await createCustomer(app, token, {
      fullName: 'Без поля',
      phone: uniquePhone(),
    });

    const res = await api(app)
      .post(`/customers/${cust.id}/phones`)
      .set(bearer(token))
      .send({});

    expect(res.status).toBe(400);
  });

  it('rejects add phone with a too-short number -> 400', async () => {
    const cust = await createCustomer(app, token, {
      fullName: 'Короткий',
      phone: uniquePhone(),
    });

    const res = await api(app)
      .post(`/customers/${cust.id}/phones`)
      .set(bearer(token))
      .send({ phone: '12345' });

    expect(res.status).toBe(400);
  });

  it('returns 404 when adding a phone to a non-existent customer', async () => {
    const res = await api(app)
      .post(`/customers/${MISSING_UUID}/phones`)
      .set(bearer(token))
      .send({ phone: uniquePhone() });

    expect(res.status).toBe(404);
  });

  // --- PATCH /customers/:id/phones/:phoneId/primary ---

  it('PATCH .../primary promotes a secondary phone and syncs the mirror', async () => {
    const p1 = uniquePhone();
    const p2 = uniquePhone();
    const cust = await createCustomer(app, token, {
      fullName: 'Смена основного',
      phone: p1,
      extraPhones: [p2],
    });
    const secondary = phoneByRaw(cust, p2);
    expect(secondary.isPrimary).toBe(false);

    const res = await api(app)
      .patch(`/customers/${cust.id}/phones/${secondary.id}/primary`)
      .set(bearer(token));

    expect(res.status).toBe(200);
    expect(res.body.phones.filter((p: any) => p.isPrimary)).toHaveLength(1);
    expect(primaryOf(res.body).id).toBe(secondary.id);
    expect(phoneByRaw(res.body, p1).isPrimary).toBe(false);
    expect(res.body.phoneDigits).toBe(canon(p2));
    expect(res.body.phone).toBe(p2);
  });

  it('returns 404 for PATCH primary with an unknown phoneId', async () => {
    const cust = await createCustomer(app, token, {
      fullName: 'Нет телефона',
      phone: uniquePhone(),
    });

    const res = await api(app)
      .patch(`/customers/${cust.id}/phones/${MISSING_UUID}/primary`)
      .set(bearer(token));

    expect(res.status).toBe(404);
  });

  // --- DELETE /customers/:id/phones/:phoneId ---

  it('deletes a secondary phone', async () => {
    const p1 = uniquePhone();
    const p2 = uniquePhone();
    const cust = await createCustomer(app, token, {
      fullName: 'Удаление вторички',
      phone: p1,
      extraPhones: [p2],
    });
    const secondary = phoneByRaw(cust, p2);

    const res = await api(app)
      .delete(`/customers/${cust.id}/phones/${secondary.id}`)
      .set(bearer(token));

    expect(res.status).toBe(200);
    expect(res.body.phones).toHaveLength(1);
    expect(res.body.phones[0].phoneDigits).toBe(canon(p1));
    expect(res.body.phones[0].isPrimary).toBe(true);
  });

  it('deleting the primary phone promotes another and syncs the mirror', async () => {
    const p1 = uniquePhone();
    const p2 = uniquePhone();
    const cust = await createCustomer(app, token, {
      fullName: 'Удаление основного',
      phone: p1,
      extraPhones: [p2],
    });
    const primary = phoneByRaw(cust, p1);
    expect(primary.isPrimary).toBe(true);

    const res = await api(app)
      .delete(`/customers/${cust.id}/phones/${primary.id}`)
      .set(bearer(token));

    expect(res.status).toBe(200);
    expect(res.body.phones).toHaveLength(1);
    expect(res.body.phones[0].phoneDigits).toBe(canon(p2));
    expect(res.body.phones[0].isPrimary).toBe(true);
    // Зеркало основного номера переключилось на оставшийся.
    expect(res.body.phoneDigits).toBe(canon(p2));
  });

  it('rejects deleting the only phone of a customer -> 400', async () => {
    const cust = await createCustomer(app, token, {
      fullName: 'Единственный',
      phone: uniquePhone(),
    });
    const only = cust.phones[0];

    const res = await api(app)
      .delete(`/customers/${cust.id}/phones/${only.id}`)
      .set(bearer(token));

    expect(res.status).toBe(400);
  });

  it('returns 404 for DELETE with an unknown phoneId', async () => {
    const cust = await createCustomer(app, token, {
      fullName: 'Нет такого телефона',
      phone: uniquePhone(),
    });

    const res = await api(app)
      .delete(`/customers/${cust.id}/phones/${MISSING_UUID}`)
      .set(bearer(token));

    expect(res.status).toBe(404);
  });

  // --- Поиск и матчинг по ЛЮБОМУ номеру ---

  it('search finds a customer by ANY of its numbers (secondary too)', async () => {
    const p1 = uniquePhone();
    const p2 = uniquePhone();
    const cust = await createCustomer(app, token, {
      fullName: 'Поиск По Вторичке',
      phone: p1,
      extraPhones: [p2],
    });

    const res = await api(app)
      .get('/customers')
      .query({ search: canon(p2) })
      .set(bearer(token));

    expect(res.status).toBe(200);
    // Номера глобально уникальны -> ровно один клиент.
    expect(res.body.meta.total).toBe(1);
    expect(res.body.data[0].id).toBe(cust.id);
  });

  it('POST /customers/match matches by ANY of the customer numbers (secondary)', async () => {
    const p1 = uniquePhone();
    const p2 = uniquePhone();
    const cust = await createCustomer(app, token, {
      fullName: 'Матч По Вторичке',
      phone: p1,
      extraPhones: [p2],
    });

    const res = await api(app)
      .post('/customers/match')
      .set(bearer(token))
      .send({ rows: [{ name: 'Матч По Вторичке', phone: p2 }] });

    expect(res.status).toBe(201);
    expect(res.body[0].status).toBe('matched');
    expect(res.body[0].customer.id).toBe(cust.id);
    // Совпали по вторичному номеру, но основной у клиента остался p1.
    expect(res.body[0].customer.phoneDigits).toBe(canon(p1));
  });

  // --- Авторизация ---

  it('requires a token to manage phones -> 401', async () => {
    const cust = await createCustomer(app, token, {
      fullName: 'Аноним',
      phone: uniquePhone(),
    });

    const res = await api(app)
      .post(`/customers/${cust.id}/phones`)
      .send({ phone: uniquePhone() });

    expect(res.status).toBe(401);
  });

  it('lets any authed (non-admin) staff add a phone (no role gate)', async () => {
    const staff = await registerAndLogin(app, { email: 'staff-phones@test.local' });
    expect(staff.user.role).toBe('user');

    const cust = await createCustomer(app, token, {
      fullName: 'Обычный сотрудник добавит',
      phone: uniquePhone(),
    });

    const res = await api(app)
      .post(`/customers/${cust.id}/phones`)
      .set(bearer(staff.token))
      .send({ phone: uniquePhone() });

    expect(res.status).toBe(201);
    expect(res.body.phones).toHaveLength(2);
  });
});

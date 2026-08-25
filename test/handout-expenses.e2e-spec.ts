import { INestApplication } from '@nestjs/common';

import {
  api,
  bearer,
  createCity,
  createTestApp,
  registerAndLogin,
  type AuthedUser,
} from './utils/harness';

describe('handout expenses (e2e)', () => {
  let app: INestApplication;
  let admin: AuthedUser;
  let staff: AuthedUser;
  let driver1: AuthedUser;
  let driver2: AuthedUser;
  let handoutId: string;

  beforeAll(async () => {
    app = await createTestApp();
    admin = await registerAndLogin(app, { name: 'Expense Admin' });
    staff = await registerAndLogin(app, { name: 'Expense Staff' });
    driver1 = await createDriver('driver1@test.local', 'Driver One');
    driver2 = await createDriver('driver2@test.local', 'Driver Two');

    const city = await createCity(app, admin.token, 'Expense City');
    const handout = await api(app)
      .post('/handouts')
      .set(bearer(admin.token))
      .send({ cityId: city.id, date: '2026-08-25' })
      .expect(201);
    handoutId = handout.body.id;
  });

  afterAll(async () => {
    await app.close();
  });

  async function createDriver(
    email: string,
    name: string,
  ): Promise<AuthedUser> {
    const password = 'password123';
    await api(app)
      .post('/users')
      .set(bearer(admin.token))
      .send({ email, password, name, role: 'driver' })
      .expect(201);
    const login = await api(app)
      .post('/auth/login')
      .send({ email, password })
      .expect(200);
    return {
      token: login.body.access_token,
      user: login.body.user,
      email,
      password,
    };
  }

  it('allows driver CRUD only for own expense in an open handout', async () => {
    const created = await api(app)
      .post(`/handouts/${handoutId}/expenses`)
      .set(bearer(driver1.token))
      .send({ category: 'fuel', amount: 3500, comment: 'Полный бак' })
      .expect(201);
    expect(created.body).toMatchObject({
      handoutId,
      category: 'fuel',
      amount: 3500,
      comment: 'Полный бак',
      createdById: driver1.user.id,
    });

    await api(app)
      .patch(`/handouts/${handoutId}/expenses/${created.body.id}`)
      .set(bearer(driver2.token))
      .send({ amount: 3400 })
      .expect(403);
    const updated = await api(app)
      .patch(`/handouts/${handoutId}/expenses/${created.body.id}`)
      .set(bearer(driver1.token))
      .send({ amount: 3400, category: 'repair', comment: 'Ремонт' })
      .expect(200);
    expect(updated.body).toMatchObject({
      amount: 3400,
      category: 'repair',
      comment: 'Ремонт',
    });

    const detail = await api(app)
      .get(`/handouts/${handoutId}`)
      .set(bearer(admin.token))
      .expect(200);
    expect(detail.body.expenses).toHaveLength(1);
    expect(detail.body.summary.expensesSum).toBe(3400);
    expect(detail.body.summary.netCashSum).toBe(-3400);

    await api(app)
      .delete(`/handouts/${handoutId}/expenses/${created.body.id}`)
      .set(bearer(driver1.token))
      .expect(204);
    const list = await api(app)
      .get(`/handouts/${handoutId}/expenses`)
      .set(bearer(driver1.token))
      .expect(200);
    expect(list.body).toEqual([]);
  });

  it('forbids ordinary staff from expense endpoints', async () => {
    await api(app)
      .get(`/handouts/${handoutId}/expenses`)
      .set(bearer(staff.token))
      .expect(403);
  });

  it('lets admin manage expenses after close while driver cannot', async () => {
    const created = await api(app)
      .post(`/handouts/${handoutId}/expenses`)
      .set(bearer(driver1.token))
      .send({ category: 'parking', amount: 500 })
      .expect(201);
    await api(app)
      .post(`/handouts/${handoutId}/close`)
      .set(bearer(admin.token))
      .expect(201);

    await api(app)
      .patch(`/handouts/${handoutId}/expenses/${created.body.id}`)
      .set(bearer(driver1.token))
      .send({ amount: 600 })
      .expect(409);
    await api(app)
      .patch(`/handouts/${handoutId}/expenses/${created.body.id}`)
      .set(bearer(admin.token))
      .send({ amount: 600 })
      .expect(200);

    const detail = await api(app)
      .get(`/handouts/${handoutId}`)
      .set(bearer(admin.token))
      .expect(200);
    expect(detail.body.summary.expensesSum).toBe(600);
    expect(detail.body.summary.netCashSum).toBe(-600);

    await api(app)
      .delete(`/handouts/${handoutId}/expenses/${created.body.id}`)
      .set(bearer(admin.token))
      .expect(204);
    const afterDelete = await api(app)
      .get(`/handouts/${handoutId}`)
      .set(bearer(admin.token))
      .expect(200);
    expect(afterDelete.body.expenses).toEqual([]);
    expect(afterDelete.body.summary.expensesSum).toBe(0);
  });
});

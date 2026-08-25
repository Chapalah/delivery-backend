import { INestApplication } from '@nestjs/common';

import { api, bearer, createTestApp, registerAndLogin } from './utils/harness';

// e2e для модулей auth + users.
// Схема сбрасывается на файл, поэтому ПЕРВЫЙ зарегистрированный тут — admin.
describe('auth + users (e2e)', () => {
  let app: INestApplication;

  // Бутстрап-админ, зарегистрированный самым первым в чистой схеме.
  const adminEmail = 'admin.auth@test.local';
  const adminPassword = 'password123';
  let adminToken: string;
  let adminUserId: string;
  let firstRegister: { status: number; body: any };

  beforeAll(async () => {
    app = await createTestApp();
    // Самая первая регистрация в файле => роль admin (count === 0).
    const res = await api(app)
      .post('/auth/register')
      .send({ name: 'Admin', email: adminEmail, password: adminPassword });
    firstRegister = { status: res.status, body: res.body };
    adminToken = res.body.access_token;
    adminUserId = res.body.user.id;
  });

  afterAll(async () => {
    await app.close();
  });

  describe('POST /auth/register', () => {
    it('bootstraps the first registered user as admin and returns a token', () => {
      expect(firstRegister.status).toBe(201);
      expect(typeof firstRegister.body.access_token).toBe('string');
      expect(firstRegister.body.access_token.length).toBeGreaterThan(0);
      expect(firstRegister.body.user).toMatchObject({
        email: adminEmail,
        name: 'Admin',
        role: 'admin',
      });
      // Пароль не должен утекать в ответ (@Exclude + ClassSerializerInterceptor).
      expect(firstRegister.body.user.password).toBeUndefined();
    });

    it('registers every subsequent user with role "user"', async () => {
      const res = await api(app).post('/auth/register').send({
        name: 'Second',
        email: 'second.reg@test.local',
        password: 'password123',
      });
      expect(res.status).toBe(201);
      expect(typeof res.body.access_token).toBe('string');
      expect(res.body.user.role).toBe('user');
      expect(res.body.user.password).toBeUndefined();
    });

    it('rejects a duplicate email with 409', async () => {
      const res = await api(app).post('/auth/register').send({
        name: 'Dup',
        email: adminEmail,
        password: 'password123',
      });
      expect(res.status).toBe(409);
    });

    it('400 when password is shorter than 6 chars', async () => {
      const res = await api(app).post('/auth/register').send({
        name: 'Weak',
        email: 'weak.reg@test.local',
        password: '123',
      });
      expect(res.status).toBe(400);
    });

    it('400 when email is not a valid email', async () => {
      const res = await api(app).post('/auth/register').send({
        name: 'BadEmail',
        email: 'not-an-email',
        password: 'password123',
      });
      expect(res.status).toBe(400);
    });

    it('400 when name is missing', async () => {
      const res = await api(app).post('/auth/register').send({
        email: 'noname.reg@test.local',
        password: 'password123',
      });
      expect(res.status).toBe(400);
    });
  });

  describe('POST /auth/login', () => {
    it('logs in with correct credentials -> 200 + access_token', async () => {
      const res = await api(app)
        .post('/auth/login')
        .send({ email: adminEmail, password: adminPassword });
      expect(res.status).toBe(200);
      expect(typeof res.body.access_token).toBe('string');
      expect(res.body.user.email).toBe(adminEmail);
      expect(res.body.user.role).toBe('admin');
      expect(res.body.user.password).toBeUndefined();
    });

    it('401 on wrong password', async () => {
      const res = await api(app)
        .post('/auth/login')
        .send({ email: adminEmail, password: 'wrong-password' });
      expect(res.status).toBe(401);
    });

    it('401 on unknown email', async () => {
      const res = await api(app)
        .post('/auth/login')
        .send({ email: 'nobody@test.local', password: 'password123' });
      expect(res.status).toBe(401);
    });

    it('400 on invalid login payload', async () => {
      const res = await api(app)
        .post('/auth/login')
        .send({ email: 'not-an-email', password: 'whatever' });
      expect(res.status).toBe(400);
    });
  });

  describe('GET /auth/me', () => {
    it('returns the current user for a valid token', async () => {
      const res = await api(app).get('/auth/me').set(bearer(adminToken));
      expect(res.status).toBe(200);
      expect(res.body.id).toBe(adminUserId);
      expect(res.body.email).toBe(adminEmail);
      expect(res.body.role).toBe('admin');
      expect(res.body.password).toBeUndefined();
    });

    it('401 without a token', async () => {
      const res = await api(app).get('/auth/me');
      expect(res.status).toBe(401);
    });

    it('401 with a garbage token', async () => {
      const res = await api(app).get('/auth/me').set(bearer('not.a.jwt'));
      expect(res.status).toBe(401);
    });
  });

  describe('/users (admin only)', () => {
    let regular: Awaited<ReturnType<typeof registerAndLogin>>;

    beforeAll(async () => {
      // Не первый в файле => обычный user.
      regular = await registerAndLogin(app);
    });

    it('admin creates a user (201), password hashed & not returned', async () => {
      const res = await api(app)
        .post('/users')
        .set(bearer(adminToken))
        .send({
          name: 'Created',
          email: 'created.user@test.local',
          password: 'password123',
        });
      expect(res.status).toBe(201);
      expect(res.body.role).toBe('user'); // роль по умолчанию
      expect(res.body.password).toBeUndefined();

      // Пароль реально сохранён и хэширован — созданный юзер может залогиниться.
      const login = await api(app)
        .post('/auth/login')
        .send({ email: 'created.user@test.local', password: 'password123' });
      expect(login.status).toBe(200);
      expect(typeof login.body.access_token).toBe('string');
    });

    it('admin creates a user with explicit admin role', async () => {
      const res = await api(app)
        .post('/users')
        .set(bearer(adminToken))
        .send({
          name: 'Created Admin',
          email: 'created.admin@test.local',
          password: 'password123',
          role: 'admin',
        });
      expect(res.status).toBe(201);
      expect(res.body.role).toBe('admin');
    });

    it('409 when creating a user with a duplicate email', async () => {
      const res = await api(app)
        .post('/users')
        .set(bearer(adminToken))
        .send({
          name: 'Dup',
          email: adminEmail,
          password: 'password123',
        });
      expect(res.status).toBe(409);
    });

    it('400 when creating a user with a weak password', async () => {
      const res = await api(app)
        .post('/users')
        .set(bearer(adminToken))
        .send({
          name: 'Weak',
          email: 'weak.user@test.local',
          password: '123',
        });
      expect(res.status).toBe(400);
    });

    it('admin lists users (GET /users) without leaking passwords', async () => {
      const res = await api(app).get('/users').set(bearer(adminToken));
      expect(res.status).toBe(200);
      expect(Array.isArray(res.body)).toBe(true);
      expect(res.body.length).toBeGreaterThan(0);
      expect(res.body.some((u: any) => u.email === adminEmail)).toBe(true);
      expect(res.body.every((u: any) => u.password === undefined)).toBe(true);
    });

    it('admin fetches a user by id', async () => {
      const res = await api(app)
        .get(`/users/${adminUserId}`)
        .set(bearer(adminToken));
      expect(res.status).toBe(200);
      expect(res.body.id).toBe(adminUserId);
    });

    it('404 for an unknown (but valid uuid) user id', async () => {
      const res = await api(app)
        .get('/users/11111111-1111-4111-8111-111111111111')
        .set(bearer(adminToken));
      expect(res.status).toBe(404);
    });

    it('400 for a non-uuid user id (ParseUUIDPipe)', async () => {
      const res = await api(app)
        .get('/users/not-a-uuid')
        .set(bearer(adminToken));
      expect(res.status).toBe(400);
    });

    it('admin deletes a user -> 204, then it is gone (404)', async () => {
      const created = await api(app)
        .post('/users')
        .set(bearer(adminToken))
        .send({
          name: 'ToDelete',
          email: 'to.delete@test.local',
          password: 'password123',
        });
      const id = created.body.id;

      const del = await api(app).delete(`/users/${id}`).set(bearer(adminToken));
      expect(del.status).toBe(204);

      const after = await api(app)
        .get(`/users/${id}`)
        .set(bearer(adminToken));
      expect(after.status).toBe(404);
    });

    it('404 when deleting an unknown user id', async () => {
      const res = await api(app)
        .delete('/users/22222222-2222-4222-8222-222222222222')
        .set(bearer(adminToken));
      expect(res.status).toBe(404);
    });

    it('regular user is forbidden (403) from listing users', async () => {
      const res = await api(app).get('/users').set(bearer(regular.token));
      expect(res.status).toBe(403);
    });

    it('regular user is forbidden (403) from creating users', async () => {
      const res = await api(app)
        .post('/users')
        .set(bearer(regular.token))
        .send({
          name: 'Nope',
          email: 'nope.user@test.local',
          password: 'password123',
        });
      expect(res.status).toBe(403);
    });

    it('regular user is forbidden (403) from deleting users', async () => {
      const res = await api(app)
        .delete(`/users/${adminUserId}`)
        .set(bearer(regular.token));
      expect(res.status).toBe(403);
    });

    it('401 without a token on /users', async () => {
      const res = await api(app).get('/users');
      expect(res.status).toBe(401);
    });
  });
});

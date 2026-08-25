import { INestApplication } from '@nestjs/common';

import {
  api,
  bearer,
  createCustomer,
  createOrder,
  createTestApp,
  registerAndLogin,
  type AuthedUser,
} from './utils/harness';

// Небольшая пауза, чтобы у двух заметок гарантированно отличался createdAt
// (лента сортируется по createdAt DESC — «свежие сверху»).
const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));

// UUID правильного формата, которых заведомо нет в БД (для проверок 404).
const MISSING_CUSTOMER = '11111111-1111-4111-8111-111111111111';
const MISSING_ORDER = '22222222-2222-4222-8222-222222222222';
const MISSING_NOTE = '33333333-3333-4333-8333-333333333333';

describe('notes + order-notes (e2e)', () => {
  let app: INestApplication;
  let admin: AuthedUser; // первый пользователь => role admin
  let staff: AuthedUser; // второй => role user
  let customerId: string;
  let orderId: string;

  beforeAll(async () => {
    app = await createTestApp();
    admin = await registerAndLogin(app, { name: 'Admin' });
    staff = await registerAndLogin(app, { name: 'Staff' });

    const customer = await createCustomer(app, admin.token, {
      fullName: 'Иван Клиентов',
      phone: '+7 900 111-22-33',
    });
    customerId = customer.id;

    const order = await createOrder(app, admin.token, { customerId });
    orderId = order.id;
  });

  afterAll(async () => {
    await app.close();
  });

  // ---------------------------------------------------------------------------
  // Customer notes: /customers/:customerId/notes
  // ---------------------------------------------------------------------------
  describe('customer notes', () => {
    it('401 without token on POST', async () => {
      const res = await api(app)
        .post(`/customers/${customerId}/notes`)
        .send({ body: 'нет токена' });
      expect(res.status).toBe(401);
    });

    it('401 without token on GET', async () => {
      const res = await api(app).get(`/customers/${customerId}/notes`);
      expect(res.status).toBe(401);
    });

    it('creates a note and sets author from the token', async () => {
      const res = await api(app)
        .post(`/customers/${customerId}/notes`)
        .set(bearer(admin.token))
        .send({ body: 'Первый контакт с клиентом' });

      expect(res.status).toBe(201);
      expect(res.body.id).toBeDefined();
      expect(res.body.body).toBe('Первый контакт с клиентом');
      expect(res.body.customerId).toBe(customerId);
      expect(res.body.authorId).toBe(admin.user.id);
      expect(res.body.createdAt).toBeDefined();
      // Автор подгружен, пароль вырезан сериализатором.
      expect(res.body.author.id).toBe(admin.user.id);
      expect(res.body.author.email).toBe(admin.email);
      expect(res.body.author.password).toBeUndefined();
    });

    it('takes the author from the acting user, not a shared value', async () => {
      const res = await api(app)
        .post(`/customers/${customerId}/notes`)
        .set(bearer(staff.token))
        .send({ body: 'Заметка от второго сотрудника' });

      expect(res.status).toBe(201);
      expect(res.body.authorId).toBe(staff.user.id);
      expect(res.body.author.id).toBe(staff.user.id);
      expect(res.body.author.name).toBe('Staff');
    });

    it('ignores a client-supplied authorId (author comes from token)', async () => {
      const res = await api(app)
        .post(`/customers/${customerId}/notes`)
        .set(bearer(admin.token))
        .send({ body: 'Пытаюсь притвориться другим', authorId: staff.user.id });

      expect(res.status).toBe(201);
      // whitelist срезает authorId из тела — автором остаётся владелец токена.
      expect(res.body.authorId).toBe(admin.user.id);
    });

    it('lists notes append-only, newest first', async () => {
      const c = await createCustomer(app, admin.token, {
        fullName: 'Лента Клиент',
        phone: '+7 900 222-33-44',
      });

      await api(app)
        .post(`/customers/${c.id}/notes`)
        .set(bearer(admin.token))
        .send({ body: 'старая' });
      await wait(15);
      await api(app)
        .post(`/customers/${c.id}/notes`)
        .set(bearer(admin.token))
        .send({ body: 'новая' });

      const res = await api(app)
        .get(`/customers/${c.id}/notes`)
        .set(bearer(admin.token));

      expect(res.status).toBe(200);
      expect(res.body).toHaveLength(2);
      expect(res.body[0].body).toBe('новая');
      expect(res.body[1].body).toBe('старая');
    });

    it('400 on empty body', async () => {
      const res = await api(app)
        .post(`/customers/${customerId}/notes`)
        .set(bearer(admin.token))
        .send({ body: '' });
      expect(res.status).toBe(400);
    });

    it('400 on missing body', async () => {
      const res = await api(app)
        .post(`/customers/${customerId}/notes`)
        .set(bearer(admin.token))
        .send({});
      expect(res.status).toBe(400);
    });

    it('400 when body exceeds max length', async () => {
      const res = await api(app)
        .post(`/customers/${customerId}/notes`)
        .set(bearer(admin.token))
        .send({ body: 'x'.repeat(2001) });
      expect(res.status).toBe(400);
    });

    it('404 when the customer does not exist', async () => {
      const res = await api(app)
        .post(`/customers/${MISSING_CUSTOMER}/notes`)
        .set(bearer(admin.token))
        .send({ body: 'нет такого клиента' });
      expect(res.status).toBe(404);
    });

    it('400 when customerId is not a UUID', async () => {
      const res = await api(app)
        .post('/customers/not-a-uuid/notes')
        .set(bearer(admin.token))
        .send({ body: 'кривой id' });
      expect(res.status).toBe(400);
    });

    it('deletes a note (204) and it disappears from the feed', async () => {
      const created = await api(app)
        .post(`/customers/${customerId}/notes`)
        .set(bearer(admin.token))
        .send({ body: 'на удаление' });
      const noteId = created.body.id;

      const del = await api(app)
        .delete(`/customers/${customerId}/notes/${noteId}`)
        .set(bearer(admin.token));
      expect(del.status).toBe(204);

      const list = await api(app)
        .get(`/customers/${customerId}/notes`)
        .set(bearer(admin.token));
      expect(list.body.some((n: { id: string }) => n.id === noteId)).toBe(false);
    });

    it('404 when deleting a non-existent note', async () => {
      const res = await api(app)
        .delete(`/customers/${customerId}/notes/${MISSING_NOTE}`)
        .set(bearer(admin.token));
      expect(res.status).toBe(404);
    });

    it('404 when deleting a note through the wrong customer', async () => {
      const other = await createCustomer(app, admin.token, {
        fullName: 'Чужой Клиент',
        phone: '+7 900 333-44-55',
      });
      const created = await api(app)
        .post(`/customers/${customerId}/notes`)
        .set(bearer(admin.token))
        .send({ body: 'принадлежит первому клиенту' });

      // Заметка есть, но у другого клиента — удаление отфильтровано по customerId.
      const res = await api(app)
        .delete(`/customers/${other.id}/notes/${created.body.id}`)
        .set(bearer(admin.token));
      expect(res.status).toBe(404);
    });
  });

  // ---------------------------------------------------------------------------
  // Order notes: /orders/:orderId/notes
  // ---------------------------------------------------------------------------
  describe('order notes', () => {
    it('401 without token on POST', async () => {
      const res = await api(app)
        .post(`/orders/${orderId}/notes`)
        .send({ body: 'нет токена' });
      expect(res.status).toBe(401);
    });

    it('creates an order note and sets author from the token', async () => {
      const res = await api(app)
        .post(`/orders/${orderId}/notes`)
        .set(bearer(staff.token))
        .send({ body: 'Не дозвонился, перезвоню завтра' });

      expect(res.status).toBe(201);
      expect(res.body.id).toBeDefined();
      expect(res.body.body).toBe('Не дозвонился, перезвоню завтра');
      expect(res.body.orderId).toBe(orderId);
      expect(res.body.authorId).toBe(staff.user.id);
      expect(res.body.createdAt).toBeDefined();
      expect(res.body.author.id).toBe(staff.user.id);
      expect(res.body.author.password).toBeUndefined();
    });

    it('lists order notes newest first', async () => {
      const order = await createOrder(app, admin.token, { customerId });

      await api(app)
        .post(`/orders/${order.id}/notes`)
        .set(bearer(admin.token))
        .send({ body: 'звонок 1' });
      await wait(15);
      await api(app)
        .post(`/orders/${order.id}/notes`)
        .set(bearer(admin.token))
        .send({ body: 'звонок 2' });

      const res = await api(app)
        .get(`/orders/${order.id}/notes`)
        .set(bearer(admin.token));

      expect(res.status).toBe(200);
      expect(res.body).toHaveLength(2);
      expect(res.body[0].body).toBe('звонок 2');
      expect(res.body[1].body).toBe('звонок 1');
    });

    it('400 on empty body', async () => {
      const res = await api(app)
        .post(`/orders/${orderId}/notes`)
        .set(bearer(admin.token))
        .send({ body: '' });
      expect(res.status).toBe(400);
    });

    it('allows the author to edit a note and preserves author/createdAt', async () => {
      const created = await api(app)
        .post(`/orders/${orderId}/notes`)
        .set(bearer(staff.token))
        .send({ body: '  исходный текст  ' })
        .expect(201);

      const updated = await api(app)
        .patch(`/orders/${orderId}/notes/${created.body.id}`)
        .set(bearer(staff.token))
        .send({ body: '  новый текст  ' })
        .expect(200);

      expect(updated.body.body).toBe('новый текст');
      expect(updated.body.authorId).toBe(staff.user.id);
      expect(updated.body.createdAt).toBe(created.body.createdAt);
      expect(updated.body.updatedAt).toBeDefined();
    });

    it('forbids editing another user note but allows admin', async () => {
      const created = await api(app)
        .post(`/orders/${orderId}/notes`)
        .set(bearer(admin.token))
        .send({ body: 'заметка администратора' })
        .expect(201);

      await api(app)
        .patch(`/orders/${orderId}/notes/${created.body.id}`)
        .set(bearer(staff.token))
        .send({ body: 'чужая правка' })
        .expect(403);

      const staffNote = await api(app)
        .post(`/orders/${orderId}/notes`)
        .set(bearer(staff.token))
        .send({ body: 'заметка сотрудника' })
        .expect(201);
      await api(app)
        .patch(`/orders/${orderId}/notes/${staffNote.body.id}`)
        .set(bearer(admin.token))
        .send({ body: 'исправлено администратором' })
        .expect(200);
    });

    it('validates trimmed edit body and note ownership by order', async () => {
      const other = await createOrder(app, admin.token, { customerId });
      const created = await api(app)
        .post(`/orders/${orderId}/notes`)
        .set(bearer(admin.token))
        .send({ body: 'для проверки' })
        .expect(201);

      await api(app)
        .patch(`/orders/${orderId}/notes/${created.body.id}`)
        .set(bearer(admin.token))
        .send({ body: '   ' })
        .expect(400);
      await api(app)
        .patch(`/orders/${other.id}/notes/${created.body.id}`)
        .set(bearer(admin.token))
        .send({ body: 'не тот заказ' })
        .expect(404);
    });

    it('404 when the order does not exist', async () => {
      const res = await api(app)
        .post(`/orders/${MISSING_ORDER}/notes`)
        .set(bearer(admin.token))
        .send({ body: 'нет такого заказа' });
      expect(res.status).toBe(404);
    });

    it('400 when orderId is not a UUID', async () => {
      const res = await api(app)
        .post('/orders/not-a-uuid/notes')
        .set(bearer(admin.token))
        .send({ body: 'кривой id' });
      expect(res.status).toBe(400);
    });

    it('deletes an order note (204) and it disappears from the feed', async () => {
      const created = await api(app)
        .post(`/orders/${orderId}/notes`)
        .set(bearer(admin.token))
        .send({ body: 'на удаление' });
      const noteId = created.body.id;

      const del = await api(app)
        .delete(`/orders/${orderId}/notes/${noteId}`)
        .set(bearer(admin.token));
      expect(del.status).toBe(204);

      const list = await api(app)
        .get(`/orders/${orderId}/notes`)
        .set(bearer(admin.token));
      expect(list.body.some((n: { id: string }) => n.id === noteId)).toBe(false);
    });

    it('404 when deleting a non-existent order note', async () => {
      const res = await api(app)
        .delete(`/orders/${orderId}/notes/${MISSING_NOTE}`)
        .set(bearer(admin.token));
      expect(res.status).toBe(404);
    });

    it('404 when deleting an order note through the wrong order', async () => {
      const other = await createOrder(app, admin.token, { customerId });
      const created = await api(app)
        .post(`/orders/${orderId}/notes`)
        .set(bearer(admin.token))
        .send({ body: 'принадлежит первому заказу' });

      const res = await api(app)
        .delete(`/orders/${other.id}/notes/${created.body.id}`)
        .set(bearer(admin.token));
      expect(res.status).toBe(404);
    });
  });
});

import { INestApplication } from '@nestjs/common';

import {
  api,
  bearer,
  createCity,
  createCustomer,
  createOrder,
  createTestApp,
  registerAndLogin,
} from './utils/harness';

// Уникальные телефоны в рамках файла (схема одна на весь файл).
let phoneSeq = 0;
const uniquePhone = () => `+7900${String(1000000 + phoneSeq++)}`;
const tailOf = (phone: string) => phone.replace(/\D/g, '').slice(-10);

const UNKNOWN_ID = '11111111-1111-4111-8111-111111111111';

describe('customers core (e2e)', () => {
  let app: INestApplication;
  let token: string; // первый пользователь -> admin (годится для любых staff-ручек)

  beforeAll(async () => {
    app = await createTestApp();
    ({ token } = await registerAndLogin(app));
  });

  afterAll(async () => {
    await app.close();
  });

  // ---------------------------------------------------------------- auth
  describe('auth', () => {
    it('401 без токена', async () => {
      const res = await api(app).get('/customers');
      expect(res.status).toBe(401);
    });
  });

  // -------------------------------------------------------------- create
  describe('POST /customers', () => {
    it('создаёт клиента: 201, зеркала телефона, ordersCount=0, balance=0', async () => {
      const phone = uniquePhone();
      const res = await api(app)
        .post('/customers')
        .set(bearer(token))
        .send({ fullName: 'Создатель Первый', phone });

      expect(res.status).toBe(201);
      expect(res.body.id).toBeDefined();
      expect(res.body.fullName).toBe('Создатель Первый');
      expect(res.body.phone).toBe(phone);
      expect(res.body.phoneDigits).toBe(tailOf(phone));
      expect(res.body.cityId).toBeNull();
      expect(res.body.ordersCount).toBe(0);
      expect(res.body.balance).toBe(0);
      // primary-телефон заведён в связи
      expect(Array.isArray(res.body.phones)).toBe(true);
      expect(res.body.phones).toHaveLength(1);
      expect(res.body.phones[0].isPrimary).toBe(true);
    });

    it('создаёт клиента с городом и адресом', async () => {
      const city = await createCity(app, token, 'CreateCity Main');
      const res = await api(app).post('/customers').set(bearer(token)).send({
        fullName: 'Клиент С Городом',
        phone: uniquePhone(),
        cityId: city.id,
        address: 'ул. Тестовая, 1',
      });

      expect(res.status).toBe(201);
      expect(res.body.cityId).toBe(city.id);
      expect(res.body.city.id).toBe(city.id);
      expect(res.body.address).toBe('ул. Тестовая, 1');
    });

    it('400 без обязательного fullName', async () => {
      const res = await api(app)
        .post('/customers')
        .set(bearer(token))
        .send({ phone: uniquePhone() });
      expect(res.status).toBe(400);
    });

    it('400 при некорректном телефоне (меньше 10 цифр)', async () => {
      const res = await api(app)
        .post('/customers')
        .set(bearer(token))
        .send({ fullName: 'Плохой Телефон', phone: '123' });
      expect(res.status).toBe(400);
    });

    it('409 при дубле телефона', async () => {
      const phone = uniquePhone();
      const first = await api(app)
        .post('/customers')
        .set(bearer(token))
        .send({ fullName: 'Оригинал', phone });
      expect(first.status).toBe(201);

      const dup = await api(app)
        .post('/customers')
        .set(bearer(token))
        .send({ fullName: 'Дубликат', phone });
      expect(dup.status).toBe(409);
    });

    it('404 при несуществующем cityId', async () => {
      const res = await api(app).post('/customers').set(bearer(token)).send({
        fullName: 'Нет Города',
        phone: uniquePhone(),
        cityId: UNKNOWN_ID,
      });
      expect(res.status).toBe(404);
    });

    it('400 при невалидном формате cityId', async () => {
      const res = await api(app).post('/customers').set(bearer(token)).send({
        fullName: 'Кривой Город',
        phone: uniquePhone(),
        cityId: 'not-a-uuid',
      });
      expect(res.status).toBe(400);
    });
  });

  // ----------------------------------------------------------- get by id
  describe('GET /customers/:id', () => {
    it('отдаёт клиента по id', async () => {
      const created = await createCustomer(app, token, {
        fullName: 'По Айди',
        phone: uniquePhone(),
      });
      const res = await api(app)
        .get(`/customers/${created.id}`)
        .set(bearer(token));

      expect(res.status).toBe(200);
      expect(res.body.id).toBe(created.id);
      expect(res.body.fullName).toBe('По Айди');
      expect(Array.isArray(res.body.ledger)).toBe(true);
    });

    it('404 для несуществующего id', async () => {
      const res = await api(app)
        .get(`/customers/${UNKNOWN_ID}`)
        .set(bearer(token));
      expect(res.status).toBe(404);
    });

    it('400 для невалидного uuid', async () => {
      const res = await api(app)
        .get('/customers/not-a-uuid')
        .set(bearer(token));
      expect(res.status).toBe(400);
    });
  });

  // ------------------------------------------------------------- update
  describe('PATCH /customers/:id', () => {
    it('обновляет fullName и address', async () => {
      const created = await createCustomer(app, token, {
        fullName: 'Старое Имя',
        phone: uniquePhone(),
      });
      const res = await api(app)
        .patch(`/customers/${created.id}`)
        .set(bearer(token))
        .send({ fullName: 'Новое Имя', address: 'Новый адрес' });

      expect(res.status).toBe(200);
      expect(res.body.fullName).toBe('Новое Имя');
      expect(res.body.address).toBe('Новый адрес');
    });

    it('меняет cityId и изменение реально сохраняется (регрессия)', async () => {
      const cityA = await createCity(app, token, 'UpdateCity A');
      const cityB = await createCity(app, token, 'UpdateCity B');
      const created = await createCustomer(app, token, {
        fullName: 'Переезжающий',
        phone: uniquePhone(),
        cityId: cityA.id,
      });
      expect(created.cityId).toBe(cityA.id);

      const patched = await api(app)
        .patch(`/customers/${created.id}`)
        .set(bearer(token))
        .send({ cityId: cityB.id });
      expect(patched.status).toBe(200);
      expect(patched.body.cityId).toBe(cityB.id);
      expect(patched.body.city.id).toBe(cityB.id);

      // и после перечитывания из БД город тот же (не откатился на старый)
      const reread = await api(app)
        .get(`/customers/${created.id}`)
        .set(bearer(token));
      expect(reread.body.cityId).toBe(cityB.id);
      expect(reread.body.city.id).toBe(cityB.id);
    });

    it('404 при обновлении несуществующего клиента', async () => {
      const res = await api(app)
        .patch(`/customers/${UNKNOWN_ID}`)
        .set(bearer(token))
        .send({ fullName: 'Никто' });
      expect(res.status).toBe(404);
    });

    it('404 при обновлении на несуществующий город', async () => {
      const created = await createCustomer(app, token, {
        fullName: 'Плохой Переезд',
        phone: uniquePhone(),
      });
      const res = await api(app)
        .patch(`/customers/${created.id}`)
        .set(bearer(token))
        .send({ cityId: UNKNOWN_ID });
      expect(res.status).toBe(404);
    });
  });

  // ------------------------------------------------------------- delete
  describe('DELETE /customers/:id', () => {
    it('удаляет клиента (204) и после этого 404', async () => {
      const created = await createCustomer(app, token, {
        fullName: 'На Удаление',
        phone: uniquePhone(),
      });
      const del = await api(app)
        .delete(`/customers/${created.id}`)
        .set(bearer(token));
      expect(del.status).toBe(204);

      const after = await api(app)
        .get(`/customers/${created.id}`)
        .set(bearer(token));
      expect(after.status).toBe(404);
    });

    it('404 при удалении несуществующего клиента', async () => {
      const res = await api(app)
        .delete(`/customers/${UNKNOWN_ID}`)
        .set(bearer(token));
      expect(res.status).toBe(404);
    });
  });

  // -------------------------------------------------------- ordersCount
  describe('ordersCount / balance', () => {
    it('ordersCount растёт при создании, а долг появляется только при записи оплаты', async () => {
      const customer = await createCustomer(app, token, {
        fullName: 'С Заказом',
        phone: uniquePhone(),
      });

      let res = await api(app)
        .get(`/customers/${customer.id}`)
        .set(bearer(token));
      expect(res.body.ordersCount).toBe(0);
      expect(res.body.balance).toBe(0);

      // Один дефолтный заказ: freight=max(1*42,1000)=1000, но charge ещё нет.
      const order = await createOrder(app, token, { customerId: customer.id });

      res = await api(app).get(`/customers/${customer.id}`).set(bearer(token));
      expect(res.body.ordersCount).toBe(1);
      expect(res.body.balance).toBe(0);

      await api(app)
        .post(`/orders/${order.id}/payments`)
        .set(bearer(token))
        .send({ amount: 1 })
        .expect(201);
      res = await api(app).get(`/customers/${customer.id}`).set(bearer(token));
      expect(res.body.balance).toBe(-1000);
    });
  });

  // -------------------------------------------- list: filters / sort / search
  describe('GET /customers (list / filters / sort / search)', () => {
    // Изолируем наборы по выделенным городам, чтобы ассерты были детерминированы.
    let nameCity: { id: string; name: string };
    let ordCity: { id: string; name: string };
    let noCityId: string;
    let ord2Id: string;
    let ord1Id: string;
    let ord0Id: string;
    let phoneCustomerPhone: string;
    let phoneCustomerId: string;

    beforeAll(async () => {
      nameCity = await createCity(app, token, 'ListNameCity');
      ordCity = await createCity(app, token, 'ListOrdCity');

      // Сортировка по имени: Alpha < Bravo < Charlie в любой коллации.
      for (const fullName of ['Bravo', 'Charlie', 'Alpha']) {
        await createCustomer(app, token, {
          fullName,
          phone: uniquePhone(),
          cityId: nameCity.id,
        });
      }

      // Сортировка по заказам + фильтр должников: 2 / 1 / 0 заказов.
      const c2 = await createCustomer(app, token, {
        fullName: 'OrdTwo',
        phone: uniquePhone(),
        cityId: ordCity.id,
      });
      const c1 = await createCustomer(app, token, {
        fullName: 'OrdOne',
        phone: uniquePhone(),
        cityId: ordCity.id,
      });
      const c0 = await createCustomer(app, token, {
        fullName: 'OrdZero',
        phone: uniquePhone(),
        cityId: ordCity.id,
      });
      ord2Id = c2.id;
      ord1Id = c1.id;
      ord0Id = c0.id;
      const c2o1 = await createOrder(app, token, { customerId: c2.id });
      const c2o2 = await createOrder(app, token, { customerId: c2.id });
      const c1o1 = await createOrder(app, token, { customerId: c1.id });
      for (const order of [c2o1, c2o2, c1o1]) {
        await api(app)
          .post(`/orders/${order.id}/payments`)
          .set(bearer(token))
          .send({ amount: 1 })
          .expect(201);
      }

      // Клиент без города — для noCity.
      const noCity = await createCustomer(app, token, {
        fullName: 'NoCityGuy Unique',
        phone: uniquePhone(),
      });
      noCityId = noCity.id;

      // Клиент с характерным телефоном — для поиска по цифрам.
      phoneCustomerPhone = uniquePhone();
      const pc = await createCustomer(app, token, {
        fullName: 'Zephyr Phone Target',
        phone: phoneCustomerPhone,
        cityId: nameCity.id,
      });
      phoneCustomerId = pc.id;
    });

    it('фильтр по cityId возвращает только клиентов этого города', async () => {
      const res = await api(app)
        .get(`/customers?cityId=${ordCity.id}&limit=100`)
        .set(bearer(token));
      expect(res.status).toBe(200);
      const ids = res.body.data.map((c: any) => c.id);
      expect(new Set(ids)).toEqual(new Set([ord2Id, ord1Id, ord0Id]));
      for (const c of res.body.data) expect(c.cityId).toBe(ordCity.id);
    });

    it('фильтр noCity возвращает клиентов без города', async () => {
      const res = await api(app)
        .get('/customers?noCity=true&limit=100')
        .set(bearer(token));
      expect(res.status).toBe(200);
      const ids = res.body.data.map((c: any) => c.id);
      expect(ids).toContain(noCityId);
      expect(ids).not.toContain(ord2Id); // у этого город есть
      for (const c of res.body.data) expect(c.cityId).toBeNull();
    });

    it('фильтр hasDebt возвращает только клиентов с отрицательным балансом', async () => {
      const res = await api(app)
        .get(`/customers?cityId=${ordCity.id}&hasDebt=true&limit=100`)
        .set(bearer(token));
      expect(res.status).toBe(200);
      const ids = res.body.data.map((c: any) => c.id);
      expect(new Set(ids)).toEqual(new Set([ord2Id, ord1Id]));
      expect(ids).not.toContain(ord0Id);
      for (const c of res.body.data) expect(c.balance).toBeLessThan(0);
    });

    it('сортировка по имени (asc / desc)', async () => {
      const asc = await api(app)
        .get(`/customers?cityId=${nameCity.id}&sort=name&order=asc&limit=100`)
        .set(bearer(token));
      const ascNames = asc.body.data.map((c: any) => c.fullName);
      const sorted = [...ascNames].sort();
      expect(ascNames).toEqual(sorted);
      expect(ascNames[0]).toBe('Alpha');

      const desc = await api(app)
        .get(`/customers?cityId=${nameCity.id}&sort=name&order=desc&limit=100`)
        .set(bearer(token));
      const descNames = desc.body.data.map((c: any) => c.fullName);
      expect(descNames).toEqual([...ascNames].reverse());
    });

    it('сортировка по количеству заказов (desc)', async () => {
      const res = await api(app)
        .get(`/customers?cityId=${ordCity.id}&sort=orders&order=desc&limit=100`)
        .set(bearer(token));
      expect(res.status).toBe(200);
      const counts = res.body.data.map((c: any) => c.ordersCount);
      expect(counts).toEqual([2, 1, 0]);
      expect(res.body.data[0].id).toBe(ord2Id);
    });

    it('поиск по имени через ILIKE (регистронезависимо)', async () => {
      const res = await api(app)
        .get('/customers?search=zephyr&limit=100')
        .set(bearer(token));
      expect(res.status).toBe(200);
      const ids = res.body.data.map((c: any) => c.id);
      expect(ids).toContain(phoneCustomerId);
      for (const c of res.body.data) {
        expect(c.fullName.toLowerCase()).toContain('zephyr');
      }
    });

    it('поиск по цифрам телефона', async () => {
      const tail = tailOf(phoneCustomerPhone);
      const res = await api(app)
        .get(`/customers?search=${tail}&limit=100`)
        .set(bearer(token));
      expect(res.status).toBe(200);
      const ids = res.body.data.map((c: any) => c.id);
      expect(ids).toContain(phoneCustomerId);
    });
  });
});

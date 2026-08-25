import { INestApplication } from '@nestjs/common';

import {
  api,
  bearer,
  createCustomer,
  createOrder,
  createTestApp,
  registerAndLogin,
} from './utils/harness';

// Валидные по формату, но заведомо несуществующие UUID (v4) — для проверки 404,
// чтобы ParseUUIDPipe пропустил их до сервиса (иначе был бы 400).
const FAKE_ORDER = '11111111-1111-4111-8111-111111111111';
const FAKE_POSITION = '22222222-2222-4222-8222-222222222222';
const FAKE_CUSTOMER = '33333333-3333-4333-8333-333333333333';
const FAKE_CITY = '44444444-4444-4444-8444-444444444444';

describe('orders core (e2e)', () => {
  let app: INestApplication;
  let token: string; // первый пользователь -> admin (нужен для createCity)
  let customerId: string; // общий клиент для happy-path заказов

  beforeAll(async () => {
    app = await createTestApp();
    ({ token } = await registerAndLogin(app));
    const customer = await createCustomer(app, token, {
      fullName: 'Иван Клиентов',
      phone: '+7 900 000-00-01',
    });
    customerId = customer.id;
  });

  afterAll(async () => {
    await app.close();
  });

  // Завести нового клиента и вернуть его id (для изолированных денежных проверок).
  async function freshCustomerId(phone: string): Promise<string> {
    const c = await createCustomer(app, token, { fullName: 'Клиент', phone });
    return c.id;
  }

  // --- Auth ---

  it('401 без токена на GET /orders', async () => {
    const res = await api(app).get('/orders');
    expect(res.status).toBe(401);
  });

  it('401 без токена на POST /orders', async () => {
    const res = await api(app)
      .post('/orders')
      .send({
        customerId,
        positions: [{ name: 'Груз', weightKg: 1, receivedAt: '2026-07-01' }],
      });
    expect(res.status).toBe(401);
  });

  // --- Create: денежная математика ---

  it('создаёт заказ по дефолтному тарифу: вес 1 -> freight/total/amountDue = 1000', async () => {
    const res = await api(app)
      .post('/orders')
      .set(bearer(token))
      .send({
        customerId,
        positions: [{ name: 'Коробка', weightKg: 1, receivedAt: '2026-07-01' }],
      });
    expect(res.status).toBe(201);
    expect(res.body.freightCost).toBe(1000);
    expect(res.body.totalCost).toBe(1000);
    expect(res.body.cashlessFee).toBe(0);
    expect(res.body.roundingAdjustment).toBe(0);
    expect(res.body.amountDue).toBe(1000);
    expect(res.body.minChargeSnapshot).toBe(1000);
    expect(res.body.status).toBe('pending');
    expect(res.body.positions).toHaveLength(1);
    expect(res.body.positions[0].rateSnapshot).toBe(42);
    expect(res.body.positions[0].status).toBe('active');
  });

  it('вес 100 по дефолтному тарифу -> freight = 4200 (минимум не применяется)', async () => {
    const res = await api(app)
      .post('/orders')
      .set(bearer(token))
      .send({
        customerId,
        positions: [{ name: 'Груз', weightKg: 100, receivedAt: '2026-07-01' }],
      });
    expect(res.status).toBe(201);
    expect(res.body.freightCost).toBe(4200);
    expect(res.body.totalCost).toBe(4200);
    expect(res.body.amountDue).toBe(4200);
  });

  it('безнал добавляет 10% и округляет финальный amountDue вверх до 50', async () => {
    const res = await api(app)
      .post('/orders')
      .set(bearer(token))
      .send({
        customerId,
        paymentMethod: 'cashless',
        positions: [{ name: 'Груз', weightKg: 100, receivedAt: '2026-07-01' }],
      });
    expect(res.status).toBe(201);
    expect(res.body.totalCost).toBe(4200);
    expect(res.body.cashlessFee).toBe(420);
    expect(res.body.roundingAdjustment).toBe(30);
    expect(res.body.amountDue).toBe(4650);
  });

  it('округляет итог услуг вверх до ближайших 50', async () => {
    const res = await api(app)
      .post('/orders')
      .set(bearer(token))
      .send({
        customerId,
        deliveryCost: 1,
        positions: [{ name: 'Груз', weightKg: 1, receivedAt: '2026-07-01' }],
      });
    expect(res.status).toBe(201);
    expect(res.body.freightCost).toBe(1000);
    expect(res.body.deliveryCost).toBe(1);
    expect(res.body.totalCost).toBe(1050);
    expect(res.body.roundingAdjustment).toBe(0);
    expect(res.body.amountDue).toBe(1050);
  });

  it('deliveryCost и loaderCost входят в totalCost (без надбавки)', async () => {
    const res = await api(app)
      .post('/orders')
      .set(bearer(token))
      .send({
        customerId,
        deliveryCost: 500,
        loaderCost: 300,
        positions: [{ name: 'Груз', weightKg: 1, receivedAt: '2026-07-01' }],
      });
    expect(res.status).toBe(201);
    // freight(1000) + delivery(500) + loader(300) = 1800
    expect(res.body.totalCost).toBe(1800);
    expect(res.body.amountDue).toBe(1800);
  });

  it('считает позицию только по объёму и сохраняет слепок ставки за м³', async () => {
    const res = await api(app)
      .post('/orders')
      .set(bearer(token))
      .send({
        customerId,
        positions: [
          { name: 'Объёмный груз', volumeM3: 0.8, receivedAt: '2026-07-01' },
        ],
      });
    expect(res.status).toBe(201);
    expect(res.body.positions[0]).toMatchObject({
      weightKg: 0,
      volumeM3: 0.8,
      volumeRateSnapshot: 6500,
      freightCostOverride: null,
      freightCost: 5200,
    });
    expect(res.body.freightCost).toBe(5200);
    expect(res.body.totalCost).toBe(5200);
  });

  it('ручная стоимость смешанной позиции приоритетнее расчёта по кг и м³', async () => {
    const res = await api(app)
      .post('/orders')
      .set(bearer(token))
      .send({
        customerId,
        positions: [
          {
            name: 'М-5',
            placesCount: 43,
            weightKg: 207,
            volumeM3: 3,
            freightCostOverride: 16089,
            receivedAt: '2026-08-25',
          },
        ],
      });
    expect(res.status).toBe(201);
    expect(res.body.positions[0]).toMatchObject({
      weightKg: 207,
      volumeM3: 3,
      rateSnapshot: 42,
      volumeRateSnapshot: 6500,
      freightCostOverride: 16089,
      freightCost: 16089,
    });
    expect(res.body.freightCost).toBe(16089);
    expect(res.body.totalCost).toBe(16100);
    expect(res.body.amountDue).toBe(16100);
  });

  it('суммирует расчёт по весу и объёму, затем округляет заказ вверх до 50', async () => {
    const res = await api(app)
      .post('/orders')
      .set(bearer(token))
      .send({
        customerId,
        positions: [
          {
            name: 'Смешанный груз',
            weightKg: 10,
            volumeM3: 0.1,
            receivedAt: '2026-07-01',
          },
        ],
      });
    expect(res.status).toBe(201);
    expect(res.body.positions[0].freightCost).toBe(1070);
    expect(res.body.freightCost).toBe(1070);
    expect(res.body.totalCost).toBe(1100);
  });

  // --- Create: валидация ---

  it('400 если у позиции нет receivedAt', async () => {
    const res = await api(app)
      .post('/orders')
      .set(bearer(token))
      .send({ customerId, positions: [{ name: 'Груз', weightKg: 1 }] });
    expect(res.status).toBe(400);
  });

  it('400 при некорректном формате receivedAt', async () => {
    const res = await api(app)
      .post('/orders')
      .set(bearer(token))
      .send({
        customerId,
        positions: [{ name: 'Груз', weightKg: 1, receivedAt: '2026/07/01' }],
      });
    expect(res.status).toBe(400);
  });

  it('400 при пустом массиве positions', async () => {
    const res = await api(app)
      .post('/orders')
      .set(bearer(token))
      .send({ customerId, positions: [] });
    expect(res.status).toBe(400);
  });

  it('400 если у позиции нет ни положительного веса, ни объёма', async () => {
    const res = await api(app)
      .post('/orders')
      .set(bearer(token))
      .send({
        customerId,
        positions: [{ name: 'Пусто', receivedAt: '2026-07-01' }],
      });
    expect(res.status).toBe(400);
  });

  it('400 если ручная стоимость позиции равна нулю', async () => {
    const res = await api(app)
      .post('/orders')
      .set(bearer(token))
      .send({
        customerId,
        positions: [
          {
            name: 'Груз',
            weightKg: 1,
            freightCostOverride: 0,
            receivedAt: '2026-07-01',
          },
        ],
      });
    expect(res.status).toBe(400);
  });

  it('400 без customerId', async () => {
    const res = await api(app)
      .post('/orders')
      .set(bearer(token))
      .send({
        positions: [{ name: 'Груз', weightKg: 1, receivedAt: '2026-07-01' }],
      });
    expect(res.status).toBe(400);
  });

  // --- Create: 404 связей ---

  it('404 при несуществующем customerId', async () => {
    const res = await api(app)
      .post('/orders')
      .set(bearer(token))
      .send({
        customerId: FAKE_CUSTOMER,
        positions: [{ name: 'Груз', weightKg: 1, receivedAt: '2026-07-01' }],
      });
    expect(res.status).toBe(404);
  });

  it('404 при указанном несуществующем cityId', async () => {
    const res = await api(app)
      .post('/orders')
      .set(bearer(token))
      .send({
        customerId,
        cityId: FAKE_CITY,
        positions: [{ name: 'Груз', weightKg: 1, receivedAt: '2026-07-01' }],
      });
    expect(res.status).toBe(404);
  });

  // --- List (пагинация + фильтры) ---

  it('GET /orders возвращает пагинированный конверт data/meta', async () => {
    const res = await api(app)
      .get('/orders')
      .query({ page: 1, limit: 2 })
      .set(bearer(token));
    expect(res.status).toBe(200);
    expect(Array.isArray(res.body.data)).toBe(true);
    expect(res.body.data.length).toBeLessThanOrEqual(2);
    expect(res.body.meta).toMatchObject({ page: 1, limit: 2 });
    expect(res.body.meta.total).toBeGreaterThanOrEqual(1);
    expect(res.body.meta.totalPages).toBeGreaterThanOrEqual(1);
  });

  it('GET /orders?customerId= фильтрует по клиенту', async () => {
    const onlyId = await freshCustomerId('+7 900 000-01-00');
    await createOrder(app, token, { customerId: onlyId });
    const res = await api(app)
      .get('/orders')
      .query({ customerId: onlyId })
      .set(bearer(token));
    expect(res.status).toBe(200);
    expect(res.body.meta.total).toBe(1);
    expect(res.body.data).toHaveLength(1);
    expect(res.body.data[0].customerId).toBe(onlyId);
  });

  // --- Get one ---

  it('GET /orders/:id отдаёт заказ с positions и payments[]', async () => {
    const order = await createOrder(app, token, { customerId });
    const res = await api(app).get(`/orders/${order.id}`).set(bearer(token));
    expect(res.status).toBe(200);
    expect(res.body.id).toBe(order.id);
    expect(Array.isArray(res.body.positions)).toBe(true);
    expect(res.body.positions.length).toBe(1);
    expect(Array.isArray(res.body.payments)).toBe(true);
    expect(res.body.payments).toHaveLength(0);
    expect(res.body.paymentState).toBe('unpaid');
    expect(res.body.remaining).toBe(1000);
  });

  it('404 на GET /orders/:id с неизвестным id', async () => {
    const res = await api(app).get(`/orders/${FAKE_ORDER}`).set(bearer(token));
    expect(res.status).toBe(404);
  });

  // --- Patch ---

  it('PATCH заменяет позиции и пересчитывает freight/total', async () => {
    const order = await createOrder(app, token, { customerId }); // вес 1 -> 1000
    const res = await api(app)
      .patch(`/orders/${order.id}`)
      .set(bearer(token))
      .send({
        positions: [
          { name: 'Тяжёлый', weightKg: 100, receivedAt: '2026-07-02' },
        ],
      });
    expect(res.status).toBe(200);
    expect(res.body.positions).toHaveLength(1);
    expect(res.body.freightCost).toBe(4200);
    expect(res.body.totalCost).toBe(4200);
    expect(res.body.amountDue).toBe(4200);
  });

  it('PATCH с позицией без receivedAt -> 400', async () => {
    const order = await createOrder(app, token, { customerId });
    const res = await api(app)
      .patch(`/orders/${order.id}`)
      .set(bearer(token))
      .send({ positions: [{ name: 'X', weightKg: 5 }] });
    expect(res.status).toBe(400);
  });

  it('не удаляет старые позиции при невалидной замене без веса и объёма', async () => {
    const order = await createOrder(app, token, { customerId });
    const invalid = await api(app)
      .patch(`/orders/${order.id}`)
      .set(bearer(token))
      .send({
        positions: [{ name: 'Пусто', receivedAt: '2026-07-02' }],
      });
    expect(invalid.status).toBe(400);

    const after = await api(app).get(`/orders/${order.id}`).set(bearer(token));
    expect(after.body.positions).toHaveLength(1);
    expect(after.body.positions[0].weightKg).toBe(1);
  });

  it('PATCH paymentMethod пересчитывает cashlessFee туда и обратно', async () => {
    const order = await createOrder(app, token, {
      customerId,
      positions: [{ name: 'Груз', weightKg: 100, receivedAt: '2026-07-01' }],
    });
    expect(order.cashlessFee).toBe(0);

    const toCashless = await api(app)
      .patch(`/orders/${order.id}`)
      .set(bearer(token))
      .send({ paymentMethod: 'cashless' });
    expect(toCashless.status).toBe(200);
    expect(toCashless.body.cashlessFee).toBe(420);
    expect(toCashless.body.roundingAdjustment).toBe(30);
    expect(toCashless.body.amountDue).toBe(4650);

    const backToCash = await api(app)
      .patch(`/orders/${order.id}`)
      .set(bearer(token))
      .send({ paymentMethod: 'cash' });
    expect(backToCash.status).toBe(200);
    expect(backToCash.body.cashlessFee).toBe(0);
    expect(backToCash.body.roundingAdjustment).toBe(0);
    expect(backToCash.body.amountDue).toBe(4200);
  });

  it('PATCH deliveryCost/loaderCost пересчитывает totalCost', async () => {
    const order = await createOrder(app, token, { customerId }); // freight 1000
    const res = await api(app)
      .patch(`/orders/${order.id}`)
      .set(bearer(token))
      .send({ deliveryCost: 250, loaderCost: 150 });
    expect(res.status).toBe(200);
    expect(res.body.totalCost).toBe(1400); // 1000 + 250 + 150
    expect(res.body.amountDue).toBe(1400);
  });

  it('404 на PATCH неизвестного заказа', async () => {
    const res = await api(app)
      .patch(`/orders/${FAKE_ORDER}`)
      .set(bearer(token))
      .send({ deliveryCost: 10 });
    expect(res.status).toBe(404);
  });

  // --- Отмена позиции ---

  it('отмена позиции убирает её вес и пересчитывает freight', async () => {
    const order = await createOrder(app, token, {
      customerId,
      positions: [
        { name: 'A', weightKg: 50, receivedAt: '2026-07-01' },
        { name: 'B', weightKg: 50, receivedAt: '2026-07-01' },
      ],
    });
    expect(order.freightCost).toBe(4200); // (50+50)*42

    const pid = order.positions[0].id;
    const res = await api(app)
      .patch(`/orders/${order.id}/positions/${pid}`)
      .set(bearer(token))
      .send({ status: 'cancelled' });
    expect(res.status).toBe(200);

    const cancelled = res.body.positions.find((p: any) => p.id === pid);
    expect(cancelled.status).toBe('cancelled');
    // остаётся активной только одна позиция веса 50 -> 2100
    expect(res.body.freightCost).toBe(2100);
    expect(res.body.totalCost).toBe(2100);
    expect(res.body.amountDue).toBe(2100);
  });

  it('404 при отмене несуществующей позиции', async () => {
    const order = await createOrder(app, token, { customerId });
    const res = await api(app)
      .patch(`/orders/${order.id}/positions/${FAKE_POSITION}`)
      .set(bearer(token))
      .send({ status: 'cancelled' });
    expect(res.status).toBe(404);
  });

  // --- Delete ---

  it('DELETE /orders/:id возвращает 204 и заказ пропадает', async () => {
    const order = await createOrder(app, token, { customerId });
    const del = await api(app).delete(`/orders/${order.id}`).set(bearer(token));
    expect(del.status).toBe(204);

    const after = await api(app).get(`/orders/${order.id}`).set(bearer(token));
    expect(after.status).toBe(404);
  });

  it('404 на DELETE неизвестного заказа', async () => {
    const res = await api(app)
      .delete(`/orders/${FAKE_ORDER}`)
      .set(bearer(token));
    expect(res.status).toBe(404);
  });

  // --- Batch ---

  it('POST /orders/batch создаёт несколько заказов без ошибок', async () => {
    const res = await api(app)
      .post('/orders/batch')
      .set(bearer(token))
      .send({
        orders: [
          {
            customerId,
            positions: [{ name: 'A', weightKg: 1, receivedAt: '2026-07-01' }],
          },
          {
            customerId,
            positions: [{ name: 'B', weightKg: 100, receivedAt: '2026-07-01' }],
          },
        ],
      });
    expect(res.status).toBe(201);
    expect(res.body.created).toHaveLength(2);
    expect(res.body.errors).toHaveLength(0);
    expect(res.body.created[1].freightCost).toBe(4200);
  });

  it('POST /orders/batch собирает построчные ошибки для битых строк', async () => {
    const res = await api(app)
      .post('/orders/batch')
      .set(bearer(token))
      .send({
        orders: [
          {
            customerId,
            positions: [{ name: 'ok', weightKg: 1, receivedAt: '2026-07-01' }],
          },
          {
            customerId: FAKE_CUSTOMER, // формат валиден, но клиента нет -> ошибка строки
            positions: [{ name: 'bad', weightKg: 1, receivedAt: '2026-07-01' }],
          },
        ],
      });
    expect(res.status).toBe(201);
    expect(res.body.created).toHaveLength(1);
    expect(res.body.errors).toHaveLength(1);
    expect(res.body.errors[0].row).toBe(1);
  });

  // --- Оплаты и баланс ---

  it('оплата (pending -> confirmed) двигает paymentState, remaining и баланс клиента', async () => {
    const buyerId = await freshCustomerId('+7 900 000-02-00');
    const order = await createOrder(app, token, { customerId: buyerId }); // amountDue 1000

    // Создание заказа ещё не создаёт долг.
    const created = await api(app)
      .get(`/orders/${order.id}`)
      .set(bearer(token));
    expect(created.body.customer.balance).toBe(0);

    // Записать оплату — по умолчанию не подтверждена.
    const paid = await api(app)
      .post(`/orders/${order.id}/payments`)
      .set(bearer(token))
      .send({ amount: 1000 });
    expect(paid.status).toBe(201);
    expect(paid.body.paidPending).toBe(1000);
    expect(paid.body.paidConfirmed).toBe(0);
    expect(paid.body.remaining).toBe(1000);
    expect(paid.body.paymentState).toBe('awaiting');
    expect(paid.body.customer.balance).toBe(-1000); // charge активирован записью оплаты
    expect(paid.body.payments).toHaveLength(1);

    const paymentId = paid.body.payments[0].id;
    const confirmed = await api(app)
      .post(`/orders/${order.id}/payments/${paymentId}/confirm`)
      .set(bearer(token));
    expect(confirmed.status).toBe(201);
    expect(confirmed.body.paidConfirmed).toBe(1000);
    expect(confirmed.body.remaining).toBe(0);
    expect(confirmed.body.paymentState).toBe('paid');
    expect(confirmed.body.customer.balance).toBe(0); // долг закрыт
  });
});

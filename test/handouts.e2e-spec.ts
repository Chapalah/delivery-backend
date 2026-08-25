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

// Валидный UUID v4, которого заведомо нет в БД — для проверок 404.
const MISSING_UUID = '00000000-0000-4000-8000-000000000000';

describe('handouts (e2e)', () => {
  let app: INestApplication;
  let token: string; // первый пользователь -> admin (для handouts достаточно любого)
  let userId: string;

  beforeAll(async () => {
    app = await createTestApp();
    const admin = await registerAndLogin(app);
    token = admin.token;
    userId = admin.user.id;
  });

  afterAll(async () => {
    await app.close();
  });

  // --- Хелперы поверх реальных эндпоинтов ---

  const createHandout = (cityId: string, date = '2026-07-10') =>
    api(app).post('/handouts').set(bearer(token)).send({ cityId, date });

  const getHandout = (id: string) =>
    api(app).get(`/handouts/${id}`).set(bearer(token));

  const assign = (id: string, orderIds: string[]) =>
    api(app)
      .post(`/handouts/${id}/orders`)
      .set(bearer(token))
      .send({ orderIds });

  const reorder = (id: string, orderIds: string[]) =>
    api(app)
      .patch(`/handouts/${id}/orders`)
      .set(bearer(token))
      .send({ orderIds });

  // Оплатить заказ (по умолчанию не подтверждена) -> вернуть id движения.
  async function addPayment(orderId: string, amount: number): Promise<string> {
    const res = await api(app)
      .post(`/orders/${orderId}/payments`)
      .set(bearer(token))
      .send({ amount });
    expect(res.status).toBe(201);
    const payments = res.body.payments as Array<{ id: string }>;
    return payments[payments.length - 1].id;
  }

  const confirmPayment = (orderId: string, paymentId: string) =>
    api(app)
      .post(`/orders/${orderId}/payments/${paymentId}/confirm`)
      .set(bearer(token));

  // ============================================================
  describe('auth', () => {
    it('GET /handouts without token -> 401', async () => {
      await api(app).get('/handouts').expect(401);
    });

    it('POST /handouts without token -> 401', async () => {
      await api(app)
        .post('/handouts')
        .send({ cityId: MISSING_UUID, date: '2026-07-10' })
        .expect(401);
    });
  });

  // ============================================================
  describe('create + validation', () => {
    let cityId: string;

    beforeAll(async () => {
      cityId = (await createCity(app, token, 'Handout-Create')).id;
    });

    it('creates an open handout with empty summary', async () => {
      const res = await createHandout(cityId, '2026-07-11');
      expect(res.status).toBe(201);
      expect(res.body.id).toBeDefined();
      expect(res.body.cityId).toBe(cityId);
      expect(res.body.date).toBe('2026-07-11');
      expect(res.body.status).toBe('open');
      expect(res.body.summary).toMatchObject({
        ordersCount: 0,
        totalWeight: 0,
        totalVolumeM3: 0,
        totalPlaces: 0,
        totalSum: 0,
        paidSum: 0,
        debtSum: 0,
        debtCount: 0,
      });
    });

    it('missing cityId -> 400', async () => {
      await api(app)
        .post('/handouts')
        .set(bearer(token))
        .send({ date: '2026-07-10' })
        .expect(400);
    });

    it('invalid cityId (not a uuid) -> 400', async () => {
      await api(app)
        .post('/handouts')
        .set(bearer(token))
        .send({ cityId: 'nope', date: '2026-07-10' })
        .expect(400);
    });

    it('invalid date -> 400', async () => {
      await api(app)
        .post('/handouts')
        .set(bearer(token))
        .send({ cityId, date: 'not-a-date' })
        .expect(400);
    });

    it('unknown city -> 404', async () => {
      await createHandout(MISSING_UUID).expect(404);
    });

    it('GET unknown handout -> 404', async () => {
      await getHandout(MISSING_UUID).expect(404);
    });

    it('GET with malformed id -> 400 (ParseUUIDPipe)', async () => {
      await api(app).get('/handouts/not-a-uuid').set(bearer(token)).expect(400);
    });
  });

  // ============================================================
  describe('assign / unassign, live summary, payments, list', () => {
    let cityId: string;
    let handoutId: string;
    let orderA: string; // вес 1 -> amountDue 1000
    let orderB: string; // вес 100, 3 места -> amountDue 4200
    let paymentB: string;

    beforeAll(async () => {
      cityId = (await createCity(app, token, 'Handout-Assign')).id;
      const customer = await createCustomer(app, token, {
        fullName: 'Иван Клиент',
        phone: '+7 900 000-00-01',
      });

      // A: дефолтная позиция (вес 1) -> freight max(42,1000)=1000
      const a = await createOrder(app, token, { customerId: customer.id });
      orderA = a.id;
      expect(a.amountDue).toBe(1000);

      // B: вес 100, 3 места -> freight max(4200,1000)=4200
      const b = await createOrder(app, token, {
        customerId: customer.id,
        positions: [
          {
            name: 'Тяжёлый',
            weightKg: 100,
            placesCount: 3,
            receivedAt: '2026-07-01',
          },
        ],
      });
      orderB = b.id;
      expect(b.amountDue).toBe(4200);

      handoutId = (await createHandout(cityId, '2026-07-12')).body.id;
    });

    it('assign existing orders and compute live detail summary', async () => {
      const res = await assign(handoutId, [orderA, orderB]);
      expect(res.status).toBe(201);
      expect(res.body.orders.map((o: { id: string }) => o.id)).toEqual([
        orderA,
        orderB,
      ]);
      expect(
        res.body.orders.map(
          (o: { handoutPosition: number }) => o.handoutPosition,
        ),
      ).toEqual([0, 1]);
      expect(res.body.orders[0]).toMatchObject({
        id: orderA,
        paidConfirmed: 0,
        paidPending: 0,
        remaining: 1000,
        paymentState: 'unpaid',
        customer: { balance: 0 },
      });
      expect(res.body.orders[1]).toMatchObject({
        id: orderB,
        paidConfirmed: 0,
        paidPending: 0,
        remaining: 4200,
        paymentState: 'unpaid',
        customer: { balance: 0 },
      });
      expect(res.body.summary).toMatchObject({
        ordersCount: 2,
        deliveredCount: 0,
        totalWeight: 101,
        totalPlaces: 3,
        totalSum: 5200,
        paidSum: 0,
        debtSum: 0,
        debtCount: 0,
      });
    });

    it('assign with empty orderIds -> 400', async () => {
      await api(app)
        .post(`/handouts/${handoutId}/orders`)
        .set(bearer(token))
        .send({ orderIds: [] })
        .expect(400);
    });

    it('assign to unknown handout -> 404', async () => {
      await assign(MISSING_UUID, [orderA]).expect(404);
    });

    it('drag&drop reorders all orders and GET preserves the order', async () => {
      const changed = await reorder(handoutId, [orderB, orderA]).expect(200);
      expect(changed.body.orders.map((o: { id: string }) => o.id)).toEqual([
        orderB,
        orderA,
      ]);
      expect(
        changed.body.orders.map(
          (o: { handoutPosition: number }) => o.handoutPosition,
        ),
      ).toEqual([0, 1]);

      const detail = await getHandout(handoutId).expect(200);
      expect(detail.body.orders.map((o: { id: string }) => o.id)).toEqual([
        orderB,
        orderA,
      ]);
    });

    it('reorder requires the complete current set without duplicates', async () => {
      await reorder(handoutId, [orderB]).expect(400);
      await reorder(handoutId, [orderB, orderB]).expect(400);
      await reorder(handoutId, [orderB, MISSING_UUID]).expect(400);
    });

    it('first unconfirmed payment activates debt for its order', async () => {
      paymentB = await addPayment(orderB, 4200);
      const res = await getHandout(handoutId).expect(200);
      // У B появился charge, но pending-оплата его ещё не покрывает. A пока не начислен.
      expect(res.body.summary.paidSum).toBe(0);
      expect(res.body.summary.debtSum).toBe(4200);
      expect(res.body.summary.debtCount).toBe(1);
      const hydratedOrder = res.body.orders.find(
        (order: { id: string }) => order.id === orderB,
      );
      expect(hydratedOrder).toMatchObject({
        paidConfirmed: 0,
        paidPending: 4200,
        remaining: 4200,
        paymentState: 'awaiting',
        customer: { balance: -4200 },
      });
    });

    it('confirming payment updates paidSum/debtSum', async () => {
      await confirmPayment(orderB, paymentB).expect(201);
      const res = await getHandout(handoutId).expect(200);
      // B полностью оплачен, A не имеет charge — долга в сводке нет.
      expect(res.body.summary).toMatchObject({
        ordersCount: 2,
        deliveredCount: 0,
        totalWeight: 101,
        totalPlaces: 3,
        totalSum: 5200,
        paidSum: 4200,
        debtSum: 0,
        debtCount: 0,
      });
      const hydratedOrder = res.body.orders.find(
        (order: { id: string }) => order.id === orderB,
      );
      expect(hydratedOrder).toMatchObject({
        paidConfirmed: 4200,
        paidPending: 0,
        remaining: 0,
        paymentState: 'paid',
        customer: { balance: 0 },
      });
    });

    it('list summary matches detail summary', async () => {
      const list = await api(app)
        .get('/handouts')
        .query({ cityId, status: 'open' })
        .set(bearer(token))
        .expect(200);
      expect(list.body.data).toHaveLength(1);
      const detail = await getHandout(handoutId).expect(200);
      expect(list.body.data[0].summary).toEqual(detail.body.summary);
    });

    it('unassign an order and recompute the summary -> 204', async () => {
      await api(app)
        .delete(`/handouts/${handoutId}/orders/${orderA}`)
        .set(bearer(token))
        .expect(204);
      const res = await getHandout(handoutId).expect(200);
      // Остался только B: полностью оплачен, без долга.
      expect(res.body.summary).toMatchObject({
        ordersCount: 1,
        deliveredCount: 0,
        totalWeight: 100,
        totalPlaces: 3,
        totalSum: 4200,
        paidSum: 4200,
        debtSum: 0,
        debtCount: 0,
      });
    });

    it('unassign on unknown handout -> 404', async () => {
      await api(app)
        .delete(`/handouts/${MISSING_UUID}/orders/${orderB}`)
        .set(bearer(token))
        .expect(404);
    });
  });

  // ============================================================
  describe('close freezes lines + summary, then conflicts', () => {
    let cityId: string;
    let handoutId: string;
    let orderId: string;
    let frozen: Record<string, number>;

    beforeAll(async () => {
      cityId = (await createCity(app, token, 'Handout-Close')).id;
      const customer = await createCustomer(app, token, {
        fullName: 'Пётр Клиент',
        phone: '+7 900 000-00-02',
      });
      const order = await createOrder(app, token, { customerId: customer.id });
      orderId = order.id; // amountDue 1000

      handoutId = (await createHandout(cityId, '2026-07-13')).body.id;
      await assign(handoutId, [orderId]);

      // Частичная подтверждённая оплата до закрытия: 400 из 1000.
      const pid = await addPayment(orderId, 400);
      await confirmPayment(orderId, pid).expect(201);
    });

    it('close snapshots the summary and lines', async () => {
      const res = await api(app)
        .post(`/handouts/${handoutId}/close`)
        .set(bearer(token));
      expect(res.status).toBe(201);
      expect(res.body.status).toBe('closed');
      expect(res.body.closedById).toBe(userId);
      expect(res.body.closedAt).toBeTruthy();

      frozen = res.body.summary;
      expect(frozen).toMatchObject({
        ordersCount: 1,
        deliveredCount: 0,
        totalWeight: 1,
        totalPlaces: 0,
        totalSum: 1000,
        paidSum: 400,
        debtSum: 600,
        debtCount: 1,
      });

      // Слепок строк — по одной на заказ.
      expect(res.body.lines).toHaveLength(1);
      const line = res.body.lines[0];
      expect(line.orderId).toBe(orderId);
      expect(line.handoutPosition).toBe(0);
      expect(line.totalCost).toBe(1000); // к оплате на момент закрытия
      expect(line.weightKg).toBe(1);
      expect(line.volumeM3).toBe(0);
      expect(line.paymentStatus).toBe('partial'); // 400 из 1000
    });

    it('keeps cargo snapshot but refreshes financial summary after close', async () => {
      // Доплачиваем и подтверждаем оставшиеся 600 -> живой заказ теперь оплачен полностью.
      const pid = await addPayment(orderId, 600);
      await confirmPayment(orderId, pid).expect(201);

      const res = await getHandout(handoutId).expect(200);
      expect(res.body.status).toBe('closed');
      // Замороженная сводка не пересчитывается — документ помнит, как было.
      expect(res.body.summary).toMatchObject({
        ordersCount: frozen.ordersCount,
        totalWeight: frozen.totalWeight,
        totalPlaces: frozen.totalPlaces,
        totalSum: frozen.totalSum,
        paidSum: 1000,
        appliedToOrdersSum: 1000,
        debtSum: 0,
        debtCount: 0,
      });
      expect(res.body.lines[0].paymentStatus).toBe('partial');
    });

    it('assigning to a closed handout -> 409', async () => {
      const other = await createOrder(app, token, {
        customerId: (
          await createCustomer(app, token, {
            fullName: 'Ещё Клиент',
            phone: '+7 900 000-00-03',
          })
        ).id,
      });
      await assign(handoutId, [other.id]).expect(409);
    });

    it('unassigning from a closed handout -> 409', async () => {
      await api(app)
        .delete(`/handouts/${handoutId}/orders/${orderId}`)
        .set(bearer(token))
        .expect(409);
    });

    it('reordering a closed handout -> 409', async () => {
      await reorder(handoutId, [orderId]).expect(409);
    });

    it('closing an already closed handout -> 409', async () => {
      await api(app)
        .post(`/handouts/${handoutId}/close`)
        .set(bearer(token))
        .expect(409);
    });
  });

  // ============================================================
  describe('payment method aggregates and expenses', () => {
    it('updates closed financial summary while preserving cargo lines', async () => {
      const cityId = (await createCity(app, token, 'Handout-Finance')).id;
      const customer = await createCustomer(app, token, {
        fullName: 'Finance Customer',
        phone: '+7 900 000-00-06',
      });
      const cashOrder = await createOrder(app, token, {
        customerId: customer.id,
      });
      const cashlessOrder = await createOrder(app, token, {
        customerId: customer.id,
      });
      const handoutId = (await createHandout(cityId, '2026-07-16')).body.id;
      await assign(handoutId, [cashOrder.id, cashlessOrder.id]).expect(201);

      await api(app)
        .post(`/orders/${cashOrder.id}/payments`)
        .set(bearer(token))
        .send({
          amount: 1200,
          method: 'cash',
          overpaymentAction: 'tip',
        })
        .expect(201);
      const pending = await api(app)
        .post(`/orders/${cashlessOrder.id}/payments`)
        .set(bearer(token))
        .send({
          amount: 1300,
          method: 'cashless',
          overpaymentAction: 'tip',
        })
        .expect(201);
      const pendingId = pending.body.payments[0].id;
      await api(app)
        .post(`/handouts/${handoutId}/expenses`)
        .set(bearer(token))
        .send({ category: 'fuel', amount: 300, comment: 'топливо' })
        .expect(201);

      const closed = await api(app)
        .post(`/handouts/${handoutId}/close`)
        .set(bearer(token))
        .expect(201);
      expect(closed.body.summary).toMatchObject({
        paidSum: 1200,
        cashConfirmedSum: 1200,
        cashlessConfirmedSum: 0,
        cashlessPendingSum: 1300,
        appliedToOrdersSum: 1000,
        balanceRepaymentSum: 0,
        tipsSum: 200,
        expensesSum: 300,
        netCashSum: 900,
      });
      const frozenLines = closed.body.lines;

      await confirmPayment(cashlessOrder.id, pendingId).expect(201);
      const refreshed = await getHandout(handoutId).expect(200);
      expect(refreshed.body.lines).toEqual(frozenLines);
      expect(refreshed.body.summary).toMatchObject({
        paidSum: 2500,
        cashConfirmedSum: 1200,
        cashlessConfirmedSum: 1300,
        cashlessPendingSum: 0,
        appliedToOrdersSum: 2100,
        balanceRepaymentSum: 0,
        tipsSum: 400,
        expensesSum: 300,
        netCashSum: 900,
      });
    });
  });

  describe('order notes hydration', () => {
    it('returns latestNote and notesCount for every live order', async () => {
      const cityId = (await createCity(app, token, 'Handout-Notes')).id;
      const customer = await createCustomer(app, token, {
        fullName: 'Notes Customer',
        phone: '+7 900 000-00-05',
      });
      const order = await createOrder(app, token, { customerId: customer.id });
      const handoutId = (await createHandout(cityId, '2026-07-15')).body.id;
      await assign(handoutId, [order.id]).expect(201);

      await api(app)
        .post(`/orders/${order.id}/notes`)
        .set(bearer(token))
        .send({ body: 'первая' })
        .expect(201);
      const latest = await api(app)
        .post(`/orders/${order.id}/notes`)
        .set(bearer(token))
        .send({ body: 'последняя' })
        .expect(201);

      const detail = await getHandout(handoutId).expect(200);
      expect(detail.body.orders[0].notesCount).toBe(2);
      expect(detail.body.orders[0].latestNote).toMatchObject({
        id: latest.body.id,
        body: 'последняя',
        orderId: order.id,
      });
      expect(detail.body.orders[0].latestNote.author.id).toBe(userId);
      expect(detail.body.orders[0].latestNote.updatedAt).toBeDefined();
    });
  });

  describe('volume snapshot', () => {
    it('aggregates volume in open summary and freezes it in a closed line', async () => {
      const cityId = (await createCity(app, token, 'Handout-Volume')).id;
      const customer = await createCustomer(app, token, {
        fullName: 'Volume Handout Customer',
        phone: '+7 900 000-00-16',
      });
      const order = await createOrder(app, token, {
        customerId: customer.id,
        positions: [
          {
            name: 'Кубы',
            volumeM3: 0.8,
            freightCostOverride: 3300,
            receivedAt: '2026-08-24',
          },
        ],
      });
      expect(order.id).toBeDefined();
      const handout = await createHandout(cityId, '2026-08-25');
      expect(handout.status).toBe(201);
      const id = handout.body.id as string;

      const open = await assign(id, [order.id]).expect(201);
      expect(open.body.summary).toMatchObject({
        totalWeight: 0,
        totalVolumeM3: 0.8,
        totalSum: 3300,
      });

      const closed = await api(app)
        .post(`/handouts/${id}/close`)
        .set(bearer(token))
        .expect(201);
      expect(closed.body.summary.totalVolumeM3).toBe(0.8);
      expect(closed.body.lines[0]).toMatchObject({
        weightKg: 0,
        volumeM3: 0.8,
        totalCost: 3300,
      });
    });
  });

  describe('remove', () => {
    it('deletes a handout and clears handoutId/position on its orders', async () => {
      const cityId = (await createCity(app, token, 'Handout-Remove')).id;
      const id = (await createHandout(cityId, '2026-07-14')).body.id;
      const customer = await createCustomer(app, token, {
        fullName: 'Remove Handout Customer',
        phone: '+7 900 000-00-04',
      });
      const order = await createOrder(app, token, { customerId: customer.id });
      await assign(id, [order.id]).expect(201);

      await api(app).delete(`/handouts/${id}`).set(bearer(token)).expect(204);
      await getHandout(id).expect(404);
      const orderAfter = await api(app)
        .get(`/orders/${order.id}`)
        .set(bearer(token))
        .expect(200);
      expect(orderAfter.body.handoutId).toBeNull();
      expect(orderAfter.body.handoutPosition).toBeNull();
    });

    it('deleting an unknown handout -> 404', async () => {
      await api(app)
        .delete(`/handouts/${MISSING_UUID}`)
        .set(bearer(token))
        .expect(404);
    });
  });
});

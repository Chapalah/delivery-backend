import { INestApplication } from '@nestjs/common';

import {
  api,
  bearer,
  createCustomer,
  createOrder,
  createTestApp,
  registerAndLogin,
} from './utils/harness';

// Валидный, но заведомо отсутствующий UUID (для 404 сквозь ParseUUIDPipe).
const MISSING_UUID = '00000000-0000-4000-8000-000000000000';

// Заказ с весом 100 по дефолтному тарифу 42 => freight = max(4200, 1000) = 4200.
// amountDue = 4200, charge = -4200. Удобные круглые числа для арифметики баланса.
const HEAVY = [{ name: 'Груз', weightKg: 100, receivedAt: '2026-07-01' }];
const DUE = 4200;
const CASHLESS_DUE = 4650;

describe('payments + balance (e2e)', () => {
  let app: INestApplication;
  let staffToken: string;
  let adminToken: string; // первый пользователь в чистой схеме => admin

  beforeAll(async () => {
    app = await createTestApp();
    adminToken = (await registerAndLogin(app)).token;
    staffToken = (await registerAndLogin(app)).token;
  });

  afterAll(async () => {
    await app.close();
  });

  // --- helpers, завязанные на app/adminToken ---

  // Уникальный телефон на клиента (последние 10 цифр канона => уникальны по seq).
  let phoneSeq = 0;
  const mkCustomer = async (name: string) =>
    createCustomer(app, adminToken, {
      fullName: name,
      phone: `+79${String(++phoneSeq).padStart(9, '0')}`,
    });

  const mkOrder = (customerId: string) =>
    createOrder(app, adminToken, { customerId, positions: HEAVY });

  const addPayment = (
    orderId: string,
    amount: number,
    token = adminToken,
    extra: Record<string, unknown> = {},
  ) =>
    api(app)
      .post(`/orders/${orderId}/payments`)
      .set(bearer(token))
      .send({ amount, ...extra });

  const confirmPayment = (
    orderId: string,
    paymentId: string,
    token = adminToken,
  ) =>
    api(app)
      .post(`/orders/${orderId}/payments/${paymentId}/confirm`)
      .set(bearer(token))
      .send();

  const lastPaymentId = (orderBody: any): string =>
    orderBody.payments[orderBody.payments.length - 1].id;

  // ===================================================================
  describe('auth', () => {
    it('GET /payments without token -> 401', async () => {
      await api(app).get('/payments').expect(401);
    });

    it('POST /orders/:id/payments without token -> 401', async () => {
      const c = await mkCustomer('Auth Pay');
      const o = await mkOrder(c.id);
      await api(app)
        .post(`/orders/${o.id}/payments`)
        .send({ amount: 100 })
        .expect(401);
    });

    it('POST /customers/:id/adjustments without token -> 401', async () => {
      const c = await mkCustomer('Auth Adj');
      await api(app)
        .post(`/customers/${c.id}/adjustments`)
        .send({ amount: 100, comment: 'x' })
        .expect(401);
    });

    it('payments/adjustments are NOT admin-only: a regular user can record + confirm', async () => {
      const staff = await registerAndLogin(app); // второй пользователь => role user
      expect(staff.user.role).toBe('user');

      const c = await mkCustomer('Staff Cust');
      const o = await mkOrder(c.id);

      const pay = await addPayment(o.id, 500, staff.token).expect(201);
      const pid = lastPaymentId(pay.body);
      await confirmPayment(o.id, pid, staff.token).expect(201);

      const adj = await api(app)
        .post(`/customers/${c.id}/adjustments`)
        .set(bearer(staff.token))
        .send({ amount: 50, comment: 'от сотрудника' })
        .expect(201);
      expect(typeof adj.body.balance).toBe('number');
    });
  });

  // ===================================================================
  describe('payments registry', () => {
    it('lists and filters cashless payments; meta.total can drive the sidebar badge', async () => {
      const customer = await mkCustomer('Payment Queue Badge Unique');

      const pendingOrder = await mkOrder(customer.id);
      const pending = await addPayment(pendingOrder.id, 100, adminToken, {
        method: 'cashless',
      }).expect(201);
      const pendingId = lastPaymentId(pending.body);

      const confirmedOrder = await mkOrder(customer.id);
      const confirmed = await addPayment(confirmedOrder.id, 200, adminToken, {
        method: 'cashless',
      }).expect(201);
      const confirmedId = lastPaymentId(confirmed.body);
      await confirmPayment(confirmedOrder.id, confirmedId).expect(201);

      const cashOrder = await mkOrder(customer.id);
      await addPayment(cashOrder.id, 300, adminToken, {
        method: 'cash',
      }).expect(201);

      const pendingList = await api(app)
        .get('/payments')
        .query({
          method: 'cashless',
          confirmed: false,
          search: 'Queue Badge Unique',
          page: 1,
          limit: 1,
        })
        .set(bearer(adminToken))
        .expect(200);

      expect(pendingList.body.meta).toEqual({
        total: 1,
        page: 1,
        limit: 1,
        totalPages: 1,
      });
      expect(pendingList.body.data).toHaveLength(1);
      expect(pendingList.body.data[0]).toMatchObject({
        id: pendingId,
        orderId: pendingOrder.id,
        customerId: customer.id,
        amount: 100,
        method: 'cashless',
        confirmed: false,
        customer: {
          id: customer.id,
          fullName: 'Payment Queue Badge Unique',
        },
        order: {
          id: pendingOrder.id,
          paymentMethod: 'cashless',
        },
      });
      expect(pendingList.body.data[0].createdBy.password).toBeUndefined();

      const confirmedList = await api(app)
        .get('/payments')
        .query({
          method: 'cashless',
          confirmed: true,
          search: 'Queue Badge Unique',
        })
        .set(bearer(adminToken))
        .expect(200);
      expect(confirmedList.body.meta.total).toBe(1);
      expect(confirmedList.body.data[0]).toMatchObject({
        id: confirmedId,
        confirmed: true,
      });

      const allCashless = await api(app)
        .get('/payments')
        .query({ method: 'cashless', search: 'Queue Badge Unique' })
        .set(bearer(adminToken))
        .expect(200);
      expect(allCashless.body.meta.total).toBe(2);
    });

    it('rejects an invalid confirmed filter', async () => {
      await api(app)
        .get('/payments')
        .query({ confirmed: 'not-a-boolean' })
        .set(bearer(adminToken))
        .expect(400);
    });
  });

  // ===================================================================
  describe('payment lifecycle: pending -> confirm', () => {
    it('order starts unpaid without debt; charge is not posted on creation', async () => {
      const c = await mkCustomer('Cycle Unpaid');
      const o = await mkOrder(c.id);
      expect(o.amountDue).toBe(DUE);
      expect(o.customer.balance).toBe(0);

      const res = await api(app)
        .get(`/orders/${o.id}`)
        .set(bearer(adminToken))
        .expect(200);
      expect(res.body.paymentState).toBe('unpaid');
      expect(res.body.paidConfirmed).toBe(0);
      expect(res.body.paidPending).toBe(0);
      expect(res.body.remaining).toBe(DUE);
    });

    it('POST payment activates charge; pending payment does not cover it yet', async () => {
      const c = await mkCustomer('Cycle Pending');
      const o = await mkOrder(c.id);

      const res = await addPayment(o.id, DUE).expect(201);
      expect(res.body.paidPending).toBe(DUE);
      expect(res.body.paidConfirmed).toBe(0);
      expect(res.body.remaining).toBe(DUE); // remaining = amountDue - paidConfirmed
      expect(res.body.paymentState).toBe('awaiting');
      expect(res.body.customer.balance).toBe(-DUE); // charge уже есть, pending его не покрывает

      expect(res.body.payments).toHaveLength(1);
      expect(res.body.payments[0].confirmed).toBe(false);
      expect(res.body.payments[0].amount).toBe(DUE);
    });

    it('cashless + markDelivered delivers order but covers debt only after confirmation', async () => {
      const c = await mkCustomer('Cycle Confirm');
      const o = await createOrder(app, adminToken, {
        customerId: c.id,
        positions: HEAVY,
        paymentMethod: 'cashless',
      });
      expect(o.amountDue).toBe(CASHLESS_DUE);
      const pay = await addPayment(o.id, CASHLESS_DUE, adminToken, {
        method: 'cashless',
        markDelivered: true,
      }).expect(201);
      expect(pay.body.status).toBe('delivered');
      expect(pay.body.paidPending).toBe(CASHLESS_DUE);
      expect(pay.body.customer.balance).toBe(-CASHLESS_DUE);
      const pid = lastPaymentId(pay.body);

      const res = await confirmPayment(o.id, pid).expect(201);
      expect(res.body.paidConfirmed).toBe(CASHLESS_DUE);
      expect(res.body.paidPending).toBe(0);
      expect(res.body.remaining).toBe(0);
      expect(res.body.paymentState).toBe('paid');
      expect(res.body.customer.balance).toBe(0); // charge -4650 + payment +4650
      expect(res.body.payments[0].confirmed).toBe(true);
    });

    it('cash + markDelivered confirms immediately and changes status atomically', async () => {
      const c = await mkCustomer('Cycle Cash');
      const o = await mkOrder(c.id);

      const res = await addPayment(o.id, 1000, adminToken, {
        method: 'cash',
        markDelivered: true,
      }).expect(201);

      expect(res.body.status).toBe('delivered');
      expect(res.body.paidConfirmed).toBe(1000);
      expect(res.body.paidPending).toBe(0);
      expect(res.body.paymentState).toBe('partial');
      expect(res.body.customer.balance).toBe(-(DUE - 1000));
      expect(res.body.payments[0].confirmed).toBe(true);
    });

    it('amount 0 + markDelivered delivers the order as full debt without a payment row', async () => {
      const c = await mkCustomer('Cycle Full Debt');
      const o = await mkOrder(c.id);

      const res = await addPayment(o.id, 0, adminToken, {
        method: 'cash',
        markDelivered: true,
      }).expect(201);

      expect(res.body.status).toBe('delivered');
      expect(res.body.amountDue).toBe(DUE);
      expect(res.body.paidConfirmed).toBe(0);
      expect(res.body.paidPending).toBe(0);
      expect(res.body.remaining).toBe(DUE);
      expect(res.body.paymentState).toBe('unpaid');
      expect(res.body.customer.balance).toBe(-DUE);
      expect(res.body.payments).toEqual([]);
    });

    it('cashless full debt includes the fee but creates nothing to confirm', async () => {
      const c = await mkCustomer('Cycle Cashless Full Debt');
      const o = await mkOrder(c.id);

      const res = await addPayment(o.id, 0, adminToken, {
        method: 'cashless',
        markDelivered: true,
      }).expect(201);

      expect(res.body.status).toBe('delivered');
      expect(res.body.paymentMethod).toBe('cashless');
      expect(res.body.cashlessFee).toBe(420);
      expect(res.body.roundingAdjustment).toBe(30);
      expect(res.body.amountDue).toBe(CASHLESS_DUE);
      expect(res.body.remaining).toBe(CASHLESS_DUE);
      expect(res.body.paymentState).toBe('unpaid');
      expect(res.body.customer.balance).toBe(-CASHLESS_DUE);
      expect(res.body.payments).toEqual([]);
    });

    it('markDelivered rejects a repeated delivery attempt without adding another payment', async () => {
      const c = await mkCustomer('Cycle Retry');
      const o = await mkOrder(c.id);
      await addPayment(o.id, 100, adminToken, {
        method: 'cash',
        markDelivered: true,
      }).expect(201);
      await addPayment(o.id, 100, adminToken, {
        method: 'cash',
        markDelivered: true,
      }).expect(409);

      const detail = await api(app)
        .get(`/orders/${o.id}`)
        .set(bearer(adminToken))
        .expect(200);
      expect(detail.body.payments).toHaveLength(1);
    });

    it('confirm an already-confirmed payment -> 409', async () => {
      const c = await mkCustomer('Cycle Double');
      const o = await mkOrder(c.id);
      const pay = await addPayment(o.id, DUE).expect(201);
      const pid = lastPaymentId(pay.body);
      await confirmPayment(o.id, pid).expect(201);
      await confirmPayment(o.id, pid).expect(409);
    });

    it('partial payment -> state partial, remaining reduced, balance partly covered', async () => {
      const c = await mkCustomer('Cycle Partial');
      const o = await mkOrder(c.id);
      const pay = await addPayment(o.id, 1000).expect(201);
      const pid = lastPaymentId(pay.body);

      const res = await confirmPayment(o.id, pid).expect(201);
      expect(res.body.paidConfirmed).toBe(1000);
      expect(res.body.remaining).toBe(DUE - 1000); // 3200
      expect(res.body.paymentState).toBe('partial');
      expect(res.body.customer.balance).toBe(-(DUE - 1000)); // -3200
    });
  });

  // ===================================================================
  describe('deleting payments', () => {
    it('DELETE a PENDING payment -> 200, resets to unpaid, balance untouched', async () => {
      const c = await mkCustomer('Del Pending');
      const o = await mkOrder(c.id);
      const pay = await addPayment(o.id, 800).expect(201);
      const pid = lastPaymentId(pay.body);
      expect(pay.body.paymentState).toBe('awaiting');

      const res = await api(app)
        .delete(`/orders/${o.id}/payments/${pid}`)
        .set(bearer(adminToken))
        .expect(200);
      expect(res.body.paidPending).toBe(0);
      expect(res.body.paymentState).toBe('unpaid');
      expect(res.body.customer.balance).toBe(-DUE); // баланс не менялся
      expect(res.body.payments).toHaveLength(0);
    });

    it('DELETE a CONFIRMED payment -> 400 (нельзя, только корректировкой)', async () => {
      const c = await mkCustomer('Del Confirmed');
      const o = await mkOrder(c.id);
      const pay = await addPayment(o.id, DUE).expect(201);
      const pid = lastPaymentId(pay.body);
      await confirmPayment(o.id, pid).expect(201);

      await api(app)
        .delete(`/orders/${o.id}/payments/${pid}`)
        .set(bearer(adminToken))
        .expect(400);
    });

    it('DELETE a non-existent payment -> 404', async () => {
      const c = await mkCustomer('Del Missing');
      const o = await mkOrder(c.id);
      await api(app)
        .delete(`/orders/${o.id}/payments/${MISSING_UUID}`)
        .set(bearer(adminToken))
        .expect(404);
    });
  });

  // ===================================================================
  describe('overpay -> credit, and credit carrying to next order', () => {
    it('overpay: order payment is capped and excess becomes credit', async () => {
      const c = await mkCustomer('Overpay');
      const o = await mkOrder(c.id);
      const pay = await addPayment(o.id, 5000).expect(201);
      const pid = lastPaymentId(pay.body);

      const res = await confirmPayment(o.id, pid).expect(201);
      expect(res.body.paidConfirmed).toBe(DUE);
      expect(res.body.remaining).toBe(0);
      expect(res.body.paymentState).toBe('paid');
      expect(res.body.customer.balance).toBe(5000 - DUE); // +800 credit
    });

    it('credit carries: a second order charge nets against the credit balance', async () => {
      const c = await mkCustomer('Credit Carry');
      const o1 = await mkOrder(c.id);
      const pay = await addPayment(o1.id, 5000).expect(201);
      await confirmPayment(o1.id, lastPaymentId(pay.body)).expect(201); // balance +800

      // Само создание второго заказа не начисляет долг.
      const o2 = await mkOrder(c.id);
      expect(o2.customer.balance).toBe(5000 - DUE); // +800

      // Первая запись оплаты активирует charge второго заказа; pending в баланс не входит.
      const activated = await addPayment(o2.id, 1).expect(201);
      expect(activated.body.customer.balance).toBe(5000 - DUE - DUE); // -3400

      const detail = await api(app)
        .get(`/customers/${c.id}`)
        .set(bearer(adminToken))
        .expect(200);
      expect(detail.body.balance).toBe(5000 - DUE - DUE);
    });
  });

  // ===================================================================
  describe('payment validation & 404', () => {
    let orderId: string;
    beforeAll(async () => {
      const c = await mkCustomer('Pay Validation');
      orderId = (await mkOrder(c.id)).id;
    });

    it('amount 0 without markDelivered -> 400', async () => {
      await addPayment(orderId, 0).expect(400);
    });
    it('negative amount -> 400', async () => {
      await addPayment(orderId, -100).expect(400);
    });
    it('missing amount -> 400', async () => {
      await api(app)
        .post(`/orders/${orderId}/payments`)
        .set(bearer(adminToken))
        .send({})
        .expect(400);
    });
    it('amount with >2 decimals -> 400', async () => {
      await api(app)
        .post(`/orders/${orderId}/payments`)
        .set(bearer(adminToken))
        .send({ amount: 10.123 })
        .expect(400);
    });
    it('payment on a non-existent order -> 404', async () => {
      await addPayment(MISSING_UUID, 100).expect(404);
    });
    it('confirm a non-existent payment -> 404', async () => {
      await confirmPayment(orderId, MISSING_UUID).expect(404);
    });
  });

  // ===================================================================
  describe('manual balance adjustments', () => {
    let customerId: string;
    beforeAll(async () => {
      customerId = (await mkCustomer('Adjust Me')).id;
    });

    it('amount 0 -> 400', async () => {
      await api(app)
        .post(`/customers/${customerId}/adjustments`)
        .set(bearer(adminToken))
        .send({ amount: 0, comment: 'noop' })
        .expect(400);
    });

    it('missing comment -> 400 (comment required)', async () => {
      await api(app)
        .post(`/customers/${customerId}/adjustments`)
        .set(bearer(adminToken))
        .send({ amount: 100 })
        .expect(400);
    });

    it('positive adjustment moves balance up; ledger records the entry', async () => {
      const res = await api(app)
        .post(`/customers/${customerId}/adjustments`)
        .set(bearer(adminToken))
        .send({ amount: 1500, comment: 'бонус' })
        .expect(201);
      expect(res.body.balance).toBe(1500);
      expect(Array.isArray(res.body.ledger)).toBe(true);
      const adj = res.body.ledger.find((e: any) => e.type === 'adjustment');
      expect(adj).toBeDefined();
      expect(adj.amount).toBe(1500);
      expect(adj.comment).toBe('бонус');
    });

    it('negative adjustment nets the balance down', async () => {
      const res = await api(app)
        .post(`/customers/${customerId}/adjustments`)
        .set(bearer(adminToken))
        .send({ amount: -500, comment: 'списание' })
        .expect(201);
      expect(res.body.balance).toBe(1000); // 1500 - 500
    });

    it('adjustment on a non-existent customer -> 404', async () => {
      await api(app)
        .post(`/customers/${MISSING_UUID}/adjustments`)
        .set(bearer(adminToken))
        .send({ amount: 100, comment: 'x' })
        .expect(404);
    });
  });

  // ===================================================================
  describe('customer detail: balance + ledger[]', () => {
    it('detail exposes numeric balance and a ledger with charge/payment/adjustment', async () => {
      const c = await mkCustomer('Ledger View');
      const o = await mkOrder(c.id); // charge -4200
      const pay = await addPayment(o.id, DUE).expect(201);
      await confirmPayment(o.id, lastPaymentId(pay.body)).expect(201); // payment +4200
      await api(app)
        .post(`/customers/${c.id}/adjustments`)
        .set(bearer(adminToken))
        .send({ amount: 200, comment: 'бонус' })
        .expect(201); // adjustment +200

      const detail = await api(app)
        .get(`/customers/${c.id}`)
        .set(bearer(adminToken))
        .expect(200);
      expect(detail.body.balance).toBe(200); // -4200 + 4200 + 200
      const types = detail.body.ledger.map((e: any) => e.type).sort();
      expect(types).toEqual(['adjustment', 'charge', 'payment']);
    });
  });

  // ===================================================================
  describe('payment allocation, cancellation and replacement', () => {
    it('splits overpayment between order and customer balance', async () => {
      const customer = await mkCustomer('Balance overpayment');
      const order = await mkOrder(customer.id);
      const response = await addPayment(order.id, 5000, adminToken, {
        method: 'cash',
        overpaymentAction: 'balance',
      }).expect(201);

      expect(response.body.paidConfirmed).toBe(DUE);
      expect(response.body.remaining).toBe(0);
      expect(response.body.tipsTotal).toBe(0);
      expect(response.body.customer.balance).toBe(800);
      expect(response.body.payments[0]).toMatchObject({
        amount: 5000,
        status: 'confirmed',
        appliedToOrder: DUE,
        appliedToBalance: 800,
        tipAmount: 0,
      });
    });

    it('keeps tip overpayment outside balance and paidConfirmed', async () => {
      const customer = await mkCustomer('Tip overpayment');
      const order = await mkOrder(customer.id);
      const response = await addPayment(order.id, 5000, adminToken, {
        method: 'cash',
        overpaymentAction: 'tip',
      }).expect(201);

      expect(response.body.paidConfirmed).toBe(DUE);
      expect(response.body.tipsTotal).toBe(800);
      expect(response.body.customer.balance).toBe(0);
      expect(response.body.payments[0]).toMatchObject({
        appliedToOrder: DUE,
        appliedToBalance: 0,
        tipAmount: 800,
      });
    });

    it('uses excess to repay an older debt', async () => {
      const customer = await mkCustomer('Old debt repayment');
      const oldOrder = await mkOrder(customer.id);
      await addPayment(oldOrder.id, 0, adminToken, {
        markDelivered: true,
        method: 'cash',
      }).expect(201);
      const currentOrder = await mkOrder(customer.id);
      const response = await addPayment(currentOrder.id, 5200, adminToken, {
        method: 'cash',
        overpaymentAction: 'balance',
      }).expect(201);

      expect(response.body.payments[0]).toMatchObject({
        appliedToOrder: DUE,
        appliedToBalance: 1000,
        tipAmount: 0,
      });
      expect(response.body.customer.balance).toBe(-3200);
    });

    it('recomputes pending cashless allocation when confirmed', async () => {
      const customer = await mkCustomer('Pending cashless allocation');
      const order = await mkOrder(customer.id);
      const pending = await addPayment(order.id, 5000, adminToken, {
        method: 'cashless',
        overpaymentAction: 'tip',
      }).expect(201);
      const paymentId = lastPaymentId(pending.body);
      expect(pending.body.paidPending).toBe(CASHLESS_DUE);
      expect(pending.body.tipsTotal).toBe(0);
      expect(pending.body.customer.balance).toBe(-CASHLESS_DUE);

      const confirmed = await confirmPayment(order.id, paymentId).expect(201);
      expect(confirmed.body.paidConfirmed).toBe(CASHLESS_DUE);
      expect(confirmed.body.tipsTotal).toBe(350);
      expect(confirmed.body.customer.balance).toBe(0);
    });

    it('allows only admin to cancel and keeps payment history', async () => {
      const customer = await mkCustomer('Cancel payment');
      const order = await mkOrder(customer.id);
      const paid = await addPayment(order.id, DUE, adminToken, {
        method: 'cash',
        markDelivered: true,
      }).expect(201);
      const paymentId = lastPaymentId(paid.body);

      await api(app)
        .post(`/orders/${order.id}/payments/${paymentId}/cancel`)
        .set(bearer(staffToken))
        .send({ reason: 'нет прав' })
        .expect(403);
      const cancelled = await api(app)
        .post(`/orders/${order.id}/payments/${paymentId}/cancel`)
        .set(bearer(adminToken))
        .send({ reason: 'ошибочная оплата' })
        .expect(201);

      expect(cancelled.body.status).toBe('delivered');
      expect(cancelled.body.paidConfirmed).toBe(0);
      expect(cancelled.body.customer.balance).toBe(-DUE);
      expect(cancelled.body.payments[0]).toMatchObject({
        id: paymentId,
        amount: DUE,
        status: 'cancelled',
        cancelReason: 'ошибочная оплата',
      });
      expect(cancelled.body.payments[0].cancelledAt).toBeDefined();
      await api(app)
        .post(`/orders/${order.id}/payments/${paymentId}/cancel`)
        .set(bearer(adminToken))
        .send({ reason: 'повтор' })
        .expect(409);
    });

    it('atomically replaces and links both history records', async () => {
      const customer = await mkCustomer('Replace payment');
      const order = await mkOrder(customer.id);
      const paid = await addPayment(order.id, 5000, adminToken, {
        method: 'cash',
        overpaymentAction: 'balance',
        markDelivered: true,
      }).expect(201);
      const oldId = lastPaymentId(paid.body);
      const replaced = await api(app)
        .post(`/orders/${order.id}/payments/${oldId}/replace`)
        .set(bearer(adminToken))
        .send({
          amount: 5000,
          method: 'cash',
          overpaymentAction: 'tip',
          reason: 'переплата была чаевыми',
        })
        .expect(201);

      expect(replaced.body.status).toBe('delivered');
      expect(replaced.body.paidConfirmed).toBe(DUE);
      expect(replaced.body.tipsTotal).toBe(800);
      expect(replaced.body.customer.balance).toBe(0);
      expect(replaced.body.payments).toHaveLength(2);
      const oldPayment = replaced.body.payments.find(
        (payment: { id: string }) => payment.id === oldId,
      );
      const newPayment = replaced.body.payments.find(
        (payment: { id: string }) => payment.id !== oldId,
      );
      expect(oldPayment).toMatchObject({
        status: 'cancelled',
        replacedByPaymentId: newPayment.id,
      });
      expect(newPayment).toMatchObject({
        status: 'confirmed',
        replacesPaymentId: oldId,
        tipAmount: 800,
      });
      await api(app)
        .post(`/orders/${order.id}/payments/${oldId}/replace`)
        .set(bearer(adminToken))
        .send({ amount: DUE, method: 'cash', reason: 'повтор' })
        .expect(409);
    });

    it('replaces confirmed cash with pending cashless without double charge', async () => {
      const customer = await mkCustomer('Replace with cashless');
      const order = await mkOrder(customer.id);
      const paid = await addPayment(order.id, DUE, adminToken, {
        method: 'cash',
      }).expect(201);
      const oldId = lastPaymentId(paid.body);
      const replaced = await api(app)
        .post(`/orders/${order.id}/payments/${oldId}/replace`)
        .set(bearer(adminToken))
        .send({
          amount: CASHLESS_DUE,
          method: 'cashless',
          reason: 'фактически безнал',
        })
        .expect(201);

      expect(replaced.body.amountDue).toBe(CASHLESS_DUE);
      expect(replaced.body.paidConfirmed).toBe(0);
      expect(replaced.body.paidPending).toBe(CASHLESS_DUE);
      expect(replaced.body.customer.balance).toBe(-CASHLESS_DUE);
      expect(replaced.body.payments).toHaveLength(2);
    });
  });

  // ===================================================================
  describe('hasDebt filter finds balance < 0', () => {
    it('returns debtors and excludes customers in credit', async () => {
      const debtor = await mkCustomer('Debtor One');
      const debtorOrder = await mkOrder(debtor.id);
      await addPayment(debtorOrder.id, 1); // активирует charge, payment остаётся pending

      const creditor = await mkCustomer('Creditor One');
      await api(app)
        .post(`/customers/${creditor.id}/adjustments`)
        .set(bearer(adminToken))
        .send({ amount: 1000, comment: 'предоплата' })
        .expect(201); // balance +1000

      const res = await api(app)
        .get('/customers')
        .query({ hasDebt: 'true', limit: 100 })
        .set(bearer(adminToken))
        .expect(200);

      const ids = res.body.data.map((c: any) => c.id);
      expect(ids).toContain(debtor.id);
      expect(ids).not.toContain(creditor.id);
      // Каждый вернувшийся клиент действительно в долгу.
      for (const c of res.body.data) expect(c.balance).toBeLessThan(0);
    });
  });
});

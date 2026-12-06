import test from 'node:test';
import assert from 'node:assert/strict';
import { PaymentStore } from '../src/payments/paymentStore.js';

class FakePool {
  constructor() {
    this.events = new Set();
    this.ledger = new Map();
    this.order = {
      id: 'order-1', stripe_checkout_session_id: 'cs_test_1', stripe_mode: 'test',
      amount_total: 2500, application_fee_amount: 250, currency: 'usd', seller_id: 'seller-1', status: 'pending',
    };
  }

  async connect() {
    return {
      query: async (sql, values = []) => {
        if (['BEGIN', 'COMMIT', 'ROLLBACK'].includes(sql)) return { rowCount: null, rows: [] };
        if (sql.includes('INSERT INTO public.dofeta_stripe_events')) {
          const key = `${values[1]}:${values[0]}`;
          if (this.events.has(key)) return { rowCount: 0, rows: [] };
          this.events.add(key);
          return { rowCount: 1, rows: [{ event_id: values[0] }] };
        }
        if (sql.includes('FROM public.dofeta_orders WHERE id = $1 FOR UPDATE')) {
          return { rowCount: values[0] === this.order.id ? 1 : 0, rows: values[0] === this.order.id ? [{ ...this.order }] : [] };
        }
        if (sql.includes("UPDATE public.dofeta_orders SET status = 'paid'")) {
          this.order.status = 'paid';
          return { rowCount: 1, rows: [] };
        }
        if (sql.includes('INSERT INTO public.dofeta_ledger_entries')) {
          if (!this.ledger.has(values[1])) this.ledger.set(values[1], values[3]);
          return { rowCount: 1, rows: [] };
        }
        if (sql.includes('UPDATE public.dofeta_stripe_events')) return { rowCount: 1, rows: [] };
        throw new Error(`Unexpected SQL in test fake: ${sql}`);
      },
      release() {},
    };
  }
}

const paidEvent = (id = 'evt_1', changes = {}) => ({
  id,
  type: 'checkout.session.completed',
  data: { object: {
    id: 'cs_test_1',
    payment_status: 'paid',
    amount_total: 2500,
    currency: 'usd',
    payment_intent: 'pi_test_1',
    metadata: { orderId: 'order-1' },
    ...changes,
  } },
});

test('verified Stripe event handling is idempotent and writes a balanced split ledger once', async () => {
  const pool = new FakePool(), store = new PaymentStore(pool);
  assert.deepEqual(await store.recordStripeEvent(paidEvent(), 'test'), { duplicate: false });
  assert.deepEqual(await store.recordStripeEvent(paidEvent(), 'test'), { duplicate: true });
  assert.equal(pool.order.status, 'paid');
  assert.deepEqual(Object.fromEntries(pool.ledger), {
    stripe_clearing: -2500, platform_fee: 250, seller_proceeds: 2250,
  });
  assert.equal([...pool.ledger.values()].reduce((sum, amount) => sum + amount, 0), 0);
});

test('Stripe event mismatch and wrong environment cannot mark the order paid', async () => {
  const pool = new FakePool(), store = new PaymentStore(pool);
  const mismatch = await store.recordStripeEvent(paidEvent('evt_bad', { amount_total: 1 }), 'test');
  assert.deepEqual(mismatch, { duplicate: false, mismatch: true });
  assert.equal(pool.order.status, 'pending');
  assert.equal(pool.ledger.size, 0);

  const wrongMode = await store.recordStripeEvent(paidEvent('evt_wrong_mode'), 'live');
  assert.deepEqual(wrongMode, { duplicate: false, mismatch: true });
  assert.equal(pool.order.status, 'pending');
  assert.equal(pool.ledger.size, 0);
});

test('session lookup distinguishes phone accounts so their payout email is not prefilled at Checkout', async () => {
  let queried = '';
  const store = new PaymentStore({
    query: async sql => {
      queried = sql;
      return { rows: [{ id: 'phone-user', email: 'payout@example.com', phone_auth: true }] };
    },
  });
  const user = await store.findUserBySession('session-hash');
  assert.match(queried, /supabase_user_id IS NOT NULL\) AS phone_auth/);
  assert.equal(user.phone_auth, true);
});

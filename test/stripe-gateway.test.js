import test from 'node:test';
import assert from 'node:assert/strict';
import { StripeGateway } from '../src/payments/stripeGateway.js';

const order = {
  id: 'order-1',
  sellerId: 'seller-1',
  stripeAccountId: 'acct_test_1',
  currency: 'usd',
  applicationFeeCents: 100,
  items: [{ name: 'Item', quantity: 1, unitAmountCents: 1000 }],
};

test('Checkout leaves buyer email collection to Stripe when the account has no email', async () => {
  let params;
  const stripe = { checkout: { sessions: { create: async input => { params = input; return { id: 'cs_test_1' }; } } } };
  await new StripeGateway(stripe).createCheckoutSession({
    order, customerEmail: null, successUrl: 'https://shop.example/success', cancelUrl: 'https://shop.example/cart',
  });
  assert.equal('customer_email' in params, false);
  assert.equal(params.payment_intent_data.transfer_data.destination, 'acct_test_1');
  assert.equal(params.payment_intent_data.application_fee_amount, 100);
});

test('Checkout uses a stored contact email as a prefilled address', async () => {
  let params;
  const stripe = { checkout: { sessions: { create: async input => { params = input; return { id: 'cs_test_2' }; } } } };
  await new StripeGateway(stripe).createCheckoutSession({
    order, customerEmail: 'buyer@example.com', successUrl: 'https://shop.example/success', cancelUrl: 'https://shop.example/cart',
  });
  assert.equal(params.customer_email, 'buyer@example.com');
});

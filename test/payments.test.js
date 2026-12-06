import test from 'node:test';
import assert from 'node:assert/strict';
import Stripe from 'stripe';
import {
  createSessionToken, hashPassword, hashSessionToken, sameOriginRequest,
  sessionCookie, validAccountEmail, validPassword, verifyPassword,
} from '../src/payments/auth.js';
import { prepareSellerOrders } from '../src/payments/checkout.js';
import { StripeGateway } from '../src/payments/stripeGateway.js';

test('passwords use salted scrypt hashes and opaque session tokens are hashed before storage', async () => {
  const credentials = await hashPassword('a long test password');
  assert.notEqual(credentials.hash, 'a long test password');
  assert.match(credentials.salt, /^[a-f0-9]{32}$/);
  assert.match(credentials.hash, /^[a-f0-9]{128}$/);
  assert.equal(await verifyPassword('a long test password', credentials.salt, credentials.hash), true);
  assert.equal(await verifyPassword('wrong password', credentials.salt, credentials.hash), false);
  const token = createSessionToken();
  assert.match(token, /^[a-f0-9]{64}$/);
  assert.notEqual(hashSessionToken(token), token);
});

test('account input and same-origin checks reject invalid credentials and cross-site writes', () => {
  assert.equal(validAccountEmail('buyer@example.com'), true);
  assert.equal(validAccountEmail('not-an-email'), false);
  assert.equal(validPassword('twelve chars'), true);
  assert.equal(validPassword('short'), false);
  assert.equal(sameOriginRequest({ headers: { origin: 'https://market.example', host: 'market.example' } }), true);
  assert.equal(sameOriginRequest({ headers: { origin: 'https://attacker.example', host: 'market.example' } }), false);
  assert.equal(sameOriginRequest({ headers: { host: 'market.example' } }), false);
  assert.match(sessionCookie('opaque', true), /HttpOnly; SameSite=Lax; Path=\/; Max-Age=2592000; Secure/);
});

test('checkout groups sellers separately, calculates cents and ignores client-supplied prices', () => {
  const products = [
    { id: 'a', n: 'Item A', o: 'Seller A', pr: 12.34, sellerUserId: 'seller-a', ownerId: 'seller-a', deliveryUrl: 'https://files.example/a', multi: true, max: 5 },
    { id: 'b', n: 'Item B', o: 'Seller A', pr: 0.5, sellerUserId: 'seller-a', ownerId: 'seller-a', deliveryUrl: 'https://files.example/b', multi: false, max: 1 },
    { id: 'c', n: 'Item C', o: 'Seller B', pr: 8, sellerUserId: 'seller-b', ownerId: 'seller-b', deliveryUrl: 'https://files.example/c', multi: false, max: 1 },
  ];
  const accounts = ['seller-a', 'seller-b'].map(userId => ({
    userId, stripeAccountId: `acct_${userId}`, chargesEnabled: true, payoutsEnabled: true, detailsSubmitted: true,
  }));
  const groups = prepareSellerOrders([
    { id: 'a', quantity: 2, price: 0.01 },
    { id: 'b', quantity: 1, price: 0.01 },
    { id: 'c', quantity: 1, price: 0.01 },
  ], products, accounts, 1000);
  assert.equal(groups.length, 2);
  assert.equal(groups[0].sellerName, 'Seller A');
  assert.equal(groups[0].totalCents, 2518);
  assert.equal(groups[0].applicationFeeCents, 252);
  assert.equal(groups[1].totalCents, 800);
  assert.equal(groups[1].applicationFeeCents, 80);
});

test('checkout rejects links without HTTPS, mismatched ownership, missing Connect status and invalid quantities', () => {
  const account = [{ userId: 'seller', stripeAccountId: 'acct_seller', chargesEnabled: true, payoutsEnabled: true, detailsSubmitted: true }];
  const product = { id: 'p', n: 'Product', pr: 1, sellerUserId: 'seller', ownerId: 'seller', deliveryUrl: 'https://files.example/item' };
  assert.throws(() => prepareSellerOrders([{ id: 'p', quantity: 1 }], [{ ...product, deliveryUrl: 'http://files.example/item' }], account, 1000), /PRODUCT_DELIVERY_INVALID/);
  assert.throws(() => prepareSellerOrders([{ id: 'p', quantity: 1 }], [{ ...product, ownerId: 'someone-else' }], account, 1000), /PRODUCT_NOT_PURCHASABLE/);
  assert.throws(() => prepareSellerOrders([{ id: 'p', quantity: 1 }], [product], [], 1000), /SELLER_NOT_READY/);
  assert.throws(() => prepareSellerOrders([{ id: 'p', quantity: 2 }], [product], account, 1000), /QUANTITY_INVALID/);
});

test('Stripe gateway creates Express onboarding and destination-charge Checkout requests', async () => {
  const calls = [];
  const stripe = {
    accounts: { create: async (...args) => { calls.push(['account', ...args]); return { id: 'acct_new' }; } },
    accountLinks: { create: async input => { calls.push(['link', input]); return { url: 'https://connect.stripe.com/onboarding' }; } },
    checkout: { sessions: { create: async (...args) => { calls.push(['checkout', ...args]); return { id: 'cs_test', url: 'https://checkout.stripe.com/c/pay' }; } } },
    webhooks: { constructEvent: () => ({ id: 'evt_test' }) },
  };
  const gateway = new StripeGateway(stripe);
  await gateway.createConnectedAccount({ userId: 'user-id', email: 'seller@example.com', country: 'US' });
  assert.equal(calls[0][1].type, 'express');
  assert.deepEqual(calls[0][2], { idempotencyKey: 'connect:user-id' });
  await gateway.createAccountLink('acct_new', 'https://app.example/refresh', 'https://app.example/return');
  assert.equal(calls[1][1].type, 'account_onboarding');
  await gateway.createCheckoutSession({
    order: {
      id: 'order-id', sellerId: 'seller-id', currency: 'usd', stripeAccountId: 'acct_new',
      applicationFeeCents: 123, items: [{ name: 'Item', quantity: 1, unitAmountCents: 1234 }],
    },
    customerEmail: 'buyer@example.com',
    successUrl: 'https://app.example/pages/my.html?payment=return',
    cancelUrl: 'https://app.example/market.html#cart',
  });
  const session = calls[2][1];
  assert.equal(session.payment_method_types[0], 'card');
  assert.equal(session.payment_intent_data.application_fee_amount, 123);
  assert.equal(session.payment_intent_data.transfer_data.destination, 'acct_new');
  assert.equal(session.line_items[0].price_data.unit_amount, 1234);
});

test('webhook signatures are verified by the Stripe SDK', () => {
  const stripe = new Stripe('sk_test_example');
  const gateway = new StripeGateway(stripe);
  const payload = JSON.stringify({ id: 'evt_test', type: 'account.updated', data: { object: { id: 'acct_test' } } });
  const secret = 'whsec_test_secret';
  const signature = Stripe.webhooks.generateTestHeaderString({ payload, secret });
  assert.equal(gateway.constructWebhookEvent(Buffer.from(payload), signature, secret).id, 'evt_test');
  assert.throws(() => gateway.constructWebhookEvent(Buffer.from(payload), 'invalid', secret));
});

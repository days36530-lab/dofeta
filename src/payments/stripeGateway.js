export class StripeGateway {
  constructor(stripe) {
    this.stripe = stripe;
  }

  createConnectedAccount({ userId, email, country }) {
    return this.stripe.accounts.create({
      type: 'express',
      country,
      email,
      capabilities: {
        card_payments: { requested: true },
        transfers: { requested: true },
      },
      metadata: { dofetaUserId: userId },
    }, { idempotencyKey: `connect:${userId}` });
  }

  createAccountLink(accountId, refreshUrl, returnUrl) {
    return this.stripe.accountLinks.create({
      account: accountId,
      refresh_url: refreshUrl,
      return_url: returnUrl,
      type: 'account_onboarding',
    });
  }

  createCheckoutSession({ order, customerEmail, successUrl, cancelUrl }) {
    const params = {
      mode: 'payment',
      payment_method_types: ['card'],
      client_reference_id: order.id,
      line_items: order.items.map(item => ({
        quantity: item.quantity,
        price_data: {
          currency: order.currency,
          unit_amount: item.unitAmountCents,
          product_data: { name: item.name },
        },
      })),
      payment_intent_data: {
        application_fee_amount: order.applicationFeeCents,
        transfer_data: { destination: order.stripeAccountId },
        metadata: { orderId: order.id },
      },
      metadata: { orderId: order.id, sellerId: order.sellerId },
      success_url: successUrl,
      cancel_url: cancelUrl,
    };
    if (customerEmail) params.customer_email = customerEmail;
    return this.stripe.checkout.sessions.create(params, { idempotencyKey: `checkout:${order.id}` });
  }

  retrieveCheckoutSession(id) {
    return this.stripe.checkout.sessions.retrieve(id);
  }

  constructWebhookEvent(rawBody, signature, secret) {
    return this.stripe.webhooks.constructEvent(rawBody, signature, secret);
  }

  retrieveConnectedAccount(id) {
    return this.stripe.accounts.retrieve(id);
  }
}

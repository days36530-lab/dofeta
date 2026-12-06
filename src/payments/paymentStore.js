export class PaymentStore {
  constructor(pool) {
    this.pool = pool;
  }

  async checkConnection() {
    await this.pool.query('SELECT 1');
  }

  async checkPhoneAuthSchema() {
    await this.pool.query(
      `SELECT supabase_user_id, phone_e164, profile_mode, profile_public
       FROM public.dofeta_auth_users LIMIT 0`,
    );
  }

  async getProductsByIds(ids) {
    const result = await this.pool.query(
      `SELECT data FROM public.dofeta_records
       WHERE collection = 'products' AND record_id = ANY($1::text[])`,
      [ids],
    );
    return result.rows.map(row => row.data);
  }

  async getCommissionBps() {
    const result = await this.pool.query(
      `SELECT data FROM public.dofeta_records
       WHERE collection = 'settings' AND record_id = 'global'`,
    );
    return Number(result.rows[0]?.data?.feeBps ?? 1000);
  }

  async getBanScopes(userId) {
    const result = await this.pool.query(
      `SELECT data FROM public.dofeta_records
       WHERE collection = 'bans' AND record_id = $1`,
      [userId],
    );
    return result.rows[0]?.data?.scopes || [];
  }

  async createUser({ id, email, passwordSalt, passwordHash, name }) {
    const result = await this.pool.query(
      `INSERT INTO public.dofeta_auth_users (id, email, password_salt, password_hash, display_name)
       VALUES ($1, $2, $3, $4, $5) RETURNING id, email, display_name`,
      [id, email, passwordSalt, passwordHash, name],
    );
    return result.rows[0];
  }

  async findUserByEmail(email) {
    const result = await this.pool.query(
      `SELECT id, email, display_name, password_salt, password_hash,
              profile_mode, profile_public
       FROM public.dofeta_auth_users WHERE email = $1`,
      [email],
    );
    return result.rows[0] || null;
  }

  async findUserBySupabaseId(supabaseUserId) {
    const result = await this.pool.query(
      `SELECT id, email, display_name, supabase_user_id, phone_e164,
              profile_mode, profile_public
       FROM public.dofeta_auth_users WHERE supabase_user_id = $1`,
      [supabaseUserId],
    );
    return result.rows[0] || null;
  }

  async createPhoneUser({ supabaseUserId, phone, name, profileMode, profilePublic }) {
    const inserted = await this.pool.query(
      `INSERT INTO public.dofeta_auth_users
         (id, email, display_name, password_salt, password_hash, supabase_user_id, phone_e164, profile_mode, profile_public)
       VALUES ($1, NULL, $2, NULL, NULL, $1, $3, $4, $5)
       ON CONFLICT (supabase_user_id) DO NOTHING
       RETURNING id, email, display_name, profile_mode, profile_public`,
      [supabaseUserId, name, phone, profileMode, profilePublic],
    );
    if (inserted.rowCount) return inserted.rows[0];
    const existing = await this.findUserBySupabaseId(supabaseUserId);
    if (!existing || existing.phone_e164 !== phone) throw new Error('PHONE_ACCOUNT_CONFLICT');
    return existing;
  }

  async updateUserProfile(userId, { displayName, profilePublic }) {
    const result = await this.pool.query(
      `UPDATE public.dofeta_auth_users
       SET display_name = $2, profile_public = $3
       WHERE id = $1
       RETURNING id, email, display_name, profile_mode, profile_public`,
      [userId, displayName, profilePublic],
    );
    return result.rows[0] || null;
  }

  async updateUserEmail(userId, email) {
    const result = await this.pool.query(
      `UPDATE public.dofeta_auth_users
       SET email = $2
       WHERE id = $1
       RETURNING id, email, display_name, profile_mode, profile_public`,
      [userId, email],
    );
    return result.rows[0] || null;
  }

  async getPublicSellerProfiles(userIds) {
    const ids = [...new Set(userIds.map(String).filter(Boolean))];
    if (!ids.length) return new Map();
    const result = await this.pool.query(
      `SELECT id, display_name, profile_public
       FROM public.dofeta_auth_users WHERE id = ANY($1::text[])`,
      [ids],
    );
    return new Map(result.rows.map(row => [
      String(row.id),
      row.profile_public ? String(row.display_name || 'Продавец') : 'Анонимный продавец',
    ]));
  }

  async createSession({ tokenHash, userId, expiresAt }) {
    await this.pool.query('DELETE FROM public.dofeta_auth_sessions WHERE expires_at <= now()');
    await this.pool.query(
      `INSERT INTO public.dofeta_auth_sessions (token_hash, user_id, expires_at)
       VALUES ($1, $2, $3)`,
      [tokenHash, userId, expiresAt],
    );
  }

  async findUserBySession(tokenHash) {
    const result = await this.pool.query(
      `SELECT u.id, u.email, u.display_name, u.profile_mode, u.profile_public,
              (u.supabase_user_id IS NOT NULL) AS phone_auth
       FROM public.dofeta_auth_sessions s
       JOIN public.dofeta_auth_users u ON u.id = s.user_id
       WHERE s.token_hash = $1 AND s.expires_at > now()`,
      [tokenHash],
    );
    return result.rows[0] || null;
  }

  async deleteSession(tokenHash) {
    await this.pool.query('DELETE FROM public.dofeta_auth_sessions WHERE token_hash = $1', [tokenHash]);
  }

  async getConnectedAccount(userId, stripeMode) {
    const result = await this.pool.query(
      `SELECT user_id AS "userId", stripe_account_id AS "stripeAccountId", country,
              charges_enabled AS "chargesEnabled", payouts_enabled AS "payoutsEnabled",
              details_submitted AS "detailsSubmitted"
       FROM public.dofeta_connect_accounts WHERE user_id = $1 AND stripe_mode = $2`,
      [userId, stripeMode],
    );
    return result.rows[0] || null;
  }

  async saveConnectedAccount({ userId, stripeAccountId, stripeMode, country, chargesEnabled = false, payoutsEnabled = false, detailsSubmitted = false }) {
    const result = await this.pool.query(
      `INSERT INTO public.dofeta_connect_accounts
         (user_id, stripe_account_id, stripe_mode, country, charges_enabled, payouts_enabled, details_submitted)
       VALUES ($1, $2, $3, $4, $5, $6, $7)
       ON CONFLICT (user_id) DO UPDATE SET
         stripe_account_id = EXCLUDED.stripe_account_id,
         stripe_mode = EXCLUDED.stripe_mode,
         country = EXCLUDED.country,
         charges_enabled = EXCLUDED.charges_enabled,
         payouts_enabled = EXCLUDED.payouts_enabled,
         details_submitted = EXCLUDED.details_submitted,
         updated_at = now()
       RETURNING user_id AS "userId", stripe_account_id AS "stripeAccountId", country,
                 charges_enabled AS "chargesEnabled", payouts_enabled AS "payoutsEnabled",
                 details_submitted AS "detailsSubmitted"`,
      [userId, stripeAccountId, stripeMode, country, chargesEnabled, payoutsEnabled, detailsSubmitted],
    );
    return result.rows[0];
  }

  async createOrGetOrder(order) {
    const client = await this.pool.connect();
    try {
      await client.query('BEGIN');
      const inserted = await client.query(
        `INSERT INTO public.dofeta_orders
           (id, buyer_id, seller_id, stripe_mode, stripe_account_id, currency, amount_total, application_fee_amount,
            status, idempotency_key, request_hash)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, 'pending', $9, $10)
         ON CONFLICT (buyer_id, seller_id, idempotency_key, stripe_mode) DO NOTHING
         RETURNING id`,
        [order.id, order.buyerId, order.sellerId, order.stripeMode, order.stripeAccountId, order.currency, order.totalCents, order.applicationFeeCents, order.idempotencyKey, order.requestHash],
      );
      let existing;
      if (inserted.rowCount) {
        for (const item of order.items) {
          await client.query(
            `INSERT INTO public.dofeta_order_items
               (order_id, product_id, product_name, unit_amount, quantity, delivery_url)
             VALUES ($1, $2, $3, $4, $5, $6)`,
            [order.id, item.productId, item.name, item.unitAmountCents, item.quantity, item.deliveryUrl],
          );
        }
        existing = { id: order.id, checkoutSessionId: null, status: 'pending' };
      } else {
        const found = await client.query(
          `SELECT id, stripe_checkout_session_id AS "checkoutSessionId", status, request_hash AS "requestHash"
           FROM public.dofeta_orders
           WHERE buyer_id = $1 AND seller_id = $2 AND idempotency_key = $3 AND stripe_mode = $4
           FOR UPDATE`,
          [order.buyerId, order.sellerId, order.idempotencyKey, order.stripeMode],
        );
        existing = found.rows[0];
        if (!existing || existing.requestHash !== order.requestHash) throw new Error('IDEMPOTENCY_CONFLICT');
      }
      const lines = await client.query(
        `SELECT product_id AS "productId", product_name AS name, unit_amount AS "unitAmountCents",
                quantity, delivery_url AS "deliveryUrl"
         FROM public.dofeta_order_items WHERE order_id = $1 ORDER BY id`,
        [existing.id],
      );
      await client.query('COMMIT');
      return { ...existing, ...order, id: existing.id, items: lines.rows };
    } catch (error) {
      await client.query('ROLLBACK');
      throw error;
    } finally {
      client.release();
    }
  }

  async attachCheckoutSession(orderId, sessionId) {
    await this.pool.query(
      `UPDATE public.dofeta_orders SET stripe_checkout_session_id = $2, updated_at = now()
       WHERE id = $1 AND (stripe_checkout_session_id IS NULL OR stripe_checkout_session_id = $2)`,
      [orderId, sessionId],
    );
  }

  async recordStripeEvent(event, stripeMode) {
    const client = await this.pool.connect();
    try {
      await client.query('BEGIN');
      const accepted = await client.query(
        `INSERT INTO public.dofeta_stripe_events (event_id, stripe_mode, event_type, processing_status)
         VALUES ($1, $2, $3, 'received') ON CONFLICT (stripe_mode, event_id) DO NOTHING RETURNING event_id`,
        [event.id, stripeMode, event.type],
      );
      if (!accepted.rowCount) {
        await client.query('COMMIT');
        return { duplicate: true };
      }

      const object = event.data?.object || {};
      if (event.type === 'account.updated') {
        const updated = await client.query(
          `UPDATE public.dofeta_connect_accounts SET charges_enabled = $2, payouts_enabled = $3,
             details_submitted = $4, updated_at = now()
           WHERE stripe_account_id = $1 AND stripe_mode = $5`,
          [object.id, !!object.charges_enabled, !!object.payouts_enabled, !!object.details_submitted, stripeMode],
        );
        await client.query(
          `UPDATE public.dofeta_stripe_events SET processing_status = $3 WHERE event_id = $1 AND stripe_mode = $2`,
          [event.id, stripeMode, updated.rowCount ? 'processed' : 'ignored'],
        );
        await client.query('COMMIT');
        return { duplicate: false };
      }

      if (!['checkout.session.completed', 'checkout.session.async_payment_succeeded',
        'checkout.session.async_payment_failed', 'checkout.session.expired'].includes(event.type)) {
        await client.query(
          `UPDATE public.dofeta_stripe_events SET processing_status = 'ignored' WHERE event_id = $1 AND stripe_mode = $2`,
          [event.id, stripeMode],
        );
        await client.query('COMMIT');
        return { duplicate: false };
      }

      const orderId = String(object.metadata?.orderId || '');
      const found = await client.query(
        `SELECT id, stripe_checkout_session_id, stripe_mode, amount_total, application_fee_amount, currency,
                seller_id, status
         FROM public.dofeta_orders WHERE id = $1 FOR UPDATE`,
        [orderId],
      );
      const order = found.rows[0];
      if (!order || order.stripe_mode !== stripeMode || order.stripe_checkout_session_id !== object.id) {
        await client.query(
          `UPDATE public.dofeta_stripe_events SET processing_status = 'mismatch' WHERE event_id = $1 AND stripe_mode = $2`,
          [event.id, stripeMode],
        );
        await client.query('COMMIT');
        return { duplicate: false, mismatch: true };
      }

      const successful = event.type === 'checkout.session.completed' || event.type === 'checkout.session.async_payment_succeeded';
      if (successful && (object.payment_status !== 'paid' || Number(object.amount_total) !== Number(order.amount_total) || object.currency !== order.currency)) {
        await client.query(
          `UPDATE public.dofeta_stripe_events SET processing_status = 'mismatch' WHERE event_id = $1 AND stripe_mode = $2`,
          [event.id, stripeMode],
        );
        await client.query('COMMIT');
        return { duplicate: false, mismatch: true };
      }

      if (successful) {
        await client.query(
          `UPDATE public.dofeta_orders SET status = 'paid', stripe_payment_intent_id = $2,
             paid_at = COALESCE(paid_at, now()), updated_at = now() WHERE id = $1`,
          [order.id, typeof object.payment_intent === 'string' ? object.payment_intent : object.payment_intent?.id || null],
        );
        const net = Number(order.amount_total) - Number(order.application_fee_amount);
        const intentId = typeof object.payment_intent === 'string' ? object.payment_intent : object.payment_intent?.id || '';
        for (const entry of [
          ['stripe_clearing', 'platform', -Number(order.amount_total)],
          ['platform_fee', 'platform', Number(order.application_fee_amount)],
          ['seller_proceeds', order.seller_id, net],
        ]) {
          await client.query(
            `INSERT INTO public.dofeta_ledger_entries (order_id, entry_type, account_id, amount, currency, stripe_payment_intent_id)
             VALUES ($1, $2, $3, $4, $5, $6) ON CONFLICT (order_id, entry_type) DO NOTHING`,
            [order.id, entry[0], entry[1], entry[2], order.currency, intentId],
          );
        }
      } else {
        const status = event.type === 'checkout.session.expired' ? 'expired' : 'failed';
        await client.query(
          `UPDATE public.dofeta_orders SET status = $2, updated_at = now()
           WHERE id = $1 AND status <> 'paid'`,
          [order.id, status],
        );
      }
      await client.query(
        `UPDATE public.dofeta_stripe_events SET processing_status = 'processed' WHERE event_id = $1 AND stripe_mode = $2`,
        [event.id, stripeMode],
      );
      await client.query('COMMIT');
      return { duplicate: false };
    } catch (error) {
      await client.query('ROLLBACK');
      throw error;
    } finally {
      client.release();
    }
  }

  async listOrders(userId) {
    const result = await this.pool.query(
      `SELECT o.id, o.buyer_id AS "buyerId", o.seller_id AS "sellerId", o.currency,
              o.amount_total AS "amountTotal", o.status, o.created_at AS "createdAt",
              i.product_name AS "productName", i.quantity
       FROM public.dofeta_orders o JOIN public.dofeta_order_items i ON i.order_id = o.id
       WHERE o.buyer_id = $1 OR o.seller_id = $1
       ORDER BY o.created_at DESC, i.id`,
      [userId],
    );
    return result.rows;
  }

  async getDelivery(orderId, buyerId) {
    const client = await this.pool.connect();
    try {
      await client.query('BEGIN');
      const order = await client.query(
        `SELECT id FROM public.dofeta_orders
         WHERE id = $1 AND buyer_id = $2 AND status = 'paid' FOR UPDATE`,
        [orderId, buyerId],
      );
      if (!order.rowCount) {
        await client.query('COMMIT');
        return null;
      }
      const links = await client.query(
        `SELECT product_name AS name, delivery_url AS url
         FROM public.dofeta_order_items WHERE order_id = $1 ORDER BY id`,
        [orderId],
      );
      await client.query(
        `INSERT INTO public.dofeta_delivery_access_logs (order_id, buyer_id)
         VALUES ($1, $2)`,
        [orderId, buyerId],
      );
      await client.query('COMMIT');
      return links.rows;
    } catch (error) {
      await client.query('ROLLBACK');
      throw error;
    } finally {
      client.release();
    }
  }
}

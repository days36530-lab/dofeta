CREATE TABLE IF NOT EXISTS public.dofeta_auth_users (
  id text PRIMARY KEY,
  email text NOT NULL UNIQUE,
  display_name text NOT NULL DEFAULT '',
  password_salt text NOT NULL CHECK (password_salt ~ '^[a-f0-9]{32}$'),
  password_hash text NOT NULL CHECK (password_hash ~ '^[a-f0-9]{128}$'),
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS public.dofeta_auth_sessions (
  token_hash text PRIMARY KEY CHECK (token_hash ~ '^[a-f0-9]{64}$'),
  user_id text NOT NULL REFERENCES public.dofeta_auth_users(id) ON DELETE CASCADE,
  expires_at timestamptz NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS dofeta_auth_sessions_expiry_idx ON public.dofeta_auth_sessions (expires_at);

CREATE TABLE IF NOT EXISTS public.dofeta_connect_accounts (
  user_id text PRIMARY KEY REFERENCES public.dofeta_auth_users(id) ON DELETE CASCADE,
  stripe_account_id text NOT NULL,
  stripe_mode text NOT NULL CHECK (stripe_mode IN ('test', 'live')),
  country char(2) NOT NULL,
  charges_enabled boolean NOT NULL DEFAULT false,
  payouts_enabled boolean NOT NULL DEFAULT false,
  details_submitted boolean NOT NULL DEFAULT false,
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (stripe_mode, stripe_account_id)
);

CREATE TABLE IF NOT EXISTS public.dofeta_orders (
  id text PRIMARY KEY,
  buyer_id text NOT NULL REFERENCES public.dofeta_auth_users(id),
  seller_id text NOT NULL REFERENCES public.dofeta_auth_users(id),
  stripe_mode text NOT NULL CHECK (stripe_mode IN ('test', 'live')),
  stripe_account_id text NOT NULL,
  currency char(3) NOT NULL CHECK (currency = 'usd'),
  amount_total bigint NOT NULL CHECK (amount_total > 0),
  application_fee_amount bigint NOT NULL CHECK (application_fee_amount >= 0 AND application_fee_amount <= amount_total),
  status text NOT NULL CHECK (status IN ('pending', 'paid', 'failed', 'expired', 'refunded')),
  idempotency_key text NOT NULL,
  request_hash text NOT NULL,
  stripe_checkout_session_id text,
  stripe_payment_intent_id text,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  paid_at timestamptz,
  UNIQUE (buyer_id, seller_id, idempotency_key, stripe_mode),
  UNIQUE (stripe_mode, stripe_checkout_session_id),
  UNIQUE (stripe_mode, stripe_payment_intent_id)
);
CREATE INDEX IF NOT EXISTS dofeta_orders_buyer_created_idx ON public.dofeta_orders (buyer_id, created_at DESC);
CREATE INDEX IF NOT EXISTS dofeta_orders_seller_created_idx ON public.dofeta_orders (seller_id, created_at DESC);

CREATE TABLE IF NOT EXISTS public.dofeta_order_items (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  order_id text NOT NULL REFERENCES public.dofeta_orders(id) ON DELETE CASCADE,
  product_id text NOT NULL,
  product_name text NOT NULL,
  unit_amount bigint NOT NULL CHECK (unit_amount >= 0),
  quantity integer NOT NULL CHECK (quantity > 0),
  delivery_url text NOT NULL CHECK (delivery_url LIKE 'https://%')
);
CREATE INDEX IF NOT EXISTS dofeta_order_items_order_idx ON public.dofeta_order_items (order_id, id);

CREATE TABLE IF NOT EXISTS public.dofeta_stripe_events (
  event_id text NOT NULL,
  stripe_mode text NOT NULL CHECK (stripe_mode IN ('test', 'live')),
  event_type text NOT NULL,
  processing_status text NOT NULL CHECK (processing_status IN ('received', 'processed', 'ignored', 'mismatch')),
  received_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (stripe_mode, event_id)
);

CREATE TABLE IF NOT EXISTS public.dofeta_ledger_entries (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  order_id text NOT NULL REFERENCES public.dofeta_orders(id),
  entry_type text NOT NULL CHECK (entry_type IN ('stripe_clearing', 'platform_fee', 'seller_proceeds')),
  account_id text NOT NULL,
  amount bigint NOT NULL,
  currency char(3) NOT NULL CHECK (currency = 'usd'),
  stripe_payment_intent_id text NOT NULL DEFAULT '',
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (order_id, entry_type)
);

CREATE TABLE IF NOT EXISTS public.dofeta_delivery_access_logs (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  order_id text NOT NULL REFERENCES public.dofeta_orders(id),
  buyer_id text NOT NULL REFERENCES public.dofeta_auth_users(id),
  accessed_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS dofeta_delivery_access_order_idx ON public.dofeta_delivery_access_logs (order_id, accessed_at DESC);

GRANT USAGE, SELECT ON SEQUENCE public.dofeta_order_items_id_seq TO service_role;
GRANT USAGE, SELECT ON SEQUENCE public.dofeta_ledger_entries_id_seq TO service_role;
GRANT USAGE, SELECT ON SEQUENCE public.dofeta_delivery_access_logs_id_seq TO service_role;

DO $$
DECLARE table_name text;
BEGIN
  FOREACH table_name IN ARRAY ARRAY[
    'dofeta_auth_users', 'dofeta_auth_sessions', 'dofeta_connect_accounts',
    'dofeta_orders', 'dofeta_order_items', 'dofeta_stripe_events',
    'dofeta_ledger_entries', 'dofeta_delivery_access_logs'
  ] LOOP
    EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY', table_name);
    EXECUTE format('REVOKE ALL ON TABLE public.%I FROM anon, authenticated', table_name);
    EXECUTE format('GRANT ALL ON TABLE public.%I TO service_role', table_name);
  END LOOP;
END $$;

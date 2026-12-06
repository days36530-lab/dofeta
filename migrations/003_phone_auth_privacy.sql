ALTER TABLE public.dofeta_auth_users
  ALTER COLUMN email DROP NOT NULL,
  ALTER COLUMN password_salt DROP NOT NULL,
  ALTER COLUMN password_hash DROP NOT NULL;

ALTER TABLE public.dofeta_auth_users
  ADD COLUMN IF NOT EXISTS supabase_user_id uuid,
  ADD COLUMN IF NOT EXISTS phone_e164 text,
  ADD COLUMN IF NOT EXISTS profile_mode text NOT NULL DEFAULT 'standard',
  ADD COLUMN IF NOT EXISTS profile_public boolean NOT NULL DEFAULT false;

CREATE UNIQUE INDEX IF NOT EXISTS dofeta_auth_users_supabase_user_idx
  ON public.dofeta_auth_users (supabase_user_id);

CREATE UNIQUE INDEX IF NOT EXISTS dofeta_auth_users_phone_idx
  ON public.dofeta_auth_users (phone_e164);

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conname = 'dofeta_auth_users_phone_e164_check'
      AND conrelid = 'public.dofeta_auth_users'::regclass
  ) THEN
    ALTER TABLE public.dofeta_auth_users
      ADD CONSTRAINT dofeta_auth_users_phone_e164_check
      CHECK (phone_e164 IS NULL OR phone_e164 ~ '^\+[1-9][0-9]{7,14}$');
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conname = 'dofeta_auth_users_profile_mode_check'
      AND conrelid = 'public.dofeta_auth_users'::regclass
  ) THEN
    ALTER TABLE public.dofeta_auth_users
      ADD CONSTRAINT dofeta_auth_users_profile_mode_check
      CHECK (profile_mode IN ('standard', 'anonymous'));
  END IF;
END $$;

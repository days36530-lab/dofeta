import test from 'node:test';
import assert from 'node:assert/strict';
import { SupabasePhoneAuth } from '../src/payments/supabasePhoneAuth.js';
import { PaymentStore } from '../src/payments/paymentStore.js';

const phone = '+14155552671';
const userId = '123e4567-e89b-42d3-a456-426614174000';

test('Supabase phone OTP uses the Auth REST endpoints and returns no provider tokens', async () => {
  const calls = [];
  const auth = new SupabasePhoneAuth({
    url: 'https://project.supabase.co/',
    anonKey: 'sb_publishable_test',
    fetchImpl: async (url, options) => {
      calls.push({ url, options });
      return {
        ok: true,
        status: 200,
        json: async () => calls.length === 1 ? {} : {
          access_token: 'must-not-escape',
          refresh_token: 'must-not-escape',
          user: { id: userId, phone },
        },
      };
    },
  });

  await auth.sendOtp(phone);
  const identity = await auth.verifyOtp(phone, '123456');
  assert.deepEqual(identity, { id: userId, phone });
  assert.equal(calls[0].url, 'https://project.supabase.co/auth/v1/otp');
  assert.equal(calls[1].url, 'https://project.supabase.co/auth/v1/verify');
  assert.equal(calls[0].options.headers.apikey, 'sb_publishable_test');
  assert.equal(calls[0].options.headers.authorization, undefined);
  assert.deepEqual(JSON.parse(calls[0].options.body), { phone, create_user: true });
  assert.deepEqual(JSON.parse(calls[1].options.body), { phone, token: '123456', type: 'sms' });
  assert.equal('access_token' in identity, false);
});

test('phone auth rejects malformed numbers and OTPs before contacting Supabase', async () => {
  let calls = 0;
  const auth = new SupabasePhoneAuth({
    url: 'https://project.supabase.co',
    anonKey: 'test',
    fetchImpl: async () => { calls += 1; throw new Error('unexpected'); },
  });
  await assert.rejects(auth.sendOtp('5551234'), { message: 'PHONE_INVALID' });
  await assert.rejects(auth.verifyOtp(phone, 'abc'), { message: 'OTP_INVALID' });
  assert.equal(calls, 0);
});

test('invalid Supabase OTP responses do not establish an app identity', async () => {
  const auth = new SupabasePhoneAuth({
    url: 'https://project.supabase.co',
    anonKey: 'test',
    fetchImpl: async () => ({ ok: false, status: 400, json: async () => ({ msg: 'details omitted' }) }),
  });
  await assert.rejects(auth.verifyOtp(phone, '123456'), { message: 'OTP_INVALID' });

  const malformed = new SupabasePhoneAuth({
    url: 'https://project.supabase.co',
    anonKey: 'test',
    fetchImpl: async () => ({ ok: true, status: 200, json: async () => ({ user: { id: 'not-a-uuid', phone } }) }),
  });
  await assert.rejects(malformed.verifyOtp(phone, '123456'), { message: 'SUPABASE_AUTH_RESPONSE_INVALID' });
});

test('phone accounts are passwordless and private seller names are suppressed', async () => {
  const seen = [];
  const pool = {
    query: async (sql, values) => {
      seen.push({ sql, values });
      if (sql.includes('INSERT INTO public.dofeta_auth_users')) {
        return { rowCount: 1, rows: [{ id: userId, email: null, display_name: 'Псевдоним-123456', profile_mode: 'anonymous', profile_public: false }] };
      }
      if (sql.includes('WHERE id = ANY')) {
        return { rows: [
          { id: 'private-seller', display_name: 'Private Name', profile_public: false },
          { id: 'public-seller', display_name: 'Public Name', profile_public: true },
        ] };
      }
      throw new Error(`Unexpected SQL in test fake: ${sql}`);
    },
  };
  const store = new PaymentStore(pool);
  const user = await store.createPhoneUser({
    supabaseUserId: userId,
    phone,
    name: 'Псевдоним-123456',
    profileMode: 'anonymous',
    profilePublic: false,
  });
  assert.equal(user.email, null);
  assert.equal('phone_e164' in user, false);
  assert.match(seen[0].sql, /VALUES \(\$1, NULL, \$2, NULL, NULL, \$1/);
  assert.equal(seen[0].values[2], phone);

  const names = await store.getPublicSellerProfiles(['private-seller', 'public-seller']);
  assert.deepEqual([...names], [
    ['private-seller', 'Анонимный продавец'],
    ['public-seller', 'Public Name'],
  ]);
});

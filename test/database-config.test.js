import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const readBackend = env => spawnSync(process.execPath, [
  '--input-type=module',
  '-e',
  'import {config} from "./config/index.js"; console.log(config.databaseBackend)',
], { cwd: root, env: { ...process.env, ...env }, encoding: 'utf8' });

test('database backend selects Supabase only when configured and can be overridden', () => {
  const automatic = readBackend({ DATA_BACKEND: '', SUPABASE_DB_URL: 'postgresql://example.invalid/db' });
  assert.equal(automatic.status, 0, automatic.stderr);
  assert.match(automatic.stdout, /supabase/);

  const local = readBackend({ DATA_BACKEND: 'json', SUPABASE_DB_URL: 'postgresql://example.invalid/db' });
  assert.equal(local.status, 0, local.stderr);
  assert.match(local.stdout, /json/);

  const missing = readBackend({ DATA_BACKEND: 'supabase', SUPABASE_DB_URL: '' });
  assert.notEqual(missing.status, 0);
  assert.match(missing.stderr, /SUPABASE_DB_URL is required/);
});

test('phone auth requires both a valid Supabase project URL and public API key', () => {
  const configured = spawnSync(process.execPath, [
    '--input-type=module',
    '-e',
    'import {config} from "./config/index.js"; console.log(JSON.stringify({url:config.supabaseUrl,configured:!!config.supabaseAnonKey}))',
  ], {
    cwd: root,
    env: { ...process.env, SUPABASE_URL: 'https://project.supabase.co', SUPABASE_ANON_KEY: 'sb_publishable_test' },
    encoding: 'utf8',
  });
  assert.equal(configured.status, 0, configured.stderr);
  assert.deepEqual(JSON.parse(configured.stdout), { url: 'https://project.supabase.co', configured: true });

  const partial = spawnSync(process.execPath, ['--input-type=module', '-e', 'import "./config/index.js"'], {
    cwd: root,
    env: { ...process.env, SUPABASE_URL: 'https://project.supabase.co', SUPABASE_ANON_KEY: '' },
    encoding: 'utf8',
  });
  assert.notEqual(partial.status, 0);
  assert.match(partial.stderr, /must be configured together/);
});

test('Stripe configuration defaults safely and validates seller country codes', () => {
  const stripe = spawnSync(process.execPath, [
    '--input-type=module',
    '-e',
    'import {config} from "./config/index.js"; console.log(JSON.stringify({mode:config.stripeMode,live:config.stripeLivePaymentsEnabled,countries:config.stripeConnectCountries}))',
  ], {
    cwd: root,
    env: { ...process.env, STRIPE_SECRET_KEY: 'sk_test_example', STRIPE_CONNECT_COUNTRIES: 'us,de', STRIPE_LIVE_PAYMENTS_ENABLED: 'false' },
    encoding: 'utf8',
  });
  assert.equal(stripe.status, 0, stripe.stderr);
  assert.deepEqual(JSON.parse(stripe.stdout), { mode: 'test', live: false, countries: ['US', 'DE'] });

  const invalid = spawnSync(process.execPath, ['--input-type=module', '-e', 'import "./config/index.js"'], {
    cwd: root, env: { ...process.env, STRIPE_CONNECT_COUNTRIES: 'USA' }, encoding: 'utf8',
  });
  assert.notEqual(invalid.status, 0);
  assert.match(invalid.stderr, /ISO 3166-1 alpha-2/);
});

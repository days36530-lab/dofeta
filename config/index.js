// Конфигурация 多夫ETA. Секреты задавайте через переменные окружения или файл .env (он не попадает в Git).
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { loadEnvFile } from '../src/lib/env.js';
import { parseTrustProxy } from '../src/lib/clientIp.js';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
loadEnvFile(path.join(root, '.env'));

const supabaseDbUrl = String(process.env.SUPABASE_DB_URL || '').trim();
const supabaseUrl = String(process.env.SUPABASE_URL || '').trim();
const supabaseAnonKey = String(process.env.SUPABASE_ANON_KEY || '').trim();
if (!!supabaseUrl !== !!supabaseAnonKey) throw new Error('SUPABASE_URL and SUPABASE_ANON_KEY must be configured together');
if (supabaseUrl) {
  let parsed;
  try { parsed = new URL(supabaseUrl); } catch { throw new Error('SUPABASE_URL must be an absolute URL'); }
  if (!['http:', 'https:'].includes(parsed.protocol) || parsed.username || parsed.password || parsed.search || parsed.hash || parsed.pathname !== '/') {
    throw new Error('SUPABASE_URL must be an HTTP(S) project origin without credentials, path, query, or fragment');
  }
  if (process.env.NODE_ENV === 'production' && parsed.protocol !== 'https:') throw new Error('SUPABASE_URL must use HTTPS in production');
}
const databaseBackend = String(process.env.DATA_BACKEND || (supabaseDbUrl ? 'supabase' : 'json')).trim().toLowerCase();
if (!['json', 'supabase'].includes(databaseBackend)) throw new Error('DATA_BACKEND must be "json" or "supabase"');
if (databaseBackend === 'supabase' && !supabaseDbUrl) throw new Error('SUPABASE_DB_URL is required when DATA_BACKEND=supabase');
const stripeConnectCountries = [...new Set(String(process.env.STRIPE_CONNECT_COUNTRIES || 'US').toUpperCase().split(',').map(country => country.trim()).filter(Boolean))];
if (stripeConnectCountries.some(country => !/^[A-Z]{2}$/.test(country))) throw new Error('STRIPE_CONNECT_COUNTRIES must be a comma-separated list of ISO 3166-1 alpha-2 codes');
const stripeSecretKey = String(process.env.STRIPE_SECRET_KEY || '').trim();
if (stripeSecretKey && !/^sk_(test|live)_/.test(stripeSecretKey)) throw new Error('STRIPE_SECRET_KEY must be a Stripe secret key (sk_test_... or sk_live_...)');
const appBaseUrl = String(process.env.APP_BASE_URL || '').trim();
if (appBaseUrl) {
  let parsed;
  try { parsed = new URL(appBaseUrl); } catch { throw new Error('APP_BASE_URL must be an absolute URL'); }
  if (!['http:', 'https:'].includes(parsed.protocol) || parsed.username || parsed.password || parsed.search || parsed.hash) {
    throw new Error('APP_BASE_URL must be an HTTP(S) origin without credentials, query, or fragment');
  }
  if (process.env.NODE_ENV === 'production' && parsed.protocol !== 'https:') throw new Error('APP_BASE_URL must use HTTPS in production');
}

export const config = {
  port: Number(process.env.PORT || 7100),
  adminPort: Number(process.env.ADMIN_PORT || 7101),
  adminHost: process.env.ADMIN_HOST || '127.0.0.1',
  databaseBackend,
  supabaseDbUrl,
  supabaseUrl,
  supabaseAnonKey,
  stripeSecretKey,
  stripeMode: stripeSecretKey.startsWith('sk_live_') ? 'live' : 'test',
  stripeLivePaymentsEnabled: String(process.env.STRIPE_LIVE_PAYMENTS_ENABLED || '').toLowerCase() === 'true',
  authEmailVerificationEnabled: false,
  stripeWebhookSecret: String(process.env.STRIPE_WEBHOOK_SECRET || '').trim(),
  stripePlatformCountry: String(process.env.STRIPE_PLATFORM_COUNTRY || 'US').trim().toUpperCase(),
  stripeConnectCountries,
  appBaseUrl,
  nodeEnv: String(process.env.NODE_ENV || 'development'),
  trustProxyHops: parseTrustProxy(process.env.TRUST_PROXY),
  maxListingsPerUser: 30,
  reportsPerHour: 5,
  maxBodyBytes: 1_000_000,
  maxSurveyBodyBytes: 2 * 1024,
  maxProjectBodyBytes: 30 * 1024 * 1024,
  maxProductBodyBytes: 30 * 1024 * 1024,
  maxProjectFiles: 500,
  maxProjectFileBytes: 10 * 1024 * 1024,
  maxProjectTotalBytes: 20 * 1024 * 1024,
};

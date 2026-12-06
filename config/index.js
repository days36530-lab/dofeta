// Конфигурация 多夫ETA. Секреты задавайте через переменные окружения или файл .env (он не попадает в Git).
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { loadEnvFile } from '../src/lib/env.js';
import { parseTrustProxy } from '../src/lib/clientIp.js';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
loadEnvFile(path.join(root, '.env'));

export const config = {
  port: Number(process.env.PORT || 7100),
  adminPort: Number(process.env.ADMIN_PORT || 7101),
  adminHost: process.env.ADMIN_HOST || '127.0.0.1',
  trustProxyHops: parseTrustProxy(process.env.TRUST_PROXY),
  maxListingsPerUser: 30,
  reportsPerHour: 5,
  maxBodyBytes: 1_000_000,
};

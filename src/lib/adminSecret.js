// Пароль админки. В исходниках пароля по умолчанию нет.
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';

export const MIN_ADMIN_PASSWORD_LENGTH = 12;
const PLACEHOLDERS = new Set(['change-this-to-a-long-random-secret', 'replace-with-a-long-random-secret', 'changeme', 'change-me', 'password', 'admin']);

export function isWeakAdminPassword(value) {
  const v = String(value ?? '').trim();
  return v.length < MIN_ADMIN_PASSWORD_LENGTH || PLACEHOLDERS.has(v.toLowerCase());
}

// Хеш пароля: scrypt$<соль hex>$<хеш hex>. Сам пароль нигде не хранится — только хеш.
export function hashAdminPassword(password, salt = crypto.randomBytes(16)) {
  const h = crypto.scryptSync(String(password), salt, 32);
  return `scrypt$${salt.toString('hex')}$${h.toString('hex')}`;
}
export function verifyAdminPassword(password, stored) {
  const [alg, saltHex, hashHex] = String(stored || '').split('$');
  if (alg !== 'scrypt' || !saltHex || !hashHex) return false;
  const want = Buffer.from(hashHex, 'hex');
  const got = crypto.scryptSync(String(password), Buffer.from(saltHex, 'hex'), want.length);
  return got.length === want.length && crypto.timingSafeEqual(got, want);
}

export function resolveAdminPassword({ env = process.env, dataDir, log = console.log } = {}) {
  // Если задан ADMIN_PASSWORD_HASH, пароль сверяется по хешу; открытого пароля в системе нет.
  if (String(env.ADMIN_PASSWORD_HASH ?? '').trim()) return '';
  const production = env.NODE_ENV === 'production';
  const supplied = String(env.ADMIN_PASSWORD ?? '').trim();
  if (supplied) {
    if (isWeakAdminPassword(supplied)) {
      if (production) throw new Error(`ADMIN_PASSWORD_WEAK: задайте ADMIN_PASSWORD длиной не менее ${MIN_ADMIN_PASSWORD_LENGTH} символов и не из списка типовых значений`);
      log('[DofETA] ПРЕДУПРЕЖДЕНИЕ: ADMIN_PASSWORD слишком простой. Для публикации задайте длинный случайный пароль.');
    }
    return supplied;
  }
  if (production) throw new Error('ADMIN_PASSWORD_REQUIRED: в режиме production нужно задать ADMIN_PASSWORD через переменные окружения');
  // Локальная разработка: случайный пароль создаётся один раз и хранится в data/.admin-password (права 0600).
  const file = path.join(dataDir, '.admin-password');
  try {
    const saved = fs.readFileSync(file, 'utf8').trim();
    if (saved.length >= MIN_ADMIN_PASSWORD_LENGTH) return saved;
  } catch {}
  const generated = crypto.randomBytes(18).toString('base64url');
  fs.mkdirSync(dataDir, { recursive: true });
  fs.writeFileSync(file, generated + '\n', { mode: 0o600 });
  log(`[DofETA] ADMIN_PASSWORD не задан. Для локальной работы создан пароль админки: ${generated}`);
  log(`[DofETA] Он сохранён в ${file}. Для публикации задайте свой ADMIN_PASSWORD.`);
  return generated;
}

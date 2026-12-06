import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { parseEnv, loadEnvFile } from '../src/lib/env.js';
import { clientIp, parseTrustProxy } from '../src/lib/clientIp.js';
import { resolveAdminPassword } from '../src/lib/adminSecret.js';

const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'dofeta-cfg-'));
const quiet = () => {};

test('parseEnv reads values, quotes, comments and export prefix', () => {
  const env = parseEnv('A=1\n# comment\nexport B="two words"\nC=\'x\' \nD=val # note\nbad line\n=nokey\n');
  assert.deepEqual(env, { A: '1', B: 'two words', C: 'x', D: 'val' });
});

test('loadEnvFile does not override existing variables and skips empty values', () => {
  const dir = tmp(), file = path.join(dir, '.env');
  fs.writeFileSync(file, 'KEEP=file\nNEW=fromfile\nEMPTY=\n');
  const env = { KEEP: 'process' };
  assert.deepEqual(loadEnvFile(file, env), ['NEW']);
  assert.deepEqual(env, { KEEP: 'process', NEW: 'fromfile' });
  assert.deepEqual(loadEnvFile(path.join(dir, 'missing.env'), {}), []);
});

test('parseTrustProxy: "0", "false" and empty mean no trusted proxy (regression: "0" used to be truthy)', () => {
  for (const v of ['0', 'false', 'off', '', undefined, 'garbage', '-1', '99']) assert.equal(parseTrustProxy(v), 0, String(v));
  assert.equal(parseTrustProxy('1'), 1);
  assert.equal(parseTrustProxy('true'), 1);
  assert.equal(parseTrustProxy('2'), 2);
});

const fakeReq = (forwarded, remote = '10.0.0.5') => ({ headers: forwarded === undefined ? {} : { 'x-forwarded-for': forwarded }, socket: { remoteAddress: remote } });

test('clientIp ignores a spoofed X-Forwarded-For when no proxy is trusted', () => {
  assert.equal(clientIp(fakeReq('1.2.3.4'), 0), '10.0.0.5');
});

test('clientIp takes the address added by the trusted proxy, not the one the client supplied', () => {
  assert.equal(clientIp(fakeReq('6.6.6.6, 203.0.113.9'), 1), '203.0.113.9');
  assert.equal(clientIp(fakeReq('6.6.6.6, 203.0.113.9, 10.1.1.1'), 2), '203.0.113.9');
  assert.equal(clientIp(fakeReq(undefined), 1), '10.0.0.5');
});

test('resolveAdminPassword in production requires a strong ADMIN_PASSWORD', () => {
  const dataDir = tmp();
  assert.throws(() => resolveAdminPassword({ env: { NODE_ENV: 'production' }, dataDir, log: quiet }), /ADMIN_PASSWORD_REQUIRED/);
  assert.throws(() => resolveAdminPassword({ env: { NODE_ENV: 'production', ADMIN_PASSWORD: 'short' }, dataDir, log: quiet }), /ADMIN_PASSWORD_WEAK/);
  assert.throws(() => resolveAdminPassword({ env: { NODE_ENV: 'production', ADMIN_PASSWORD: 'change-this-to-a-long-random-secret' }, dataDir, log: quiet }), /ADMIN_PASSWORD_WEAK/);
  assert.equal(resolveAdminPassword({ env: { NODE_ENV: 'production', ADMIN_PASSWORD: 'a-long-random-secret-123' }, dataDir, log: quiet }), 'a-long-random-secret-123');
  assert.equal(fs.existsSync(path.join(dataDir, '.admin-password')), false);
});

test('resolveAdminPassword in development creates a stable random password file', () => {
  const dataDir = tmp(), file = path.join(dataDir, '.admin-password');
  const first = resolveAdminPassword({ env: {}, dataDir, log: quiet });
  assert.ok(first.length >= 12);
  assert.equal(resolveAdminPassword({ env: {}, dataDir, log: quiet }), first);
  assert.equal(fs.readFileSync(file, 'utf8').trim(), first);
  if (process.platform !== 'win32') assert.equal(fs.statSync(file).mode & 0o777, 0o600);
});

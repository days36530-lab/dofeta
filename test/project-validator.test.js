import test from 'node:test';
import assert from 'node:assert/strict';
import { validateProjectPayload } from '../src/security/projectValidator.js';

test('project validator accepts a small valid editor project', () => {
  const result = validateProjectPayload({
    html: '<h1>Hello</h1>', css: 'body { color: black }', js: 'console.log("ok")', files: []
  });
  assert.equal(result.valid, true);
});

test('project validator rejects unsafe asset paths and invalid data URLs', () => {
  const result = validateProjectPayload({
    html: '<img src="../secret.png">', css: '', js: '',
    files: [{ name: '../secret.png', url: 'not-a-data-url' }]
  });
  assert.equal(result.valid, false);
  assert.ok(result.errors.some(x => x.includes('UNSAFE_ASSET_NAME')));
});

test('project validator rejects oversized source', () => {
  const result = validateProjectPayload({ html: 'x'.repeat(1024 * 1024 + 1), css: '', js: '', files: [] });
  assert.ok(result.errors.includes('HTML_TOO_LARGE'));
});

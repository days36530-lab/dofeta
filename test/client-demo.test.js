import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { fileURLToPath } from 'node:url';

const file = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../public/assets/js/dofeta-run.js');

// Загружаем клиентский скрипт в изолированный контекст «обычного браузера» (без нативного моста).
function loadBrowser(fetchImpl) {
  const window = {};
  const context = vm.createContext({ window, fetch: fetchImpl, document: {}, CustomEvent: class {}, console });
  vm.runInContext(fs.readFileSync(file, 'utf8'), context);
  return window.DofetaRun;
}

test('in a normal browser runDemo opens the project directly, without the desktop app', async () => {
  const calls = [];
  const sec = loadBrowser(async url => { calls.push(url); return { ok: true, json: async () => ({ mode: 'browser-demo', project: { html: '<p>x</p>' } }) }; });
  const result = await sec.runDemo('my project/1');
  assert.deepEqual(calls, ['/api/projects/my%20project%2F1/demo']);
  assert.equal(result.mode, 'browser-demo');
});

test('runDemo surfaces a server error message', async () => {
  const sec = loadBrowser(async () => ({ ok: false, status: 404, json: async () => ({ error: 'PROJECT_NOT_FOUND' }) }));
  await assert.rejects(() => sec.runDemo('x'), /PROJECT_NOT_FOUND/);
});

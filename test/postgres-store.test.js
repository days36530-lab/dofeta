import test from 'node:test';
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { PostgresStore, recordsFor } from '../src/lib/postgresStore.js';

class MemoryPool {
  constructor(rows = []) {
    this.rows = new Map(rows.map(row => [`${row.collection}:${row.record_id}`, row]));
  }

  async query(sql, params = []) {
    const text = sql.trim();
    if (text.startsWith('SELECT collection, record_id, data')) {
      return { rows: [...this.rows.values()] };
    }
    if (text.startsWith('SELECT data FROM public.dofeta_records')) {
      const row = this.rows.get(`${params[0]}:${params[1]}`);
      return { rows: row ? [{ data: row.data }] : [] };
    }
    if (text.startsWith('SELECT count(*)')) return { rows: [{ count: this.rows.size }] };
    throw new Error(`Unexpected pool query: ${text}`);
  }

  async connect() {
    return {
      query: async (sql, params = []) => {
        const text = sql.trim();
        if (['BEGIN', 'COMMIT', 'ROLLBACK'].includes(text) || text.startsWith('LOCK TABLE')) return { rows: [] };
        if (text.startsWith('SELECT count(*)')) return { rows: [{ count: this.rows.size }] };
        if (text.startsWith('INSERT INTO public.dofeta_records')) {
          for (let i = 0; i < params.length; i += 3) {
            const [collection, record_id, serialized] = params.slice(i, i + 3);
            this.rows.set(`${collection}:${record_id}`, { collection, record_id, data: JSON.parse(serialized) });
          }
          return { rows: [] };
        }
        if (text.startsWith('DELETE FROM public.dofeta_records')) {
          for (const id of params[1]) this.rows.delete(`${params[0]}:${id}`);
          return { rows: [] };
        }
        throw new Error(`Unexpected client query: ${text}`);
      },
      release() {},
    };
  }

  async end() {}
}

test('record mapping preserves per-user and singleton settings keys', () => {
  assert.deepEqual(recordsFor('users', { u1: { name: 'A' } }), [['u1', { name: 'A' }]]);
  assert.deepEqual(recordsFor('settings', { feeBps: 500 }), [['global', { feeBps: 500 }]]);
  assert.throws(() => recordsFor('unknown', []), /Unknown collection/);
});

test('PostgresStore loads collections and persists only changed and removed rows', async () => {
  const pool = new MemoryPool([
    { collection: 'products', record_id: 'p1', data: { id: 'p1', n: 'Old' } },
    { collection: 'projects', record_id: 'site1', data: { id: 'site1', name: 'Site' } },
    { collection: 'settings', record_id: 'global', data: { feeBps: 400 } },
  ]);
  const store = new PostgresStore('', { pool });
  const state = await store.load({ settings: { feeBps: 500 } });
  assert.equal(state.products[0].n, 'Old');
  assert.equal(state.projects[0].id, 'site1');
  assert.equal(state.settings.feeBps, 400);

  await store.persistCollection('products', [{ id: 'p1', n: 'Updated' }, { id: 'p2', n: 'New' }]);
  assert.equal(pool.rows.get('products:p1').data.n, 'Updated');
  assert.equal(pool.rows.get('products:p2').data.n, 'New');
  await store.persistCollection('products', [{ id: 'p2', n: 'New' }]);
  assert.equal(pool.rows.has('products:p1'), false);
  assert.deepEqual(store.getSnapshot('products'), [{ id: 'p2', n: 'New' }]);
  await store.close();
});

test('JSON import refuses to overwrite a non-empty Supabase table', async () => {
  const pool = new MemoryPool([{ collection: 'products', record_id: 'existing', data: { id: 'existing' } }]);
  const store = new PostgresStore('', { pool });
  await assert.rejects(
    store.importSnapshot({ projects: [], products: [], reports: [], bans: [], users: {}, settings: { feeBps: 500 } }),
    /table is not empty/,
  );
  assert.equal(pool.rows.size, 1);
  await store.close();
});

test('JSON import writes every collection into an empty Supabase table', async () => {
  const pool = new MemoryPool();
  const store = new PostgresStore('', { pool });
  const snapshot = {
    projects: [{ id: 'site1', name: 'Site', files: [{ path: 'index.html', content: '<h1>Hi</h1>' }] }],
    products: [{ id: 'product1', n: 'Tool' }],
    reports: [{ id: 'report1', from: 'user1' }],
    bans: [{ uid: 'user1', scopes: ['sell'] }],
    users: { user1: { name: 'A' } },
    settings: { feeBps: 500, history: [] },
  };
  const imported = await store.importSnapshot(snapshot);
  assert.deepEqual(imported, { projects: 1, products: 1, reports: 1, bans: 1, users: 1, settings: 1 });
  const loaded = await store.load({ settings: {} });
  assert.deepEqual(loaded, snapshot);
  await store.close();
});

test('PostgreSQL change notifications update the cache after initial loading', async () => {
  const pool = new MemoryPool([{ collection: 'products', record_id: 'p1', data: { id: 'p1', n: 'Updated' } }]);
  const listener = new EventEmitter();
  listener.connect = async () => {};
  listener.query = async () => {};
  listener.end = async () => {};
  const store = new PostgresStore('', { pool, clientFactory: () => listener });
  const changes = [];
  await store.listen(change => changes.push(change));
  const loaded = await store.load({ settings: {} });
  assert.equal(loaded.products[0].n, 'Updated');
  listener.emit('notification', {
    channel: 'dofeta_records_changed',
    payload: JSON.stringify({ collection: 'products', recordId: 'p1' }),
  });
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(changes.length, 0);
  store.activateListener();
  assert.deepEqual(changes, [{ collection: 'products', recordId: 'p1', data: { id: 'p1', n: 'Updated' } }]);
  await store.close();
});

import pg from 'pg';

const { Client, Pool } = pg;
export const POSTGRES_COLLECTIONS = ['projects', 'products', 'reports', 'bans', 'users', 'settings'];
const CHANNEL = 'dofeta_records_changed';
const clone = value => JSON.parse(JSON.stringify(value));

export function recordsFor(collection, value) {
  if (!POSTGRES_COLLECTIONS.includes(collection)) throw new Error(`Unknown collection: ${collection}`);
  let records;
  if (collection === 'settings') records = [['global', value]];
  else if (collection === 'users') records = Object.entries(value || {});
  else {
    if (!Array.isArray(value)) throw new Error(`Collection ${collection} must be an array`);
    records = value.map(record => [String(record.id || record.uid || ''), record]);
  }
  const ids = new Set();
  for (const [id] of records) {
    if (!String(id)) throw new Error(`Collection ${collection} contains a record without an id`);
    if (ids.has(String(id))) throw new Error(`Collection ${collection} contains duplicate id: ${id}`);
    ids.add(String(id));
  }
  return records;
}

function makeState(defaults) {
  return {
    projects: [],
    products: [],
    reports: [],
    bans: [],
    users: {},
    settings: clone(defaults.settings),
  };
}

function mapFor(collection, value) {
  return new Map(recordsFor(collection, value).map(([id, data]) => [String(id), clone(data)]));
}

function makeValuesSql(records) {
  const values = [];
  const tuples = records.map(([collection, id, data], index) => {
    const offset = index * 3;
    values.push(collection, id, JSON.stringify(data));
    return `($${offset + 1}, $${offset + 2}, $${offset + 3}::jsonb)`;
  });
  return { sql: tuples.join(', '), values };
}

async function insertRows(client, records) {
  let batch = [], batchBytes = 0;
  const flush = async () => {
    if (!batch.length) return;
    const { sql, values } = makeValuesSql(batch);
    await client.query(
      `INSERT INTO public.dofeta_records (collection, record_id, data)
       VALUES ${sql}
       ON CONFLICT (collection, record_id)
       DO UPDATE SET data = EXCLUDED.data, updated_at = clock_timestamp()`,
      values,
    );
    batch = [];
    batchBytes = 0;
  };
  for (const record of records) {
    const bytes = Buffer.byteLength(JSON.stringify(record[2])) + Buffer.byteLength(record[0] + record[1]);
    if (batch.length && (batch.length >= 250 || batchBytes + bytes > 4 * 1024 * 1024)) await flush();
    batch.push(record);
    batchBytes += bytes;
  }
  await flush();
}

export class PostgresStore {
  constructor(connectionString, { pool = null, clientFactory = null, logger = console } = {}) {
    if (!connectionString && !pool) throw new Error('SUPABASE_DB_URL is required for PostgreSQL storage');
    this.connectionString = connectionString;
    this.pool = pool || new Pool({ connectionString, max: 8, application_name: 'dofeta' });
    this.clientFactory = clientFactory || (() => new Client({ connectionString }));
    this.logger = logger;
    this.snapshot = new Map();
    this.listener = null;
    this.listenerReady = false;
    this.queuedEvents = [];
    this.onChange = null;
    this.closed = false;
    this.reconnectTimer = null;
    this.remoteRowCount = 0;
    this.defaults = null;
    this.hasConnectedListener = false;
  }

  async load(defaults) {
    this.defaults = defaults;
    const state = makeState(defaults);
    const { rows } = await this.pool.query(
      'SELECT collection, record_id, data FROM public.dofeta_records ORDER BY collection, record_id',
    );
    this.remoteRowCount = rows.length;
    const snapshot = new Map(POSTGRES_COLLECTIONS.map(name => [name, new Map()]));
    for (const { collection, record_id: id, data } of rows) {
      if (!POSTGRES_COLLECTIONS.includes(collection)) continue;
      snapshot.get(collection).set(id, clone(data));
      if (collection === 'settings') state.settings = data;
      else if (collection === 'users') state.users[id] = data;
      else state[collection].push(data);
    }
    this.snapshot = snapshot;
    return state;
  }

  async persistCollection(collection, value) {
    const next = mapFor(collection, value);
    const previous = this.snapshot.get(collection) || new Map();
    const changed = [...next].filter(([id, data]) => JSON.stringify(previous.get(id)) !== JSON.stringify(data))
      .map(([id, data]) => [collection, id, data]);
    const removed = [...previous.keys()].filter(id => !next.has(id));
    if (!changed.length && !removed.length) return;

    const client = await this.pool.connect();
    try {
      await client.query('BEGIN');
      await insertRows(client, changed);
      for (let offset = 0; offset < removed.length; offset += 500) {
        await client.query(
          'DELETE FROM public.dofeta_records WHERE collection = $1 AND record_id = ANY($2::text[])',
          [collection, removed.slice(offset, offset + 500)],
        );
      }
      await client.query('COMMIT');
      this.snapshot.set(collection, next);
    } catch (error) {
      await client.query('ROLLBACK').catch(() => {});
      throw error;
    } finally {
      client.release();
    }
  }

  getSnapshot(collection) {
    const records = this.snapshot.get(collection) || new Map();
    if (collection === 'settings') return clone(records.get('global') ?? this.defaults.settings);
    if (collection === 'users') return Object.fromEntries([...records].map(([id, data]) => [id, clone(data)]));
    return [...records.values()].map(clone);
  }

  async importSnapshot(snapshot) {
    const records = POSTGRES_COLLECTIONS.flatMap(collection =>
      recordsFor(collection, collection === 'settings' ? snapshot.settings : snapshot[collection])
        .map(([id, data]) => [collection, String(id), data]),
    );
    const client = await this.pool.connect();
    try {
      await client.query('BEGIN');
      await client.query('LOCK TABLE public.dofeta_records IN EXCLUSIVE MODE');
      const { rows } = await client.query('SELECT count(*)::int AS count FROM public.dofeta_records');
      if (rows[0].count !== 0) throw new Error('Supabase table is not empty; import cancelled to avoid overwriting data');
      await insertRows(client, records);
      await client.query('COMMIT');
      this.snapshot = new Map(POSTGRES_COLLECTIONS.map(name => [name, mapFor(name, name === 'settings' ? snapshot.settings : snapshot[name])]));
      return Object.fromEntries(POSTGRES_COLLECTIONS.map(name => [name, this.snapshot.get(name).size]));
    } catch (error) {
      await client.query('ROLLBACK').catch(() => {});
      throw error;
    } finally {
      client.release();
    }
  }

  async listen(onChange) {
    this.onChange = onChange;
    this.listenerReady = false;
    await this.connectListener();
  }

  async connectListener() {
    if (this.closed) return;
    const client = this.clientFactory();
    this.listener = client;
    client.on('notification', notification => {
      if (notification.channel !== CHANNEL) return;
      this.handleNotification(notification).catch(error => this.logger.error('[DofETA] Supabase notification failed:', error));
    });
    client.on('error', error => {
      this.logger.error('[DofETA] Supabase change listener disconnected:', error);
      if (this.listener === client) this.listener = null;
      if (!this.closed && !this.reconnectTimer) {
        this.reconnectTimer = setTimeout(() => {
          this.reconnectTimer = null;
          this.connectListener().catch(reconnectError => {
            this.logger.error('[DofETA] Supabase change listener reconnect failed:', reconnectError);
          });
        }, 5000);
        this.reconnectTimer.unref?.();
      }
    });
    await client.connect();
    await client.query(`LISTEN ${CHANNEL}`);
    if (this.hasConnectedListener) await this.refreshAfterReconnect();
    this.hasConnectedListener = true;
  }

  async refreshAfterReconnect() {
    const previous = this.snapshot;
    const { rows } = await this.pool.query(
      'SELECT collection, record_id, data FROM public.dofeta_records ORDER BY collection, record_id',
    );
    const current = new Map(POSTGRES_COLLECTIONS.map(name => [name, new Map()]));
    for (const row of rows) current.get(row.collection)?.set(row.record_id, clone(row.data));
    for (const collection of POSTGRES_COLLECTIONS) {
      const before = previous.get(collection) || new Map();
      const after = current.get(collection);
      const ids = new Set([...before.keys(), ...after.keys()]);
      for (const recordId of ids) {
        const oldData = before.get(recordId), newData = after.get(recordId);
        if (JSON.stringify(oldData) !== JSON.stringify(newData)) {
          this.onChange?.({ collection, recordId, data: newData ?? null });
        }
      }
    }
    this.snapshot = current;
    this.remoteRowCount = rows.length;
  }

  async handleNotification(notification) {
    const event = JSON.parse(notification.payload);
    if (!POSTGRES_COLLECTIONS.includes(event.collection) || typeof event.recordId !== 'string') return;
    const { rows } = await this.pool.query(
      'SELECT data FROM public.dofeta_records WHERE collection = $1 AND record_id = $2',
      [event.collection, event.recordId],
    );
    const data = rows[0]?.data ?? null;
    const current = this.snapshot.get(event.collection) || new Map();
    if (data === null) current.delete(event.recordId);
    else current.set(event.recordId, clone(data));
    this.snapshot.set(event.collection, current);
    const change = { collection: event.collection, recordId: event.recordId, data };
    if (!this.listenerReady) this.queuedEvents.push(change);
    else this.onChange?.(change);
  }

  activateListener() {
    this.listenerReady = true;
    for (const change of this.queuedEvents.splice(0)) this.onChange?.(change);
  }

  async close() {
    this.closed = true;
    if (this.reconnectTimer) clearTimeout(this.reconnectTimer);
    try { if (this.listener) await this.listener.end(); }
    finally { await this.pool.end(); }
  }
}

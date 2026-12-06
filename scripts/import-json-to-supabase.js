import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { config } from '../config/index.js';
import { PostgresStore } from '../src/lib/postgresStore.js';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const dataDir = process.env.DATA_DIR ? path.resolve(process.env.DATA_DIR) : path.join(root, 'data');
const args = process.argv.slice(2);
const apply = args.includes('--apply');
const backupArg = args.find(arg => arg.startsWith('--backup-dir='));
const backupDir = backupArg ? path.resolve(backupArg.slice('--backup-dir='.length)) : '';
const defaults = { projects: [], products: [], reports: [], bans: [], users: {}, settings: { feeBps: 1000, history: [] } };

function readJson(filename, fallback) {
  const file = path.join(dataDir, filename);
  return fs.existsSync(file) ? JSON.parse(fs.readFileSync(file, 'utf8')) : structuredClone(fallback);
}

function counts(snapshot) {
  return {
    projects: snapshot.projects.length,
    products: snapshot.products.length,
    reports: snapshot.reports.length,
    bans: snapshot.bans.length,
    users: Object.keys(snapshot.users).length,
    settings: 1,
  };
}

if (config.databaseBackend !== 'supabase') {
  throw new Error('Set SUPABASE_DB_URL (or DATA_BACKEND=supabase) before importing.');
}

if (apply) {
  const backupRoot = path.join(root, 'backups') + path.sep;
  if (!backupDir.startsWith(backupRoot) || !fs.existsSync(backupDir) ||
      !fs.readdirSync(backupDir).some(file => file.endsWith('.json'))) {
    throw new Error('A JSON backup is required. Run npm run backup and pass its folder with --backup-dir.');
  }
}

const snapshot = {
  projects: readJson('projects.json', defaults.projects),
  products: readJson('products.json', defaults.products),
  reports: readJson('reports.json', defaults.reports),
  bans: readJson('bans.json', defaults.bans),
  users: readJson('users.json', defaults.users),
  settings: readJson('settings.json', defaults.settings),
};
const store = new PostgresStore(config.supabaseDbUrl);

try {
  if (!apply) {
    console.log('Dry run. These local JSON counts would be imported:');
    console.log(JSON.stringify(counts(snapshot), null, 2));
    console.log('Nothing was written. Review the counts and backup before adding --apply.');
  } else {
    const imported = await store.importSnapshot(snapshot);
    const verified = await store.load(defaults);
    if (JSON.stringify(counts(verified)) !== JSON.stringify(counts(snapshot))) {
      throw new Error('Post-import row counts do not match the JSON source.');
    }
    console.log('Import completed and verified:');
    console.log(JSON.stringify(imported, null, 2));
  }
} finally {
  await store.close();
}

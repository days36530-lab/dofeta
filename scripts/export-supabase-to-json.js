import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { config } from '../config/index.js';
import { PostgresStore } from '../src/lib/postgresStore.js';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const outputArg = process.argv.slice(2).find(arg => arg.startsWith('--output-dir='));
const outputDir = outputArg ? path.resolve(outputArg.slice('--output-dir='.length)) : '';
const apply = process.argv.includes('--apply');
const backupRoot = path.join(root, 'backups') + path.sep;
const defaults = { settings: { feeBps: 1000, history: [] } };

if (config.databaseBackend !== 'supabase') throw new Error('Set SUPABASE_DB_URL before exporting.');
if (!outputDir.startsWith(backupRoot)) throw new Error('Choose an output folder inside backups/.');
if (apply && fs.existsSync(outputDir) && fs.readdirSync(outputDir).length) {
  throw new Error('Output folder is not empty; refusing to overwrite existing files.');
}

const store = new PostgresStore(config.supabaseDbUrl);
try {
  const snapshot = await store.load(defaults);
  const counts = {
    projects: snapshot.projects.length,
    products: snapshot.products.length,
    reports: snapshot.reports.length,
    bans: snapshot.bans.length,
    users: Object.keys(snapshot.users).length,
    settings: 1,
  };
  if (!apply) {
    console.log('Dry run. Supabase rows available for export:');
    console.log(JSON.stringify(counts, null, 2));
    console.log(`Nothing was written. Re-run with --apply to export to ${outputDir}.`);
  } else {
    fs.mkdirSync(outputDir, { recursive: true });
    for (const [name, data] of Object.entries(snapshot)) {
      const target = path.join(outputDir, `${name}.json`);
      const temporary = `${target}.tmp`;
      fs.writeFileSync(temporary, JSON.stringify(data, null, 2));
      fs.renameSync(temporary, target);
    }
    console.log(`Supabase snapshot exported to ${outputDir}:`);
    console.log(JSON.stringify(counts, null, 2));
  }
} finally {
  await store.close();
}

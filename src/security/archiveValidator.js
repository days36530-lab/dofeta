import fs from 'node:fs/promises';
import path from 'node:path';

const MAX_FILES = 10_000;
const MAX_FILE_BYTES = 20 * 1024 * 1024;
const MAX_TOTAL_BYTES = 250 * 1024 * 1024;

export async function validateExtractedProject(root) {
  const base = await fs.realpath(root);
  const found = [];
  let totalBytes = 0;
  async function walk(dir) {
    const entries = await fs.readdir(dir, { withFileTypes: true });
    for (const entry of entries) {
      if (entry.name === 'node_modules' || entry.name === '.git') continue;
      const full = path.join(dir, entry.name);
      const stat = await fs.lstat(full);
      if (stat.isSymbolicLink()) throw new Error(`SYMLINK_NOT_ALLOWED:${entry.name}`);
      if (stat.isDirectory()) { await walk(full); continue; }
      if (!stat.isFile()) throw new Error(`INVALID_ENTRY:${entry.name}`);
      const real = path.resolve(full);
      if (!real.startsWith(base + path.sep)) throw new Error(`PATH_TRAVERSAL:${entry.name}`);
      if (stat.size === 0) throw new Error(`EMPTY_FILE:${entry.name}`);
      if (stat.size > MAX_FILE_BYTES) throw new Error(`FILE_TOO_LARGE:${entry.name}`);
      totalBytes += stat.size;
      if (totalBytes > MAX_TOTAL_BYTES) throw new Error('PROJECT_TOO_LARGE');
      found.push(path.relative(base, full).split(path.sep).join('/'));
      if (found.length > MAX_FILES) throw new Error('TOO_MANY_FILES');
    }
  }
  await walk(base);
  return { valid: true, fileCount: found.length, totalBytes, files: found };
}

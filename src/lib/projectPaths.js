import path from 'node:path';

export function safeProjectPath(value) {
  if (typeof value !== 'string' || !value || value.length > 200 || value.includes('\0')) return false;
  if (value.startsWith('/') || /^[a-z]:/i.test(value)) return false;
  const normalized = value.replaceAll('\\', '/');
  const parts = normalized.split('/');
  return parts.length <= 12 && parts.every(part => part && part !== '.' && part !== '..');
}

export function normalizeProjectPath(value) {
  return typeof value === 'string' ? value.replaceAll('\\', '/') : value;
}

export function resolveProjectPath(fromPath, reference) {
  if (typeof reference !== 'string' || !reference || reference.includes('\0')) return null;
  let decoded;
  try { decoded = decodeURIComponent(reference); } catch { return null; }
  const clean = decoded.replaceAll('\\', '/').split(/[?#]/, 1)[0];
  if (!clean || clean.startsWith('/') || /^[a-z][a-z\d+.-]*:/i.test(clean)) return null;
  const resolved = path.posix.normalize(path.posix.join(path.posix.dirname(normalizeProjectPath(fromPath || 'index.html')), clean));
  if (!safeProjectPath(resolved)) return null;
  return resolved;
}

export function projectReference(reference) {
  return typeof reference === 'string' &&
    !/^(?:https?:|data:|blob:|#|\/\/|mailto:|tel:|javascript:|about:)/i.test(reference.trim());
}

export function resolveProjectAsset(fromPath, reference, assets) {
  const resolved = resolveProjectPath(fromPath, reference);
  return resolved ? assets.get(resolved.toLocaleLowerCase('en-US')) ?? null : null;
}

// Простой лимит запросов в памяти: не больше `limit` обращений с ключа за окно.
const windows = new Map();

export function allowRate(key, limit = 60, windowMs = 60_000) {
  const now = Date.now();
  const recent = (windows.get(key) || []).filter(t => t > now - windowMs);
  if (recent.length >= limit) { windows.set(key, recent); return false; }
  recent.push(now);
  windows.set(key, recent);
  if (windows.size > 5000) for (const [k, v] of windows) if (!v.some(t => t > now - windowMs)) windows.delete(k);
  return true;
}

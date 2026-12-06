// Определение IP клиента. Заголовку X-Forwarded-For можно верить только за доверенным прокси.
export function parseTrustProxy(value) {
  const v = String(value ?? '').trim().toLowerCase();
  if (!v || ['0', 'false', 'no', 'off'].includes(v)) return 0;
  if (['true', 'yes', 'on'].includes(v)) return 1;
  const n = Number(v);
  return Number.isInteger(n) && n > 0 && n <= 10 ? n : 0;
}

// hops — сколько доверенных прокси стоит перед сервером. Каждый прокси дописывает в конец цепочки адрес,
// который он увидел, поэтому берём запись «hops с конца»: всё, что клиент подставил левее, игнорируется.
export function clientIp(req, hops = 0) {
  const remote = req.socket?.remoteAddress || '';
  if (!hops) return remote;
  const chain = String(req.headers['x-forwarded-for'] || '').split(',').map(s => s.trim()).filter(Boolean);
  return chain.length >= hops ? chain[chain.length - hops] : remote;
}

// 多夫ETA: Node 18+ сервер с JSON- или Supabase PostgreSQL-хранилищем.
import http from "node:http";
import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import { Pool } from "pg";
import Stripe from "stripe";
import { fileURLToPath } from "node:url";
import { config } from "./config/index.js";
import { allowRate } from "./src/lib/rateLimit.js";
import { validateProjectPayload } from "./src/security/projectValidator.js";
import { validateProductPresentation } from "./src/security/productPresentation.js";
import { safeProjectPath } from "./src/lib/projectPaths.js";
import { clientIp } from "./src/lib/clientIp.js";
import { filterCatalog, normalizeCatalogTags } from "./src/lib/catalog.js";
import { addSurveyResponse, createSurveyDay, sanitizeSurveyResponse } from "./src/lib/survey.js";
import { SurveyStatsStore } from "./src/lib/surveyStatsStore.js";
import { resolveAdminPassword, verifyAdminPassword } from "./src/lib/adminSecret.js";
import { PostgresStore } from "./src/lib/postgresStore.js";
import { createSessionToken, hashPassword, hashSessionToken, sameOriginRequest, sessionCookie, clearedSessionCookie, validAccountEmail, validPassword, verifyPassword } from "./src/payments/auth.js";
import { prepareSellerOrders } from "./src/payments/checkout.js";
import { PaymentStore } from "./src/payments/paymentStore.js";
import { StripeGateway } from "./src/payments/stripeGateway.js";
import { SupabasePhoneAuth, isE164Phone, isSmsOtp } from "./src/payments/supabasePhoneAuth.js";

// ================= НАСТРОЙКИ (меняйте здесь) =================
// Админка живёт на отдельном сайте (порт ADMIN_PORT) и по умолчанию открывается только с этого компьютера.
// Чтобы открыть её из сети, задайте ADMIN_HOST=0.0.0.0 (делайте это только если понимаете риск).
// Пароль админки берётся из ADMIN_PASSWORD (переменная окружения или .env), в коде его нет. Подробности: .env.example.
const ADMIN_PORT = config.adminPort;
const ADMIN_HOST = config.adminHost;
const MAX_LISTINGS_PER_USER = config.maxListingsPerUser;   // сколько объявлений может держать один пользователь
const REPORTS_PER_HOUR = config.reportsPerHour;         // сколько жалоб в час может отправить один пользователь
// ==============================================================

const root = path.dirname(fileURLToPath(import.meta.url));
const pub = path.join(root, "public");
const adminDir = path.join(root, "admin");
const dataDir = process.env.DATA_DIR ? path.resolve(process.env.DATA_DIR) : path.join(root, "data");
const surveyStatsFile = path.join(dataDir, "survey-stats.json");
const APP_VERSION = JSON.parse(fs.readFileSync(path.join(root, "package.json"), "utf8")).version;
let ADMIN_PASSWORD;
const ADMIN_HASH = String(process.env.ADMIN_PASSWORD_HASH || "").trim();
try { ADMIN_PASSWORD = resolveAdminPassword({ dataDir }); } catch (e) { console.error("[DofETA] " + e.message); process.exit(1); }
const PORT = config.port;   // не 7000: на Mac этот порт занимает AirPlay
let mainPort = Number(PORT);

// ---- локальная JSON-база или общий Supabase PostgreSQL ----
const defs = { projects: [], products: [], reports: [], bans: [], users: {} };
const db = {}, files = {};
for (const [name, empty] of Object.entries(defs)) {
  files[name] = path.join(dataDir, name + ".json");
  try { db[name] = JSON.parse(fs.readFileSync(files[name], "utf8")); } catch { db[name] = empty; }
}
const settingsFile = path.join(dataDir, "settings.json");
const defaultSettings = () => ({ feeBps: 1000, history: [{ bps: 1000, at: Date.now(), by: "система", reason: "начальная ставка 10%" }] });
let settings = defaultSettings();
try { settings = JSON.parse(fs.readFileSync(settingsFile, "utf8")); } catch {}
const postgresStore = config.databaseBackend === "supabase" ? new PostgresStore(config.supabaseDbUrl) : null;
const financePool = config.supabaseDbUrl ? new Pool({ connectionString: config.supabaseDbUrl, max: 5, connectionTimeoutMillis: 5000 }) : null;
const surveyStatsStore = financePool ? new SurveyStatsStore(financePool) : null;
const paymentStore = financePool ? new PaymentStore(financePool) : null;
const stripeGateway = config.stripeSecretKey ? new StripeGateway(new Stripe(config.stripeSecretKey)) : null;
const phoneAuth = config.supabaseUrl && config.supabaseAnonKey
  ? new SupabasePhoneAuth({ url: config.supabaseUrl, anonKey: config.supabaseAnonKey })
  : null;
const catalogSubscribers = new Set();
const notifyCatalogChanged = () => {
  for (const response of catalogSubscribers) {
    try { response.write("event: catalog-updated\ndata: {}\n\n"); }
    catch { catalogSubscribers.delete(response); }
  }
};
const localSave = name => {
  if (name === "settings") {
    fs.mkdirSync(dataDir, { recursive: true });
    fs.writeFileSync(settingsFile, JSON.stringify(settings));
    return;
  }
  fs.mkdirSync(dataDir, { recursive: true });
  fs.writeFileSync(files[name] + ".tmp", JSON.stringify(db[name]));
  fs.renameSync(files[name] + ".tmp", files[name]);
};
function readLocalSurveyStats() {
  try {
    const days = JSON.parse(fs.readFileSync(surveyStatsFile, "utf8"));
    return Array.isArray(days) ? days.filter(day => /^\d{4}-\d{2}-\d{2}$/.test(day?.date || "")) : [];
  } catch (error) {
    if (error.code !== "ENOENT") throw error;
    return [];
  }
}
async function readSurveyStats({ from = "", to = "" } = {}) {
  if (surveyStatsStore) return surveyStatsStore.list({ from, to });
  return readLocalSurveyStats().filter(day => (!from || day.date >= from) && (!to || day.date <= to));
}
async function saveSurveyResponse(response) {
  const date = new Date().toISOString().slice(0, 10);
  if (surveyStatsStore) return surveyStatsStore.add(response, date);
  const days = readLocalSurveyStats();
  const day = days.find(item => item.date === date) || createSurveyDay(date);
  if (!days.includes(day)) days.push(day);
  addSurveyResponse(day, response);
  days.sort((a, b) => a.date.localeCompare(b.date));
  fs.mkdirSync(dataDir, { recursive: true });
  fs.writeFileSync(surveyStatsFile + ".tmp", JSON.stringify(days));
  fs.renameSync(surveyStatsFile + ".tmp", surveyStatsFile);
}
const validSurveyDate = value => {
  if (value === undefined || value === "") return true;
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const parsed = new Date(`${value}T00:00:00.000Z`);
  return Number.isFinite(parsed.getTime()) && parsed.toISOString().slice(0, 10) === value;
};
const valueForCollection = name => name === "settings" ? settings : db[name];
const replaceCollection = (name, value) => {
  if (name === "settings") settings = value;
  else db[name] = value;
};
async function persist(name) {
  if (postgresStore) {
    try { await postgresStore.persistCollection(name, valueForCollection(name)); }
    catch (error) {
      replaceCollection(name, postgresStore.getSnapshot(name));
      throw error;
    }
  } else localSave(name);
  if (["projects", "products", "bans", "settings"].includes(name)) notifyCatalogChanged();
}
const saveSettings = () => persist("settings");
const ownerOf = p => p.owner ?? p.ownerId;
function applyRemoteChange({ collection, recordId, data }) {
  if (collection === "settings") settings = data || defaultSettings();
  else if (collection === "users") {
    if (data === null) delete db.users[recordId];
    else db.users[recordId] = data;
  } else {
    const key = collection === "bans" ? "uid" : "id";
    db[collection] = db[collection].filter(item => String(item[key]) !== recordId);
    if (data !== null) db[collection].push(data);
  }
  if (["projects", "products", "bans", "settings"].includes(collection)) notifyCatalogChanged();
}
async function initializeStorage() {
  if (!postgresStore) return;
  await postgresStore.listen(applyRemoteChange);
  const remote = await postgresStore.load({ settings: defaultSettings() });
  const localHasData = Object.keys(defs).some(name =>
    name === "users" ? Object.keys(db.users).length > 0 : db[name].length > 0,
  ) || fs.existsSync(settingsFile);
  if (postgresStore.remoteRowCount === 0 && localHasData) {
    throw new Error("Supabase database is empty while local JSON data exists. Back up and import it before switching DATA_BACKEND.");
  }
  for (const name of Object.keys(defs)) db[name] = remote[name];
  settings = remote.settings;
  postgresStore.activateListener();
}

async function migrateDefaultFee() {
  const isDefaultFivePercent = settings.feeBps === 500
    && Array.isArray(settings.history)
    && settings.history.length === 1
    && settings.history[0].bps === 500
    && settings.history[0].by === "система";
  if (!isDefaultFivePercent) return;
  settings.feeBps = 1000;
  settings.history.push({ bps: 1000, at: Date.now(), by: "система", reason: "начальная ставка 10%" });
  await saveSettings();
}

const authReady = () => !!(paymentStore && config.databaseBackend === "supabase");
const userFromSession = async req => {
  const token = cookie(req, "dofeta_session");
  if (!token || !authReady()) return null;
  return paymentStore.findUserBySession(hashSessionToken(token));
};
const publicUser = user => user ? {
  id: user.id,
  email: user.email,
  name: user.display_name,
  profileMode: user.profile_mode || "standard",
  profilePublic: user.profile_public === true,
} : null;
const sellerProfilesFor = products => authReady()
  ? paymentStore.getPublicSellerProfiles(products.map(product => product.sellerUserId || product.authorUserId).filter(Boolean))
  : Promise.resolve(new Map());
const paymentReady = () => !!(authReady() && stripeGateway
  && (config.stripeMode === "test" || (config.stripeLivePaymentsEnabled && config.authEmailVerificationEnabled)));
const paymentErrorCode = error => ["42P01", "42703"].includes(error?.code) ? "PAYMENTS_MIGRATION_REQUIRED" : "PAYMENT_SERVICE_UNAVAILABLE";
const baseUrl = () => config.appBaseUrl || (config.nodeEnv === "production" ? "" : `http://localhost:${mainPort}`);

// ---- вход админа: пароль задан в начале файла (ADMIN_PASSWORD) ----
const tokens = new Map(), attempts = new Map(), ADMIN_SESSION_MS = 8 * 3600e3;
const cookie = (req, name) => (req.headers.cookie || "").match(new RegExp("(?:^|;\\s*)" + name + "=([^;]*)"))?.[1];
const isAdmin = req => { const t = cookie(req, "adm"), exp = t && tokens.get(t); if (!exp) return false; if (exp < Date.now()) { tokens.delete(t); return false; } return true; };
const same = (a, b) => { const x = Buffer.from(a), y = Buffer.from(b); return x.length === y.length && crypto.timingSafeEqual(x, y); };
const projectKeyHash = key => crypto.createHash("sha256").update(String(key || "")).digest("hex");
const validProjectKey = (project, key) => !!project?.editKeyHash && !!key && same(project.editKeyHash, projectKeyHash(key));

// ---- кто пришёл: id из браузера (заголовок/cookie) и IP ----
const uidOf = req => { const v = String(req.headers["x-user-id"] || cookie(req, "uid") || ""); return /^[\w-]{8,64}$/.test(v) ? v : ""; };
const ipOf = req => clientIp(req, config.trustProxyHops);
let usersTimer = null;
const touch = (req, name) => {
  const uid = uidOf(req); if (!uid) return;
  let u = db.users[uid];
  if (!u) { if (Object.keys(db.users).length > 5000) return; u = db.users[uid] = { first: Date.now() }; }
  u.last = Date.now(); u.ip = ipOf(req); if (name) u.name = String(name).slice(0, 60);
  if (!usersTimer) usersTimer = setTimeout(() => {
    usersTimer = null;
    persist("users").catch(error => console.error("[DofETA] Не удалось сохранить пользователей:", error));
  }, 5000);
};

// ---- баны: scopes = "site" (весь сайт), "sell" (публикация/продажа), "buy" (покупка) ----
const banFor = (uid, ip) => db.bans.find(b => (b.uid && b.uid === uid) || (b.ip && b.ip === ip));
const scopesFor = (uid, ip) => { const s = new Set(); for (const b of db.bans) if ((b.uid && b.uid === uid) || (b.ip && b.ip === ip)) b.scopes.forEach(x => s.add(x)); return s; };
const hiddenOwners = () => new Set(db.bans.filter(b => b.uid && (b.scopes.includes("site") || b.scopes.includes("sell"))).map(b => b.uid));

const types = { ".html": "text/html; charset=utf-8", ".css": "text/css; charset=utf-8", ".js": "text/javascript; charset=utf-8", ".json": "application/json", ".svg": "image/svg+xml", ".png": "image/png", ".ico": "image/x-icon" };
const send = (res, code, obj) => { res.writeHead(code, { "Content-Type": "application/json" }); res.end(JSON.stringify(obj)); };
const body = (req, limit = config.maxBodyBytes) => new Promise((ok, no) => {
  const chunks = []; let size = 0, settled = false;
  req.on("data", chunk => {
    size += chunk.length;
    if (size > limit) {
      settled = true; no(new Error("Слишком большой запрос")); req.resume(); return;
    }
    if (!settled) chunks.push(chunk);
  });
  req.on("end", () => {
    if (settled) return;
    try { ok(JSON.parse(Buffer.concat(chunks).toString("utf8") || "{}")); } catch { no(new Error("Неверный JSON")); }
  });
  req.on("error", error => { if (!settled) no(error); });
});
const rawBody = (req, limit = config.maxBodyBytes) => new Promise((ok, no) => {
  const chunks = []; let size = 0, settled = false;
  req.on("data", chunk => {
    size += chunk.length;
    if (size > limit) { settled = true; no(new Error("Слишком большой запрос")); req.resume(); return; }
    if (!settled) chunks.push(chunk);
  });
  req.on("end", () => { if (!settled) ok(Buffer.concat(chunks)); });
  req.on("error", error => { if (!settled) no(error); });
});
const publicItem = (it, uid, sellerProfiles = new Map()) => {
  const { owner, ownerId, sellerUserId, authorUserId, deliveryUrl, html, css, js, files, productMedia, editKeyHash, editKey, ...rest } = it;
  if (Array.isArray(productMedia)) {
    rest.gallery = productMedia.map((item, index) => ({
      path: item.name, caption: item.caption, mimeType: item.mimeType,
      url: `/api/products/${encodeURIComponent(it.id)}/media?index=${index}`,
    }));
  }
  const profileId = sellerUserId || authorUserId;
  const publicName = profileId ? sellerProfiles.get(String(profileId)) || "Анонимный продавец" : "";
  if (sellerUserId) rest.o = publicName;
  if (authorUserId) rest.by = publicName;
  return { ...rest, hasDelivery: !!deliveryUrl, filesCount: files?.length || 0, mine: !!uid && (owner ?? ownerId) === uid };
};
const validDeliveryUrl = value => {
  if (typeof value !== "string" || value.length > 2048) return false;
  try {
    const url = new URL(value);
    return url.protocol === "https:" && !!url.hostname && !url.username && !url.password;
  } catch {
    return false;
  }
};
const sendMedia = (req, res, bytes, mimeType) => {
  const headers = {
    "Content-Type": mimeType,
    "Content-Length": bytes.length,
    "Accept-Ranges": "bytes",
    "Cache-Control": "no-store",
    "Content-Security-Policy": "default-src 'none'; sandbox",
    "X-Content-Type-Options": "nosniff",
  };
  const range = req.headers.range;
  if (range) {
    const match = range.match(/^bytes=(\d*)-(\d*)$/);
    if (!match || (!match[1] && !match[2])) {
      res.writeHead(416, { "Content-Range": `bytes */${bytes.length}` });
      return res.end();
    }
    let start = match[1] ? Number(match[1]) : Math.max(0, bytes.length - Number(match[2]));
    let end = match[2] ? Number(match[2]) : bytes.length - 1;
    if (!Number.isSafeInteger(start) || !Number.isSafeInteger(end) || start < 0 || end < start || start >= bytes.length) {
      res.writeHead(416, { "Content-Range": `bytes */${bytes.length}` });
      return res.end();
    }
    end = Math.min(end, bytes.length - 1);
    const slice = bytes.subarray(start, end + 1);
    res.writeHead(206, { ...headers, "Content-Length": slice.length, "Content-Range": `bytes ${start}-${end}/${bytes.length}` });
    return res.end(slice);
  }
  res.writeHead(200, headers);
  return res.end(bytes);
};
const bannedPage = reason => `<!DOCTYPE html><html lang="ru"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Доступ закрыт</title></head><body style="font:16px/1.5 sans-serif;max-width:480px;margin:15vh auto;padding:0 16px;text-align:center"><h1>Доступ закрыт</h1><p>Администратор ограничил доступ к сайту.</p>${reason ? `<p><b>Причина:</b> ${String(reason).replace(/[&<>"']/g, c => "&#" + c.charCodeAt(0) + ";")}</p>` : ""}</body></html>`;
const reportHits = new Map();
// Чистим устаревшие сессии админа, счётчики неудачных входов и жалоб, чтобы память не росла бесконечно.
setInterval(() => { const now = Date.now(); for (const [t, e] of tokens) if (e < now) tokens.delete(t); for (const [k, a] of attempts) if (a.lock < now) attempts.delete(k); for (const [k, v] of reportHits) if (!v.some(t => now - t < 36e5)) reportHits.delete(k); }, 600000).unref();
// Базовые защитные заголовки. CSP пока не включён: редактор запускает чужой код в srcdoc-iframe, политика наследуется (см. docs/IMPLEMENTATION_STATUS.md).
const applySecurityHeaders = res => { res.setHeader("X-Content-Type-Options", "nosniff"); res.setHeader("X-Frame-Options", "DENY"); res.setHeader("Referrer-Policy", "no-referrer"); };
// Если порт занят, пробуем следующий (до 20 раз) и сообщаем, какой взяли.
function listenFree(server, port, host, onOk) {
  let tries = 0, p = Number(port);
  const go = () => host ? server.listen(p, host) : server.listen(p);
  const onErr = e => { if (e.code === "EADDRINUSE" && tries++ < 20) { p++; go(); } else throw e; };
  server.on("error", onErr);
  server.once("listening", () => { server.off("error", onErr); onOk(p); });
  go();
}
const ALIAS = { "/market": "/market.html", "/editor": "/editor.html", "/download": "/download.html", "/my": "/pages/my.html", "/settings": "/pages/settings.html", "/help": "/pages/help.html", "/pages": "/pages/my.html", "/pages/my": "/pages/my.html", "/pages/settings": "/pages/settings.html", "/pages/help": "/pages/help.html" };
function serveStatic(dir, p, res, index) {
  const site = index === "editor.html"; if (site) p = ALIAS[p.replace(/\/+$/, "")] || p;
  const miss = () => { if (site && fs.existsSync(path.join(dir, "404.html"))) { res.writeHead(404, { "Content-Type": "text/html; charset=utf-8" }); return res.end(fs.readFileSync(path.join(dir, "404.html"))); } res.writeHead(404); return res.end("Not found"); };
  let file; try { file = path.join(dir, p === "/" ? index : decodeURIComponent(p)); } catch { res.writeHead(400); return res.end("Bad request"); }
  if (!file.startsWith(dir + path.sep) || !fs.existsSync(file) || fs.statSync(file).isDirectory()) return miss();
  res.writeHead(200, { "Content-Type": types[path.extname(file)] || "application/octet-stream" }); fs.createReadStream(file).pipe(res);
}

// ---- данные для админки ----
const slimProject = p => ({ id: p.id, name: p.name, price: p.price, by: p.by, at: p.at, owner: ownerOf(p), filesCount: p.files?.length || 0 });
function adminData() {
  const ids = new Set([...Object.keys(db.users), ...db.products.map(ownerOf), ...db.projects.map(ownerOf), ...db.bans.map(b => b.uid)].filter(Boolean));
  const users = [...ids].map(id => ({
    id, name: db.users[id]?.name || "", ip: db.users[id]?.ip || "", last: db.users[id]?.last || 0,
    products: db.products.filter(p => ownerOf(p) === id).length, projects: db.projects.filter(p => ownerOf(p) === id).length,
    reports: db.reports.filter(r => r.owner === id).length, ban: db.bans.find(b => b.uid === id) || null
  })).sort((a, b) => (!!b.ban - !!a.ban) || b.reports - a.reports || b.last - a.last).slice(0, 500);
  return {
    products: db.products.slice().sort((a, b) => (a.at || 0) - (b.at || 0)).map(p => {
      const { productMedia, ...item } = p;
      return { ...item, productMediaCount: Array.isArray(productMedia) ? productMedia.length : 0, owner: ownerOf(p) };
    }),
    projects: db.projects.slice().sort((a, b) => (a.at || 0) - (b.at || 0)).map(slimProject),
    reports: db.reports.slice().sort((a, b) => b.at - a.at), bans: db.bans, users,
    fee: { feeBps: settings.feeBps, history: settings.history.slice().reverse() }
  };
}

async function adminApi(req, res, url, ip) {
  const r = url.pathname.slice(11);
  if (!["GET", "HEAD", "OPTIONS"].includes(req.method) && !sameOriginRequest(req)) {
    return send(res, 403, { error: "ORIGIN_INVALID" });
  }
  if (r === "login" && req.method === "POST") {
    const a = attempts.get(ip) || { fails: 0, lock: 0 };
    if (Date.now() < a.lock) return send(res, 429, { error: "Слишком много попыток, подождите минуту" });
    const { password = "" } = await body(req);
    if (!(ADMIN_HASH ? verifyAdminPassword(String(password).trim(), ADMIN_HASH) : same(String(password).trim(), ADMIN_PASSWORD))) { if (++a.fails >= 5) { a.lock = Date.now() + 60000; a.fails = 0; } attempts.set(ip, a); return send(res, 401, { error: "Неверный пароль" }); }
    attempts.delete(ip);
    const t = crypto.randomBytes(24).toString("hex"); tokens.set(t, Date.now() + ADMIN_SESSION_MS);
    const secure = req.socket?.encrypted || String(req.headers["x-forwarded-proto"] || "").split(",")[0].trim() === "https"
      ? "; Secure" : "";
    res.setHeader("Set-Cookie", `adm=${t}; HttpOnly; SameSite=Strict; Path=/; Max-Age=28800${secure}`);
    return send(res, 200, { ok: true });
  }
  if (r === "me") return send(res, 200, { admin: isAdmin(req) });
  if (!isAdmin(req)) return send(res, 401, { error: "Нужен вход администратора" });
  if (r === "logout") {
    tokens.delete(cookie(req, "adm"));
    const secure = req.socket?.encrypted || String(req.headers["x-forwarded-proto"] || "").split(",")[0].trim() === "https"
      ? "; Secure" : "";
    res.setHeader("Set-Cookie", `adm=; HttpOnly; SameSite=Strict; Path=/; Max-Age=0${secure}`);
    return send(res, 200, { ok: true });
  }
  if (r === "data" && req.method === "GET") return send(res, 200, adminData());
  if (r === "survey" && req.method === "GET") {
    const from = url.searchParams.get("from") || "", to = url.searchParams.get("to") || "";
    if (!validSurveyDate(from) || !validSurveyDate(to) || (from && to && from > to)) return send(res, 400, { error: "INVALID_DATE_RANGE" });
    const days = await readSurveyStats({ from, to });
    return send(res, 200, { days });
  }
  if (r === "fee" && req.method === "POST") {
    const { percent, reason } = await body(req), bps = Math.round(Number(percent) * 100);
    if (!(bps >= 0 && bps <= 3000) || !String(reason || "").trim()) return send(res, 400, { error: "Нужна ставка 0–30% и причина" });
    settings.feeBps = bps; settings.history.push({ bps, at: Date.now(), by: "админ", reason: String(reason).trim().slice(0, 200) }); await saveSettings();
    return send(res, 200, { feeBps: bps });
  }
  // жалобы: закрыть / открыть заново / удалить
  let m = r.match(/^reports\/([\w-]+)$/);
  if (m) {
    const rep = db.reports.find(x => x.id === m[1]); if (!rep) return send(res, 404, { error: "Не найдено" });
    if (req.method === "DELETE") { db.reports = db.reports.filter(x => x !== rep); await persist("reports"); return send(res, 200, { ok: true }); }
    if (req.method === "POST") { const { status } = await body(req); rep.status = status === "new" ? "new" : "done"; await persist("reports"); return send(res, 200, { ok: true }); }
  }
  // баны
  if (r === "ban" && req.method === "POST") {
    const b = await body(req), uid = String(b.uid || "");
    const scopes = [...new Set((Array.isArray(b.scopes) ? b.scopes : []).filter(x => ["site", "sell", "buy"].includes(x)))];
    if (!/^[\w-]{3,64}$/.test(uid) || !scopes.length) return send(res, 400, { error: "Нужен пользователь и хотя бы одно ограничение" });
    const target = db.users[uid]?.ip;
    if (b.alsoIp && target && target === ip) return send(res, 400, { error: "Это ваш собственный IP: так вы заблокируете себя" });
    db.bans = db.bans.filter(x => x.uid !== uid);
    db.bans.push({ uid, ip: b.alsoIp && target ? target : undefined, scopes, reason: String(b.reason || "").trim().slice(0, 200), at: Date.now(), name: db.users[uid]?.name || "" });
    await persist("bans"); return send(res, 200, { ok: true });
  }
  m = r.match(/^ban\/([\w-]+)$/);
  if (m && req.method === "DELETE") { db.bans = db.bans.filter(x => x.uid !== m[1]); await persist("bans"); return send(res, 200, { ok: true }); }
  // массовое удаление старых объявлений (dry = только посчитать)
  if (r === "cleanup" && req.method === "POST") {
    const { collection, days, dry } = await body(req), n = Math.floor(Number(days));
    if (!["products", "projects"].includes(collection) || !(n >= 1)) return send(res, 400, { error: "Нужны коллекция и число дней от 1" });
    const cutoff = Date.now() - n * 864e5, old = db[collection].filter(x => x.at && x.at < cutoff);
    if (!dry && old.length) { const gone = new Set(old); db[collection] = db[collection].filter(x => !gone.has(x)); await persist(collection); }
    return send(res, 200, { count: old.length });
  }
  // отдельный товар/проект: удалить, изменить цену
  m = r.match(/^(projects|products)\/([\w-]+)$/);
  if (m) {
    const item = db[m[1]].find(x => x.id === m[2]);
    if (!item) return send(res, 404, { error: "Не найдено" });
    if (req.method === "DELETE") { db[m[1]] = db[m[1]].filter(x => x !== item); await persist(m[1]); return send(res, 200, { ok: true }); }
    if (req.method === "PUT" && m[1] === "products") {
      const b = await body(req), pr = Math.round(Number(b.pr) * 100) / 100;
      if (!(pr >= 0.5 && pr <= 10000)) return send(res, 400, { error: "Цена от $0.50 до $10000" });
      item.pr = pr; await persist("products"); return send(res, 200, { ok: true });
    }
  }
  return send(res, 404, { error: "Не найдено" });
}

const mainServer = http.createServer(async (req, res) => {
  applySecurityHeaders(res);
  const url = new URL(req.url, "http://x"), p = url.pathname;
  try {
    if (p === "/api/survey") {
      if (req.method !== "POST") return send(res, 405, { error: "METHOD_NOT_ALLOWED" });
      if (!sameOriginRequest(req)) return send(res, 403, { error: "ORIGIN_INVALID" });
      const surveyIp = ipOf(req);
      if (!allowRate(`survey:${surveyIp}`, 10, 60_000)) return send(res, 429, { error: "RATE_LIMIT" });
      if (scopesFor("", surveyIp).has("site")) return send(res, 403, { error: "Доступ закрыт администратором" });
      const response = sanitizeSurveyResponse(await body(req, config.maxSurveyBodyBytes));
      if (!response) return send(res, 400, { error: "SURVEY_RESPONSE_INVALID" });
      try {
        await saveSurveyResponse(response);
        return send(res, 201, { ok: true });
      } catch (error) {
        console.error("[DofETA] Survey aggregation failed:", error.code || "storage_error");
        return send(res, 500, { error: "SURVEY_STORAGE_FAILED" });
      }
    }
    const ip = ipOf(req), uid = uidOf(req);
    const admin = isAdmin(req), sc = admin ? new Set() : scopesFor(uid, ip);
    if (sc.has("site") && p !== "/api/webhooks/stripe") {
      const reason = banFor(uid, ip)?.reason || "";
      if (p.startsWith("/api/")) return send(res, 403, { error: "Доступ закрыт администратором" + (reason ? ": " + reason : ""), banned: true, reason });
      res.writeHead(403, { "Content-Type": "text/html; charset=utf-8" }); return res.end(bannedPage(reason));
    }
    if (p === "/api/events" && req.method === "GET") {
      if (!allowRate(`events:${ip}`, 10)) return send(res, 429, { error: "RATE_LIMIT" });
      if (catalogSubscribers.size >= 500) return send(res, 503, { error: "TOO_MANY_EVENT_CLIENTS" });
      res.writeHead(200, {
        "Content-Type": "text/event-stream; charset=utf-8",
        "Cache-Control": "no-cache, no-transform",
        Connection: "keep-alive",
        "X-Accel-Buffering": "no",
      });
      res.write("retry: 3000\nevent: ready\ndata: {}\n\n");
      catalogSubscribers.add(res);
      const heartbeat = setInterval(() => {
        if (!res.destroyed) res.write(": heartbeat\n\n");
      }, 25000);
      heartbeat.unref?.();
      res.on("close", () => {
        clearInterval(heartbeat);
        catalogSubscribers.delete(res);
      });
      return;
    }
    if (p === "/api/health" && req.method === "GET") {
      return send(res, 200, {
        status: "ok", version: APP_VERSION, uptime: Math.round(process.uptime()), database: config.databaseBackend,
        accounts: authReady() ? "database-configured" : "blocked", stripe: stripeGateway ? "configured" : "not-configured",
      });
    }
    if (p.startsWith("/api/admin/")) return await adminApi(req, res, url, ip);
    if (["/admin", "/admin/", "/admin/index.html"].includes(p) && req.method === "GET") {
      return serveStatic(adminDir, "/", res, "index.html");
    }

    if (p === "/api/webhooks/stripe" && req.method === "POST") {
      if (!stripeGateway || !paymentStore || !config.stripeWebhookSecret) return send(res, 503, { error: "STRIPE_WEBHOOK_NOT_CONFIGURED" });
      const signature = String(req.headers["stripe-signature"] || "");
      if (!signature) return send(res, 400, { error: "STRIPE_SIGNATURE_REQUIRED" });
      let event;
      try {
        const payload = await rawBody(req);
        event = stripeGateway.constructWebhookEvent(payload, signature, config.stripeWebhookSecret);
      } catch {
        return send(res, 400, { error: "STRIPE_SIGNATURE_INVALID" });
      }
      try {
        const currentEvent = event.type === "account.updated"
          ? { ...event, data: { object: await stripeGateway.retrieveConnectedAccount(event.data.object.id) } }
          : event;
        const result = await paymentStore.recordStripeEvent(currentEvent, config.stripeMode);
        if (result.mismatch) console.error("[DofETA] Stripe webhook mismatch; event:", event.id, "type:", event.type);
        return send(res, 200, { received: true });
      } catch (error) {
        console.error("[DofETA] Stripe webhook persistence failed:", error.code || "database_error");
        return send(res, 500, { error: "WEBHOOK_PROCESSING_FAILED" });
      }
    }

    if (p === "/api/auth/phone/start" && req.method === "POST") {
      if (!authReady()) return send(res, 503, { error: "AUTH_DATABASE_REQUIRED" });
      if (!phoneAuth) return send(res, 503, { error: "PHONE_AUTH_NOT_CONFIGURED" });
      if (!sameOriginRequest(req)) return send(res, 403, { error: "ORIGIN_INVALID" });
      if (!allowRate(`phone-otp-ip:${ip}`, 5, 15 * 60_000)) return send(res, 429, { error: "RATE_LIMIT" });
      const b = await body(req), phone = String(b.phone || "").trim();
      if (!isE164Phone(phone)) return send(res, 400, { error: "PHONE_INVALID" });
      const phoneKey = crypto.createHash("sha256").update(phone).digest("hex");
      if (!allowRate(`phone-otp:${phoneKey}`, 3, 15 * 60_000)) return send(res, 429, { error: "RATE_LIMIT" });
      const profileMode = String(b.profileMode || "");
      const name = String(b.name || "").trim().slice(0, 60);
      if (!["standard", "anonymous"].includes(profileMode) || (profileMode === "standard" && !name)) {
        return send(res, 400, { error: "PROFILE_INVALID" });
      }
      try {
        await paymentStore.checkPhoneAuthSchema();
        await phoneAuth.sendOtp(phone);
        return send(res, 200, { ok: true });
      } catch (error) {
        if (error.code === "42P01" || error.code === "42703") {
          return send(res, 503, { error: "PAYMENTS_MIGRATION_REQUIRED" });
        }
        const code = error.message === "SUPABASE_RATE_LIMIT" ? "RATE_LIMIT"
          : error.message === "OTP_SEND_FAILED" ? "OTP_SEND_FAILED" : "SUPABASE_AUTH_UNAVAILABLE";
        console.error("[DofETA] Phone OTP request failed:", code);
        return send(res, code === "RATE_LIMIT" ? 429 : 503, { error: code });
      }
    }
    if (p === "/api/auth/phone/verify" && req.method === "POST") {
      if (!authReady()) return send(res, 503, { error: "AUTH_DATABASE_REQUIRED" });
      if (!phoneAuth) return send(res, 503, { error: "PHONE_AUTH_NOT_CONFIGURED" });
      if (!sameOriginRequest(req)) return send(res, 403, { error: "ORIGIN_INVALID" });
      if (!allowRate(`phone-verify-ip:${ip}`, 10, 15 * 60_000)) return send(res, 429, { error: "RATE_LIMIT" });
      const b = await body(req), phone = String(b.phone || "").trim(), token = String(b.code || "").trim();
      if (!isE164Phone(phone) || !isSmsOtp(token)) return send(res, 400, { error: "OTP_INVALID" });
      const phoneKey = crypto.createHash("sha256").update(phone).digest("hex");
      if (!allowRate(`phone-verify:${phoneKey}`, 8, 15 * 60_000)) return send(res, 429, { error: "RATE_LIMIT" });
      let identity;
      try {
        identity = await phoneAuth.verifyOtp(phone, token);
      } catch (error) {
        const code = error.message === "OTP_INVALID" ? "OTP_INVALID"
          : error.message === "SUPABASE_RATE_LIMIT" ? "RATE_LIMIT" : "SUPABASE_AUTH_UNAVAILABLE";
        if (code !== "OTP_INVALID") console.error("[DofETA] Phone OTP verification failed:", code);
        return send(res, code === "OTP_INVALID" ? 401 : code === "RATE_LIMIT" ? 429 : 503, { error: code });
      }
      let user = await paymentStore.findUserBySupabaseId(identity.id);
      if (user && user.phone_e164 !== identity.phone) return send(res, 409, { error: "PHONE_ACCOUNT_CONFLICT" });
      if (!user) {
        const profileMode = String(b.profileMode || "");
        const name = profileMode === "anonymous"
          ? `Псевдоним-${crypto.randomInt(100000, 1000000)}`
          : String(b.name || "").trim().slice(0, 60);
        if (!["standard", "anonymous"].includes(profileMode) || !name) return send(res, 400, { error: "PROFILE_INVALID" });
        try {
          user = await paymentStore.createPhoneUser({
            supabaseUserId: identity.id,
            phone: identity.phone,
            name,
            profileMode,
            profilePublic: b.profilePublic === true,
          });
        } catch (error) {
          if (error.code === "23505" || error.message === "PHONE_ACCOUNT_CONFLICT") return send(res, 409, { error: "PHONE_ACCOUNT_CONFLICT" });
          if (error.code === "42P01" || error.code === "42703") return send(res, 503, { error: "PAYMENTS_MIGRATION_REQUIRED" });
          throw error;
        }
      }
      const session = createSessionToken();
      await paymentStore.createSession({ tokenHash: hashSessionToken(session), userId: user.id, expiresAt: new Date(Date.now() + 30 * 86400_000) });
      res.setHeader("Set-Cookie", sessionCookie(session, config.nodeEnv === "production"));
      return send(res, 200, { user: publicUser(user) });
    }
    if (p === "/api/auth/profile" && req.method === "POST") {
      if (!authReady()) return send(res, 503, { error: "AUTH_DATABASE_REQUIRED" });
      if (!sameOriginRequest(req)) return send(res, 403, { error: "ORIGIN_INVALID" });
      const user = await userFromSession(req);
      if (!user) return send(res, 401, { error: "AUTH_REQUIRED" });
      if (!allowRate(`auth-profile:${user.id}`, 10, 60 * 60_000)) return send(res, 429, { error: "RATE_LIMIT" });
      const b = await body(req), name = String(b.name || "").trim().slice(0, 60);
      if (!name || typeof b.profilePublic !== "boolean") return send(res, 400, { error: "PROFILE_INVALID" });
      const updated = await paymentStore.updateUserProfile(user.id, { displayName: name, profilePublic: b.profilePublic });
      if (!updated) return send(res, 404, { error: "AUTH_REQUIRED" });
      notifyCatalogChanged();
      return send(res, 200, { user: publicUser(updated) });
    }
    if (p === "/api/auth/contact-email" && req.method === "POST") {
      if (!authReady()) return send(res, 503, { error: "AUTH_DATABASE_REQUIRED" });
      if (!sameOriginRequest(req)) return send(res, 403, { error: "ORIGIN_INVALID" });
      const user = await userFromSession(req);
      if (!user) return send(res, 401, { error: "AUTH_REQUIRED" });
      if (!allowRate(`auth-email:${user.id}`, 5, 60 * 60_000)) return send(res, 429, { error: "RATE_LIMIT" });
      const b = await body(req), email = String(b.email || "").trim().toLowerCase();
      if (!validAccountEmail(email)) return send(res, 400, { error: "EMAIL_INVALID" });
      try {
        const updated = await paymentStore.updateUserEmail(user.id, email);
        if (!updated) return send(res, 404, { error: "AUTH_REQUIRED" });
        return send(res, 200, { user: publicUser(updated) });
      } catch (error) {
        if (error.code === "23505") return send(res, 409, { error: "ACCOUNT_ALREADY_EXISTS" });
        throw error;
      }
    }
    if (p === "/api/auth/me" && req.method === "GET") {
      if (!authReady()) return send(res, 503, { error: "AUTH_DATABASE_REQUIRED" });
      const user = await userFromSession(req);
      return send(res, 200, { user: publicUser(user) });
    }
    if (p === "/api/auth/register" && req.method === "POST") {
      if (!authReady()) return send(res, 503, { error: "AUTH_DATABASE_REQUIRED" });
      if (!sameOriginRequest(req)) return send(res, 403, { error: "ORIGIN_INVALID" });
      if (!allowRate(`auth-register:${ip}`, 5, 3600_000)) return send(res, 429, { error: "RATE_LIMIT" });
      const b = await body(req), email = String(b.email || "").trim().toLowerCase(), password = b.password, name = String(b.name || "").trim().slice(0, 60);
      if (!validAccountEmail(email) || !validPassword(password)) return send(res, 400, { error: "EMAIL_OR_PASSWORD_INVALID" });
      const credentials = await hashPassword(password);
      const id = crypto.randomUUID();
      let user;
      try {
        user = await paymentStore.createUser({ id, email, passwordSalt: credentials.salt, passwordHash: credentials.hash, name });
      } catch (error) {
        if (error.code === "23505") return send(res, 409, { error: "ACCOUNT_ALREADY_EXISTS" });
        throw error;
      }
      const token = createSessionToken();
      await paymentStore.createSession({ tokenHash: hashSessionToken(token), userId: user.id, expiresAt: new Date(Date.now() + 30 * 86400_000) });
      res.setHeader("Set-Cookie", sessionCookie(token, config.nodeEnv === "production"));
      return send(res, 201, { user: publicUser(user), emailVerified: false });
    }
    if (p === "/api/auth/login" && req.method === "POST") {
      if (!authReady()) return send(res, 503, { error: "AUTH_DATABASE_REQUIRED" });
      if (!sameOriginRequest(req)) return send(res, 403, { error: "ORIGIN_INVALID" });
      if (!allowRate(`auth-login:${ip}`, 10, 15 * 60_000)) return send(res, 429, { error: "RATE_LIMIT" });
      const b = await body(req), email = String(b.email || "").trim().toLowerCase(), password = typeof b.password === "string" ? b.password : "";
      if (!validAccountEmail(email) || Buffer.byteLength(password, "utf8") > 128) return send(res, 400, { error: "EMAIL_OR_PASSWORD_INVALID" });
      const user = await paymentStore.findUserByEmail(email);
      const verified = await verifyPassword(password, user?.password_salt, user?.password_hash);
      if (!user || !verified) return send(res, 401, { error: "INVALID_CREDENTIALS" });
      const token = createSessionToken();
      await paymentStore.createSession({ tokenHash: hashSessionToken(token), userId: user.id, expiresAt: new Date(Date.now() + 30 * 86400_000) });
      res.setHeader("Set-Cookie", sessionCookie(token, config.nodeEnv === "production"));
      return send(res, 200, { user: publicUser(user), emailVerified: false });
    }
    if (p === "/api/auth/logout" && req.method === "POST") {
      if (!sameOriginRequest(req)) return send(res, 403, { error: "ORIGIN_INVALID" });
      const token = cookie(req, "dofeta_session");
      if (token && paymentStore) await paymentStore.deleteSession(hashSessionToken(token));
      res.setHeader("Set-Cookie", clearedSessionCookie(config.nodeEnv === "production"));
      return send(res, 200, { ok: true });
    }

    if (p === "/api/connect/status" && req.method === "GET") {
      if (!authReady()) return send(res, 503, { error: "AUTH_DATABASE_REQUIRED" });
      const user = await userFromSession(req);
      if (!user) return send(res, 401, { error: "AUTH_REQUIRED" });
      if (new Set([...scopesFor(user.id, ip), ...await paymentStore.getBanScopes(user.id)]).has("site")) return send(res, 403, { error: "SITE_ACCESS_DISABLED" });
      let account = await paymentStore.getConnectedAccount(user.id, config.stripeMode);
      if (account && stripeGateway) {
        const stripeAccount = await stripeGateway.retrieveConnectedAccount(account.stripeAccountId);
        account = await paymentStore.saveConnectedAccount({
          userId: user.id, stripeAccountId: stripeAccount.id, stripeMode: config.stripeMode, country: stripeAccount.country || account.country,
          chargesEnabled: stripeAccount.charges_enabled, payoutsEnabled: stripeAccount.payouts_enabled,
          detailsSubmitted: stripeAccount.details_submitted,
        });
      }
      return send(res, 200, {
        countries: config.stripeConnectCountries,
        account: account ? {
          country: account.country, chargesEnabled: account.chargesEnabled,
          payoutsEnabled: account.payoutsEnabled, detailsSubmitted: account.detailsSubmitted,
        } : null,
      });
    }
    if (p === "/api/connect/account-link" && req.method === "POST") {
      if (!paymentReady()) return send(res, 503, { error: "STRIPE_OR_DATABASE_NOT_CONFIGURED" });
      if (!sameOriginRequest(req)) return send(res, 403, { error: "ORIGIN_INVALID" });
      const user = await userFromSession(req);
      if (!user) return send(res, 401, { error: "AUTH_REQUIRED" });
      if (!user.email) return send(res, 400, { error: "EMAIL_REQUIRED_FOR_CONNECT" });
      const userScopes = new Set([...scopesFor(user.id, ip), ...await paymentStore.getBanScopes(user.id)]);
      if (userScopes.has("site")) return send(res, 403, { error: "SITE_ACCESS_DISABLED" });
      if (userScopes.has("sell")) return send(res, 403, { error: "SELLING_DISABLED" });
      if (!allowRate(`connect-link:${user.id}`, 5, 3600_000)) return send(res, 429, { error: "RATE_LIMIT" });
      const b = await body(req);
      const origin = baseUrl();
      if (!origin) return send(res, 503, { error: "APP_BASE_URL_REQUIRED" });
      let account = await paymentStore.getConnectedAccount(user.id, config.stripeMode);
      const country = String(b.country || account?.country || config.stripePlatformCountry).toUpperCase();
      if (!config.stripeConnectCountries.includes(country)) return send(res, 400, { error: "CONNECT_COUNTRY_NOT_ENABLED" });
      if (account && account.country !== country) return send(res, 409, { error: "CONNECT_COUNTRY_LOCKED" });
      if (!account) {
        const created = await stripeGateway.createConnectedAccount({ userId: user.id, email: user.email, country });
        account = await paymentStore.saveConnectedAccount({ userId: user.id, stripeAccountId: created.id, stripeMode: config.stripeMode, country });
      }
      const page = `${origin}/pages/my.html`;
      const link = await stripeGateway.createAccountLink(account.stripeAccountId, `${page}?stripe=refresh`, `${page}?stripe=return`);
      return send(res, 200, { url: link.url });
    }

    if (p === "/api/checkout/sessions" && req.method === "POST") {
      if (!paymentReady() || !config.stripeWebhookSecret) return send(res, 503, { error: "STRIPE_OR_DATABASE_NOT_CONFIGURED" });
      if (!sameOriginRequest(req)) return send(res, 403, { error: "ORIGIN_INVALID" });
      const user = await userFromSession(req);
      if (!user) return send(res, 401, { error: "AUTH_REQUIRED" });
      const userScopes = new Set([...scopesFor(user.id, ip), ...await paymentStore.getBanScopes(user.id)]);
      if (userScopes.has("site")) return send(res, 403, { error: "SITE_ACCESS_DISABLED" });
      if (userScopes.has("buy")) return send(res, 403, { error: "BUYING_DISABLED" });
      if (!allowRate(`checkout:${user.id}`, 20, 60_000)) return send(res, 429, { error: "RATE_LIMIT" });
      const idempotencyKey = String(req.headers["idempotency-key"] || "");
      if (!/^[\w.:-]{8,128}$/.test(idempotencyKey)) return send(res, 400, { error: "IDEMPOTENCY_KEY_REQUIRED" });
      if (!baseUrl()) return send(res, 503, { error: "APP_BASE_URL_REQUIRED" });
      const b = await body(req), productIds = [...new Set((Array.isArray(b.items) ? b.items : []).map(item => String(item?.id || "")))];
      const products = await paymentStore.getProductsByIds(productIds);
      if (products.some(product => hiddenOwners().has(ownerOf(product)) && ownerOf(product) !== user.id)) return send(res, 409, { error: "PRODUCT_NOT_PURCHASABLE" });
      const sellerProfiles = await sellerProfilesFor(products);
      const visibleProducts = products.map(product => product.sellerUserId
        ? { ...product, o: sellerProfiles.get(String(product.sellerUserId)) || "Анонимный продавец" }
        : product);
      const sellerIds = [...new Set(products.map(product => String(product.sellerUserId || "")).filter(Boolean))];
      const sellerBans = await Promise.all(sellerIds.map(sellerId => paymentStore.getBanScopes(sellerId)));
      if (sellerBans.some(scopes => scopes.includes("site") || scopes.includes("sell"))) return send(res, 409, { error: "SELLER_NOT_READY" });
      const savedAccounts = (await Promise.all(sellerIds.map(sellerId => paymentStore.getConnectedAccount(sellerId, config.stripeMode)))).filter(Boolean);
      const accounts = [];
      for (const savedAccount of savedAccounts) {
        const currentAccount = await stripeGateway.retrieveConnectedAccount(savedAccount.stripeAccountId);
        const account = await paymentStore.saveConnectedAccount({
          userId: savedAccount.userId, stripeAccountId: currentAccount.id, stripeMode: config.stripeMode,
          country: currentAccount.country || savedAccount.country, chargesEnabled: currentAccount.charges_enabled,
          payoutsEnabled: currentAccount.payouts_enabled, detailsSubmitted: currentAccount.details_submitted,
        });
        if (config.stripeConnectCountries.includes(account.country)) accounts.push(account);
      }
      let groups;
      try {
        groups = prepareSellerOrders(b.items, visibleProducts, accounts, await paymentStore.getCommissionBps());
      } catch (error) {
        const code = error.message;
        const status = code === "SELLER_NOT_READY" ? 409 : 400;
        return send(res, status, { error: code });
      }
      if (groups.some(group => group.sellerId === user.id)) return send(res, 400, { error: "CANNOT_BUY_OWN_PRODUCT" });
      const sessions = [];
      for (const group of groups) {
        const requestHash = crypto.createHash("sha256").update(JSON.stringify({
          sellerId: group.sellerId, account: group.stripeAccountId, currency: group.currency,
          fee: group.applicationFeeCents, total: group.totalCents,
          items: group.items.map(item => [item.productId, item.quantity, item.unitAmountCents, item.deliveryUrl]),
        })).digest("hex");
        const order = await paymentStore.createOrGetOrder({
          id: crypto.randomUUID(), buyerId: user.id, sellerId: group.sellerId,
          stripeMode: config.stripeMode, stripeAccountId: group.stripeAccountId, currency: group.currency,
          totalCents: group.totalCents, applicationFeeCents: group.applicationFeeCents,
          idempotencyKey, requestHash, items: group.items,
        });
        if (order.status === "paid") {
          sessions.push({
            orderId: order.id, status: "paid", amount: group.totalCents,
            sellerName: group.sellerName || "Продавец",
          });
          continue;
        }
        if (order.status !== "pending") return send(res, 409, { error: "ORDER_NOT_PAYABLE" });
        const checkout = order.checkoutSessionId
          ? await stripeGateway.retrieveCheckoutSession(order.checkoutSessionId)
          : await stripeGateway.createCheckoutSession({
            order, customerEmail: user.phone_auth ? undefined : user.email,
            successUrl: `${baseUrl()}/pages/my.html?payment=return&order=${encodeURIComponent(order.id)}`,
            cancelUrl: `${baseUrl()}/market.html#cart`,
          });
        if (!checkout.url) throw new Error("STRIPE_CHECKOUT_URL_MISSING");
        await paymentStore.attachCheckoutSession(order.id, checkout.id);
        sessions.push({
          orderId: order.id, status: "pending", url: checkout.url, amount: group.totalCents,
          sellerName: group.sellerName || "Продавец",
        });
      }
      return send(res, 201, { sessions });
    }

    if (p === "/api/me/orders" && req.method === "GET") {
      if (!authReady()) return send(res, 503, { error: "AUTH_DATABASE_REQUIRED" });
      const user = await userFromSession(req);
      if (!user) return send(res, 401, { error: "AUTH_REQUIRED" });
      if (!allowRate(`orders:${user.id}`, 60, 60_000)) return send(res, 429, { error: "RATE_LIMIT" });
      const rows = await paymentStore.listOrders(user.id), orders = new Map();
      for (const row of rows) {
        if (!orders.has(row.id)) orders.set(row.id, {
          id: row.id, side: row.buyerId === user.id ? "buyer" : "seller",
          amountCents: Number(row.amountTotal), currency: row.currency, status: row.status,
          createdAt: row.createdAt, items: [],
        });
        orders.get(row.id).items.push({ name: row.productName, quantity: row.quantity });
      }
      return send(res, 200, { orders: [...orders.values()] });
    }
    const deliveryMatch = p.match(/^\/api\/me\/orders\/([\w-]+)\/delivery$/);
    if (deliveryMatch && req.method === "GET") {
      if (!authReady()) return send(res, 503, { error: "AUTH_DATABASE_REQUIRED" });
      const user = await userFromSession(req);
      if (!user) return send(res, 401, { error: "AUTH_REQUIRED" });
      if (!allowRate(`delivery:${user.id}`, 10, 60_000)) return send(res, 429, { error: "RATE_LIMIT" });
      const links = await paymentStore.getDelivery(deliveryMatch[1], user.id);
      if (!links) return send(res, 404, { error: "PAID_ORDER_REQUIRED" });
      return send(res, 200, { links });
    }

    if (p === "/api/me/items" && req.method === "GET") {
      const account = await userFromSession(req);
      const productOwner = account?.id || uid;
      if (!productOwner && !uid) return send(res, 401, { error: "AUTH_REQUIRED" });
      touch(req);
      const products = db.products.filter(x => ownerOf(x) === productOwner);
      const projects = db.projects.filter(x => ownerOf(x) === uid);
      const sellerProfiles = await sellerProfilesFor([...products, ...projects]);
      return send(res, 200, {
        projects: projects.map(x => publicItem(x, uid, sellerProfiles)),
        products: products.map(x => publicItem(x, productOwner, sellerProfiles))
      });
    }
    if (p === "/api/settings" && req.method === "GET") return send(res, 200, { feeBps: settings.feeBps });
    if (p === "/api/me" && req.method === "GET") { touch(req); return send(res, 200, { can: { buy: !sc.has("buy"), sell: !sc.has("sell") } }); }

    // жалоба на товар или проект
    if (p === "/api/reports" && req.method === "POST") {
      if (!uid) return send(res, 400, { error: "Включите localStorage в браузере" });
      const { kind, id, reason } = await body(req), text = String(reason || "").trim();
      if (!["products", "projects"].includes(kind) || text.length < 3) return send(res, 400, { error: "Опишите причину жалобы (от 3 символов)" });
      const target = db[kind].find(x => x.id === id); if (!target) return send(res, 404, { error: "Объявление уже удалено" });
      if (ownerOf(target) === uid) return send(res, 400, { error: "Нельзя пожаловаться на своё объявление" });
      if (db.reports.some(x => x.from === uid && x.target === id && x.status === "new")) return send(res, 400, { error: "Ваша жалоба уже на рассмотрении" });
      const hits = (reportHits.get(uid) || []).filter(t => Date.now() - t < 36e5);
      if (hits.length >= REPORTS_PER_HOUR) return send(res, 429, { error: "Слишком много жалоб, попробуйте позже" });
      reportHits.set(uid, [...hits, Date.now()]);
      db.reports.push({ id: Date.now().toString(36) + crypto.randomBytes(3).toString("hex"), at: Date.now(), from: uid, kind, target: id, title: String(target.n || target.name || "").slice(0, 100), owner: ownerOf(target), ownerName: String(target.o || target.by || "").slice(0, 60), reason: text.slice(0, 500), status: "new" });
      await persist("reports"); touch(req); return send(res, 200, { ok: true });
    }

    const sourceMatch = p.match(/^\/api\/projects\/([\w-]+)\/source$/);
    if (sourceMatch && req.method === "GET") {
      const project = db.projects.find(x => x.id === sourceMatch[1]);
      if (!project) return send(res, 404, { error: "PROJECT_NOT_FOUND" });
      if (!validProjectKey(project, req.headers["x-project-key"])) return send(res, 403, { error: "PROJECT_EDIT_KEY_REQUIRED" });
      const { owner, authorUserId, editKeyHash, ...source } = project;
      return send(res, 200, source);
    }

    // Запуск проекта в браузере: отдаём исходники и ресурсы, без владельца и ключей.
    // Код выполняется на клиенте в sandbox-iframe (allow-scripts, без allow-same-origin).
    const demoMatch = p.match(/^\/api\/projects\/([\w-]+)\/demo$/);
    if (demoMatch && req.method === "GET") {
      if (!allowRate(`demo:${ip}`, 60)) return send(res, 429, { error: "RATE_LIMIT" });
      const project = db.projects.find(x => x.id === demoMatch[1]);
      if (!project || (hiddenOwners().has(ownerOf(project)) && ownerOf(project) !== uid)) return send(res, 404, { error: "PROJECT_NOT_FOUND" });
      const files = (project.files || []).map(f => f.path
        ? { path: String(f.path), type: f.type === "text" || typeof f.content === "string" ? "text" : "binary", ...(f.type === "text" || typeof f.content === "string" ? { content: String(f.content || "") } : { url: String(f.url || "") }), size: Number(f.size) || 0 }
        : { name: String(f.name), url: String(f.url) });
      return send(res, 200, { mode: "browser-demo", project: { id: project.id, name: project.name, entry: project.entry, html: String(project.html || ""), css: String(project.css || ""), js: String(project.js || ""), files, contactLinks: project.contactLinks || [], gallery: project.gallery || [] } });
    }

    const productMediaMatch = p.match(/^\/api\/products\/([\w-]+)\/media$/);
    if (productMediaMatch && req.method === "GET") {
      if (!allowRate(`product-media:${ip}`, 120)) return send(res, 429, { error: "RATE_LIMIT" });
      const product = db.products.find(x => x.id === productMediaMatch[1]);
      if (!product || (hiddenOwners().has(ownerOf(product)) && ownerOf(product) !== uid)) return send(res, 404, { error: "PRODUCT_NOT_FOUND" });
      const indexText = url.searchParams.get("index") || "";
      if (!/^(?:0|[1-9]\d?)$/.test(indexText)) return send(res, 400, { error: "INVALID_MEDIA_INDEX" });
      const item = product.productMedia?.[Number(indexText)];
      const validation = validateProductPresentation({ productMedia: item ? [item] : [], contactLinks: [] });
      if (!item || !validation.valid) return send(res, 404, { error: "MEDIA_NOT_FOUND" });
      const encoded = validation.productMedia[0].dataUrl.match(/^data:[^;,]+;base64,([A-Za-z0-9+/]+={0,2})$/)?.[1];
      if (!encoded) return send(res, 404, { error: "MEDIA_NOT_FOUND" });
      return sendMedia(req, res, Buffer.from(encoded, "base64"), validation.productMedia[0].mimeType);
    }

    const projectMediaMatch = p.match(/^\/api\/projects\/([\w-]+)\/media$/);
    if (projectMediaMatch && req.method === "GET") {
      if (!allowRate(`project-media:${ip}`, 120)) return send(res, 429, { error: "RATE_LIMIT" });
      const project = db.projects.find(x => x.id === projectMediaMatch[1]);
      if (!project || (hiddenOwners().has(ownerOf(project)) && ownerOf(project) !== uid)) return send(res, 404, { error: "PROJECT_NOT_FOUND" });
      const requestedPath = url.searchParams.get("path") || "";
      if (!safeProjectPath(requestedPath)) return send(res, 400, { error: "INVALID_MEDIA_PATH" });
      const key = requestedPath.toLocaleLowerCase("en-US");
      const galleryItem = (Array.isArray(project.gallery) ? project.gallery : []).find(item => String(item?.path || "").toLocaleLowerCase("en-US") === key);
      const file = (Array.isArray(project.files) ? project.files : []).find(item => String(item?.path || "").toLocaleLowerCase("en-US") === key);
      const extension = requestedPath.split(".").pop().toLowerCase();
      const mediaTypes = { jpg: "image/jpeg", jpeg: "image/jpeg", png: "image/png", gif: "image/gif", webp: "image/webp", mp4: "video/mp4", webm: "video/webm" };
      const encoded = String(file?.url || "").match(/^data:[^;,]+;base64,([A-Za-z0-9+/]+={0,2})$/)?.[1];
      if (!galleryItem || !file || file.type === "text" || typeof file.content === "string" || !mediaTypes[extension] || !encoded) {
        return send(res, 404, { error: "MEDIA_NOT_FOUND" });
      }
      const bytes = Buffer.from(encoded, "base64");
      if (!bytes.length || bytes.length > config.maxProjectFileBytes) return send(res, 404, { error: "MEDIA_NOT_FOUND" });
      return sendMedia(req, res, bytes, mediaTypes[extension]);
    }

    const m = p.match(/^\/api\/(projects|products)(?:\/([\w-]+))?$/);
    if (m) {
      const col = m[1], id = m[2], idKey = col === "products" ? "ownerId" : "owner";
      if (req.method === "GET" && col === "products" && id) {
        const product = db.products.find(x => x.id === id);
        if (product) return send(res, 200, publicItem(product, uid, await sellerProfilesFor([product])));
        const projectId = id.startsWith("project-") ? id.slice(8) : "";
        const project = projectId && db.projects.find(x => x.id === projectId);
        if (!project || (hiddenOwners().has(ownerOf(project)) && ownerOf(project) !== uid)) return send(res, 404, { error: "Не найдено" });
        const projectProfiles = await sellerProfilesFor([project]);
        return send(res, 200, {
          id: "project-" + project.id, sourceId: project.id, sourceType: "project",
          n: project.name, d: project.desc || "Проект, опубликованный из редактора",
          pr: Math.max(0, Number(project.price) || 0), l: "HTML / CSS / JS", multi: false, max: 1,
          v: "", demo: "", o: project.authorUserId ? projectProfiles.get(String(project.authorUserId)) || "Анонимный продавец" : project.by || "аноним", mine: ownerOf(project) === uid, at: project.at || 0,
          contactLinks: Array.isArray(project.contactLinks) ? project.contactLinks : [],
          gallery: Array.isArray(project.gallery) ? project.gallery : [],
          tags: Array.isArray(project.tags) ? project.tags : []
        });
      }
      if (req.method === "GET" && !id) {
        const hid = hiddenOwners(), list = db[col].filter(x => !hid.has(ownerOf(x)) || ownerOf(x) === uid);
        touch(req);
        const sourceProjects = col === "products" ? db.projects.filter(x => !hid.has(ownerOf(x)) || ownerOf(x) === uid) : [];
        const sellerProfiles = await sellerProfilesFor([...list, ...sourceProjects]);
        // Витрина магазина объединяет самостоятельные товары и проекты из редактора.
        const mapped = col === "products" ? sourceProjects.map(x => ({
          id: "project-" + x.id, sourceId: x.id, sourceType: "project", n: x.name, d: x.desc || "Проект, опубликованный из редактора",
          pr: Math.max(0, Number(x.price) || 0), l: "HTML / CSS / JS", multi: false, max: 1, v: "", demo: "", o: x.authorUserId ? sellerProfiles.get(String(x.authorUserId)) || "Анонимный продавец" : x.by || "аноним", ownerId: ownerOf(x), mine: ownerOf(x) === uid, at: x.at || 0, tags: Array.isArray(x.tags) ? x.tags : []
        })) : [];
        const catalog = [...list.map(x => publicItem(x, uid, sellerProfiles)), ...mapped];
        const result = filterCatalog(catalog, Object.fromEntries(url.searchParams));
        return send(res, 200, {
          projects: result.items,
          pagination: { total: result.total, page: result.page, limit: result.limit, pages: result.pages },
          categories: result.categories
        });
      }
      if (req.method === "POST" && id) {
        const account = col === "products" ? await userFromSession(req) : null;
        const projectAccount = col === "projects" ? await userFromSession(req) : null;
        const authenticatedAccount = account || projectAccount;
        const ownerId = col === "products" ? (account?.id || uid) : uid;
        if (authenticatedAccount && !sameOriginRequest(req)) return send(res, 403, { error: "ORIGIN_INVALID" });
        if (!ownerId) return send(res, account ? 401 : 400, { error: account ? "AUTH_REQUIRED" : "Включите localStorage в браузере" });
        if (sc.has("sell") || scopesFor(ownerId, ip).has("sell")) return send(res, 403, { error: "Вам запрещено публиковать и продавать на этом сайте" });
        const bodyLimit = col === "projects" ? config.maxProjectBodyBytes : col === "products" ? config.maxProductBodyBytes : config.maxBodyBytes;
        const b = await body(req, bodyLimit), old = db[col].find(x => x.id === id);
        if (old && ownerOf(old) !== ownerId) return send(res, 403, { error: "Это чужое объявление" });
        if (old?.sellerUserId && (!account || old.sellerUserId !== account.id)) return send(res, 403, { error: "AUTH_REQUIRED" });
        if (col === "projects") {
          if (old && !validProjectKey(old, b.editKey)) return send(res, 403, { error: "PROJECT_EDIT_KEY_REQUIRED" });
          if (!old && !/^[A-Za-z0-9_-]{32,128}$/.test(String(b.editKey || ""))) return send(res, 400, { error: "PROJECT_EDIT_KEY_REQUIRED" });
        }
        if (!old && db[col].filter(x => ownerOf(x) === ownerId).length >= MAX_LISTINGS_PER_USER) return send(res, 400, { error: `Достигнут лимит: ${MAX_LISTINGS_PER_USER} объявлений. Удалите старые.` });
        let item;
        if (col === "products") {
          const pr = Math.round(Number(b.pr) * 100) / 100, n = String(b.n || "").trim().slice(0, 100), o = String(b.o || "").trim().slice(0, 60), demo = String(b.demo || "").trim();
          const tags = normalizeCatalogTags(b.tags);
          if (tags === null) return send(res, 400, { error: "PRODUCT_TAGS_INVALID" });
          const presentation = validateProductPresentation({
            productMedia: b.productMedia === undefined ? old?.productMedia || [] : b.productMedia,
            contactLinks: b.contactLinks === undefined ? old?.contactLinks || [] : b.contactLinks,
          });
          if (!presentation.valid) return send(res, 400, { error: "PRODUCT_PRESENTATION_INVALID", details: presentation.errors });
          const sellerName = account
            ? account.profile_public ? String(account.display_name || "Продавец").slice(0, 60) : "Анонимный продавец"
            : o;
          const deliveryUrl = String(b.deliveryUrl || "").trim();
          if (!n || !sellerName) return send(res, 400, { error: "Нужны название и имя" });
          if (!(pr >= 0.5 && pr <= 10000)) return send(res, 400, { error: "Цена от $0.50 до $10000" });
          if (demo && !validDeliveryUrl(demo)) return send(res, 400, { error: "Ссылка должна быть безопасной HTTPS-ссылкой" });
          if (account && !validDeliveryUrl(deliveryUrl)) return send(res, 400, { error: "DELIVERY_URL_REQUIRED" });
          if (deliveryUrl && !account) return send(res, 401, { error: "AUTH_REQUIRED_FOR_DELIVERY" });
          const max = Math.min(10, Math.max(1, Math.floor(Number(b.max)) || 1));
          item = {
            id, n, d: String(b.d || "").slice(0, 1000), pr, l: String(b.l || "").slice(0, 40),
            multi: max > 1, max, v: String(b.v || "").slice(0, 20), demo, o: sellerName, ownerId,
            tags: b.tags === undefined ? (old?.tags || []) : tags,
            contactLinks: presentation.contactLinks,
            productMedia: presentation.productMedia,
            ...(account ? { sellerUserId: account.id, deliveryUrl } : {}),
            at: Date.now(),
          };
        } else {
          if (!String(b.name || "").trim()) return send(res, 400, { error: "Нужны название и владелец" });
          const projectPayload = b.entry && Array.isArray(b.files) ? {
            ...b,
            entry: String(b.entry).replaceAll("\\", "/"),
            files: b.files.map(file => file?.path ? { ...file, path: String(file.path).replaceAll("\\", "/") } : file)
          } : b;
          const tags = normalizeCatalogTags(projectPayload.tags);
          if (tags === null) return send(res, 400, { error: "PROJECT_TAGS_INVALID" });
          projectPayload.tags = projectPayload.tags === undefined ? (old?.tags || []) : tags;
          if (Array.isArray(projectPayload.contactLinks)) {
            projectPayload.contactLinks = projectPayload.contactLinks.map(link => ({
              label: String(link?.label || "").trim(),
              url: String(link?.url || "").trim()
            }));
          }
          if (Array.isArray(projectPayload.gallery)) {
            projectPayload.gallery = projectPayload.gallery.map(item => ({
              path: String(item?.path || "").replaceAll("\\", "/"),
              caption: String(item?.caption || "")
            }));
          }
          const validation = validateProjectPayload(projectPayload);
          if (!validation.valid) return send(res, 400, { error: "PROJECT_VALIDATION_FAILED", details: validation.errors });
          const authorUserId = old?.authorUserId || projectAccount?.id;
          let by = String(b.by || "аноним").slice(0, 60);
          if (authorUserId) {
            by = projectAccount?.id === authorUserId
              ? projectAccount.profile_public ? String(projectAccount.display_name || "Продавец").slice(0, 60) : "Анонимный продавец"
              : old?.by || "Анонимный продавец";
          }
          item = {
            ...projectPayload, id, name: String(b.name).trim().slice(0, 100), by, owner: uid, at: Date.now(),
            ...(authorUserId ? { authorUserId } : {}),
          };
          delete item.sellerUserId;
          delete item.authorUserId;
          if (authorUserId) item.authorUserId = authorUserId;
          item.editKeyHash = old?.editKeyHash || projectKeyHash(b.editKey);
          delete item.editKey; delete item.ownerId; delete item.mine;
        }
        db[col] = db[col].filter(x => x.id !== id); db[col].push(item); await persist(col);
        touch(req, item.o || item.by);
        return send(res, 200, { ok: true });
      }
      if (req.method === "DELETE" && id) {
        const old = db[col].find(x => x.id === id);
        if (!old) return send(res, 404, { error: "Не найдено" });
        const account = col === "products" ? await userFromSession(req) : null;
        if (account && !sameOriginRequest(req)) return send(res, 403, { error: "ORIGIN_INVALID" });
        const requestOwner = col === "products" ? (account?.id || uid) : uid;
        if (!requestOwner || ownerOf(old) !== requestOwner) return send(res, 403, { error: "Это чужое объявление" });
        if (old.sellerUserId && (!account || old.sellerUserId !== account.id)) return send(res, 403, { error: "AUTH_REQUIRED" });
        if (col === "projects") {
          const b = await body(req);
          if (!validProjectKey(old, b.editKey)) return send(res, 403, { error: "PROJECT_EDIT_KEY_REQUIRED" });
        }
        db[col] = db[col].filter(x => x !== old); await persist(col); return send(res, 200, { ok: true });
      }
      return send(res, 405, { error: "Метод не поддерживается" });
    }
    serveStatic(pub, p, res, "editor.html");
  } catch (e) {
    if (e.message === "IDEMPOTENCY_CONFLICT") return send(res, 409, { error: e.message });
    if (e.code === "42P01" || e.code === "42703") return send(res, 503, { error: "PAYMENTS_MIGRATION_REQUIRED" });
    const financialRoute = p.startsWith("/api/auth/") || p.startsWith("/api/connect/")
      || p.startsWith("/api/checkout/") || p.startsWith("/api/me/orders");
    if (financialRoute) {
      if (e.message === "Слишком большой запрос" || e.message === "Неверный JSON") return send(res, 400, { error: e.message });
      console.error("[DofETA] Finance API failed:", e.code || e.name || "unknown_error");
      return send(res, 503, { error: paymentErrorCode(e) });
    }
    send(res, 400, { error: e.message });
  }
});


// ---- отдельный сайт админки (тот же процесс и те же данные, поэтому изменения сразу видны в магазине) ----
const adminServer = http.createServer(async (req, res) => {
  applySecurityHeaders(res);
  const url = new URL(req.url, "http://x"), p = url.pathname;
  try {
    if (p.startsWith("/api/admin/")) return await adminApi(req, res, url, ipOf(req));
    if (p === "/" || p === "/index.html") return serveStatic(adminDir, "/", res, "index.html");
    res.writeHead(404); res.end("Not found");
  } catch (e) { send(res, 400, { error: e.message }); }
});

try {
  await initializeStorage();
  await migrateDefaultFee();
} catch (error) {
  try { await postgresStore?.close(); }
  catch (closeError) { console.error("[DofETA] Не удалось закрыть соединение с базой:", closeError); }
  throw error;
}
listenFree(mainServer, PORT, null, p => {
  mainPort = p;
  console.log(`Магазин:  http://localhost:${p}/`);
  listenFree(adminServer, ADMIN_PORT, ADMIN_HOST, ap => console.log(`Админка:  http://localhost:${ap}/${ADMIN_HOST === "127.0.0.1" ? "  (только с этого компьютера)" : ""}`));
});

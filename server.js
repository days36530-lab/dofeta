// 多夫ETA: сервер без зависимостей (Node 18+). Статика + маленькая JSON-база в папке data/.
import http from "node:http";
import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import { fileURLToPath } from "node:url";
import { config } from "./config/index.js";
import { allowRate } from "./src/lib/rateLimit.js";
import { validateProjectPayload } from "./src/security/projectValidator.js";
import { clientIp } from "./src/lib/clientIp.js";
import { filterCatalog } from "./src/lib/catalog.js";
import { resolveAdminPassword, verifyAdminPassword } from "./src/lib/adminSecret.js";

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
const APP_VERSION = JSON.parse(fs.readFileSync(path.join(root, "package.json"), "utf8")).version;
let ADMIN_PASSWORD;
const ADMIN_HASH = String(process.env.ADMIN_PASSWORD_HASH || "").trim();
try { ADMIN_PASSWORD = resolveAdminPassword({ dataDir }); } catch (e) { console.error("[DofETA] " + e.message); process.exit(1); }
const PORT = config.port;   // не 7000: на Mac этот порт занимает AirPlay
let mainPort = Number(PORT);

// ---- база данных: по одному JSON-файлу на коллекцию, запись атомарная ----
const defs = { projects: [], products: [], reports: [], bans: [], users: {} };
const db = {}, files = {};
for (const [name, empty] of Object.entries(defs)) {
  files[name] = path.join(dataDir, name + ".json");
  try { db[name] = JSON.parse(fs.readFileSync(files[name], "utf8")); } catch { db[name] = empty; }
}
const persist = name => { fs.mkdirSync(dataDir, { recursive: true }); fs.writeFileSync(files[name] + ".tmp", JSON.stringify(db[name])); fs.renameSync(files[name] + ".tmp", files[name]); };
const ownerOf = p => p.owner ?? p.ownerId;

// ---- настройки (комиссия) ----
const settingsFile = path.join(dataDir, "settings.json");
let settings = { feeBps: 500, history: [{ bps: 500, at: Date.now(), by: "система", reason: "начальная ставка 5%" }] };
try { settings = JSON.parse(fs.readFileSync(settingsFile, "utf8")); } catch {}
const saveSettings = () => { fs.mkdirSync(dataDir, { recursive: true }); fs.writeFileSync(settingsFile, JSON.stringify(settings)); };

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
  if (!usersTimer) usersTimer = setTimeout(() => { usersTimer = null; persist("users"); }, 5000);
};

// ---- баны: scopes = "site" (весь сайт), "sell" (публикация/продажа), "buy" (покупка) ----
const banFor = (uid, ip) => db.bans.find(b => (b.uid && b.uid === uid) || (b.ip && b.ip === ip));
const scopesFor = (uid, ip) => { const s = new Set(); for (const b of db.bans) if ((b.uid && b.uid === uid) || (b.ip && b.ip === ip)) b.scopes.forEach(x => s.add(x)); return s; };
const hiddenOwners = () => new Set(db.bans.filter(b => b.uid && (b.scopes.includes("site") || b.scopes.includes("sell"))).map(b => b.uid));

const types = { ".html": "text/html; charset=utf-8", ".css": "text/css; charset=utf-8", ".js": "text/javascript; charset=utf-8", ".json": "application/json", ".svg": "image/svg+xml", ".png": "image/png", ".ico": "image/x-icon" };
const send = (res, code, obj) => { res.writeHead(code, { "Content-Type": "application/json" }); res.end(JSON.stringify(obj)); };
const body = req => new Promise((ok, no) => { let b = ""; req.on("data", c => { b += c; if (b.length > 1e6) { no(new Error("Слишком большой проект")); req.destroy(); } }); req.on("end", () => { try { ok(JSON.parse(b || "{}")); } catch { no(new Error("Неверный JSON")); } }); });
const publicItem = (it, uid) => { const { owner, ownerId, html, css, js, files, editKeyHash, editKey, ...rest } = it; return { ...rest, filesCount: files?.length || 0, mine: !!uid && (owner ?? ownerId) === uid }; };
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
    products: db.products.slice().sort((a, b) => (a.at || 0) - (b.at || 0)).map(p => ({ ...p, owner: ownerOf(p) })),
    projects: db.projects.slice().sort((a, b) => (a.at || 0) - (b.at || 0)).map(slimProject),
    reports: db.reports.slice().sort((a, b) => b.at - a.at), bans: db.bans, users,
    fee: { feeBps: settings.feeBps, history: settings.history.slice().reverse() }
  };
}

async function adminApi(req, res, url, ip) {
  const r = url.pathname.slice(11);
  if (r === "login" && req.method === "POST") {
    const a = attempts.get(ip) || { fails: 0, lock: 0 };
    if (Date.now() < a.lock) return send(res, 429, { error: "Слишком много попыток, подождите минуту" });
    const { password = "" } = await body(req);
    if (!(ADMIN_HASH ? verifyAdminPassword(String(password).trim(), ADMIN_HASH) : same(String(password).trim(), ADMIN_PASSWORD))) { if (++a.fails >= 5) { a.lock = Date.now() + 60000; a.fails = 0; } attempts.set(ip, a); return send(res, 401, { error: "Неверный пароль" }); }
    attempts.delete(ip);
    const t = crypto.randomBytes(24).toString("hex"); tokens.set(t, Date.now() + ADMIN_SESSION_MS);
    const secure = req.headers["x-forwarded-proto"] === "https" ? "; Secure" : "";
    res.setHeader("Set-Cookie", `adm=${t}; HttpOnly; SameSite=Strict; Path=/; Max-Age=28800${secure}`);
    return send(res, 200, { ok: true });
  }
  if (r === "me") return send(res, 200, { admin: isAdmin(req), mainPort });
  if (!isAdmin(req)) return send(res, 401, { error: "Нужен вход администратора" });
  if (r === "logout") { tokens.delete(cookie(req, "adm")); res.setHeader("Set-Cookie", "adm=; Max-Age=0; Path=/"); return send(res, 200, { ok: true }); }
  if (r === "data" && req.method === "GET") return send(res, 200, adminData());
  if (r === "fee" && req.method === "POST") {
    const { percent, reason } = await body(req), bps = Math.round(Number(percent) * 100);
    if (!(bps >= 0 && bps <= 3000) || !String(reason || "").trim()) return send(res, 400, { error: "Нужна ставка 0–30% и причина" });
    settings.feeBps = bps; settings.history.push({ bps, at: Date.now(), by: "админ", reason: String(reason).trim().slice(0, 200) }); saveSettings();
    return send(res, 200, { feeBps: bps });
  }
  // жалобы: закрыть / открыть заново / удалить
  let m = r.match(/^reports\/([\w-]+)$/);
  if (m) {
    const rep = db.reports.find(x => x.id === m[1]); if (!rep) return send(res, 404, { error: "Не найдено" });
    if (req.method === "DELETE") { db.reports = db.reports.filter(x => x !== rep); persist("reports"); return send(res, 200, { ok: true }); }
    if (req.method === "POST") { const { status } = await body(req); rep.status = status === "new" ? "new" : "done"; persist("reports"); return send(res, 200, { ok: true }); }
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
    persist("bans"); return send(res, 200, { ok: true });
  }
  m = r.match(/^ban\/([\w-]+)$/);
  if (m && req.method === "DELETE") { db.bans = db.bans.filter(x => x.uid !== m[1]); persist("bans"); return send(res, 200, { ok: true }); }
  // массовое удаление старых объявлений (dry = только посчитать)
  if (r === "cleanup" && req.method === "POST") {
    const { collection, days, dry } = await body(req), n = Math.floor(Number(days));
    if (!["products", "projects"].includes(collection) || !(n >= 1)) return send(res, 400, { error: "Нужны коллекция и число дней от 1" });
    const cutoff = Date.now() - n * 864e5, old = db[collection].filter(x => x.at && x.at < cutoff);
    if (!dry && old.length) { const gone = new Set(old); db[collection] = db[collection].filter(x => !gone.has(x)); persist(collection); }
    return send(res, 200, { count: old.length });
  }
  // отдельный товар/проект: удалить, изменить цену
  m = r.match(/^(projects|products)\/([\w-]+)$/);
  if (m) {
    const item = db[m[1]].find(x => x.id === m[2]);
    if (!item) return send(res, 404, { error: "Не найдено" });
    if (req.method === "DELETE") { db[m[1]] = db[m[1]].filter(x => x !== item); persist(m[1]); return send(res, 200, { ok: true }); }
    if (req.method === "PUT" && m[1] === "products") {
      const b = await body(req), pr = Math.round(Number(b.pr) * 100) / 100;
      if (!(pr >= 0.5 && pr <= 10000)) return send(res, 400, { error: "Цена от $0.50 до $10000" });
      item.pr = pr; persist("products"); return send(res, 200, { ok: true });
    }
  }
  return send(res, 404, { error: "Не найдено" });
}

const mainServer = http.createServer(async (req, res) => {
  applySecurityHeaders(res);
  const url = new URL(req.url, "http://x"), p = url.pathname, ip = ipOf(req), uid = uidOf(req);
  try {
    const admin = isAdmin(req), sc = admin ? new Set() : scopesFor(uid, ip);
    if (sc.has("site")) {
      const reason = banFor(uid, ip)?.reason || "";
      if (p.startsWith("/api/")) return send(res, 403, { error: "Доступ закрыт администратором" + (reason ? ": " + reason : ""), banned: true, reason });
      res.writeHead(403, { "Content-Type": "text/html; charset=utf-8" }); return res.end(bannedPage(reason));
    }
    if (p === "/api/health" && req.method === "GET") return send(res, 200, { status: "ok", version: APP_VERSION, uptime: Math.round(process.uptime()) });

    if (p === "/api/me/items" && req.method === "GET") {
      touch(req);
      return send(res, 200, {
        projects: db.projects.filter(x => ownerOf(x) === uid).map(x => publicItem(x, uid)),
        products: db.products.filter(x => ownerOf(x) === uid).map(x => publicItem(x, uid))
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
      persist("reports"); touch(req); return send(res, 200, { ok: true });
    }

    const sourceMatch = p.match(/^\/api\/projects\/([\w-]+)\/source$/);
    if (sourceMatch && req.method === "GET") {
      const project = db.projects.find(x => x.id === sourceMatch[1]);
      if (!project) return send(res, 404, { error: "PROJECT_NOT_FOUND" });
      if (!validProjectKey(project, req.headers["x-project-key"])) return send(res, 403, { error: "PROJECT_EDIT_KEY_REQUIRED" });
      const { owner, editKeyHash, ...source } = project;
      return send(res, 200, source);
    }

    // Запуск проекта в браузере: отдаём только html/css/js и вложенные ресурсы, без владельца и ключей.
    // Код выполняется на клиенте в sandbox-iframe (allow-scripts, без allow-same-origin).
    const demoMatch = p.match(/^\/api\/projects\/([\w-]+)\/demo$/);
    if (demoMatch && req.method === "GET") {
      if (!allowRate(`demo:${ip}`, 60)) return send(res, 429, { error: "RATE_LIMIT" });
      const project = db.projects.find(x => x.id === demoMatch[1]);
      if (!project || (hiddenOwners().has(ownerOf(project)) && ownerOf(project) !== uid)) return send(res, 404, { error: "PROJECT_NOT_FOUND" });
      const files = (project.files || []).map(f => ({ name: String(f.name), url: String(f.url) }));
      return send(res, 200, { mode: "browser-demo", project: { id: project.id, name: project.name, html: String(project.html || ""), css: String(project.css || ""), js: String(project.js || ""), files } });
    }

    const m = p.match(/^\/api\/(projects|products)(?:\/([\w-]+))?$/);
    if (m) {
      const col = m[1], id = m[2], idKey = col === "products" ? "ownerId" : "owner";
      if (req.method === "GET" && col === "products" && id) {
        const product = db.products.find(x => x.id === id);
        if (product) return send(res, 200, publicItem(product, uid));
        const projectId = id.startsWith("project-") ? id.slice(8) : "";
        const project = projectId && db.projects.find(x => x.id === projectId);
        if (!project || (hiddenOwners().has(ownerOf(project)) && ownerOf(project) !== uid)) return send(res, 404, { error: "Не найдено" });
        return send(res, 200, {
          id: "project-" + project.id, sourceId: project.id, sourceType: "project",
          n: project.name, d: project.desc || "Проект, опубликованный из редактора",
          pr: Math.max(0, Number(project.price) || 0), l: "HTML / CSS / JS", multi: false, max: 1,
          v: "", demo: "", o: project.by || "аноним", mine: ownerOf(project) === uid, at: project.at || 0
        });
      }
      if (req.method === "GET" && !id) {
        const hid = hiddenOwners(), list = db[col].filter(x => !hid.has(ownerOf(x)) || ownerOf(x) === uid);
        touch(req);
        // Витрина магазина объединяет самостоятельные товары и проекты из редактора.
        const mapped = col === "products" ? db.projects.filter(x => !hid.has(ownerOf(x)) || ownerOf(x) === uid).map(x => ({
          id: "project-" + x.id, sourceId: x.id, sourceType: "project", n: x.name, d: x.desc || "Проект, опубликованный из редактора",
          pr: Math.max(0, Number(x.price) || 0), l: "HTML / CSS / JS", multi: false, max: 1, v: "", demo: "", o: x.by || "аноним", ownerId: ownerOf(x), mine: ownerOf(x) === uid, at: x.at || 0
        })) : [];
        const catalog = [...list.map(x => publicItem(x, uid)), ...mapped];
        const result = filterCatalog(catalog, Object.fromEntries(url.searchParams));
        return send(res, 200, {
          projects: result.items,
          pagination: { total: result.total, page: result.page, limit: result.limit, pages: result.pages },
          categories: result.categories
        });
      }
      if (req.method === "POST" && id) {
        if (!uid) return send(res, 400, { error: "Включите localStorage в браузере" });
        if (sc.has("sell")) return send(res, 403, { error: "Вам запрещено публиковать и продавать на этом сайте" });
        const b = await body(req), old = db[col].find(x => x.id === id);
        if (old && ownerOf(old) !== uid) return send(res, 403, { error: "Это чужое объявление" });
        if (col === "projects") {
          if (old && !validProjectKey(old, b.editKey)) return send(res, 403, { error: "PROJECT_EDIT_KEY_REQUIRED" });
          if (!old && !/^[A-Za-z0-9_-]{32,128}$/.test(String(b.editKey || ""))) return send(res, 400, { error: "PROJECT_EDIT_KEY_REQUIRED" });
        }
        if (!old && db[col].filter(x => ownerOf(x) === uid).length >= MAX_LISTINGS_PER_USER) return send(res, 400, { error: `Достигнут лимит: ${MAX_LISTINGS_PER_USER} объявлений. Удалите старые.` });
        let item;
        if (col === "products") {
          const pr = Math.round(Number(b.pr) * 100) / 100, n = String(b.n || "").trim().slice(0, 100), o = String(b.o || "").trim().slice(0, 60), demo = String(b.demo || "");
          if (!n || !o) return send(res, 400, { error: "Нужны название и имя" });
          if (!(pr >= 0.5 && pr <= 10000)) return send(res, 400, { error: "Цена от $0.50 до $10000" });
          if (demo && !/^https:\/\/\S+$/.test(demo)) return send(res, 400, { error: "Ссылка должна начинаться с https://" });
          const max = Math.min(10, Math.max(1, Math.floor(Number(b.max)) || 1));
          item = { id, n, d: String(b.d || "").slice(0, 1000), pr, l: String(b.l || "").slice(0, 40), multi: max > 1, max, v: String(b.v || "").slice(0, 20), demo, o, ownerId: uid, at: Date.now() };
        } else {
          if (!String(b.name || "").trim()) return send(res, 400, { error: "Нужны название и владелец" });
          const validation = validateProjectPayload(b);
          if (!validation.valid) return send(res, 400, { error: "PROJECT_VALIDATION_FAILED", details: validation.errors });
          item = { ...b, id, name: String(b.name).trim().slice(0, 100), by: String(b.by || "аноним").slice(0, 60), owner: uid, at: Date.now() };
          item.editKeyHash = old?.editKeyHash || projectKeyHash(b.editKey);
          delete item.editKey; delete item.ownerId; delete item.mine;
        }
        db[col] = db[col].filter(x => x.id !== id); db[col].push(item); persist(col);
        touch(req, item.o || item.by);
        return send(res, 200, { ok: true });
      }
      if (req.method === "DELETE" && id) {
        const old = db[col].find(x => x.id === id);
        if (!old) return send(res, 404, { error: "Не найдено" });
        if (!uid || ownerOf(old) !== uid) return send(res, 403, { error: "Это чужое объявление" });
        if (col === "projects") {
          const b = await body(req);
          if (!validProjectKey(old, b.editKey)) return send(res, 403, { error: "PROJECT_EDIT_KEY_REQUIRED" });
        }
        db[col] = db[col].filter(x => x !== old); persist(col); return send(res, 200, { ok: true });
      }
      return send(res, 405, { error: "Метод не поддерживается" });
    }
    serveStatic(pub, p, res, "editor.html");
  } catch (e) { send(res, 400, { error: e.message }); }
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

listenFree(mainServer, PORT, null, p => {
  mainPort = p;
  console.log(`Магазин:  http://localhost:${p}/`);
  listenFree(adminServer, ADMIN_PORT, ADMIN_HOST, ap => console.log(`Админка:  http://localhost:${ap}/${ADMIN_HOST === "127.0.0.1" ? "  (только с этого компьютера)" : ""}`));
});

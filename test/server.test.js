import test, { before, after } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const pkg = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8'));
const freePort = () => new Promise((ok, no) => { const s = net.createServer(); s.on('error', no); s.listen(0, '127.0.0.1', () => { const p = s.address().port; s.close(() => ok(p)); }); });
const sleep = ms => new Promise(r => setTimeout(r, ms));

async function startServer(extraEnv = {}) {
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'dofeta-srv-'));
  const port = await freePort(), adminPort = await freePort();
  const env = { ...process.env, DATA_DIR: dataDir, PORT: String(port), ADMIN_PORT: String(adminPort), ADMIN_HOST: '127.0.0.1', NODE_ENV: 'test', DATA_BACKEND: 'json', ADMIN_PASSWORD: '', ADMIN_PASSWORD_HASH: '', TRUST_PROXY: '0', SECURITY_ENROLLMENT_SECRET: '', ...extraEnv };
  const child = spawn(process.execPath, ['server.js'], { cwd: root, env, stdio: ['ignore', 'pipe', 'pipe'] });
  let stderr = '';
  child.stderr.on('data', c => { stderr += c; });
  const server = { dataDir, base: `http://127.0.0.1:${port}`, adminBase: `http://127.0.0.1:${adminPort}`, child, stderr: () => stderr,
    stop: () => new Promise(ok => { if (child.exitCode !== null) return ok(); child.once('exit', ok); child.kill(); }) };
  for (let i = 0; i < 100; i++) {
    if (child.exitCode !== null) break;
    try { if ((await fetch(server.base + '/api/health')).ok) return server; } catch {}
    await sleep(100);
  }
  throw new Error('server did not start: ' + stderr);
}

const A = 'user-aaaaaaaa-1', B = 'user-bbbbbbbb-2';
const api = (srv, uid, method, url, body, headers = {}) => fetch(srv.base + url, { method, headers: { 'X-User-Id': uid, ...headers }, body: body === undefined ? undefined : JSON.stringify(body) });
const project = { name: 'Demo', by: 'tester', desc: 'd', price: 0, html: '<h1>hi</h1>', css: '', js: 'console.log(1)', files: [], editKey: 'k'.repeat(40) };

let srv;
const enrollmentSecret = crypto.randomBytes(24).toString('base64url');
before(async () => { srv = await startServer({ SECURITY_ENROLLMENT_SECRET: enrollmentSecret }); });
after(async () => { await srv?.stop(); });

test('health reports the package version and responses carry security headers', async () => {
  const health = await (await fetch(srv.base + '/api/health')).json();
  assert.equal(health.version, pkg.version);
  assert.equal(health.database, 'json');
  for (const url of [srv.base + '/', srv.base + '/api/health', srv.adminBase + '/']) {
    const res = await fetch(url);
    assert.equal(res.headers.get('x-content-type-options'), 'nosniff', url);
    assert.equal(res.headers.get('x-frame-options'), 'DENY', url);
    assert.equal(res.headers.get('referrer-policy'), 'no-referrer', url);
  }
});

test('payment APIs fail closed without Supabase and Stripe configuration', async () => {
  const account = await fetch(srv.base + '/api/auth/me');
  assert.equal(account.status, 503);
  assert.equal((await account.json()).error, 'AUTH_DATABASE_REQUIRED');
  const phoneStart = await fetch(srv.base + '/api/auth/phone/start', {
    method: 'POST', headers: { Origin: srv.base, 'Content-Type': 'application/json' },
    body: JSON.stringify({ phone: '+14155552671', profileMode: 'anonymous' }),
  });
  assert.equal(phoneStart.status, 503);
  assert.equal((await phoneStart.json()).error, 'AUTH_DATABASE_REQUIRED');
  const checkout = await fetch(srv.base + '/api/checkout/sessions', {
    method: 'POST', headers: { Origin: srv.base, 'Content-Type': 'application/json' }, body: JSON.stringify({ items: [] }),
  });
  assert.equal(checkout.status, 503);
  assert.equal((await checkout.json()).error, 'STRIPE_OR_DATABASE_NOT_CONFIGURED');
  const webhook = await fetch(srv.base + '/api/webhooks/stripe', { method: 'POST', body: '{}' });
  assert.equal(webhook.status, 503);
});

test('legacy guest listings cannot attach a paid delivery URL', async () => {
  const response = await api(srv, A, 'POST', '/api/products/private-link', {
    n: 'Private item', o: 'Seller', pr: 5, deliveryUrl: 'https://files.example/private',
  });
  assert.equal(response.status, 401);
  assert.equal((await (await api(srv, A, 'GET', '/api/products/private-link')).json()).error, 'Не найдено');
});

test('editor can publish a standalone product with media and links without project files', async () => {
  const product = {
    n: 'Standalone artwork', d: 'Photos and links, no code project', pr: 3.5, o: 'Seller',
    productMedia: [{ name: 'cover.jpg', mimeType: 'image/jpeg', dataUrl: 'data:image/jpeg;base64,/9j/AA==', caption: 'Обложка' }],
    contactLinks: [{ label: 'Telegram', url: 'https://t.me/example' }],
  };
  const published = await api(srv, A, 'POST', '/api/products/standalone-media', product);
  assert.equal(published.status, 200, await published.text());

  const detailResponse = await api(srv, B, 'GET', '/api/products/standalone-media');
  assert.equal(detailResponse.status, 200);
  const detail = await detailResponse.json();
  assert.equal('productMedia' in detail, false);
  assert.equal('files' in detail, false);
  assert.equal(JSON.stringify(detail).includes('/9j/AA=='), false);
  assert.deepEqual(detail.contactLinks, product.contactLinks);
  assert.deepEqual(detail.gallery, [{
    path: 'cover.jpg', caption: 'Обложка', mimeType: 'image/jpeg',
    url: '/api/products/standalone-media/media?index=0',
  }]);

  const mediaUrl = srv.base + detail.gallery[0].url;
  const media = await fetch(mediaUrl);
  assert.equal(media.status, 200);
  assert.equal(media.headers.get('content-type'), 'image/jpeg');
  assert.equal(Buffer.from(await media.arrayBuffer()).toString('hex'), 'ffd8ff00');
  const range = await fetch(mediaUrl, { headers: { Range: 'bytes=1-2' } });
  assert.equal(range.status, 206);
  assert.equal(Buffer.from(await range.arrayBuffer()).toString('hex'), 'd8ff');

  const password = fs.readFileSync(path.join(srv.dataDir, '.admin-password'), 'utf8').trim();
  const adminLogin = await fetch(srv.adminBase + '/api/admin/login', {
    method: 'POST', headers: { Origin: srv.adminBase }, body: JSON.stringify({ password }),
  });
  const adminCookie = adminLogin.headers.get('set-cookie').split(';')[0];
  const adminData = await fetch(srv.adminBase + '/api/admin/data', { headers: { cookie: adminCookie } }).then(response => response.json());
  const adminProduct = adminData.products.find(item => item.id === 'standalone-media');
  assert.equal(adminProduct.productMediaCount, 1);
  assert.equal('productMedia' in adminProduct, false);

  const invalid = await api(srv, A, 'POST', '/api/products/standalone-invalid', {
    ...product, contactLinks: [{ label: 'Bad', url: 'javascript:alert(1)' }],
  });
  assert.equal(invalid.status, 400);
  assert.equal((await invalid.json()).error, 'PRODUCT_PRESENTATION_INVALID');
});

test('product publishing accepts JSON with base64 media larger than the general request limit', async () => {
  const bytes = Buffer.alloc(800 * 1024);
  bytes.set([0xff, 0xd8, 0xff, 0x00]);
  const product = {
    n: 'Large product media', o: 'Seller', pr: 1,
    productMedia: [{ name: 'large.jpg', mimeType: 'image/jpeg', dataUrl: `data:image/jpeg;base64,${bytes.toString('base64')}` }],
  };
  const response = await api(srv, A, 'POST', '/api/products/large-product-media', product);
  assert.equal(response.status, 200, await response.text());
});

test('catalog clients receive an SSE invalidation after a listing is published', async () => {
  const response = await fetch(srv.base + '/api/events');
  assert.equal(response.status, 200);
  assert.match(response.headers.get('content-type'), /text\/event-stream/);
  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  const eventPromise = (async () => {
    let text = '';
    while (!text.includes('event: catalog-updated')) {
      const { done, value } = await reader.read();
      if (done) throw new Error('SSE stream closed before catalog notification');
      text += decoder.decode(value);
    }
    return text;
  })();
  try {
    const published = await api(srv, A, 'POST', '/api/products/sse-notification', { n: 'Updated listing', o: 'Seller', pr: 1 });
    assert.equal(published.status, 200);
    const event = await Promise.race([
      eventPromise,
      sleep(2000).then(() => { throw new Error('Catalog update notification timed out'); }),
    ]);
    assert.match(event, /event: catalog-updated\ndata: \{\}/);
    assert.equal(event.includes('Updated listing'), false);
  } finally {
    await reader.cancel();
  }
});

test('admin: no built-in password, generated one works, wrong one is rejected, data needs a session', async () => {
  const login = pw => fetch(srv.adminBase + '/api/admin/login', { method: 'POST', headers: { Origin: srv.adminBase }, body: JSON.stringify({ password: pw }) });
  assert.equal((await login('definitely-wrong-password')).status, 401);
  const generated = fs.readFileSync(path.join(srv.dataDir, '.admin-password'), 'utf8').trim();
  const ok = await login(generated);
  assert.equal(ok.status, 200);
  const sessionCookie = ok.headers.get('set-cookie').split(';')[0];
  assert.match(sessionCookie, /^adm=[0-9a-f]{48}$/);
  assert.equal((await fetch(srv.adminBase + '/api/admin/data')).status, 401);
  assert.equal((await fetch(srv.adminBase + '/api/admin/data', { headers: { cookie: sessionCookie } })).status, 200);
});

test('admin panel and authenticated APIs are reachable through the public app origin only', async () => {
  const page = await fetch(srv.base + '/admin');
  assert.equal(page.status, 200);
  assert.match(await page.text(), /多夫ETA — Админка/);
  assert.deepEqual(await (await fetch(srv.base + '/api/admin/me')).json(), { admin: false });
  assert.equal((await fetch(srv.base + '/api/admin/data')).status, 401);

  const password = fs.readFileSync(path.join(srv.dataDir, '.admin-password'), 'utf8').trim();
  const rejected = await fetch(srv.base + '/api/admin/login', {
    method: 'POST', headers: { Origin: 'https://attacker.example', 'Content-Type': 'application/json' },
    body: JSON.stringify({ password }),
  });
  assert.equal(rejected.status, 403);

  const login = await fetch(srv.base + '/api/admin/login', {
    method: 'POST', headers: { Origin: srv.base, 'Content-Type': 'application/json' },
    body: JSON.stringify({ password }),
  });
  assert.equal(login.status, 200);
  const cookie = login.headers.get('set-cookie');
  assert.match(cookie, /^adm=[0-9a-f]{48}; HttpOnly; SameSite=Strict; Path=\/; Max-Age=28800/);
  assert.equal((await fetch(srv.base + '/api/admin/data', { headers: { cookie: cookie.split(';')[0] } })).status, 200);
  const csrf = await fetch(srv.base + '/api/admin/fee', {
    method: 'POST',
    headers: { cookie: cookie.split(';')[0], Origin: 'https://attacker.example', 'Content-Type': 'application/json' },
    body: JSON.stringify({ percent: 5, reason: 'test' }),
  });
  assert.equal(csrf.status, 403);
});

test('projects: public list hides source and secrets, other users cannot overwrite or delete', async () => {
  assert.equal((await api(srv, A, 'POST', '/api/projects/p1', project)).status, 200);
  const list = (await (await api(srv, B, 'GET', '/api/projects')).json()).projects;
  const item = list.find(x => x.id === 'p1');
  assert.ok(item);
  for (const key of ['html', 'css', 'js', 'files', 'editKey', 'editKeyHash', 'owner', 'ownerId']) assert.equal(key in item, false, key);
  assert.equal((await api(srv, B, 'POST', '/api/projects/p1', { ...project, name: 'hijack' })).status, 403);
  assert.equal((await api(srv, B, 'DELETE', '/api/projects/p1', { editKey: project.editKey })).status, 403);
  assert.equal((await api(srv, A, 'DELETE', '/api/projects/p1', {})).status, 403);
  const noKey = await api(srv, A, 'GET', '/api/projects/p1/source');
  assert.equal(noKey.status, 403);
  const withKey = await api(srv, A, 'GET', '/api/projects/p1/source', undefined, { 'X-Project-Key': project.editKey });
  assert.equal(withKey.status, 200);
  assert.equal('editKeyHash' in (await withKey.json()), false);
});

test('browser demo: returns only html/css/js and assets, hides owner and keys, 404 for unknown projects', async () => {
  const withFile = { ...project, name: 'WithAsset', desc: 'private-description', html: '<img src="./a.png">', files: [{ name: 'a.png', url: 'data:image/png;base64,iVBORw0KGgo=', size: 8 }] };
  assert.equal((await api(srv, A, 'POST', '/api/projects/p-asset', withFile)).status, 200);
  const res = await api(srv, B, 'GET', '/api/projects/p-asset/demo');
  assert.equal(res.status, 200);
  const body = await res.json();
  assert.equal(body.mode, 'browser-demo');
  assert.deepEqual(Object.keys(body.project).sort(), ['contactLinks', 'css', 'files', 'gallery', 'html', 'id', 'js', 'name']);
  assert.deepEqual(body.project.files, [{ name: 'a.png', url: 'data:image/png;base64,iVBORw0KGgo=' }]);
  assert.deepEqual(body.project.contactLinks, []);
  assert.deepEqual(body.project.gallery, []);
  assert.equal(JSON.stringify(body).includes('private-description'), false);
  assert.equal((await api(srv, B, 'GET', '/api/projects/no-such-project/demo')).status, 404);
});

test('projects: publishes and serves nested VFS files and entry page', async () => {
  const site = {
    ...project, name: 'Nested site', entry: 'site/index.html',
    files: [
      { path: 'site/index.html', type: 'text', content: '<link rel="stylesheet" href="css/style.css"><a href="pages/about.html">About</a><script type="module" src="js/app.js"></script>' },
      { path: 'site/pages/about.html', type: 'text', content: '<a href="../index.html">Home</a>' },
      { path: 'site/css/style.css', type: 'text', content: 'body{background:url("../img/bg.png")}' },
      { path: 'site/js/app.js', type: 'text', content: 'import value from "./lib/value.js"; console.log(value)' },
      { path: 'site/js/lib/value.js', type: 'text', content: 'export default 1' },
      { path: 'site/img/bg.png', type: 'binary', url: 'data:image/png;base64,aA==', size: 1 }
    ]
  };
  assert.equal((await api(srv, A, 'POST', '/api/projects/nested-vfs', site)).status, 200);
  const source = await api(srv, A, 'GET', '/api/projects/nested-vfs/source', undefined, { 'X-Project-Key': site.editKey });
  assert.equal(source.status, 200);
  const original = await source.json();
  assert.equal(original.entry, 'site/index.html');
  assert.ok(original.files.some(file => file.path === 'site/js/lib/value.js'));
  const list = await (await api(srv, B, 'GET', '/api/projects')).json();
  assert.equal(list.projects.find(item => item.id === 'nested-vfs').filesCount, 6);
  const demo = await api(srv, B, 'GET', '/api/projects/nested-vfs/demo');
  const preview = await demo.json();
  assert.equal(preview.project.entry, 'site/index.html');
  assert.ok(preview.project.files.some(file => file.path === 'site/css/style.css'));
  assert.equal('owner' in preview.project, false);
});

test('project contacts and gallery publish safely and media supports byte ranges', async () => {
  const projectWithMedia = {
    ...project,
    entry: 'index.html',
    files: [
      { path: 'index.html', type: 'text', content: '<h1>Media project</h1>' },
      { path: 'media/cover.jpg', type: 'binary', url: 'data:image/jpeg;base64,QUJDRA==', size: 4 }
    ],
    contactLinks: [{ label: 'Telegram', url: 'https://t.me/example' }],
    gallery: [{ path: 'media/cover.jpg', caption: 'Обложка' }]
  };
  assert.equal((await api(srv, A, 'POST', '/api/projects/project-media', projectWithMedia)).status, 200);
  const listing = await api(srv, B, 'GET', '/api/products/project-project-media');
  assert.equal(listing.status, 200);
  const item = await listing.json();
  assert.deepEqual(item.contactLinks, projectWithMedia.contactLinks);
  assert.deepEqual(item.gallery, projectWithMedia.gallery);
  const media = await fetch(srv.base + '/api/projects/project-media/media?path=media%2Fcover.jpg', { headers: { 'X-User-Id': B } });
  assert.equal(media.status, 200);
  assert.equal(media.headers.get('content-type'), 'image/jpeg');
  assert.equal(Buffer.from(await media.arrayBuffer()).toString(), 'ABCD');
  const range = await fetch(srv.base + '/api/projects/project-media/media?path=media%2Fcover.jpg', {
    headers: { 'X-User-Id': B, Range: 'bytes=1-2' }
  });
  assert.equal(range.status, 206);
  assert.equal(range.headers.get('content-range'), 'bytes 1-2/4');
  assert.equal(Buffer.from(await range.arrayBuffer()).toString(), 'BC');
  assert.equal((await fetch(srv.base + '/api/projects/project-media/media?path=..%2Fsecret.jpg')).status, 400);
  assert.equal((await fetch(srv.base + '/api/projects/project-media/media?path=index.html')).status, 404);
  const demo = await api(srv, B, 'GET', '/api/projects/project-media/demo');
  const demoProject = (await demo.json()).project;
  assert.deepEqual(demoProject.gallery, projectWithMedia.gallery);
  assert.deepEqual(demoProject.contactLinks, projectWithMedia.contactLinks);
  const unsafe = await api(srv, A, 'POST', '/api/projects/unsafe-contact', {
    ...projectWithMedia, contactLinks: [{ label: 'Unsafe', url: 'javascript:alert(1)' }]
  });
  assert.equal(unsafe.status, 400);
  assert.ok((await unsafe.json()).details.includes('INVALID_CONTACT_LINK'));
});

test('guest projects cannot forge private phone-profile identity fields', async () => {
  const response = await api(srv, A, 'POST', '/api/projects/forged-profile', {
    ...project, authorUserId: 'private-account-id', sellerUserId: 'private-account-id',
  });
  assert.equal(response.status, 200);

  const source = await fetch(srv.base + '/api/projects/forged-profile/source', {
    headers: { 'X-Project-Key': project.editKey },
  });
  assert.equal(source.status, 200);
  const sourceBody = await source.json();
  assert.equal('authorUserId' in sourceBody, false);
  assert.equal('sellerUserId' in sourceBody, false);

  const catalogItem = await (await fetch(srv.base + '/api/products/project-forged-profile')).json();
  assert.equal(catalogItem.o, 'tester');
  assert.equal('authorUserId' in catalogItem, false);
  assert.equal('sellerUserId' in catalogItem, false);
});

test('project publish body limit permits JSON payloads larger than the general API limit', async () => {
  const large = {
    ...project, name: 'Large nested project', entry: 'index.html',
    files: [
      { path: 'index.html', type: 'text', content: '<h1>Large</h1>' },
      { path: 'notes.txt', type: 'text', content: 'x'.repeat(1_200_000) }
    ]
  };
  const response = await api(srv, A, 'POST', '/api/projects/large-vfs', large);
  assert.equal(response.status, 200, await response.text());
});

test('browser demo: projects of owners banned from selling are hidden from others but not from the owner', async () => {
  const C = 'user-cccccccc-3';
  assert.equal((await api(srv, C, 'POST', '/api/projects/p-banned', { ...project, name: 'Banned' })).status, 200);
  assert.equal((await api(srv, B, 'GET', '/api/projects/p-banned/demo')).status, 200);
  const password = fs.readFileSync(path.join(srv.dataDir, '.admin-password'), 'utf8').trim();
  const login = await fetch(srv.adminBase + '/api/admin/login', { method: 'POST', headers: { Origin: srv.adminBase }, body: JSON.stringify({ password }) });
  const cookie = login.headers.get('set-cookie').split(';')[0];
  const ban = await fetch(srv.adminBase + '/api/admin/ban', { method: 'POST', headers: { cookie, Origin: srv.adminBase }, body: JSON.stringify({ uid: C, scopes: ['sell'], reason: 'test' }) });
  assert.equal(ban.status, 200);
  assert.equal((await api(srv, B, 'GET', '/api/projects/p-banned/demo')).status, 404);
  assert.equal((await api(srv, C, 'GET', '/api/projects/p-banned/demo')).status, 200);
});

test('marketplace catalog supports server-side search, filters, sorting, pagination, and public item details', async () => {
  const entries = [
    ['catalog-a', { n: 'Design Starter', d: 'UI kit', pr: 3, l: 'Design', o: 'Mira' }],
    ['catalog-b', { n: 'Node API', d: 'Backend template', pr: 12, l: 'Node.js', o: 'Mira' }],
    ['catalog-c', { n: 'Node Commerce', d: 'Store template', pr: 30, l: 'Node.js', o: 'Mira' }]
  ];
  for (const [id, item] of entries) assert.equal((await api(srv, A, 'POST', `/api/products/${id}`, item)).status, 200);

  const filtered = await (await fetch(srv.base + '/api/products?q=NODE&category=Node.js&minPrice=10&maxPrice=20&sort=price-desc')).json();
  assert.deepEqual(filtered.projects.map(x => x.id), ['catalog-b']);
  assert.equal(filtered.pagination.total, 1);
  assert.deepEqual(filtered.categories, ['Design', 'Node.js']);

  const favorites = await (await fetch(srv.base + '/api/products?ids=catalog-a,catalog-c&limit=50')).json();
  assert.deepEqual(favorites.projects.map(x => x.id), ['catalog-c', 'catalog-a']);
  const noFavorites = await (await fetch(srv.base + '/api/products?ids=&limit=50')).json();
  assert.deepEqual(noFavorites.projects, []);

  const page = await (await fetch(srv.base + '/api/products?q=NODE&sort=price-asc&page=2&limit=1')).json();
  assert.deepEqual(page.projects.map(x => x.id), ['catalog-c']);
  assert.deepEqual(page.pagination, { total: 2, page: 2, limit: 1, pages: 2 });

  const detail = await fetch(srv.base + '/api/products/catalog-a');
  assert.equal(detail.status, 200);
  const publicProduct = await detail.json();
  assert.equal(publicProduct.n, 'Design Starter');
  assert.equal('deliveryUrl' in publicProduct, false);
  assert.equal('sellerUserId' in publicProduct, false);
});

test('anonymous survey validates answers, drops identifiers and Other text, limits requests, and exposes admin aggregates', async () => {
  const postSurvey = payload => fetch(srv.base + '/api/survey', {
    method: 'POST',
    headers: {
      Origin: srv.base,
      'Content-Type': 'application/json',
      'X-User-Id': A,
      'User-Agent': 'survey-test-agent'
    },
    body: JSON.stringify(payload)
  });
  const answer = {
    role: 'other',
    goals: ['browse'],
    experience: 'none',
    userId: 'private-user-id',
    ip: '192.0.2.1',
    otherText: 'Private description https://private.example'
  };
  assert.equal((await postSurvey(answer)).status, 201);
  assert.equal((await postSurvey({ ...answer, role: 'administrator' })).status, 400);
  assert.equal((await postSurvey({
    role: 'founder', organization: 'small',
    industries: ['it', 'manufacturing', 'retail', 'media'],
    goals: ['site'], experience: 'basic'
  })).status, 400);
  assert.equal((await postSurvey({ ...answer, padding: 'x'.repeat(3000) })).status, 400);
  for (let i = 0; i < 6; i++) assert.equal((await postSurvey(answer)).status, 201);
  assert.equal((await postSurvey(answer)).status, 429);

  const statsPath = path.join(srv.dataDir, 'survey-stats.json');
  const storedText = fs.readFileSync(statsPath, 'utf8');
  assert.doesNotMatch(storedText, /private-user-id|192\.0\.2\.1|survey-test-agent|Private description|private\.example/);
  const days = JSON.parse(storedText);
  assert.equal(days.length, 1);
  assert.equal(days[0].roles.other, 7);
  assert.deepEqual(Object.keys(days[0]).sort(), ['date', 'experience', 'goals', 'industries', 'organizations', 'roles']);
  assert.match(days[0].date, /^\d{4}-\d{2}-\d{2}$/);

  assert.equal((await fetch(srv.adminBase + '/api/admin/survey')).status, 401);
  const password = fs.readFileSync(path.join(srv.dataDir, '.admin-password'), 'utf8').trim();
  const login = await fetch(srv.adminBase + '/api/admin/login', {
    method: 'POST',
    headers: { Origin: srv.adminBase, 'Content-Type': 'application/json' },
    body: JSON.stringify({ password })
  });
  assert.equal(login.status, 200);
  const cookie = login.headers.get('set-cookie').split(';')[0];
  const today = new Date().toISOString().slice(0, 10);
  const report = await fetch(`${srv.adminBase}/api/admin/survey?from=${today}&to=${today}`, { headers: { cookie } });
  assert.equal(report.status, 200);
  assert.equal((await report.json()).days[0].roles.other, 7);
  assert.equal((await fetch(srv.adminBase + '/api/admin/survey?from=2026-99-99', { headers: { cookie } })).status, 400);
});

test('catalog accepts whitelisted product and project tags and rejects unsupported tags', async () => {
  const product = await api(srv, A, 'POST', '/api/products/tagged-product', {
    n: 'Sewing template', d: 'Clothing storefront', pr: 1, l: 'HTML', o: 'Mira', tags: ['manufacturing', 'template']
  });
  assert.equal(product.status, 200);
  const searched = await (await fetch(srv.base + '/api/products?q=manufacturing')).json();
  assert.equal(searched.projects.some(item => item.id === 'tagged-product'), true);
  assert.deepEqual(searched.projects.find(item => item.id === 'tagged-product').tags, ['manufacturing', 'template']);
  assert.equal((await api(srv, A, 'POST', '/api/products/bad-tag', {
    n: 'Bad tags', pr: 1, o: 'Mira', tags: ['unknown']
  })).status, 400);

  const projectResponse = await api(srv, A, 'POST', '/api/projects/tagged-project', {
    name: 'Tagged project', desc: 'Project', price: 0, entry: 'index.html',
    files: [{ path: 'index.html', type: 'text', content: '<h1>Project</h1>' }],
    tags: ['tool', 'template'], editKey: 'k'.repeat(40)
  });
  assert.equal(projectResponse.status, 200);
  const publicProject = await (await fetch(srv.base + '/api/products/project-tagged-project')).json();
  assert.deepEqual(publicProject.tags, ['tool', 'template']);
});

test('production start without ADMIN_PASSWORD is refused', async () => {
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'dofeta-prod-'));
  const child = spawn(process.execPath, ['server.js'], { cwd: root, env: { ...process.env, NODE_ENV: 'production', ADMIN_PASSWORD: '', ADMIN_PASSWORD_HASH: '', DATA_DIR: dataDir, PORT: String(await freePort()), ADMIN_PORT: String(await freePort()) }, stdio: ['ignore', 'pipe', 'pipe'] });
  let stderr = '';
  child.stderr.on('data', c => { stderr += c; });
  const code = await new Promise(ok => child.once('exit', ok));
  assert.equal(code, 1);
  assert.match(stderr, /ADMIN_PASSWORD_REQUIRED/);
});

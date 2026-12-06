import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
function browserModule(file, globals = {}) {
  const window = {};
  vm.runInNewContext(fs.readFileSync(path.join(root, file), 'utf8'), { window, Blob, TextEncoder, ...globals });
  return window;
}

test('legacy project data migrates into index, style and script VFS files', () => {
  const { DofetaVfs } = browserModule('public/assets/js/project-vfs.js');
  const migrated = DofetaVfs.migrate({
    html: '<h1>Old project</h1>', css: 'h1{color:red}', js: 'console.log("old")',
    files: [{ name: 'image.png', url: 'data:image/png;base64,aA==', size: 1 }]
  });
  assert.equal(migrated.entry, 'index.html');
  assert.deepEqual(Array.from(migrated.files, file => file.path), ['index.html', 'style.css', 'script.js', 'image.png']);
  assert.match(migrated.files[0].content, /href="style\.css"/);
  assert.equal(migrated.files[3].type, 'binary');
});

test('legacy project with an empty file list still migrates its source fields', () => {
  const { DofetaVfs } = browserModule('public/assets/js/project-vfs.js');
  const migrated = DofetaVfs.migrate({ html: '<h1>Legacy</h1>', files: [] });

  assert.equal(migrated.files[0].path, 'index.html');
  assert.match(migrated.files[0].content, /<h1>Legacy<\/h1>/);
});

test('VFS entry prefers a saved HTML entry, then root index, then first HTML file', () => {
  const { DofetaVfs } = browserModule('public/assets/js/project-vfs.js');
  const file = path => ({ path, type: 'text', content: '' });

  assert.equal(DofetaVfs.migrate({
    entry: 'about.html',
    files: [file('index.html'), file('about.html')]
  }).entry, 'about.html');
  assert.equal(DofetaVfs.migrate({
    files: [file('about.html'), file('index.html')]
  }).entry, 'index.html');
  assert.equal(DofetaVfs.migrate({
    files: [file('about.html'), file('contact.html')]
  }).entry, 'about.html');
  assert.equal(DofetaVfs.migrate({
    entry: '../invalid.html',
    files: [file('about.html'), file('index.html')]
  }).entry, 'index.html');
});

test('new projects start with an empty VFS and a default index entry', () => {
  const { DofetaVfs } = browserModule('public/assets/js/project-vfs.js');
  const project = DofetaVfs.emptyProject();
  const migrated = DofetaVfs.migrate(project);

  assert.equal(project.id, null);
  assert.equal(project.name, 'Новый проект');
  assert.equal(migrated.entry, 'index.html');
  assert.deepEqual(Array.from(migrated.files), []);
});

test('starter template loads the archive project as text while excluding its README', async () => {
  const window = {};
  const fetch = async assetPath => {
    const filePath = path.join(root, 'public', assetPath);
    return {
      ok: fs.existsSync(filePath),
      status: fs.existsSync(filePath) ? 200 : 404,
      text: async () => fs.readFileSync(filePath, 'utf8')
    };
  };
  vm.runInNewContext(fs.readFileSync(path.join(root, 'public/assets/js/starter-template.js'), 'utf8'), { window, fetch, Blob });
  const starter = await window.DofetaStarter.create();
  assert.equal(starter.entry, 'index.html');
  assert.deepEqual(Array.from(starter.files, file => file.path), [
    'index.html', 'about.html', 'css/style.css', 'js/app.js', 'js/quotes.js', 'img/logo.svg', 'img/hero.svg'
  ]);
  assert.ok(starter.files.every(file => file.type === 'text'));
  assert.match(starter.files.find(file => file.path === 'index.html').content, /Сайт, который собран из/);
  assert.match(starter.files.find(file => file.path === 'index.html').content, /id="todo-add" type="button"/);
  assert.match(starter.files.find(file => file.path === 'about.html').content, /id="contact"/);
  assert.match(starter.files.find(file => file.path === 'about.html').content, /id="contact-send" type="button"/);
  assert.match(starter.files.find(file => file.path === 'css/style.css').content, /--accent:/);
});

test('zip generator emits a valid stored ZIP with nested path names', async () => {
  const window = { DofetaVfs: { readFile: async file => new TextEncoder().encode(file.content) } };
  vm.runInNewContext(fs.readFileSync(path.join(root, 'public/assets/js/project-zip.js'), 'utf8'), { window, Blob, TextEncoder });
  const archive = await window.DofetaZip.create([{ path: 'pages/about.html', type: 'text', content: '<h1>About</h1>' }]);
  const bytes = new Uint8Array(await archive.arrayBuffer());
  const archiveText = new TextDecoder().decode(bytes);
  assert.equal(new DataView(bytes.buffer).getUint32(0, true), 0x04034b50);
  assert.ok(archiveText.includes('pages/about.html'));
  assert.equal(archive.type, 'application/zip');
});

test('sandbox module bundler resolves nested static imports and export aliases', () => {
  const window = {
    DofetaVfs: {
      resolvePath(from, ref) {
        const parts = from.split('/').slice(0, -1);
        for (const part of ref.split('/')) {
          if (!part || part === '.') continue;
          if (part === '..') parts.pop(); else parts.push(part);
        }
        return parts.join('/');
      },
      mime: name => name.endsWith('.js') ? 'text/javascript;charset=utf-8' : 'text/plain'
    }
  };
  vm.runInNewContext(fs.readFileSync(path.join(root, 'public/assets/js/project-runner.js'), 'utf8'), { window, Blob, TextEncoder, btoa: value => Buffer.from(value, 'binary').toString('base64') });
  const files = new Map([
    ['site/js/app.js', { path: 'site/js/app.js', type: 'text', content: 'import message, { count as total } from "./lib/value.js"; document.body.setAttribute("result", message + ":" + total);' }],
    ['site/js/lib/value.js', { path: 'site/js/lib/value.js', type: 'text', content: 'export const count = 3; export default "works";' }]
  ]);
  const bundled = window.DofetaRunner.compileModuleBundle('site/js/app.js', files);
  const attrs = {};
  vm.runInNewContext(bundled, { document: { body: { setAttribute: (name, value) => { attrs[name] = value; } } } });
  assert.equal(attrs.result, 'works:3');
});

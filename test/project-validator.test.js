import test from 'node:test';
import assert from 'node:assert/strict';
import { validateProjectPayload } from '../src/security/projectValidator.js';
import { resolveProjectAsset, resolveProjectPath, safeProjectPath } from '../src/lib/projectPaths.js';
import { config } from '../config/index.js';

test('project validator accepts a small valid editor project', () => {
  const result = validateProjectPayload({
    html: '<h1>Hello</h1>', css: 'body { color: black }', js: 'console.log("ok")', files: []
  });
  assert.equal(result.valid, true);
});

test('project validator rejects unsafe asset paths and invalid data URLs', () => {
  const result = validateProjectPayload({
    html: '<img src="../secret.png">', css: '', js: '',
    files: [{ name: '../secret.png', url: 'not-a-data-url' }]
  });
  assert.equal(result.valid, false);
  assert.ok(result.errors.some(x => x.includes('UNSAFE_ASSET_NAME')));
});

test('project validator rejects oversized source', () => {
  const result = validateProjectPayload({ html: 'x'.repeat(1024 * 1024 + 1), css: '', js: '', files: [] });
  assert.ok(result.errors.includes('HTML_TOO_LARGE'));
});

test('safe project paths allow nested files and reject traversal, absolute paths and invalid segments', () => {
  assert.equal(safeProjectPath('css/theme/site.css'), true);
  for (const value of ['../x', '/etc/passwd', 'a\\..\\b', 'a//b', './x', `x${'\0'}y`, 'x/'.repeat(13) + 'a', 'a'.repeat(201)]) {
    assert.equal(safeProjectPath(value), false, value);
  }
});

test('relative references resolve from the containing file and map to distinct assets', () => {
  const assets = new Map([
    ['css/style.css', 'blob:style'],
    ['img/a.png', 'blob:image'],
    ['js/lib/x.js', 'blob:module']
  ]);
  assert.equal(resolveProjectPath('pages/about.html', '../css/style.css?v=1#top'), 'css/style.css');
  assert.equal(resolveProjectPath('css/style.css', '../img/a.png'), 'img/a.png');
  assert.equal(resolveProjectPath('js/app.js', './lib/x.js'), 'js/lib/x.js');
  assert.equal(resolveProjectPath('index.html', '../../outside.png'), null);
  assert.equal(resolveProjectAsset('css/style.css', '../img/a.png', assets), 'blob:image');
  assert.equal(resolveProjectAsset('js/app.js', './lib/x.js', assets), 'blob:module');
});

test('validator accepts nested VFS, rejects case-insensitive duplicates and reports missing paths exactly', () => {
  const valid = validateProjectPayload({
    entry: 'site/index.html',
    files: [
      { path: 'site/index.html', type: 'text', content: '<a href="pages/about.html">About</a><img src="img/a.png">' },
      { path: 'site/pages/about.html', type: 'text', content: '<a href="../index.html">Home</a>' },
      { path: 'site/img/a.png', type: 'binary', url: 'data:image/png;base64,aA==' }
    ]
  });
  assert.equal(valid.valid, true, JSON.stringify(valid.errors));
  const duplicate = validateProjectPayload({
    files: [
      { path: 'Img/a.png', type: 'binary', url: 'data:image/png;base64,aA==' },
      { path: 'img/A.PNG', type: 'binary', url: 'data:image/png;base64,aA==' }
    ]
  });
  assert.ok(duplicate.errors.some(error => error.startsWith('DUPLICATE_ASSET:')));
  const missing = validateProjectPayload({
    entry: 'site/index.html',
    files: [{ path: 'site/index.html', type: 'text', content: '<img src="img/missing.png">' }]
  });
  assert.ok(missing.errors.includes('MISSING_LOCAL_ASSET:site/img/missing.png'));
});

test('project contact links and gallery metadata accept safe links and binary media only', () => {
  const valid = validateProjectPayload({
    entry: 'index.html',
    files: [
      { path: 'index.html', type: 'text', content: '<h1>Project</h1>' },
      { path: 'media/cover.webp', type: 'binary', url: 'data:image/webp;base64,aA==', size: 1 },
      { path: 'media/clip.mp4', type: 'binary', url: 'data:video/mp4;base64,aA==', size: 1 }
    ],
    contactLinks: [{ label: 'Telegram', url: 'https://t.me/example' }],
    gallery: [{ path: 'media/cover.webp', caption: 'Обложка' }, { path: 'media/clip.mp4', caption: 'Видео' }]
  });
  assert.equal(valid.valid, true, JSON.stringify(valid.errors));
  const invalid = validateProjectPayload({
    files: [{ path: 'media/cover.webp', type: 'binary', url: 'data:image/webp;base64,aA==', size: 1 }],
    contactLinks: [{ label: 'Unsafe', url: 'javascript:alert(1)' }],
    gallery: [{ path: 'missing.mp4', caption: 'missing' }]
  });
  assert.ok(invalid.errors.includes('INVALID_CONTACT_LINK'));
  assert.ok(invalid.errors.includes('INVALID_GALLERY_ASSET:missing.mp4'));
});

test('project payload and request limits allow 500 files, 10 MiB per file and 20 MiB total', () => {
  assert.equal(config.maxProjectFiles, 500);
  assert.equal(config.maxProjectFileBytes, 10 * 1024 * 1024);
  assert.equal(config.maxProjectTotalBytes, 20 * 1024 * 1024);
  assert.equal(config.maxProjectBodyBytes, 30 * 1024 * 1024);
  const tooLargeFile = validateProjectPayload({
    entry: 'index.html',
    files: [
      { path: 'index.html', type: 'text', content: '<h1>Hi</h1>' },
      { path: 'large.txt', type: 'text', content: 'x'.repeat(10 * 1024 * 1024 + 1) }
    ]
  });
  assert.ok(tooLargeFile.errors.includes('ASSET_TOO_LARGE:large.txt'));
});

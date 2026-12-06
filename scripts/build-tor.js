// Сборка версии для Tor / .onion: node scripts/build-tor.js  ->  dist-tor/
// Каждая страница самодостаточна: CSS и скрипты внутри файла, пути относительные,
// нет <script type="module">, нет внешних шрифтов/CDN, есть <noscript>-подсказка.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const pub = path.join(root, 'public');
const out = path.join(root, 'dist-tor');
const read = f => fs.readFileSync(path.join(pub, f), 'utf8');

fs.rmSync(out, { recursive: true, force: true });
fs.mkdirSync(path.join(out, 'pages'), { recursive: true });

const appCss = read('assets/css/app.css');
const uiCss = read('assets/css/dofeta-ui.css');
const surveyCss = read('assets/css/survey.css');
const commonJs = read('common.js');
const authJs = read('assets/js/auth.js');
const runJs = read('assets/js/dofeta-run.js');
const deviceJs = read('assets/js/device.js');
const uiJs = read('assets/js/ui.js');
const projectVfsJs = read('assets/js/project-vfs.js');
const projectZipJs = read('assets/js/project-zip.js');
const projectRunnerJs = read('assets/js/project-runner.js');
const starterTemplateJs = read('assets/js/starter-template.js');
const profileJs = read('assets/js/profile.js');
const surveyJs = read('assets/js/survey.js');
const businessTemplatesJs = read('assets/js/business-templates.js');
// app.js — ES-модуль; в Tor Browser (Safer) модули часто не запускаются, поэтому вставляем как обычный скрипт.
const appJs = read('assets/js/app.js').replace(/^export\s+/gm, '');

const TOR_CSS = `
/* tor-compat: запасные значения для браузеров с отключёнными/урезанными возможностями */
html{-webkit-text-size-adjust:100%}
header b{color:var(--a,#0969da)}
@supports ((-webkit-background-clip:text) or (background-clip:text)){header b{color:transparent}}
.noscript-box{max-width:720px;margin:24px auto;padding:14px 16px;border:1px solid #d0a030;border-left:4px solid #d0a030;border-radius:8px;background:#fff8e1;color:#222;font:15px/1.5 system-ui,sans-serif}
`;
const NOSCRIPT = `<noscript><div class="noscript-box"><b>JavaScript отключён.</b> Редактор, магазин и кабинет работают только с JavaScript. В Tor Browser нажмите на щит в панели инструментов → «Standard» (или «Safer», если разрешены скрипты для .onion) и обновите страницу.</div></noscript>`;
const scriptTag = source => `<script>${source.replace(/<\/script/gi, '<\\/script')}</script>`;

const rel = depth => '../'.repeat(depth) || '';
function fixPaths(html, depth) {
  const up = rel(depth);
  return html
    .replace(/(href|src)="\/(?!\/)([^"]*)"/g, (_, a, p) => `${a}="${up}${p || 'index.html'}"`)
    .replace(/(["'`])\/(editor|market|download)\.html/g, `$1${up}$2.html`)
    .replace(/(["'`])\/pages\//g, `$1${up}pages/`);
}
function fixCompat(html) {
  return html
    .replace('.pr{background:color-mix(', '.pr{background:var(--s);background:color-mix(')
    .replace('input:focus{outline:0;border-color:var(--a);box-shadow:0 0 0 3px color-mix(', 'input:focus{outline:0;border-color:var(--a);box-shadow:0 0 0 3px var(--b);box-shadow:0 0 0 3px color-mix(')
    .replace('input:focus,textarea:focus{outline:0;border-color:var(--a);box-shadow:0 0 0 3px color-mix(', 'input:focus,textarea:focus{outline:0;border-color:var(--a);box-shadow:0 0 0 3px var(--b);box-shadow:0 0 0 3px color-mix(')
    .replace(/crypto\.randomUUID\(\)/g, 'uuid()');
}
const UUID = `function uuid(){try{if(crypto.randomUUID)return crypto.randomUUID()}catch(e){}var a=new Uint8Array(16);try{crypto.getRandomValues(a)}catch(e){for(var i=0;i<16;i++)a[i]=Math.random()*256}return Array.prototype.map.call(a,function(b){return('0'+b.toString(16)).slice(-2)}).join('')}`;

function build(file, outFile, depth) {
  let h = read(file);
  h = h.replace(/<meta http-equiv="refresh"[^>]*>/g, '');
  // внешние скрипты -> inline
  h = h.replace(/<script src="\/?(?:\.\.\/)?common\.js"><\/script>/, () => scriptTag(`${UUID}\n${fixCompat(commonJs)}`));
  h = h.replace(/<script src="assets\/js\/dofeta-run\.js"><\/script>/, () => scriptTag(runJs));
  h = h.replace(/<script src="(?:\.\.\/)?assets\/js\/project-vfs\.js"><\/script>/, () => scriptTag(projectVfsJs));
  h = h.replace(/<script src="(?:\.\.\/)?assets\/js\/project-zip\.js"><\/script>/, () => scriptTag(projectZipJs));
  h = h.replace(/<script src="(?:\.\.\/)?assets\/js\/project-runner\.js"><\/script>/, () => scriptTag(projectRunnerJs));
  h = h.replace(/<script src="(?:\.\.\/)?assets\/js\/auth\.js"><\/script>/, () => scriptTag(authJs));
  h = h.replace(/<script src="(?:\.\.\/)?assets\/js\/starter-template\.js"><\/script>/, () => scriptTag(starterTemplateJs));
  h = h.replace(/<script src="(?:\.\.\/)?assets\/js\/profile\.js"><\/script>/, () => scriptTag(profileJs));
  h = h.replace(/<script src="(?:\.\.\/)?assets\/js\/survey\.js"><\/script>/, () => scriptTag(surveyJs));
  h = h.replace(/<script src="(?:\.\.\/)?assets\/js\/business-templates\.js"><\/script>/, () => scriptTag(businessTemplatesJs));
  h = h.replace(/<script src="(?:\.\.\/|\/)?assets\/js\/device\.js"><\/script>/, () => scriptTag(deviceJs));
  h = h.replace(/<script src="(?:\.\.\/|\/)?assets\/js\/ui\.js"><\/script>/, () => scriptTag(uiJs));
  // внешний CSS -> inline
  h = h.replace(/<link rel="stylesheet" href="[^"]*dofeta-ui\.css">/, () => `<style>${uiCss}${TOR_CSS}</style>`);
  h = h.replace(/<link rel="stylesheet" href="(?:\.\.\/)?assets\/css\/survey\.css">/, () => `<style>${surveyCss}</style>`);
  h = h.replace(/<link rel="stylesheet" href="\/assets\/css\/app\.css">/, () => `<style>${appCss}${TOR_CSS}</style>`);
  // ES-модуль -> обычный скрипт
  h = h.replace(/<script type="module">import\{[^}]*\}from'\/assets\/js\/app\.js';/, () => scriptTag(`${UUID}\n${fixCompat(appJs)}\n`));
  // запасные значения + общий CSS для страниц со встроенным <style>
  h = fixCompat(h);
  if (!h.includes('tor-compat')) h = h.replace('</style>', `${TOR_CSS}</style>`);
  h = h.replace(/<body([^>]*)>/, (m) => `${m}${NOSCRIPT}`);
  h = fixPaths(h, depth);
  h = h.replace(/<head>/, '<head><meta name="referrer" content="no-referrer">');
  fs.writeFileSync(path.join(out, outFile), h);
}

build('editor.html', 'editor.html', 0);
build('editor.html', 'index.html', 0);          // главная = редактор, без редиректов
build('market.html', 'market.html', 0);
build('download.html', 'download.html', 0);
for (const f of ['my', 'settings', 'help']) build(`pages/${f}.html`, `pages/${f}.html`, 1);

// Файлы для подключаемых скриптов тоже кладём отдельно (на случай, если понадобятся)
fs.mkdirSync(path.join(out, 'assets'), { recursive: true });
fs.copyFileSync(path.join(pub, 'assets/css/app.css'), path.join(out, 'assets/app.css'));
fs.cpSync(path.join(pub, 'assets/starter'), path.join(out, 'assets/starter'), { recursive: true });
console.log('Готово: dist-tor/');

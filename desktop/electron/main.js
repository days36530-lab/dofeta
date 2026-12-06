// Простая оболочка Electron: открывает сайт и ссылки dofeta://launch/<id>.
import { app, BrowserWindow } from 'electron';
import { fileURLToPath } from 'node:url';

let mainWindow = null;
let pendingDeepLink = null;

function handleDeepLink(rawUrl) {
  if (!mainWindow || mainWindow.isDestroyed()) { pendingDeepLink = rawUrl; return; }
  try {
    const url = new URL(rawUrl);
    const projectId = url.pathname.replace(/^\//, '');
    if (url.protocol !== 'dofeta:' || url.hostname !== 'launch' || !/^[\w-]{1,100}$/.test(projectId)) return;
    if (mainWindow && !mainWindow.isDestroyed()) {
      if (mainWindow.isMinimized()) mainWindow.restore();
      mainWindow.focus();
      mainWindow.webContents.send('dofeta:launch-project', projectId);
    }
  } catch {}
}

const hasSingleInstance = app.requestSingleInstanceLock();
if (!hasSingleInstance) app.quit();

if (process.defaultApp) {
  if (process.argv.length >= 2) app.setAsDefaultProtocolClient('dofeta', process.execPath, [process.argv[1]]);
} else {
  app.setAsDefaultProtocolClient('dofeta');
}
app.on('open-url', (event, url) => { event.preventDefault(); handleDeepLink(url); });
app.on('second-instance', (_event, argv) => {
  const link = argv.find(value => value.startsWith('dofeta://'));
  if (link) handleDeepLink(link);
});

function createWindow() {
  const win = new BrowserWindow({
    width: 1440, height: 920,
    webPreferences: {
      preload: fileURLToPath(new URL('./preload.js', import.meta.url)),
      contextIsolation: true, nodeIntegration: false, sandbox: true
    }
  });
  win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  win.loadURL(process.env.DOFETA_URL || 'http://localhost:7100');
  mainWindow = win;
  if (pendingDeepLink) { const queued = pendingDeepLink; pendingDeepLink = null; setTimeout(() => handleDeepLink(queued), 500); }
  return win;
}

app.whenReady().then(async () => {
  createWindow();
  const initialLink = process.argv.find(value => value.startsWith('dofeta://'));
  if (initialLink) handleDeepLink(initialLink);
});

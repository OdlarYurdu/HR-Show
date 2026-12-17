// Watch Party — Electron main process
// Pəncərəni açır, ekran seçicisi üçün mənbələri verir və getDisplayMedia sorğusunu idarə edir.
'use strict';

const { app, BrowserWindow, session, desktopCapturer, ipcMain, shell } = require('electron');
const path = require('path');
const { fileURLToPath } = require('url');

const INDEX_PATH = path.join(__dirname, 'src', 'index.html');
const PICK_TTL_MS = 15000; // seçimdən sonra getDisplayMedia bu müddətdə çağırılmalıdır

let win = null;
let pendingSource = null; // { id, audio, t } — renderer seçicidə seçdikdən sonra doldurulur
let lastSources = new Map(); // seçicidə göstərilən mənbələr (id → DesktopCapturerSource)

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// Yalnız öz index.html-imizdən gələn sorğulara etibar edirik
function isAppUrl(u) {
  try {
    const url = new URL(u);
    if (url.protocol !== 'file:') return false;
    const p = fileURLToPath(url);
    return process.platform === 'win32' ? p.toLowerCase() === INDEX_PATH.toLowerCase() : p === INDEX_PATH;
  } catch {
    return false;
  }
}
const fromApp = (e) => !!e?.senderFrame && isAppUrl(e.senderFrame.url);

// Bəzi sistemlərdə (xüsusən Linux) ilk çağırış boş siyahı qaytara bilir — bir neçə dəfə yoxlayırıq
async function listSources(opts) {
  for (let i = 0; i < 4; i++) {
    const sources = await desktopCapturer.getSources(opts);
    if (sources.length) return sources;
    await sleep(250);
  }
  return [];
}

if (!app.requestSingleInstanceLock()) {
  app.quit();
} else {
  app.on('second-instance', () => {
    if (win) {
      if (win.isMinimized()) win.restore();
      win.focus();
    }
  });
  app.whenReady().then(init);
}

// Heç bir pəncərə/webview tətbiqdən kənara çıxa bilməsin
app.on('web-contents-created', (_e, wc) => {
  wc.on('will-attach-webview', (ev) => ev.preventDefault());
  wc.on('will-navigate', (ev, url) => { if (!isAppUrl(url)) ev.preventDefault(); });
  wc.on('will-redirect', (ev, url) => { if (!isAppUrl(url)) ev.preventDefault(); });
  wc.setWindowOpenHandler(({ url }) => {
    try {
      const u = new URL(url);
      if (u.protocol === 'https:' || u.protocol === 'http:') shell.openExternal(u.href);
    } catch {}
    return { action: 'deny' };
  });
});

function init() {
  const ses = session.defaultSession;

  // Yalnız lazım olan icazələr və yalnız öz səhifəmizə: kamera/mikrofon, ekran, tam ekran, kopyalama
  const ALLOWED = new Set(['media', 'display-capture', 'fullscreen', 'clipboard-sanitized-write']);
  ses.setPermissionRequestHandler((wc, permission, cb, details) => {
    cb(ALLOWED.has(permission) && isAppUrl(details?.requestingUrl || wc?.getURL()));
  });
  ses.setPermissionCheckHandler((wc, permission) => ALLOWED.has(permission) && !!wc && isAppUrl(wc.getURL()));

  // navigator.mediaDevices.getDisplayMedia() çağırılanda bura gəlir
  ses.setDisplayMediaRequestHandler(async (request, callback) => {
    const choice = pendingSource;
    pendingSource = null; // bir seçim = bir tutma
    const frameUrl = request?.frame?.url;
    if (!choice || Date.now() - choice.t > PICK_TTL_MS || (frameUrl && !isAppUrl(frameUrl))) return callback({});
    try {
      let video = lastSources.get(choice.id);
      if (!video) {
        const sources = await listSources({ types: ['screen', 'window'] });
        video = sources.find((s) => s.id === choice.id);
      }
      if (!video) return callback({});
      // 'loopback' = bütün sistem səsi (yalnız Windows-da dəstəklənir)
      if (choice.audio && process.platform === 'win32') callback({ video, audio: 'loopback' });
      else callback({ video });
    } catch (e) {
      console.error(e);
      callback({});
    }
  });

  ipcMain.handle('get-sources', async (e) => {
    if (!fromApp(e)) throw new Error('forbidden');
    const sources = await listSources({
      types: ['screen', 'window'],
      thumbnailSize: { width: 320, height: 180 },
    });
    let ownId = null;
    try { ownId = win?.getMediaSourceId() ?? null; } catch {}
    const visible = sources.filter((s) => s.id !== ownId && s.name !== 'Watch Party'); // öz pəncərəmizi göstərmə
    lastSources = new Map(visible.map((s) => [s.id, s]));
    return visible.map((s) => ({
      id: s.id,
      name: s.name,
      thumb: s.thumbnail.isEmpty() ? '' : s.thumbnail.toDataURL(),
      isScreen: s.id.startsWith('screen:'),
    }));
  });

  ipcMain.handle('select-source', (e, id, audio) => {
    if (!fromApp(e)) throw new Error('forbidden');
    const sid = String(id);
    if (!lastSources.has(sid)) throw new Error('unknown source'); // yalnız seçicidə göstərilən mənbə
    pendingSource = { id: sid, audio: audio === true, t: Date.now() };
  });

  createWindow();
  app.on('activate', () => BrowserWindow.getAllWindows().length === 0 && createWindow());
}

function createWindow() {
  win = new BrowserWindow({
    width: 1280,
    height: 800,
    minWidth: 760,
    minHeight: 520,
    backgroundColor: '#050507',
    title: 'Watch Party',
    autoHideMenuBar: true,
    icon: path.join(__dirname, 'build', 'icon.png'),
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      webSecurity: true,
      devTools: !app.isPackaged, // quraşdırılmış versiyada DevTools bağlıdır
      backgroundThrottling: false, // fonda olanda da yayım dayanmasın
    },
  });
  win.setMenuBarVisibility(false);
  win.loadFile(INDEX_PATH);
  win.on('closed', () => (win = null));
}

app.on('window-all-closed', () => app.quit());

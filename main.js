// Watch Party — Electron main process
// Pəncərəni açır, ekran seçicisi üçün mənbələri verir və getDisplayMedia sorğusunu idarə edir.
'use strict';

const { app, BrowserWindow, session, desktopCapturer, ipcMain, shell } = require('electron');
const path = require('path');

let win = null;
let pendingSource = null; // { id, audio } — renderer seçicidə seçdikdən sonra doldurulur
let lastSources = new Map(); // seçicidə göstərilən mənbələr (id → DesktopCapturerSource)

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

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

function init() {
  const ses = session.defaultSession;

  // Yalnız lazım olan icazələr: kamera/mikrofon, ekran, tam ekran, clipboard
  const ALLOWED = new Set(['media', 'display-capture', 'fullscreen', 'clipboard-sanitized-write', 'clipboard-read']);
  ses.setPermissionRequestHandler((_wc, permission, cb) => cb(ALLOWED.has(permission)));
  ses.setPermissionCheckHandler((_wc, permission) => ALLOWED.has(permission));

  // navigator.mediaDevices.getDisplayMedia() çağırılanda bura gəlir
  ses.setDisplayMediaRequestHandler(async (_request, callback) => {
    const choice = pendingSource;
    pendingSource = null;
    if (!choice) return callback({}); // seçici keçilməyib → rədd et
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

  ipcMain.handle('get-sources', async () => {
    const sources = await listSources({
      types: ['screen', 'window'],
      thumbnailSize: { width: 320, height: 180 },
    });
    lastSources = new Map(sources.map((s) => [s.id, s]));
    return sources
      .filter((s) => !s.name.includes('Watch Party')) // öz pəncərəmizi göstərmə
      .map((s) => ({
        id: s.id,
        name: s.name,
        thumb: s.thumbnail.isEmpty() ? '' : s.thumbnail.toDataURL(),
        isScreen: s.id.startsWith('screen:'),
      }));
  });

  ipcMain.handle('select-source', (_e, id, audio) => {
    pendingSource = { id: String(id), audio: !!audio };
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
    backgroundColor: '#0e0f13',
    title: 'Watch Party',
    autoHideMenuBar: true,
    icon: path.join(__dirname, 'build', 'icon.png'),
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      backgroundThrottling: false, // fonda olanda da yayım dayanmasın
    },
  });
  win.setMenuBarVisibility(false);
  win.loadFile(path.join(__dirname, 'src', 'index.html'));

  // Xarici linklər sistem brauzerində açılsın, tətbiq daxilində naviqasiya olmasın
  win.webContents.setWindowOpenHandler(({ url }) => {
    if (/^https?:\/\//.test(url)) shell.openExternal(url);
    return { action: 'deny' };
  });
  win.webContents.on('will-navigate', (e, url) => {
    if (!url.startsWith('file://')) e.preventDefault();
  });
  win.on('closed', () => (win = null));
}

app.on('window-all-closed', () => app.quit());

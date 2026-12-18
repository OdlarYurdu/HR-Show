// Watch Party — Electron main process
// Pəncərəni açır, ekran seçicisi üçün mənbələri verir və getDisplayMedia sorğusunu idarə edir.
'use strict';

const { app, BrowserWindow, session, desktopCapturer, ipcMain, shell } = require('electron');
const path = require('path');
const { fileURLToPath } = require('url');
const adblock = require('./adblock');

const INDEX_PATH = path.join(__dirname, 'src', 'index.html');
const PICK_TTL_MS = 15000; // seçimdən sonra getDisplayMedia bu müddətdə çağırılmalıdır
const FILM_PARTITION = 'persist:film'; // Kino brauzeri: ayrıca sessiya (cookie-lər tətbiqdən ayrı saxlanılır)
const FILM_SIZE = { width: 1600, height: 900 }; // tutulan görüntünün ölçüsü (DIP) — 1080p videonu seçdirir

// Arxa fonda olanda heç nə yavaşlamasın (film, zəng, ekran tutma)
app.commandLine.appendSwitch('disable-renderer-backgrounding');
app.commandLine.appendSwitch('disable-background-timer-throttling');
app.commandLine.appendSwitch('disable-backgrounding-occluded-windows');
app.commandLine.appendSwitch('disable-features', 'CalculateNativeWinOcclusion');

let win = null;
let film = null; // Kino brauzeri pəncərəsi (gizli işləyir, görüntüsü səhnəyə tutulur)
let pendingSource = null; // { id, audio, t } | { film: true, t } — renderer seçdikdən sonra doldurulur
let lastSources = new Map(); // seçicidə göstərilən mənbələr (id → DesktopCapturerSource)

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const isWebUrl = (u) => { try { return ['http:', 'https:'].includes(new URL(u).protocol); } catch { return false; } };
const filmAlive = () => !!film && !film.isDestroyed();
const isFilm = (wc) => filmAlive() && wc === film.webContents;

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
// Kino brauzeri yalnız http/https saytlara gedə bilər; tətbiq pəncərəsi yalnız öz səhifəsinə.
app.on('web-contents-created', (_e, wc) => {
  const allowed = (url) => (isFilm(wc) ? isWebUrl(url) : isAppUrl(url));
  wc.on('will-attach-webview', (ev) => ev.preventDefault());
  wc.on('will-navigate', (ev, url) => { if (!allowed(url)) ev.preventDefault(); });
  wc.on('will-redirect', (ev, url) => { if (!allowed(url)) ev.preventDefault(); });
  wc.setWindowOpenHandler(({ url }) => {
    if (isFilm(wc)) {
      // Reklam popup-ları bloklanır; eyni saytın "yeni tab" linki isə həmin pəncərədə açılır
      try {
        if (isWebUrl(url) && new URL(url).hostname === new URL(wc.getURL()).hostname) wc.loadURL(url);
      } catch {}
      return { action: 'deny' };
    }
    try {
      const u = new URL(url);
      if (u.protocol === 'https:' || u.protocol === 'http:') shell.openExternal(u.href);
    } catch {}
    return { action: 'deny' };
  });
});

// ---------------------------------------------------------------------------
// Kino brauzeri
// ---------------------------------------------------------------------------
function setupFilmSession() {
  const fs = session.fromPartition(FILM_PARTITION);
  // "Electron" yazısı olan user-agent bəzi saytlarda bloklanır — adi Chrome kimi görünürük
  fs.setUserAgent(app.userAgentFallback.replace(/ (?:Electron|watchparty|Watch Party)\/\S+/gi, ''));
  // Saytlara kamera/mikrofon/bildiriş/yer və s. verilmir — yalnız tam ekran
  fs.setPermissionRequestHandler((_wc, permission, cb) => cb(permission === 'fullscreen'));
  fs.setPermissionCheckHandler((_wc, permission) => permission === 'fullscreen');
  fs.setDisplayMediaRequestHandler((_req, cb) => cb({}));
  fs.on('will-download', (ev) => ev.preventDefault()); // fayl yükləmələri bloklanır
  // Reklam bloklayıcı (uBlock Origin filtrləri) — siyahılar arxa fonda yüklənir
  let pending = null;
  const changed = () => { if (!pending) pending = setTimeout(() => { pending = null; sendFilmState(); }, 300); };
  adblock.init(fs, changed).catch((e) => console.warn('adblock:', e));
}

function filmState() {
  if (!filmAlive()) return { open: false, adblock: adblock.state() };
  const wc = film.webContents;
  return {
    open: true,
    url: wc.getURL(),
    title: wc.getTitle(),
    back: wc.navigationHistory.canGoBack(),
    forward: wc.navigationHistory.canGoForward(),
    loading: wc.isLoading(),
    visible: film.isVisible() && !filmParked,
    adblock: adblock.state(),
  };
}
function sendFilmState() {
  if (win && !win.isDestroyed()) win.webContents.send('film-state', filmState());
}

// "Ayrıca pəncərə" bir dəfə göstəriləndən sonra hide() edilsə, başqa sayta keçəndə Chromium yeni
// səhifəni çəkmir (paylaşım donur). Ona görə gizlətmək = ekranın kənarına çıxarmaq (görünən qalır).
let filmParked = false;
let filmBounds = null;
function parkFilm() {
  if (!filmAlive() || !film.isVisible() || filmParked) return;
  filmBounds = film.getBounds();
  film.setFocusable(false);
  film.setSkipTaskbar(true);
  film.setPosition(-32000, -32000);
  filmParked = true;
  sendFilmState();
}
function showFilm() {
  if (!filmAlive()) return;
  if (filmParked) {
    film.setFocusable(true);
    film.setSkipTaskbar(false);
    if (filmBounds) film.setBounds(filmBounds);
    filmParked = false;
  } else if (!film.isVisible() && win && !win.isDestroyed()) {
    // ilk dəfə: əsas pəncərənin ortasında
    const b = win.getBounds(), f = film.getBounds();
    film.setPosition(Math.round(b.x + (b.width - f.width) / 2), Math.round(b.y + (b.height - f.height) / 2));
  }
  film.show();
  film.focus();
  sendFilmState();
}

function ensureFilm() {
  if (filmAlive()) return film;
  filmParked = false;
  filmBounds = null;
  film = new BrowserWindow({
    ...FILM_SIZE,
    useContentSize: true,
    show: false, // gizli işləyir: səhnədə görünür, kliklər oradan ötürülür
    title: 'Watch Party — Kino',
    backgroundColor: '#000000',
    autoHideMenuBar: true,
    icon: path.join(__dirname, 'build', 'icon.png'),
    webPreferences: {
      partition: FILM_PARTITION,
      preload: path.join(__dirname, 'film-guard.js'),
      contextIsolation: true,
      sandbox: true,
      nodeIntegration: false,
      nodeIntegrationInSubFrames: true, // guard iframe-lərdə də işləsin (film pleyerləri çox vaxt iframe-dədir)
      webSecurity: true,
      backgroundThrottling: false, // pəncərə gizli/arxada olsa da dayanmır
      autoplayPolicy: 'no-user-gesture-required',
      disableHtmlFullscreenWindowResize: true, // pleyerin "tam ekran"ı pəncərəni böyütmür, videonu çərçivəyə doldurur
      paintWhenInitiallyHidden: true,
      spellcheck: false,
      devTools: !app.isPackaged,
    },
  });
  film.setMenuBarVisibility(false);
  const wc = film.webContents;
  for (const ev of ['did-navigate', 'did-navigate-in-page', 'page-title-updated', 'did-start-loading', 'did-stop-loading']) {
    wc.on(ev, sendFilmState);
  }
  wc.on('did-navigate', adblock.resetCount); // yeni səhifə — bloklanan sayğacı sıfırdan
  // İstifadəçi ayrıca pəncərəni kiçiltsə — kiçiltmə yerinə kənara çıxar (paylaşım donmasın)
  film.on('minimize', () => { if (!filmAlive()) return; film.restore(); parkFilm(); });
  film.on('show', sendFilmState);
  film.on('hide', sendFilmState);
  // Pəncərəni bağlamaq = Kino-nu bağlamaq (paylaşım da dayanır)
  film.on('closed', () => { film = null; stopMediaPoll(); sendFilmState(); });
  wc.on('did-navigate', () => { mediaFrame = null; });
  startMediaPoll();
  return film;
}

const KEY_RE = /^[\x20-\x7e\u00a0-\uffff]{1,24}$/;
const MODS = new Set(['shift', 'control', 'ctrl', 'alt', 'meta', 'cmd', 'command', 'leftbuttondown', 'rightbuttondown', 'middlebuttondown']);
// ---------------------------------------------------------------------------
// Kino pleyeri: saytdakı əsas videonu (ən böyük, iframe-lər daxil) birbaşa idarə etmək.
// Partnyor da bunu işlədir — ona klaviatura/siçan yox, yalnız oynat/dayandır/irəli-geri verilir.
// ---------------------------------------------------------------------------
const MEDIA_ACTIONS = new Set(['get', 'toggle', 'play', 'pause', 'seek', 'seekTo']);
// Kod sabitdir; yalnız rəqəm (dəyər) yoxlanılaraq daxil edilir. Nəticə main-də yenidən yoxlanılır.
const mediaScript = (action, value) => `(() => {
  const vids = [...document.querySelectorAll('video')];
  if (!vids.length) {
    const walk = (root, depth) => { if (depth > 4) return; for (const n of root.querySelectorAll('*')) if (n.shadowRoot) { vids.push(...n.shadowRoot.querySelectorAll('video')); walk(n.shadowRoot, depth + 1); } };
    try { walk(document, 0); } catch {}
  }
  let v = null, best = 0;
  for (const x of vids) {
    const r = x.getBoundingClientRect();
    const a = Math.max(0, r.width) * Math.max(0, r.height);
    if (a > best && (x.readyState > 0 || x.duration > 0)) { best = a; v = x; }
  }
  if (!v) return null;
  const act = ${JSON.stringify(action)}, val = ${Number(value) || 0};
  try {
    if (act === 'toggle') { if (v.paused) v.play().catch(() => {}); else v.pause(); }
    else if (act === 'play') v.play().catch(() => {});
    else if (act === 'pause') v.pause();
    else if (act === 'seek' && isFinite(v.duration)) v.currentTime = Math.min(Math.max(0, v.currentTime + val), v.duration - 0.5);
    else if (act === 'seekTo' && isFinite(v.duration)) v.currentTime = Math.min(Math.max(0, val), v.duration - 0.5);
  } catch {}
  return { area: best, t: v.currentTime, d: v.duration, paused: act === 'toggle' ? !v.paused : v.paused, ended: v.ended };
})()`;

let mediaFrame = null; // son tapılan pleyer çərçivəsi (hər saniyə bütün iframe-ləri gəzməmək üçün)
const num = (x) => (Number.isFinite(x) ? x : null);
function cleanMedia(r) {
  if (!r || typeof r !== 'object') return null;
  const t = num(r.t), d = num(r.d);
  if (t === null) return null;
  return { t: Math.max(0, t), d: d !== null && d > 0 && d < 1e7 ? d : null, paused: !!r.paused, ended: !!r.ended };
}
async function runMedia(frame, action, value) {
  try { return await frame.executeJavaScript(mediaScript(action, value), true); } catch { return null; }
}
async function filmMedia(action, value = 0) {
  if (!filmAlive() || !MEDIA_ACTIONS.has(action)) return { ok: false };
  const v = Math.max(-1e6, Math.min(1e6, Number(value) || 0));
  let frame = mediaFrame && !mediaFrame.isDestroyed?.() && mediaFrame.detached !== true ? mediaFrame : null;
  if (!frame || action === 'get') {
    // Ən böyük videosu olan çərçivəni tap (YouTube: əsas səhifə; film saytları: çox vaxt iframe)
    const frames = film.webContents.mainFrame.framesInSubtree;
    const res = await Promise.all(frames.map(async (f) => [f, await runMedia(f, 'get', 0)]));
    let best = null;
    for (const [f, r] of res) if (r && num(r.area) && (!best || r.area > best[1].area)) best = [f, r];
    mediaFrame = best ? best[0] : null;
    frame = mediaFrame;
    if (action === 'get') return best ? { ok: true, ...cleanMedia(best[1]) } : { ok: false };
  }
  if (!frame) return { ok: false };
  const r = cleanMedia(await runMedia(frame, action, v));
  return r ? { ok: true, ...r } : { ok: false };
}
let mediaTimer = null;
let lastMediaJson = '';
function startMediaPoll() {
  if (mediaTimer) return;
  mediaTimer = setInterval(async () => {
    if (!filmAlive()) { stopMediaPoll(); return; }
    const st = await filmMedia('get');
    const j = JSON.stringify(st);
    if (j !== lastMediaJson && win && !win.isDestroyed()) { lastMediaJson = j; win.webContents.send('film-media', st); }
  }, 1000);
}
function stopMediaPoll() {
  clearInterval(mediaTimer);
  mediaTimer = null;
  mediaFrame = null;
  lastMediaJson = '';
  if (win && !win.isDestroyed()) win.webContents.send('film-media', { ok: false });
}

// Səhnədəki kliklər/yazılar gizli Kino pəncərəsinə ötürülür
function forwardInput(ev) {
  if (!filmAlive() || !ev || typeof ev !== 'object') return;
  const wc = film.webContents;
  const [w, h] = film.getContentSize();
  const mods = Array.isArray(ev.modifiers) ? ev.modifiers.filter((m) => MODS.has(m)).slice(0, 6) : [];
  const pos = () => {
    const x = Number(ev.x), y = Number(ev.y);
    if (!(x >= 0 && x <= 1 && y >= 0 && y <= 1)) return null;
    return { x: Math.round(x * w), y: Math.round(y * h) };
  };
  switch (ev.type) {
    case 'mouseDown': case 'mouseUp': case 'mouseMove': case 'mouseEnter': case 'mouseLeave': {
      const p = pos();
      if (!p) return;
      const button = ['left', 'right', 'middle'].includes(ev.button) ? ev.button : 'left';
      const clickCount = Math.min(3, Math.max(1, Number(ev.clickCount) || 1));
      wc.sendInputEvent({ type: ev.type, ...p, button, clickCount, modifiers: mods });
      break;
    }
    case 'mouseWheel': {
      const p = pos();
      if (!p) return;
      const clamp = (v) => Math.max(-2000, Math.min(2000, Number(v) || 0));
      wc.sendInputEvent({ type: 'mouseWheel', ...p, deltaX: clamp(ev.deltaX), deltaY: clamp(ev.deltaY), canScroll: true, modifiers: mods });
      break;
    }
    case 'keyDown': case 'keyUp': case 'char':
      if (typeof ev.keyCode !== 'string' || !KEY_RE.test(ev.keyCode)) return;
      wc.sendInputEvent({ type: ev.type, keyCode: ev.keyCode, modifiers: mods });
      break;
  }
}

function init() {
  const ses = session.defaultSession;
  setupFilmSession();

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
    if (choice.film) {
      if (!filmAlive()) return callback({});
      // Sayt birbaşa tutulur (tab capture): yalnız filmin səsi gedir, pəncərə gizli olsa da kadr axır.
      // enableLocalEcho — film səni də eşidilsin (yoxsa tutularkən lokal səs söndürülür).
      const frame = film.webContents.mainFrame;
      return callback({ video: frame, audio: frame, enableLocalEcho: true });
    }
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

  // ---- Kino brauzeri IPC ----
  ipcMain.handle('film-open', async (e, url) => {
    if (!fromApp(e)) throw new Error('forbidden');
    if (typeof url !== 'string' || url.length > 4096 || !isWebUrl(url)) throw new Error('bad url');
    await adblock.whenReady(5000); // ilk açılışda filtrlər hələ yüklənirsə, qısa gözlə
    ensureFilm().webContents.loadURL(url).catch(() => {}); // yükləmə xətası (məs. offline) — state ilə görünür
    sendFilmState();
    return true;
  });
  ipcMain.handle('film-nav', (e, action) => {
    if (!fromApp(e)) throw new Error('forbidden');
    if (!filmAlive()) return false;
    const wc = film.webContents;
    if (action === 'back' && wc.navigationHistory.canGoBack()) wc.navigationHistory.goBack();
    else if (action === 'forward' && wc.navigationHistory.canGoForward()) wc.navigationHistory.goForward();
    else if (action === 'reload') wc.reload();
    else if (action === 'stop') wc.stop();
    else if (action === 'show') showFilm();
    else if (action === 'hide') parkFilm();
    else if (action === 'close') film.destroy();
    return true;
  });
  ipcMain.handle('film-select', (e) => {
    if (!fromApp(e)) throw new Error('forbidden');
    if (!filmAlive()) throw new Error('no film');
    pendingSource = { film: true, t: Date.now() };
  });
  ipcMain.handle('film-media', async (e, action, value) => {
    if (!fromApp(e)) throw new Error('forbidden');
    if (typeof action !== 'string' || !MEDIA_ACTIONS.has(action)) throw new Error('bad action');
    if (value !== undefined && (typeof value !== 'number' || !Number.isFinite(value))) throw new Error('bad value');
    const st = await filmMedia(action, value);
    if (action !== 'get') setTimeout(async () => { // vəziyyət dərhal yenilənsin (1 san gözləmədən)
      const s2 = await filmMedia('get');
      lastMediaJson = JSON.stringify(s2);
      if (win && !win.isDestroyed()) win.webContents.send('film-media', s2);
    }, 250);
    return st;
  });
  ipcMain.handle('film-adblock', (e, on) => {
    if (!fromApp(e)) throw new Error('forbidden');
    if (typeof on !== 'boolean') throw new Error('bad value');
    adblock.setEnabled(on);
    if (filmAlive()) film.webContents.reloadIgnoringCache(); // dəyişiklik dərhal görünsün (keşdəki reklam faylları da)
    return adblock.state();
  });
  ipcMain.handle('film-state', (e) => {
    if (!fromApp(e)) throw new Error('forbidden');
    return filmState();
  });
  ipcMain.on('film-input', (e, ev) => { if (fromApp(e)) forwardInput(ev); });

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
  win.on('closed', () => {
    win = null;
    if (filmAlive()) film.destroy(); // gizli Kino pəncərəsi tətbiqi açıq saxlamasın
  });
}

app.on('window-all-closed', () => app.quit());

// Watch Party — Electron main process
// Pəncərəni açır, ekran seçicisi üçün mənbələri verir və getDisplayMedia sorğusunu idarə edir.
'use strict';

const { app, BrowserWindow, session, desktopCapturer, ipcMain, shell, screen } = require('electron');
const path = require('path');
const { fileURLToPath } = require('url');
const adblock = require('./adblock');
const diag = require('./diag');
const updater = require('./updater');

const INDEX_PATH = path.join(__dirname, 'src', 'index.html');
const PICK_TTL_MS = 15000; // seçimdən sonra getDisplayMedia bu müddətdə çağırılmalıdır
const FILM_PARTITION = 'persist:film'; // Kino brauzeri: ayrıca sessiya (cookie-lər tətbiqdən ayrı saxlanılır)
// Kino pəncərəsinin səhifə ölçüsü (DIP). Həmişə 16:9 və ekrana sığan olmalıdır: yüksək miqyasda
// (məs. 3840×2400 @250% = 1536×960 DIP) Windows 1600 enli pəncərəni sıxır, 16:9 pozulur və
// saytın "tam ekran"ında kliklər sürüşürdü.
const FILM_TARGET = { 900: { width: 1600, height: 900 }, 1080: { width: 1920, height: 1080 } };
let filmQ = 900;
function filmFitSize() {
  const t = FILM_TARGET[filmQ];
  let wa = { width: t.width, height: t.height + 80 };
  try { wa = (win && !win.isDestroyed() ? screen.getDisplayMatching(win.getBounds()) : screen.getPrimaryDisplay()).workArea; } catch {}
  const maxW = Math.min(t.width, wa.width - 16, Math.floor(((wa.height - 48) * 16) / 9));
  const width = Math.max(640, Math.floor(maxW / 16) * 16);
  return { width, height: (width / 16) * 9 };
}
function fitFilm() {
  if (!filmAlive()) return;
  const { width, height } = filmFitSize();
  const [cw, ch] = film.getContentSize();
  if (cw !== width || ch !== height) film.setContentSize(width, height);
}

// Arxa fonda olanda heç nə yavaşlamasın (film, zəng, ekran tutma)
app.commandLine.appendSwitch('disable-renderer-backgrounding');
app.commandLine.appendSwitch('disable-background-timer-throttling');
app.commandLine.appendSwitch('disable-backgrounding-occluded-windows');
// SpareRendererForSitePerProcess: Chromium hər zaman bir ehtiyat (boş) renderer prosesi saxlayır — ~40 MB boşuna
app.commandLine.appendSwitch('disable-features', 'CalculateNativeWinOcclusion,SpareRendererForSitePerProcess');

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
  fitFilm();
  refreshViewport();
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
    ...filmFitSize(),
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
  // Səhifə yüklənərkən icra olunan skriptlər (reklam bloklayıcı, ölçü yoxlaması) 'did-stop-loading'-i gözləyir —
  // ağır saytda (YouTube) 10-dan çox ola bilər, bu sızma deyil
  wc.setMaxListeners(50);
  for (const ev of ['did-navigate', 'did-navigate-in-page', 'page-title-updated', 'did-start-loading', 'did-stop-loading']) {
    wc.on(ev, sendFilmState);
  }
  // Yeni səhifə — bloklanan sayğac sıfırdan. 'did-navigate' yox: o, main-ə gec çatır və səhifənin
  // ilk (artıq bloklanmış) sorğularından SONRA sayğacı sıfırlayırdı (sürətli maşında 🛡️ 0 göstərirdi).
  wc.on('did-start-navigation', (e) => { if (e.isMainFrame && !e.isSameDocument) adblock.resetCount(); });
  // İstifadəçi ayrıca pəncərəni kiçiltsə — kiçiltmə yerinə kənara çıxar (paylaşım donmasın)
  film.on('minimize', () => { if (!filmAlive()) return; film.restore(); parkFilm(); });
  film.on('show', sendFilmState);
  film.on('hide', sendFilmState);
  // Pəncərəni bağlamaq = Kino-nu bağlamaq (paylaşım da dayanır)
  film.on('closed', () => { film = null; stopMediaPoll(); sendFilmState(); });
  wc.on('did-navigate', () => { mediaFrame = null; });
  // Saytın "tam ekran"ı səhifənin ölçüsünü dəyişə bilər — kliklər üçün real ölçünü yenilə
  for (const ev of ['did-finish-load', 'enter-html-full-screen', 'leave-html-full-screen']) {
    wc.on(ev, () => { refreshViewport(); setTimeout(refreshViewport, 300); setTimeout(refreshViewport, 1000); });
  }
  film.on('resize', refreshViewport);
  // Diaqnostika: yalnız domen yazılır
  wc.on('did-navigate', (_e, url) => diag.log('K', 'səhifə:', diag.hostOf(url)));
  wc.on('did-fail-load', (_e, code, desc, url, isMain) => { if (isMain && code !== -3) diag.log('K', 'yüklənmədi:', code, desc, diag.hostOf(url)); });
  wc.on('render-process-gone', (_e, d) => diag.log('K', 'səhifə prosesi düşdü:', d?.reason, d?.exitCode));
  wc.on('unresponsive', () => diag.log('K', 'səhifə cavab vermir'));
  wc.on('responsive', () => diag.log('K', 'səhifə yenə cavab verir'));
  wc.on('enter-html-full-screen', () => diag.log('K', 'tam ekran', film.getContentSize()));
  wc.on('leave-html-full-screen', () => diag.log('K', 'tam ekrandan çıxdı'));
  filmVP = null;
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
  // Pleyerin öz xəta ekranı (YouTube: "Something went wrong" / "An error occurred")
  let err = false;
  try {
    const e = document.querySelector('.ytp-error, .html5-video-player.ytp-error-state, .vjs-error-display:not(.vjs-hidden), .jw-state-error');
    err = !!(e && e.getClientRects().length && getComputedStyle(e).display !== 'none' && getComputedStyle(e).visibility !== 'hidden');
  } catch {}
  const ad = !!document.querySelector('.html5-video-player.ad-showing');
  if (!v) return err ? { area: 1, err: true } : null;
  if (v.error && v.error.code !== 1) err = true; // 1 = istifadəçi dayandırıb, xəta deyil
  const act = ${JSON.stringify(action)}, val = ${Number(value) || 0};
  try {
    if (act === 'toggle') { if (v.paused) v.play().catch(() => {}); else v.pause(); }
    else if (act === 'play') v.play().catch(() => {});
    else if (act === 'pause') v.pause();
    else if (act === 'seek' && isFinite(v.duration)) v.currentTime = Math.min(Math.max(0, v.currentTime + val), v.duration - 0.5);
    else if (act === 'seekTo' && isFinite(v.duration)) v.currentTime = Math.min(Math.max(0, val), v.duration - 0.5);
  } catch {}
  return { area: best, t: v.currentTime, d: v.duration, paused: act === 'toggle' ? !v.paused : v.paused, ended: v.ended, rs: v.readyState, err, ad };
})()`;

let mediaFrame = null; // son tapılan pleyer çərçivəsi (hər saniyə bütün iframe-ləri gəzməmək üçün)
const num = (x) => (Number.isFinite(x) ? x : null);
function cleanMedia(r) {
  if (!r || typeof r !== 'object') return null;
  const t = num(r.t), d = num(r.d);
  if (t === null) return r.err === true ? { t: null, d: null, paused: true, ended: false, err: true } : null;
  return { t: Math.max(0, t), d: d !== null && d > 0 && d < 1e7 ? d : null, paused: !!r.paused, ended: !!r.ended, err: r.err === true, stalled: num(r.rs) !== null && r.rs < 3, ad: r.ad === true };
}
// İstifadəçi jesti yalnız oynatma üçün lazımdır; hər saniyəlik yoxlama ("get") jest kimi göndərilmir
const GESTURE = new Set(['toggle', 'play']);
async function runMedia(frame, action, value) {
  try { return await frame.executeJavaScript(mediaScript(action, value), GESTURE.has(action)); } catch { return null; }
}
async function filmMedia(action, value = 0, rescan = false) {
  if (!filmAlive() || !MEDIA_ACTIONS.has(action)) return { ok: false };
  const v = Math.max(-1e6, Math.min(1e6, Number(value) || 0));
  let frame = mediaFrame && !mediaFrame.isDestroyed?.() && mediaFrame.detached !== true ? mediaFrame : null;
  // Adi yoxlamada yalnız tapılmış çərçivə soruşulur; bütün çərçivələr (reklam iframe-ləri də) ara-sıra skan olunur
  if (frame && action === 'get' && !rescan) {
    const r = cleanMedia(await runMedia(frame, 'get', 0));
    if (r && r.d > 0) return { ok: true, ...r };
  }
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
// Pəncərəyə yalnız lazım olan sahələr gedir (daxili xəta/ilişmə işarələri yox)
function publicMedia(st) {
  if (!st || !st.ok || st.t === null || st.t === undefined) return { ok: false };
  return { ok: true, t: st.t, d: st.d, paused: st.paused, ended: st.ended };
}

// ---------------------------------------------------------------------------
// Avtomatik bərpa: YouTube bəzən bir müddət sonra "Something went wrong" deyib ilişir (reklam
// bloklayıcısı söndürülsə də). Tətbiqi yenidən açmaq düzəldir, çünki səhifə sıfırdan yüklənir —
// eyni şeyi avtomatik edirik: xəta ekranı və ya uzun ilişmə görüləndə səhifə yenilənir və video
// eyni saniyədən (eyni oynat/dayandır vəziyyətində) davam edir. Sonsuz dövr olmasın deyə limitlidir.
// ---------------------------------------------------------------------------
const HEAL_ERR_MS = 1200; // xəta ekranı bu qədər qalsa (bir yoxlama səhvi yox, həqiqətən ilişib)
const HEAL_STALL_MS = 30000; // oynayır, amma vaxt irəliləmir və bufer boşdur
const HEAL_MAX = 3; // 10 dəqiqədə ən çox
const heal = { url: '', t: 0, d: 0, playing: false, lastT: -1, movedAt: 0, errAt: 0, tries: [], resume: null, gaveUp: false };
function healNotify(info) {
  diag.log('K', 'bərpa:', info);
  if (win && !win.isDestroyed()) win.webContents.send('film-heal', info);
}
function healReset() { Object.assign(heal, { url: '', t: 0, d: 0, playing: false, lastT: -1, movedAt: Date.now(), errAt: 0, resume: null }); }
function healRecover(reason) {
  if (!filmAlive()) return;
  const wc = film.webContents;
  const now = Date.now();
  heal.tries = heal.tries.filter((x) => now - x < 10 * 60e3);
  if (heal.tries.length >= HEAL_MAX) {
    if (!heal.gaveUp) { heal.gaveUp = true; healNotify({ phase: 'fail', reason }); }
    return;
  }
  heal.gaveUp = false;
  heal.tries.push(now);
  const t = heal.url === wc.getURL() ? heal.t : 0;
  heal.resume = { t, play: heal.playing, d: heal.d, at: now, until: now + 45000 };
  heal.errAt = 0;
  heal.movedAt = now;
  mediaFrame = null;
  healNotify({ phase: 'reload', reason, t });
  wc.reload();
}
// "Yenilə" düyməsi: səhifəni yeniləyir, video oynayırdısa (və ya ilişmişdisə) eyni saniyədən davam edir.
// Avtomatik bərpanın limitinə daxil deyil (istifadəçinin öz istəyidir).
function smartReload() {
  if (!filmAlive()) return;
  const wc = film.webContents;
  const now = Date.now();
  if (heal.url && heal.url === wc.getURL() && heal.t > 1) {
    heal.resume = { t: heal.t, play: heal.playing, d: heal.d, at: now, until: now + 45000, manual: true };
    heal.errAt = 0;
    heal.movedAt = now;
    healNotify({ phase: 'reload', reason: 'manual', t: heal.t });
  }
  mediaFrame = null;
  wc.reload();
}
// YouTube: pleyer 1080p-dən yuxarı (1440p/4K) seçibsə, 1080p-yə endirilir — partnyora onsuz da ən çox 1080p
// gedir, 4K isə RAM/GPU yeyir və "Something went wrong" xətalarına səbəb ola bilir. Yalnız aşağı salır.
let ytLastCheck = 0;
let ytLastQ = '';
const YT_SCRIPT = `(() => {
  const p = document.getElementById('movie_player');
  if (!p || typeof p.getPlaybackQuality !== 'function') return null;
  const q = p.getPlaybackQuality();
  const lv = typeof p.getAvailableQualityLevels === 'function' ? p.getAvailableQualityLevels() : [];
  if (['highres', 'hd2880', 'hd2160', 'hd1440'].includes(q) && typeof p.setPlaybackQualityRange === 'function') {
    const want = ['hd1080', 'hd720'].find((x) => lv.includes(x));
    if (want) { p.setPlaybackQualityRange(want, want); return q + '>' + want; }
  }
  return q;
})()`;
async function ytQualityCap() {
  const now = Date.now();
  if (now - ytLastCheck < 5000 || !filmAlive()) return;
  ytLastCheck = now;
  let host = '';
  try { host = new URL(film.webContents.getURL()).hostname; } catch { return; }
  if (!/(^|\.)youtube\.com$/.test(host)) return;
  const r = await film.webContents.mainFrame.executeJavaScript(YT_SCRIPT).catch(() => null);
  if (typeof r === 'string' && r.length < 40 && r !== ytLastQ) { ytLastQ = r; diag.log('K', 'youtube keyfiyyət:', r); }
}

async function healTick(st) {
  const now = Date.now();
  if (heal.resume) {
    // Yeniləmədən sonra: video hazır olan kimi əvvəlki saniyəyə qayıt
    if (now > heal.resume.until) { heal.resume = null; return; }
    if (!st.ok || st.err || st.ad || st.t === null || !(st.d > 0)) return;
    // Yeniləmədən dərhal sonra əvvəlcə başqa video (reklam/önizləmə) hazır ola bilər — eyni uzunluqda olanı gözlə.
    // (Ölçüyə görə gözləmək olmaz: tam ekrandan çıxanda pleyer kiçilir və bərpa 10+ san gecikirdi.)
    if (heal.resume.d > 0 && Math.abs(st.d - heal.resume.d) > 3 && now - heal.resume.at < 8000) return;
    const { t, play, manual } = heal.resume;
    heal.resume = null;
    if (t > 1 && Math.abs(st.t - t) > 1.5) await filmMedia('seekTo', t);
    await filmMedia(play ? 'play' : 'pause');
    heal.movedAt = Date.now();
    heal.lastT = -1;
    healNotify({ phase: 'ok', t, reason: manual ? 'manual' : 'auto' });
    return;
  }
  if (!st.ok) { heal.errAt = 0; return; }
  if (st.err) {
    if (!heal.errAt) heal.errAt = now;
    else if (now - heal.errAt >= HEAL_ERR_MS) healRecover('error');
    return;
  }
  heal.errAt = 0;
  if (st.paused || st.ended || Math.abs(st.t - heal.lastT) > 0.05) heal.movedAt = now;
  heal.lastT = st.t;
  if (st.ad) return; // reklam gedirsə vaxtı yadda saxlamırıq
  if (!st.ended && st.t > 0.5) Object.assign(heal, { url: film.webContents.getURL(), t: st.t, d: st.d || 0, playing: !st.paused });
  ytQualityCap();
  if (!st.paused && !st.ended && st.stalled && now - heal.movedAt > HEAL_STALL_MS) healRecover('stall');
}

let mediaTimer = null;
let mediaTick = 0;
let lastMediaJson = '';
let mediaBusy = false;
function startMediaPoll() {
  if (mediaTimer) return;
  healReset();
  heal.tries = [];
  heal.gaveUp = false;
  mediaTimer = setInterval(async () => {
    if (!filmAlive()) { stopMediaPoll(); return; }
    if (mediaBusy) return; // əvvəlki yoxlama hələ bitməyib (ağır səhifə) — üst-üstə yığılmasın
    mediaBusy = true;
    try {
      mediaTick++;
      if (mediaTick % 5 === 0) refreshViewport();
      const st = await filmMedia('get', 0, mediaTick % 4 === 0);
      await healTick(st);
      const pub = publicMedia(st);
      const j = JSON.stringify(pub);
      if (j !== lastMediaJson && win && !win.isDestroyed()) { lastMediaJson = j; win.webContents.send('film-media', pub); }
    } catch {} finally { mediaBusy = false; }
  }, 1000);
}
function stopMediaPoll() {
  clearInterval(mediaTimer);
  mediaTimer = null;
  mediaFrame = null;
  mediaBusy = false;
  heal.resume = null;
  lastMediaJson = '';
  if (win && !win.isDestroyed()) win.webContents.send('film-media', { ok: false });
}

// Səhifənin real ölçüsü (DIP). Pəncərə ölçüsü ilə həmişə eyni deyil: tutulan tab "tam ekran"a keçəndə
// Chromium səhifəni tutma nisbətinə görə yenidən ölçür. Təcrid olunmuş dünyada oxunur (sayt saxtalaşdıra bilmir).
let filmVP = null;
async function refreshViewport() {
  if (!filmAlive()) return;
  try {
    const wc = film.webContents;
    const r = await wc.executeJavaScriptInIsolatedWorld(1013, [{ code: '[innerWidth, innerHeight]' }]);
    const z = wc.getZoomFactor() || 1;
    const w = Number(r?.[0]) * z, h = Number(r?.[1]) * z;
    filmVP = w >= 100 && h >= 100 && w <= 10000 && h <= 10000 ? { w, h } : null;
  } catch { filmVP = null; }
}

// Səhnədəki kliklər/yazılar gizli Kino pəncərəsinə ötürülür
function forwardInput(ev) {
  if (!filmAlive() || !ev || typeof ev !== 'object') return;
  const wc = film.webContents;
  const [w, h] = filmVP ? [filmVP.w, filmVP.h] : film.getContentSize();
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
  diag.hookConsole();
  // Rədd edilmiş promise-lər (məs. reklam bloklayıcının saytda xəta verən skriptləri) — Node-un iki sətirlik
  // xəbərdarlığı əvəzinə qısa, təkrarlanmayan jurnal sətri
  const seenRejections = new Map();
  process.on('unhandledRejection', (r) => {
    const msg = String(r?.message || r).slice(0, 160);
    const n = (seenRejections.get(msg) || 0) + 1;
    seenRejections.set(msg, n);
    if (n === 1 || n === 10 || n % 100 === 0) diag.log('M', `rədd edilmiş promise (${n}x):`, msg);
  });
  diag.log('M', `Watch Party ${app.getVersion()} · Electron ${process.versions.electron} · Chrome ${process.versions.chrome} · ${process.platform} ${process.getSystemVersion?.() || ''} ${process.arch}`);
  try { const d = screen.getPrimaryDisplay(); diag.log('M', 'ekran:', `${d.size.width}x${d.size.height} DIP @${d.scaleFactor}x`, 'iş sahəsi', `${d.workArea.width}x${d.workArea.height}`); } catch {}
  app.on('render-process-gone', (_e, wc, d) => { if (!isFilm(wc)) diag.log('M', 'pəncərə prosesi düşdü:', d?.reason, d?.exitCode); });
  app.on('child-process-gone', (_e, d) => diag.log('M', 'proses düşdü:', d?.type, d?.reason, d?.exitCode));
  setupFilmSession();
  // Ekran miqyası/monitor dəyişəndə Kino yenə 16:9 və ekrana sığan qalsın
  screen.on('display-metrics-changed', () => { if (filmAlive() && (filmParked || !film.isVisible())) fitFilm(); });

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
  ipcMain.handle('film-open', async (e, url, hd) => {
    if (!fromApp(e)) throw new Error('forbidden');
    if (typeof url !== 'string' || url.length > 4096 || !isWebUrl(url)) throw new Error('bad url');
    if (typeof hd === 'boolean') { filmQ = hd ? 1080 : 900; if (!filmAlive() || !film.isVisible() || filmParked) fitFilm(); }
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
    else if (action === 'reload') smartReload();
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
    const st = publicMedia(await filmMedia(action, value));
    if (action !== 'get') {
      heal.movedAt = Date.now(); // istifadəçi idarə edir — ilişmə sayğacı sıfırdan
      setTimeout(async () => { // vəziyyət dərhal yenilənsin (1 san gözləmədən)
        const s2 = publicMedia(await filmMedia('get'));
        lastMediaJson = JSON.stringify(s2);
        if (win && !win.isDestroyed()) win.webContents.send('film-media', s2);
      }, 250);
    }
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

  // ---- Diaqnostika ----
  let diagBudget = { t: 0, n: 0 };
  ipcMain.on('diag-log', (e, text) => {
    if (!fromApp(e) || typeof text !== 'string') return;
    const now = Date.now();
    if (now - diagBudget.t > 1000) diagBudget = { t: now, n: 0 };
    if (++diagBudget.n > 30) return; // pəncərə jurnalı doldurmasın
    diag.log('R', text.slice(0, 400));
  });
  ipcMain.handle('diag-get', (e) => {
    if (!fromApp(e)) throw new Error('forbidden');
    let disp = '';
    try { const d = screen.getDisplayMatching(win.getBounds()); disp = `${d.size.width}x${d.size.height} DIP @${d.scaleFactor}x`; } catch {}
    const ab = adblock.state();
    return {
      version: app.getVersion(),
      electron: process.versions.electron,
      chrome: process.versions.chrome,
      os: `${process.platform} ${process.getSystemVersion?.() || ''} ${process.arch}`,
      display: disp,
      film: filmAlive() ? { size: film.getContentSize(), viewport: filmVP, q: filmQ, host: diag.hostOf(film.webContents.getURL()), parked: filmParked } : null,
      adblock: `${ab.enabled ? 'açıq' : 'bağlı'}${ab.ready ? '' : ' (filtrlər yüklənməyib)'}`,
      update: updater.state(),
      lines: diag.lines(),
    };
  });

  // ---- Avtomatik yeniləmə ----
  updater.init((st) => { if (win && !win.isDestroyed()) win.webContents.send('update-state', { ...st, current: app.getVersion() }); });
  ipcMain.handle('update-state', (e) => { if (!fromApp(e)) throw new Error('forbidden'); return { ...updater.state(), current: app.getVersion() }; });
  ipcMain.handle('update-check', (e) => { if (!fromApp(e)) throw new Error('forbidden'); return updater.check(); });
  ipcMain.handle('update-install', (e) => { if (!fromApp(e)) throw new Error('forbidden'); return updater.install(); });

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

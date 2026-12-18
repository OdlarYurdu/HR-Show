// Kino brauzeri üçün reklam bloklayıcı.
// uBlock Origin + EasyList/EasyPrivacy filtrləri, Ghostery adblocker mühərriki ilə (MPL-2.0).
// Yalnız Kino sessiyasına qoşulur; tətbiqin öz pəncərəsinə toxunmur.
'use strict';

const { app, net } = require('electron');
const fs = require('fs/promises');
const path = require('path');
const { ElectronBlocker, adsAndTrackingLists } = require('@ghostery/adblocker-electron');
const diag = require('./diag');

// uBO siyahılarında "!#if env_firefox ... !#else ... !#endif" blokları var. Bunlar emal olunmasa,
// HƏR İKİ budaq (Firefox/Safari üçün olanlar da) Chromium-da işə düşür və saytları gözlənilmədən
// poza bilir. Ona görə mühit Chromium kimi elan olunur (uBO-nun Chromium-dakı davranışı kimi).
const ENV = new Map([ // Ghostery-nin Env sinfi sadəcə Map-dır
  ['env_chromium', true], ['env_firefox', false], ['env_safari', false], ['env_edge', false],
  ['env_mobile', false], ['env_mv3', false], ['ext_ublock', true], ['ext_devbuild', false],
  ['cap_html_filtering', false], ['cap_user_stylesheet', true], ['cap_ipaddress', false],
  ['adguard', false], ['adguard_ext_chromium', false],
]);

const MAX_AGE_MS = 24 * 3600 * 1000; // siyahılar gündə bir dəfə yenilənir
const FETCH_TIMEOUT_MS = 20000;

let filmSession = null;
let blocker = null; // aktiv mühərrik
let enabled = true;
let blockedCount = 0;
let onChange = () => {};
let readyResolve;
const ready = new Promise((r) => { readyResolve = r; });

const cacheFile = () => path.join(app.getPath('userData'), 'adblock-engine-v2.bin'); // v2: preprosessorlarla
const prefsFile = () => path.join(app.getPath('userData'), 'adblock.json');

// Electron-un şəbəkəsi ilə (sistem proksisi də işləyir); 200 olmayan cavab xəta sayılır
async function fetchText(url) {
  const res = await net.fetch(url, { signal: AbortSignal.timeout(FETCH_TIMEOUT_MS) });
  if (!res.ok) throw new Error(`HTTP ${res.status} ${url}`);
  const text = await res.text();
  return { text: () => text };
}

// Bloklanan sorğuları saymaq üçün onBeforeRequest-i bükürük
function wrap(engine) {
  const orig = engine.onBeforeRequest;
  engine.onBeforeRequest = (details, cb) => orig(details, (result) => {
    if (result && (result.cancel || result.redirectURL)) { blockedCount += 1; onChange(); }
    cb(result);
  });
  return engine;
}

// Electron webRequest bir dinləyici saxlayır — eyni anda yalnız bir mühərrik qoşulu ola bilər
function apply() {
  if (!blocker || !filmSession) return;
  const on = blocker.isBlockingEnabled(filmSession);
  if (enabled && !on) blocker.enableBlockingInSession(filmSession);
  else if (!enabled && on) blocker.disableBlockingInSession(filmSession);
}

function activate(engine) {
  if (blocker && filmSession && blocker.isBlockingEnabled(filmSession)) blocker.disableBlockingInSession(filmSession);
  blocker = wrap(engine);
  apply();
  diag.log('M', 'adblock: mühərrik hazırdır', enabled ? '(açıq)' : '(bağlı)');
  readyResolve();
  onChange();
}

async function loadCached() {
  try {
    const [buf, st] = await Promise.all([fs.readFile(cacheFile()), fs.stat(cacheFile())]);
    const engine = ElectronBlocker.deserialize(new Uint8Array(buf));
    engine.updateEnv(ENV);
    return { engine, fresh: Date.now() - st.mtimeMs < MAX_AGE_MS };
  } catch {
    return null; // yoxdur, köhnə versiyadır və ya pozulub — yenidən yüklənəcək
  }
}

async function refresh() {
  const engine = await ElectronBlocker.fromLists(fetchText, adsAndTrackingLists, { loadCosmeticFilters: true, loadNetworkFilters: true, loadPreprocessors: true });
  engine.updateEnv(ENV);
  const tmp = `${cacheFile()}.tmp`;
  await fs.writeFile(tmp, engine.serialize());
  await fs.rename(tmp, cacheFile());
  return engine;
}

async function init(session, changed) {
  filmSession = session;
  if (changed) onChange = changed;
  try { enabled = JSON.parse(await fs.readFile(prefsFile(), 'utf8')).enabled !== false; } catch {}
  const cached = await loadCached();
  if (cached) activate(cached.engine);
  if (!cached || !cached.fresh) {
    try {
      activate(await refresh());
    } catch (e) {
      console.warn('adblock: filtr siyahıları yüklənmədi', e?.message || e);
      if (!cached) readyResolve(); // offline: bloklayıcısız davam
    }
  }
}

function setEnabled(on) {
  enabled = !!on;
  diag.log('M', 'adblock:', enabled ? 'açıldı' : 'söndürüldü');
  apply();
  fs.writeFile(prefsFile(), JSON.stringify({ enabled })).catch(() => {});
  onChange();
}

// Hər yeni səhifədə sayğac sıfırlanır (uBO nişanı kimi)
function resetCount() { blockedCount = 0; onChange(); }

const state = () => ({ enabled, ready: !!blocker, blocked: blockedCount });

// İlk açılışda siyahılar hələ yüklənirsə, Kino bir az gözləsin ki, ilk səhifə də bloklansın
const whenReady = (ms) => Promise.race([ready, new Promise((r) => setTimeout(r, ms))]);

module.exports = { init, setEnabled, resetCount, state, whenReady };

// Avtomatik yeniləmə (GitHub Releases, electron-updater).
// Açılışda və hər 4 saatdan bir yeni versiyanı yoxlayır, arxa fonda yükləyir. Hazır olanda pəncərədə
// "Yenidən başlat" təklifi çıxır — film zamanı özbaşına yenidən başlatmır. Tətbiq adi qaydada
// bağlananda da yeniləmə quraşdırılır. Faylın bütövlüyü latest.yml-dəki sha512 ilə yoxlanılır.
'use strict';

const { app } = require('electron');
const diag = require('./diag');

const CHECK_EVERY_MS = 4 * 3600 * 1000;
let updater = null;
let notify = () => {};
let state = { phase: 'idle' }; // idle | checking | downloading | ready | none | error | off

function set(next) {
  state = { ...next };
  notify(state);
}

function init(onState) {
  notify = onState;
  // Yalnız quraşdırılmış Windows versiyasında (mənbədən işə salanda və Linux-da yox)
  if (!app.isPackaged || process.platform !== 'win32') { set({ phase: 'off' }); return; }
  try {
    ({ autoUpdater: updater } = require('electron-updater'));
  } catch (e) {
    diag.log('M', 'updater: yüklənmədi', e);
    set({ phase: 'off' });
    return;
  }
  updater.autoDownload = true;
  updater.autoInstallOnAppQuit = true;
  updater.allowPrerelease = false;
  updater.logger = {
    info: (m) => diag.log('M', 'updater:', m),
    warn: (m) => diag.log('M', 'updater [warn]:', m),
    error: (m) => diag.log('M', 'updater [error]:', m),
    debug: () => {},
  };
  updater.on('checking-for-update', () => set({ phase: 'checking' }));
  updater.on('update-available', (i) => set({ phase: 'downloading', version: i?.version, percent: 0 }));
  updater.on('update-not-available', () => set({ phase: 'none' }));
  updater.on('download-progress', (p) => set({ phase: 'downloading', version: state.version, percent: Math.round(p?.percent || 0) }));
  updater.on('update-downloaded', (i) => set({ phase: 'ready', version: i?.version }));
  updater.on('error', (e) => set({ phase: 'error', message: String(e?.message || e).slice(0, 200) }));
  setTimeout(check, 8000); // açılışı yavaşlatmasın
  setInterval(check, CHECK_EVERY_MS);
}

function check() {
  if (!updater || state.phase === 'ready' || state.phase === 'downloading') return false;
  updater.checkForUpdates().catch((e) => diag.log('M', 'updater: yoxlama alınmadı', e));
  return true;
}

// İstifadəçi "Yenidən başlat" basdı
function install() {
  if (!updater || state.phase !== 'ready') return false;
  diag.log('M', 'updater: quraşdırılır', state.version);
  setImmediate(() => updater.quitAndInstall(true, true)); // səssiz quraşdır, sonra tətbiqi yenidən aç
  return true;
}

module.exports = { init, check, install, state: () => ({ ...state }) };

// Synpeer — Pəncərə ↔ main IPC. Bütün kanallar buradadır: hər biri əvvəlcə göndərənin öz səhifəmiz
// olduğunu (assertApp), sonra arqumentlərin növünü və həddini yoxlayır.
'use strict';
const { app, ipcMain, screen } = require('electron');
const adblock = require('./adblock');
const capture = require('./capture');
const diag = require('./diag');
const film = require('./film');
const media = require('./media');
const updater = require('./updater');
const { S, toWin } = require('./state');
const { assertApp, fromApp, isWebUrl } = require('./security');

const FILM_NAV = new Set(['back', 'forward', 'reload', 'stop', 'show', 'hide', 'close']);
const DIAG_PER_SEC = 30; // pəncərə jurnalı doldurmasın
const FILM_INPUT_PER_SEC = 600; // siçan hərəkəti ekran tezliyi qədərdir (60–240/san); bundan çoxu sui-istifadədir

// Saniyəlik sayğac: limiti keçən mesajlar sakitcə atılır
function rateLimit(max) {
  let t = 0, n = 0;
  return () => {
    const now = Date.now();
    if (now - t > 1000) { t = now; n = 0; }
    return ++n <= max;
  };
}

function registerIpc() {
  // ---- Ekran seçicisi ----
  ipcMain.handle('get-sources', (e) => { assertApp(e); return capture.getSources(); });
  ipcMain.handle('select-source', (e, id, audio) => { assertApp(e); capture.selectSource(id, audio); });

  // ---- Kino brauzeri ----
  ipcMain.handle('film-open', async (e, url, hd) => {
    assertApp(e);
    if (typeof url !== 'string' || url.length > 4096 || !isWebUrl(url)) throw new Error('bad url');
    await film.open(url, hd);
    return true;
  });
  ipcMain.handle('film-nav', (e, action) => {
    assertApp(e);
    if (typeof action !== 'string' || !FILM_NAV.has(action)) return false;
    return film.nav(action);
  });
  ipcMain.handle('film-select', (e) => { assertApp(e); capture.selectFilm(); });
  ipcMain.handle('film-media', (e, action, value) => {
    assertApp(e);
    if (typeof action !== 'string' || !media.MEDIA_ACTIONS.has(action)) throw new Error('bad action');
    if (value !== undefined && (typeof value !== 'number' || !Number.isFinite(value))) throw new Error('bad value');
    return media.control(action, value);
  });
  ipcMain.handle('film-adblock', (e, on) => {
    assertApp(e);
    if (typeof on !== 'boolean') throw new Error('bad value');
    return film.setAdblock(on);
  });
  ipcMain.handle('film-state', (e) => { assertApp(e); return film.filmState(); });
  const inputBudget = rateLimit(FILM_INPUT_PER_SEC);
  ipcMain.on('film-input', (e, ev) => { if (fromApp(e) && inputBudget()) film.forwardInput(ev); });

  // ---- Diaqnostika ----
  const diagBudget = rateLimit(DIAG_PER_SEC);
  ipcMain.on('diag-log', (e, text) => {
    if (!fromApp(e) || typeof text !== 'string' || !diagBudget()) return;
    diag.log('R', text.slice(0, 400));
  });
  ipcMain.handle('diag-get', (e) => {
    assertApp(e);
    let disp = '';
    try { const d = screen.getDisplayMatching(S.win.getBounds()); disp = `${d.size.width}x${d.size.height} DIP @${d.scaleFactor}x`; } catch {}
    const ab = adblock.state();
    return {
      version: app.getVersion(),
      electron: process.versions.electron,
      chrome: process.versions.chrome,
      os: `${process.platform} ${process.getSystemVersion?.() || ''} ${process.arch}`,
      display: disp,
      film: film.diagInfo(),
      adblock: `${ab.enabled ? 'açıq' : 'bağlı'}${ab.ready ? '' : ' (filtrlər yüklənməyib)'}`,
      update: updater.state(),
      lines: diag.lines(),
    };
  });

  // ---- Avtomatik yeniləmə ----
  updater.init((st) => toWin('update-state', { ...st, current: app.getVersion() }));
  ipcMain.handle('update-state', (e) => { assertApp(e); return { ...updater.state(), current: app.getVersion() }; });
  ipcMain.handle('update-check', (e) => { assertApp(e); return updater.check(); });
  ipcMain.handle('update-install', (e) => { assertApp(e); return updater.install(); });
}

module.exports = { registerIpc, rateLimit, FILM_NAV };

// Synpeer — Kino pleyeri: saytdakı əsas videonu idarə etmək, YouTube xətasından avtomatik bərpa, keyfiyyət həddi
'use strict';
const diag = require('./diag');
const { S, filmAlive, toWin } = require('./state');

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
  let err = false, why = '';
  try {
    const e = document.querySelector('.ytp-error, .html5-video-player.ytp-error-state, .vjs-error-display:not(.vjs-hidden), .jw-state-error');
    err = !!(e && e.getClientRects().length && getComputedStyle(e).display !== 'none' && getComputedStyle(e).visibility !== 'hidden');
    if (err) why = ((e.querySelector('.ytp-error-content-wrap-reason') || e).innerText || '').split('\\n')[0].trim().slice(0, 80);
  } catch {}
  const ad = !!document.querySelector('.html5-video-player.ad-showing');
  if (!v) return err ? { area: 1, err: true, why } : null;
  if (v.error && v.error.code !== 1) { err = true; why = why || 'video.error ' + v.error.code; } // 1 = istifadəçi dayandırıb, xəta deyil
  const act = ${JSON.stringify(action)}, val = ${Number(value) || 0};
  try {
    if (act === 'toggle') { if (v.paused) v.play().catch(() => {}); else v.pause(); }
    else if (act === 'play') v.play().catch(() => {});
    else if (act === 'pause') v.pause();
    else if (act === 'seek' && isFinite(v.duration)) v.currentTime = Math.min(Math.max(0, v.currentTime + val), v.duration - 0.5);
    else if (act === 'seekTo' && isFinite(v.duration)) v.currentTime = Math.min(Math.max(0, val), v.duration - 0.5);
  } catch {}
  return { area: best, t: v.currentTime, d: v.duration, paused: act === 'toggle' ? !v.paused : v.paused, ended: v.ended, rs: v.readyState, err, ad, why };
})()`;

let mediaFrame = null; // son tapılan pleyer çərçivəsi (hər saniyə bütün iframe-ləri gəzməmək üçün)
const num = (x) => (Number.isFinite(x) ? x : null);
function cleanMedia(r) {
  if (!r || typeof r !== 'object') return null;
  const t = num(r.t), d = num(r.d);
  const why = typeof r.why === 'string' ? r.why.replace(/https?:\/\/\S+/g, '').slice(0, 80) : ''; // yalnız jurnal üçün
  if (t === null) return r.err === true ? { t: null, d: null, paused: true, ended: false, err: true, why } : null;
  return { t: Math.max(0, t), d: d !== null && d > 0 && d < 1e7 ? d : null, paused: !!r.paused, ended: !!r.ended, err: r.err === true, stalled: num(r.rs) !== null && r.rs < 3, ad: r.ad === true, why };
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
    const frames = S.film.webContents.mainFrame.framesInSubtree;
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
const HEAL_STALL_MS = 15000; // oynayır, amma vaxt irəliləmir və bufer boşdur
// Bərpadan sonrakı 1 dəqiqədə video yenə donarsa (YouTube-da eyni yerdə ilişmə) — çox gözləmədən yenidən
const HEAL_AFTER_MS = 60000;
const HEAL_AFTER_STALL_MS = 6000;
const HEAL_MAX = 5; // 10 dəqiqədə ən çox (bərpa artıq ~3 san çəkir)
const heal = { url: '', t: 0, d: 0, playing: false, lastT: -1, movedAt: 0, errAt: 0, tries: [], resume: null, gaveUp: false, watchUntil: 0 };
function healNotify(info) {
  diag.log('K', 'bərpa:', info);
  toWin('film-heal', info);
}
function healReset() { Object.assign(heal, { url: '', t: 0, d: 0, playing: false, lastT: -1, movedAt: Date.now(), errAt: 0, resume: null, watchUntil: 0 }); }
function healRecover(reason, why = '') {
  if (!filmAlive()) return;
  const wc = S.film.webContents;
  const now = Date.now();
  heal.tries = heal.tries.filter((x) => now - x < 10 * 60e3);
  if (heal.tries.length >= HEAL_MAX) {
    if (!heal.gaveUp) { heal.gaveUp = true; healNotify({ phase: 'fail', reason }); }
    return;
  }
  heal.gaveUp = false;
  heal.tries.push(now);
  const t = heal.url === wc.getURL() ? heal.t : 0;
  // navAt: yeni səhifə açılan an (onNavigated) — ondan əvvəlki yoxlamalar köhnə səhifəyə aiddir
  heal.resume = { t, play: heal.playing, d: heal.d, at: now, until: now + 45000, navAt: 0 };
  heal.errAt = 0;
  heal.movedAt = now;
  mediaFrame = null;
  if (why) diag.log('K', 'pleyer xətası:', why);
  healNotify({ phase: 'reload', reason, t });
  wc.reload();
}
// "Yenilə" düyməsi: səhifəni yeniləyir, video oynayırdısa (və ya ilişmişdisə) eyni saniyədən davam edir.
// Avtomatik bərpanın limitinə daxil deyil (istifadəçinin öz istəyidir).
function smartReload() {
  if (!filmAlive()) return;
  const wc = S.film.webContents;
  const now = Date.now();
  if (heal.url && heal.url === wc.getURL() && heal.t > 1) {
    heal.resume = { t: heal.t, play: heal.playing, d: heal.d, at: now, until: now + 45000, navAt: 0, manual: true };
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
  try { host = new URL(S.film.webContents.getURL()).hostname; } catch { return; }
  if (!/(^|\.)youtube\.com$/.test(host)) return;
  const r = await S.film.webContents.mainFrame.executeJavaScript(YT_SCRIPT).catch(() => null);
  if (typeof r === 'string' && r.length < 40 && r !== ytLastQ) { ytLastQ = r; diag.log('K', 'youtube keyfiyyət:', r); }
}

async function healTick(st, askedAt = Date.now()) {
  const now = Date.now();
  if (heal.resume) {
    // Yeniləmədən sonra: video hazır olan kimi əvvəlki saniyəyə qayıt
    if (now > heal.resume.until) { heal.resume = null; return; }
    // Yeni səhifə hələ açılmayıb (və ya bu cavab köhnə səhifədən gəlib) — gözlə. Əvvəllər bərpa köhnə
    // səhifəyə tətbiq olunurdu və yenilənmiş video əvvəldən başlayırdı.
    if (!heal.resume.navAt || askedAt < heal.resume.navAt) return;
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
    heal.watchUntil = Date.now() + HEAL_AFTER_MS;
    healNotify({ phase: 'ok', t, reason: manual ? 'manual' : 'auto' });
    return;
  }
  if (!st.ok) { heal.errAt = 0; return; }
  if (st.err) {
    if (!heal.errAt) heal.errAt = now;
    else if (now - heal.errAt >= HEAL_ERR_MS) healRecover('error', st.why);
    return;
  }
  heal.errAt = 0;
  if (st.paused || st.ended || Math.abs(st.t - heal.lastT) > 0.05) heal.movedAt = now;
  heal.lastT = st.t;
  if (st.ad) return; // reklam gedirsə vaxtı yadda saxlamırıq
  if (!st.ended && st.t > 0.5) Object.assign(heal, { url: S.film.webContents.getURL(), t: st.t, d: st.d || 0, playing: !st.paused });
  ytQualityCap();
  if (st.paused || st.ended) return;
  const frozen = now - heal.movedAt;
  if (now < heal.watchUntil && frozen > HEAL_AFTER_STALL_MS) healRecover('stall', `bərpadan sonra ${Math.round(frozen / 1000)} san irəliləmir`);
  else if (st.stalled && frozen > HEAL_STALL_MS) healRecover('stall', `${Math.round(frozen / 1000)} san bufer boşdur`);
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
      const askedAt = Date.now();
      const st = await filmMedia('get', 0, mediaTick % 4 === 0);
      await healTick(st, askedAt);
      const pub = publicMedia(st);
      const j = JSON.stringify(pub);
      if (j !== lastMediaJson) { lastMediaJson = j; toWin('film-media', pub); }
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
  toWin('film-media', { ok: false });
}

// Pəncərədən gələn idarəetmə (oynat/dayandır/irəli-geri). Nəticə dərhal pəncərəyə də göndərilir.
async function control(action, value) {
  const st = publicMedia(await filmMedia(action, value));
  if (action !== 'get') {
    heal.movedAt = Date.now(); // istifadəçi idarə edir — ilişmə sayğacı sıfırdan
    setTimeout(async () => { // vəziyyət dərhal yenilənsin (1 san gözləmədən)
      const s2 = publicMedia(await filmMedia('get'));
      lastMediaJson = JSON.stringify(s2);
      toWin('film-media', s2);
    }, 250);
  }
  return st;
}
const resetFrame = () => { mediaFrame = null; };
// Kino-da yeni sənəd açıldı (əsas çərçivə) — gözləyən bərpa artıq yeni səhifəyə tətbiq oluna bilər
function onNavigated() {
  mediaFrame = null;
  if (heal.resume && !heal.resume.navAt) heal.resume.navAt = Date.now();
}

module.exports = { MEDIA_ACTIONS, control, smartReload, startMediaPoll, stopMediaPoll, resetFrame, onNavigated, filmMedia, publicMedia, cleanMedia, _heal: heal, _healTick: healTick };

// Watch Party — renderer (Electron və brauzerdə eyni kod işləyir)
//
// Otaq modeli (PeerJS):
//   otaq kodu "ab3k-9xmp-q7rt" → host ID "wparty-v1-ab3k-9xmp-q7rt"
//   İlk gələn bu ID-ni qeydiyyatdan keçirir (host). İkinci gələn "unavailable-id" alır və
//   təsadüfi ID ilə qonaq kimi hosta qoşulur. Host çıxarsa, qonaq özü host olur.
//
// Təhlükəsizlik:
//   Qonaq "hello" göndərir → host təsdiqləyir (və ya əvvəlki sessiyadan qalan token avtomatik
//   tanınır) → "welcome" + token. Təsdiqə qədər heç bir media zəngi qəbul edilmir.
//
// Bağlantılar:
//   DataConnection     → hello/welcome, çat, reaksiya, kamera/mikrofon vəziyyəti, ekran siqnalları, ping
//   MediaCall "cam"    → kamera + mikrofon (iki tərəfli, həmişə qonaq başladır)
//   MediaCall "screen" → ekran + sistem səsi (bir tərəfli, paylaşandan izləyənə)
'use strict';

const ID_PREFIX = 'wparty-v1-';
const ROOM_RE = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
const MIN_ROOM_CHARS = 8;
const REACTIONS = ['😂', '❤️', '😮', '😢', '👏', '🔥', '🍿', '😱'];
const MAX_CHAT_ITEMS = 300;
const PEER_OPEN_TIMEOUT = 10000; // signaling serverə bu müddətdə qoşula bilməsə — yenidən
const isDesktop = typeof window.desktop === 'object' && window.desktop !== null;
const canShare = !!navigator.mediaDevices?.getDisplayMedia;
const hasFilm = isDesktop && typeof window.desktop.film === 'object';

const $ = (s) => document.getElementById(s);
const el = new Proxy({}, { get: (cache, id) => cache[id] || (cache[id] = $(id)) });

const S = {
  peer: null, role: null, conn: null, connStartedAt: 0,
  camCall: null, screenOut: null, screenIn: null,
  localStream: new MediaStream(), micOn: true, camOn: true, hasMicDevice: false,
  screenStream: null, shareStartedAt: 0,
  remoteCam: null, remoteScreen: null, remoteVideoOn: false, remoteMicOn: true,
  name: '', room: '', peerName: 'Partner',
  admitted: false, helloSeen: false, pendingAdmit: false, denied: false,
  retryTimer: null, reconnectTimer: null, connectTimer: null, hbTimer: null,
  lastSeen: 0, retryN: 0, fullTries: 0, failMsgs: 0,
  leaving: false, unread: 0, inRoom: false, retryAt: 0, statusBase: '',
  pinCam: false, peerPinned: false, // kamera ↔ film yer dəyişməsi (mən / partnyor)
  filmShare: false, filmKeys: false, film: { open: false }, // Kino brauzeri
};

// =====================================================================
// Kiçik köməkçilər
// =====================================================================
const SYNTH = new WeakSet(); // süni (səssiz/qara) track-lər
let AC = null;
function audioCtx() {
  if (!AC) AC = new (window.AudioContext || window.webkitAudioContext)();
  if (AC.state === 'suspended') AC.resume().catch(() => {});
  return AC;
}
const store = {
  get: (k, d = null) => { try { const v = localStorage.getItem(k); return v === null ? d : v; } catch { return d; } },
  set: (k, v) => { try { localStorage.setItem(k, v); } catch {} },
};
function setIcon(btn, name) {
  btn.querySelector('use')?.setAttribute('href', `#i-${name}`);
}
function randomHex(bytes) {
  return Array.from(crypto.getRandomValues(new Uint8Array(bytes)), (b) => b.toString(16).padStart(2, '0')).join('');
}
function randomCode() {
  const alphabet = 'abcdefghjkmnpqrstuvwxyz23456789'; // qarışıq simvollar yoxdur (0/o, 1/l/i)
  const out = [];
  while (out.length < 12) {
    for (const b of crypto.getRandomValues(new Uint8Array(16))) {
      if (b < 248 && out.length < 12) out.push(alphabet[b % 31]); // modul meyli olmasın
    }
  }
  return `${out.slice(0, 4).join('')}-${out.slice(4, 8).join('')}-${out.slice(8).join('')}`;
}
function normRoom(v) {
  return v.trim().toLowerCase().replace(/[\s_]+/g, '-').replace(/[^a-z0-9-]/g, '')
    .replace(/-+/g, '-').replace(/^-|-$/g, '');
}
const cleanName = (n) => String(n ?? '').replace(/\s+/g, ' ').trim().slice(0, 32) || 'Partner';
const initial = (n) => (n || '?').trim().charAt(0).toUpperCase() || '?';
const tokenKey = () => `wp-token:${S.room}`;
const getToken = () => { const t = store.get(tokenKey()); return /^[a-f0-9]{32}$/.test(t || '') ? t : null; };
const setToken = (t) => store.set(tokenKey(), t);

// =====================================================================
// Görünüş: mövzu, avatar, son otaqlar, Kino əlfəcinləri (hamısı yalnız bu kompüterdə saxlanır)
// =====================================================================
const readJson = (k, d) => { try { const v = JSON.parse(store.get(k) || 'null'); return v ?? d; } catch { return d; } };
const writeJson = (k, v) => store.set(k, JSON.stringify(v));

// ---------- Mövzu ----------
const THEMES = [
  { id: 'cinema', name: 'Kino', sw: '#d9363e', bg: 'linear-gradient(135deg, #1a0d10, #0b0b10)' },
  { id: 'night', name: 'Gecə', sw: '#3b82f6', bg: 'linear-gradient(135deg, #0d1730, #0a0e18)' },
  { id: 'amoled', name: 'AMOLED', sw: '#e11d48', bg: '#000' },
  { id: 'violet', name: 'Bənövşə', sw: '#8b5cf6', bg: 'linear-gradient(135deg, #24133f, #0e0a18)' },
];
function applyTheme(id) {
  const t = THEMES.find((x) => x.id === id) || THEMES[0];
  document.documentElement.dataset.theme = t.id;
  store.set('wp-theme', t.id);
  for (const b of el.themeList.children) b.setAttribute('aria-pressed', String(b.dataset.theme === t.id));
}
el.themeList.replaceChildren(...THEMES.map((t) => {
  const b = document.createElement('button');
  b.type = 'button';
  b.dataset.theme = t.id;
  b.style.setProperty('--sw', t.sw);
  b.style.setProperty('--sw-bg', t.bg);
  b.append(document.createElement('i'), document.createTextNode(t.name));
  b.onclick = () => applyTheme(t.id);
  return b;
}));
applyTheme(store.get('wp-theme'));

// ---------- Avatar (emoji + rəng) ----------
const AV_EMOJIS = ['', '🦊', '🐼', '🐱', '🐶', '🦁', '🐸', '🐧', '🦄', '🐻', '🐨', '🐯', '🐙', '🦋',
  '🌸', '🍿', '🎬', '🌙', '⭐', '🔥', '👾', '🤖', '😎', '🥰', '👻', '🍕', '🎧', '🚀'];
const AV_COLORS = [['#3a2a52', '#5b2335'], ['#9a3412', '#d97706'], ['#065f46', '#0d9488'], ['#1e40af', '#7c3aed'],
  ['#9d174d', '#e11d48'], ['#334155', '#111827'], ['#854d0e', '#ca8a04'], ['#075985', '#06b6d4']];
const avBg = (c) => `linear-gradient(135deg, ${AV_COLORS[c][0]}, ${AV_COLORS[c][1]})`;
function cleanAv(a) {
  if (!a || typeof a !== 'object') return { e: '', c: 0 };
  return { e: AV_EMOJIS.includes(a.e) ? a.e : '', c: Number.isInteger(a.c) && a.c >= 0 && a.c < AV_COLORS.length ? a.c : 0 };
}
let myAv = cleanAv(readJson('wp-avatar', null));
S.peerAv = cleanAv(null);
function paintAvatar(node, name, av) {
  if (!node) return;
  node.textContent = av.e || initial(name);
  node.classList.toggle('emoji', !!av.e);
  node.style.setProperty('--av', avBg(av.c));
}
const myName = () => (S.inRoom ? S.name : el.nameInput.value);
function paintMine() {
  for (const n of [el.previewAvatar, el.avatarPreview, el.localAvatar]) paintAvatar(n, myName(), myAv);
  for (const b of el.avatarEmojis.children) b.setAttribute('aria-pressed', String(b.dataset.e === myAv.e));
  for (const b of el.avatarColors.children) b.setAttribute('aria-pressed', String(Number(b.dataset.c) === myAv.c));
  const letter = el.avatarEmojis.querySelector('.letter');
  if (letter) letter.textContent = initial(myName());
}
function paintPeer() {
  for (const n of [el.remoteAvatar, el.stageAvatarInitial, el.chatPeerAvatar]) paintAvatar(n, S.peerName, S.peerAv);
}
function setMyAv(patch) {
  myAv = cleanAv({ ...myAv, ...patch });
  writeJson('wp-avatar', myAv);
  paintMine();
  if (S.admitted) send({ type: 'av', av: myAv });
}
el.avatarEmojis.replaceChildren(...AV_EMOJIS.map((e) => {
  const b = document.createElement('button');
  b.type = 'button';
  b.dataset.e = e;
  if (e) b.textContent = e; else b.className = 'letter';
  b.title = e ? `Avatar ${e}` : 'Adının ilk hərfi';
  b.onclick = () => setMyAv({ e });
  return b;
}));
el.avatarColors.replaceChildren(...AV_COLORS.map((_c, i) => {
  const b = document.createElement('button');
  b.type = 'button';
  b.dataset.c = String(i);
  b.style.setProperty('--av', avBg(i));
  b.setAttribute('aria-label', `Rəng ${i + 1}`);
  b.onclick = () => setMyAv({ c: i });
  return b;
}));
// Toast və "yazır" baloncuğu üçün kiçik avatar
function miniAvatar(who) {
  const s = Object.assign(document.createElement('span'), { className: 'avatar xs' });
  if (who === S.peerName) paintAvatar(s, who, S.peerAv);
  else if (who === 'Sən') paintAvatar(s, S.name, myAv);
  else { s.textContent = who.slice(0, 2); s.classList.add('emoji'); }
  return s;
}

// ---------- Son otaqlar ----------
const RECENT_MAX = 5;
function getRecent() {
  const list = readJson('wp-recent', []);
  return Array.isArray(list) ? list.filter((r) => r && typeof r.room === 'string' && ROOM_RE.test(r.room)).slice(0, RECENT_MAX) : [];
}
function addRecent(room, peer) {
  const old = getRecent();
  const prev = old.find((r) => r.room === room);
  const item = { room, peer: peer ? cleanName(peer) : prev?.peer || '', av: peer ? S.peerAv : prev?.av || null, t: Date.now() };
  writeJson('wp-recent', [item, ...old.filter((r) => r.room !== room)].slice(0, RECENT_MAX));
  renderRecent();
}
function ago(t) {
  const m = Math.max(0, Math.round((Date.now() - (Number(t) || 0)) / 60000));
  if (m < 1) return 'indicə';
  if (m < 60) return `${m} dəq əvvəl`;
  const h = Math.round(m / 60);
  if (h < 24) return `${h} saat əvvəl`;
  const d = Math.round(h / 24);
  return d < 30 ? `${d} gün əvvəl` : 'çoxdan';
}
function renderRecent() {
  const list = getRecent();
  el.recentWrap.classList.toggle('hidden', !list.length);
  el.recentList.replaceChildren(...list.map((r) => {
    const item = document.createElement('div');
    item.className = 'recent-item';
    item.tabIndex = 0;
    item.setAttribute('role', 'button');
    item.title = `${r.room} otağına qoşul`;
    const av = Object.assign(document.createElement('span'), { className: 'avatar sm' });
    paintAvatar(av, r.peer || '#', cleanAv(r.av));
    const main = Object.assign(document.createElement('div'), { className: 'ri-main' });
    main.append(Object.assign(document.createElement('b'), { textContent: r.peer ? `${r.peer} ilə` : 'Otaq' }),
      Object.assign(document.createElement('small'), { textContent: `${r.room} · ${ago(r.t)}` }));
    const del = Object.assign(document.createElement('button'), { type: 'button', className: 'ri-del', title: 'Siyahıdan sil' });
    del.innerHTML = '<svg class="i"><use href="#i-x"/></svg>';
    del.onclick = (e) => {
      e.stopPropagation();
      writeJson('wp-recent', getRecent().filter((x) => x.room !== r.room));
      renderRecent();
    };
    const go = Object.assign(document.createElement('span'), { className: 'ri-go' });
    go.innerHTML = '<svg class="i"><use href="#i-fwd"/></svg>';
    const open = () => { el.roomInput.value = r.room; join(); };
    item.onclick = open;
    item.onkeydown = (e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); open(); } };
    item.append(av, main, del, go);
    return item;
  }));
}

// ---------- Kino: əlfəcinlər və tarixçə ----------
const BM_MAX = 12;
const HIST_MAX = 8;
const BM_SUGGEST = [
  { u: 'https://www.youtube.com/', t: 'YouTube' },
  { u: 'https://www.google.com/', t: 'Google' },
];
const isWebUrl = (u) => typeof u === 'string' && /^https?:\/\//i.test(u) && u.length <= 2048;
const cleanList = (k, max) => {
  const l = readJson(k, []);
  return Array.isArray(l) ? l.filter((x) => x && isWebUrl(x.u)).map((x) => ({ u: x.u, t: String(x.t || '').slice(0, 120) })).slice(0, max) : [];
};
const hostOf = (u) => { try { return new URL(u).hostname.replace(/^www\./, ''); } catch { return u; } };
const sameUrl = (a, b) => String(a || '').replace(/\/$/, '') === String(b || '').replace(/\/$/, '');
const hashColor = (s) => { let h = 0; for (const ch of s) h = (h * 31 + ch.charCodeAt(0)) >>> 0; return h % AV_COLORS.length; };
function isBookmarked(u) { return cleanList('wp-bm', BM_MAX).some((b) => sameUrl(b.u, u)); }
function toggleBookmark(u, t) {
  if (!isWebUrl(u)) return false;
  const list = cleanList('wp-bm', BM_MAX);
  const on = !list.some((b) => sameUrl(b.u, u));
  writeJson('wp-bm', on ? [{ u, t: String(t || '').slice(0, 120) }, ...list].slice(0, BM_MAX) : list.filter((b) => !sameUrl(b.u, u)));
  renderLibrary();
  return on;
}
function addHistory(u, t) {
  if (!isWebUrl(u) || /^https?:\/\/(www\.)?google\.[a-z.]+\/?$/i.test(u)) return;
  const title = String(t || '').slice(0, 120);
  const list = cleanList('wp-hist', HIST_MAX).filter((h) => !sameUrl(h.u, u) && !(title && h.t === title && hostOf(h.u) === hostOf(u)));
  writeJson('wp-hist', [{ u, t: String(t || '').slice(0, 120) }, ...list].slice(0, HIST_MAX));
  renderLibrary();
}
function bmCard(b, suggest) {
  const host = hostOf(b.u);
  const card = document.createElement('div');
  card.className = `bm${suggest ? ' suggest' : ''}`;
  card.tabIndex = 0;
  card.setAttribute('role', 'button');
  card.title = b.u;
  const ic = Object.assign(document.createElement('span'), { className: 'bm-ic', textContent: host.charAt(0) || '?' });
  ic.style.setProperty('--bm', avBg(hashColor(host)));
  const txt = Object.assign(document.createElement('span'), { className: 'bm-t' });
  txt.append(Object.assign(document.createElement('b'), { textContent: b.t || host }),
    Object.assign(document.createElement('small'), { textContent: host }));
  card.append(ic, txt);
  if (!suggest) {
    const x = Object.assign(document.createElement('button'), { type: 'button', className: 'bm-x', title: 'Əlfəcini sil' });
    x.innerHTML = '<svg class="i"><use href="#i-x"/></svg>';
    x.onclick = (e) => { e.stopPropagation(); toggleBookmark(b.u); renderFilmBar(); };
    card.append(x);
  }
  card.onclick = () => startFilm(b.u);
  card.onkeydown = (e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); startFilm(b.u); } };
  return card;
}
function renderLibrary() {
  const bms = cleanList('wp-bm', BM_MAX);
  const sugg = BM_SUGGEST.filter((s) => !bms.some((b) => sameUrl(b.u, s.u)));
  el.bmList.replaceChildren(...bms.map((b) => bmCard(b, false)), ...sugg.map((b) => bmCard(b, true)));
  const hist = cleanList('wp-hist', HIST_MAX);
  el.histWrap.classList.toggle('hidden', !hist.length);
  el.histList.replaceChildren(...hist.map((h) => {
    const row = Object.assign(document.createElement('button'), { type: 'button', className: 'hist', title: h.u });
    row.innerHTML = '<svg class="i"><use href="#i-clock"/></svg>';
    row.append(Object.assign(document.createElement('b'), { textContent: h.t || hostOf(h.u) }),
      Object.assign(document.createElement('small'), { textContent: hostOf(h.u) }));
    row.onclick = () => startFilm(h.u);
    return row;
  }));
}

async function copyText(text, btn) {
  try {
    await navigator.clipboard.writeText(text);
    if (btn) {
      const use = btn.querySelector('use');
      const old = use?.getAttribute('href');
      use?.setAttribute('href', '#i-check');
      btn.classList.add('done');
      setTimeout(() => { if (old) use.setAttribute('href', old); btn.classList.remove('done'); }, 1400);
    }
  } catch {
    prompt('Bunu partnyoruna göndər:', text);
  }
}
const inviteText = (room) => (isDesktop ? room : `${location.origin}${location.pathname}?room=${encodeURIComponent(room)}`);

// ---------- Səs səviyyəsi ölçən (danışma göstəricisi) ----------
function createMeter(track) {
  try {
    const ctx = audioCtx();
    const src = ctx.createMediaStreamSource(new MediaStream([track]));
    const an = ctx.createAnalyser();
    an.fftSize = 512;
    src.connect(an);
    const buf = new Uint8Array(an.fftSize);
    return {
      track,
      level() {
        an.getByteTimeDomainData(buf);
        let sum = 0;
        for (const v of buf) sum += (v - 128) * (v - 128);
        return Math.sqrt(sum / buf.length) / 128; // 0..1
      },
      stop() { try { src.disconnect(); } catch {} },
    };
  } catch {
    return null;
  }
}

// ---------- Səs bildirişləri (fayl yoxdur, WebAudio ilə sintez) ----------
const Sound = {
  on: store.get('wp-sound') !== '0',
  play(kind) {
    if (!this.on) return;
    const seq = {
      join: [[523, 0], [784, 0.12]],
      leave: [[784, 0], [523, 0.12]],
      msg: [[988, 0]],
      knock: [[659, 0], [880, 0.15], [659, 0.3]],
      tick: [[880, 0]],
      nudge: [[196, 0], [233, 0.07], [196, 0.14], [233, 0.21]],
      go: [[660, 0], [880, 0.1], [1320, 0.2]],
    }[kind];
    if (!seq) return;
    try {
      const ctx = audioCtx();
      const t0 = ctx.currentTime + 0.01;
      for (const [f, dt] of seq) {
        const o = ctx.createOscillator();
        const g = ctx.createGain();
        o.type = 'sine';
        o.frequency.value = f;
        g.gain.setValueAtTime(0, t0 + dt);
        g.gain.linearRampToValueAtTime(0.07, t0 + dt + 0.015);
        g.gain.exponentialRampToValueAtTime(0.0001, t0 + dt + 0.24);
        o.connect(g).connect(ctx.destination);
        o.start(t0 + dt);
        o.stop(t0 + dt + 0.26);
      }
    } catch {}
  },
};

// =====================================================================
// Lokal media
// =====================================================================
const AUDIO_C = { echoCancellation: true, noiseSuppression: true, autoGainControl: true };
const VIDEO_C = { width: { ideal: 1280 }, height: { ideal: 720 }, frameRate: { ideal: 30, max: 30 } };

async function acquire(audio, video) {
  const md = navigator.mediaDevices;
  if (!md?.getUserMedia || (!audio && !video)) return null;
  const tries = [{ audio: audio && AUDIO_C, video: video && VIDEO_C }];
  if (audio && video) tries.push({ audio: AUDIO_C, video: false }, { audio: false, video: VIDEO_C });
  for (const c of tries) {
    try { return await md.getUserMedia(c); } catch (e) { console.warn('getUserMedia', c, e.name); }
  }
  return null;
}

function silentAudioTrack() {
  const ctx = audioCtx();
  const dst = ctx.createMediaStreamDestination();
  const g = ctx.createGain();
  g.gain.value = 0;
  const o = ctx.createOscillator();
  o.connect(g).connect(dst);
  o.start();
  const t = dst.stream.getAudioTracks()[0];
  SYNTH.add(t);
  return t;
}
let blackTrackCache = null;
function blackVideoTrack() {
  if (blackTrackCache && blackTrackCache.readyState === 'live') return blackTrackCache;
  const c = Object.assign(document.createElement('canvas'), { width: 320, height: 180 });
  const g = c.getContext('2d');
  g.fillRect(0, 0, 320, 180);
  const t = c.captureStream(1).getVideoTracks()[0];
  setInterval(() => g.fillRect(0, 0, 1, 1), 1000); // kadr axını dayanmasın
  SYNTH.add(t);
  blackTrackCache = t;
  return t;
}
const realTrack = (kind) => S.localStream.getTracks().find((t) => t.kind === kind && !SYNTH.has(t)) || null;

// Lokal stream-də track-i dəyiş və artıq gedən zəngdə də yerinə qoy (replaceTrack — yenidən danışıq yoxdur)
function swapLocalTrack(kind, track) {
  const old = S.localStream.getTracks().find((t) => t.kind === kind);
  if (old === track) return;
  if (old) {
    S.localStream.removeTrack(old);
    if (!SYNTH.has(old)) old.stop();
  }
  S.localStream.addTrack(track);
  const pc = S.camCall?.peerConnection;
  const sender = pc?.getSenders().find((s) => s.track?.kind === kind);
  if (sender) sender.replaceTrack(track).catch((e) => console.warn('replaceTrack', e));
  el.localCam.srcObject = null;
  el.localCam.srcObject = S.localStream;
  if (kind === 'audio') Meters.setLocal(SYNTH.has(track) ? null : track);
}

// =====================================================================
// Lobby: kamera önizləməsi + mikrofon səviyyəsi
// =====================================================================
const params = new URLSearchParams(location.search);
el.roomInput.value = params.get('room') || store.get('wp-room') || randomCode();
el.nameInput.value = store.get('wp-name') || '';
S.micOn = store.get('wp-mic') !== '0';
S.camOn = store.get('wp-cam') !== '0';

async function startPreview() {
  const stream = await acquire(true, S.camOn);
  if (S.inRoom) { stream?.getTracks().forEach((t) => t.stop()); return; }
  if (stream) stream.getTracks().forEach((t) => S.localStream.addTrack(t));
  S.hasMicDevice = !!realTrack('audio');
  if (!realTrack('video')) S.camOn = false;
  applyMicEnabled();
  Meters.setLocal(realTrack('audio'));
  renderPreview();
}

function renderPreview() {
  const v = realTrack('video');
  el.previewVideo.srcObject = v && !S.inRoom ? S.localStream : null;
  el.previewEmpty.classList.toggle('hidden', !!v && S.camOn);
  paintMine();
  el.previewMsg.textContent = !navigator.mediaDevices?.getUserMedia ? 'Kamera dəstəklənmir'
    : S.camOn ? 'Kamera tapılmadı' : 'Kamera sönülüdür';
  el.pvCam.setAttribute('aria-pressed', String(S.camOn));
  setIcon(el.pvCam, S.camOn ? 'cam' : 'cam-off');
  el.pvMic.setAttribute('aria-pressed', String(micLive()));
  setIcon(el.pvMic, micLive() ? 'mic' : 'mic-off');
}

el.nameInput.addEventListener('input', () => paintMine());
el.pvMic.onclick = () => toggleMic();
el.pvCam.onclick = () => toggleCam();
el.randomBtn.onclick = () => { el.roomInput.value = randomCode(); el.lobbyError.textContent = ''; };
el.lobbyCopyBtn.onclick = () => {
  const room = normRoom(el.roomInput.value);
  if (room) copyText(inviteText(room), el.lobbyCopyBtn);
};
el.joinForm.onsubmit = (e) => { e.preventDefault(); join(); };

async function join() {
  const name = el.nameInput.value.trim();
  const room = normRoom(el.roomInput.value);
  el.lobbyError.textContent = '';
  if (!name) { el.lobbyError.textContent = 'Adını yaz'; el.nameInput.focus(); return; }
  if (room.length > 40 || !ROOM_RE.test(room) || room.replace(/-/g, '').length < MIN_ROOM_CHARS) {
    el.lobbyError.textContent = `Otaq kodu ən azı ${MIN_ROOM_CHARS} hərf/rəqəm olmalıdır (🔄 ilə yarada bilərsən)`;
    el.roomInput.focus();
    return;
  }
  if (typeof Peer === 'undefined') { el.lobbyError.textContent = 'PeerJS yüklənmədi'; return; }

  el.joinBtn.disabled = true;
  try {
    S.name = cleanName(name);
    S.room = room;
    el.roomInput.value = room;
    store.set('wp-name', S.name);
    store.set('wp-room', room);
    // Zəng üçün həmişə audio + video track olmalıdır (qarşı tərəfi qəbul edə bilmək üçün)
    if (!S.localStream.getAudioTracks().length) S.localStream.addTrack(silentAudioTrack());
    if (!S.camOn || !realTrack('video')) swapLocalTrack('video', blackVideoTrack());
    applyMicEnabled();

    S.inRoom = true;
    el.previewVideo.srcObject = null;
    if (!isDesktop) history.replaceState(null, '', `?room=${encodeURIComponent(room)}`);
    el.lobby.classList.add('hidden');
    el.room.classList.remove('hidden');
    el.roomChipText.textContent = room;
    el.phCodeText.textContent = room;
    paintMine();
    addRecent(room);
    el.localCam.srcObject = S.localStream;
    if (!S.hasMicDevice) sys('Mikrofon tapılmadı — yalnız eşidə bilərsən.', 'warn');
    applyVolumes();
    render();
    wake();
    startPeer();
  } catch (e) {
    console.error(e);
    el.lobbyError.textContent = 'Xəta: ' + e.message;
    S.inRoom = false;
  } finally {
    el.joinBtn.disabled = false;
  }
}

// =====================================================================
// PeerJS: host / guest + bərpa
// =====================================================================
function backoff() {
  const d = Math.min(15000, 1000 * 2 ** S.retryN);
  S.retryN = Math.min(S.retryN + 1, 10);
  return d + Math.random() * 500;
}

function newPeer(id) {
  // signal.js: PeerJS serveri + ehtiyat Nostr relay-ləri birlikdə (biri çöksə, digəri işləyir)
  const opts = { debug: 0, ...(window.WPSignal ? window.WPSignal.peerOptions() : {}) };
  window.WPSignal?.setRoom(S.room);
  // Qonaq da öz ID-sini özü seçir (ehtiyat kanalda serverdən ID almaq mümkün deyil)
  const p = new Peer(id || `${ID_PREFIX}${S.room}-g${Math.random().toString(36).slice(2, 10).replace(/[^a-z0-9]/g, '') || 'x'}`, opts);
  p._opened = false;
  // Zəif Wi-Fi / IPv6 problemində WebSocket nə açılır, nə xəta verir — "ilişib qalmasın"
  p._openTimer = setTimeout(() => {
    if (p !== S.peer || p._opened || p.destroyed || S.leaving) return;
    console.warn('peer open timeout');
    setStatus('Server cavab vermir, yenidən cəhd…', 'warn');
    teardownPeer();
    scheduleRetry(backoff());
  }, PEER_OPEN_TIMEOUT);
  p.on('open', () => clearTimeout(p._openTimer));
  p.on('close', () => clearTimeout(p._openTimer));
  p.on('call', (c) => p === S.peer && onIncomingCall(c));
  p.on('disconnected', () => {
    if (p !== S.peer || p.destroyed || S.leaving) return;
    if (S.conn?.open) {
      // Film davam edir — yalnız signaling serverə yenidən qoşuluruq (geri çəkilmə ilə)
      clearTimeout(S.reconnectTimer);
      S.reconnectTimer = setTimeout(() => {
        if (p === S.peer && !p.destroyed && p.disconnected) { try { p.reconnect(); } catch (e) { console.warn(e); } }
      }, backoff());
    } else {
      setStatus('Serverə qoşulmaq olmur, yenidən cəhd…', 'warn');
      scheduleRetry(backoff());
    }
  });
  return p;
}

function startPeer() {
  if (S.leaving || S.conn?.open) return;
  clearTimeout(S.retryTimer);
  clearTimeout(S.reconnectTimer);
  teardownPeer();
  S.role = null;
  setStatus('Serverə qoşulur…', 'warn');

  const p = newPeer(ID_PREFIX + S.room);
  S.peer = p;
  p.on('open', () => {
    if (p !== S.peer) return;
    p._opened = true;
    S.retryN = 0;
    S.role = 'host';
    if (!S.conn) setStatus('Partner gözlənilir', 'warn');
    render();
  });
  p.on('connection', (c) => p === S.peer && onIncomingConn(c));
  p.on('error', (err) => {
    if (p !== S.peer) return;
    if (err.type === 'unavailable-id') {
      // Yalnız ilk qeydiyyatda "otaqda host var" deməkdir; reconnect zamanı isə yarışdır — 'disconnected' təkrar edəcək
      if (!p._opened) becomeGuest();
      return;
    }
    onPeerError(err);
  });
}

function becomeGuest() {
  teardownPeer();
  S.role = 'guest';
  setStatus('Otağa qoşulur…', 'warn');
  const p = newPeer();
  S.peer = p;
  p.on('open', () => {
    if (p !== S.peer || S.conn) return;
    p._opened = true;
    S.retryN = 0;
    setupConn(p.connect(ID_PREFIX + S.room, { reliable: true }));
  });
  p.on('connection', (c) => c.close()); // qonaq gələn data bağlantısı qəbul etmir
  p.on('error', (err) => {
    if (p !== S.peer) return;
    if (err.type === 'peer-unavailable') {
      if (!S.conn?.open) scheduleRetry(800 + Math.random() * 1500); // host yoxdur → host ol
      return;
    }
    onPeerError(err);
  });
}

function onPeerError(err) {
  console.warn('peer error:', err.type, err.message);
  if (err.type === 'browser-incompatible') return setStatus('Bu brauzer WebRTC dəstəkləmir', 'err');
  if (S.conn?.open) return; // P2P işləyir — toxunmuruq
  setStatus('Serverə qoşulmaq olmur, yenidən cəhd…', 'warn');
  scheduleRetry(backoff());
}

function scheduleRetry(ms) {
  if (S.leaving) return;
  clearTimeout(S.retryTimer);
  S.retryAt = Date.now() + ms;
  S.retryTimer = setTimeout(() => { S.retryAt = 0; startPeer(); }, ms);
  showRetryCountdown();
}

// Status-a klik etdikdə və ya şəbəkə dəyişəndə (Wi-Fi zolağı, 5G/2.4G) gözləmədən yenidən cəhd
function retryNow() {
  if (S.leaving || !S.inRoom) return;
  if (S.conn?.open) {
    if (S.peer?.disconnected && !S.peer.destroyed) { try { S.peer.reconnect(); } catch {} }
    return;
  }
  S.retryN = 0;
  scheduleRetry(150);
}
window.addEventListener('online', retryNow);
navigator.connection?.addEventListener?.('change', retryNow);

function showRetryCountdown() {
  const left = Math.ceil((S.retryAt - Date.now()) / 1000);
  const waiting = S.retryAt && left >= 2 && !S.conn?.open;
  el.statusText.textContent = waiting ? `${S.statusBase} · ${left} san` : S.statusBase;
  el.status.classList.toggle('retry', !!waiting);
  el.status.title = waiting ? 'İndi yenidən yoxla' : '';
}
setInterval(() => { if (S.retryAt) showRetryCountdown(); }, 1000);

function teardownPeer() {
  closeConn();
  const p = S.peer;
  S.peer = null;
  if (p) p.destroy();
}

// =====================================================================
// Data bağlantısı
// =====================================================================
function onIncomingConn(conn) {
  if (S.conn) {
    const stale = !S.conn.open && Date.now() - S.connStartedAt > 20000;
    if (!stale) {
      conn.on('open', () => { conn.send({ type: 'full' }); setTimeout(() => conn.close(), 800); });
      return;
    }
    closeConn();
  }
  setupConn(conn);
}

function setupConn(conn) {
  S.conn = conn;
  S.connStartedAt = Date.now();
  S.admitted = S.helloSeen = S.pendingAdmit = false;
  clearTimeout(S.connectTimer);
  S.connectTimer = setTimeout(() => {
    if (S.conn !== conn || conn.open) return;
    if (S.role === 'guest') {
      if (S.failMsgs++ < 2) sys('Otağa qoşulmaq alınmadı, yenidən cəhd edilir…', 'warn');
      scheduleRetry(backoff());
    } else {
      closeConn();
    }
  }, 12000);

  // Sadə rate limit: saniyədə 40 mesajdan çoxu atılır
  let win = 0, count = 0;
  conn.on('open', () => {
    if (S.conn !== conn) return;
    clearTimeout(S.connectTimer);
    S.lastSeen = Date.now();
    startHeartbeat(conn);
    if (S.role === 'guest') {
      send({ type: 'hello', name: S.name, av: myAv, video: S.camOn, mic: micLive(), token: getToken() });
      setStatus('Otaq sahibinin təsdiqi gözlənilir…', 'warn');
    } else {
      setStatus('Biri qoşulur…', 'warn');
    }
    render();
  });
  conn.on('data', (d) => {
    if (S.conn !== conn) return;
    const now = Date.now();
    S.lastSeen = now;
    if (now - win > 1000) { win = now; count = 0; }
    if (++count > 40) return;
    onData(d);
  });
  conn.on('close', () => onConnClosed(conn));
  conn.on('error', (e) => console.warn('conn error:', e));
}

// Ölü bağlantını tez aşkarla (Wi-Fi düşdü, proqram çökdü): 15 san səs yoxdursa bağla
function startHeartbeat(conn) {
  clearInterval(S.hbTimer);
  S.hbTimer = setInterval(() => {
    if (S.conn !== conn) return clearInterval(S.hbTimer);
    if (Date.now() - S.lastSeen > 15000) {
      console.warn('partner cavab vermir — bağlantı bağlanır');
      onConnClosed(conn);
      conn.close();
      return;
    }
    send({ type: 'ping' });
  }, 5000);
}

function onConnClosed(conn) {
  if (S.conn !== conn) return;
  const wasAdmitted = S.admitted;
  closeConn();
  if (S.leaving) return;
  if (wasAdmitted) { sys(`${S.peerName} otaqdan çıxdı.`); Sound.play('leave'); }
  if (S.role === 'guest') {
    setStatus('Bağlantı kəsildi, yenidən qoşulur…', 'warn');
    scheduleRetry(800 + Math.random() * 1500);
  } else {
    setStatus('Partner gözlənilir', 'warn');
  }
}

function closeConn() {
  clearTimeout(S.connectTimer);
  clearInterval(S.hbTimer);
  const c = S.conn;
  const calls = [S.camCall, S.screenIn, S.screenOut];
  S.conn = S.camCall = S.screenIn = S.screenOut = null; // handler-lər təkrar zəng etməsin
  for (const call of calls) if (call) call.close();
  S.remoteCam = S.remoteScreen = null;
  S.remoteVideoOn = false;
  S.remoteMicOn = true;
  S.admitted = S.helloSeen = false;
  if (S.pendingAdmit) { S.pendingAdmit = false; hideModal(el.admit); }
  Meters.setRemote(null);
  if (c) c.close();
  render();
}

function send(msg) {
  if (S.conn?.open) S.conn.send(msg);
}
const micLive = () => S.micOn && S.hasMicDevice;

function onData(d) {
  if (!d || typeof d !== 'object' || typeof d.type !== 'string') return;
  switch (d.type) {
    case 'ping':
      return;

    case 'hello': // host ← qonaq
      if (S.role !== 'host' || S.helloSeen) return;
      S.helloSeen = true;
      S.peerName = cleanName(d.name);
      S.peerAv = cleanAv(d.av);
      S.remoteVideoOn = !!d.video;
      S.remoteMicOn = d.mic !== false;
      updatePeerLabels();
      if (typeof d.token === 'string' && d.token && d.token === getToken()) admit();
      else askAdmit();
      return;

    case 'welcome': // qonaq ← host
      if (S.role !== 'guest' || S.admitted) return;
      S.admitted = true;
      S.fullTries = 0;
      S.failMsgs = 0;
      S.peerName = cleanName(d.name);
      S.peerAv = cleanAv(d.av);
      S.remoteVideoOn = !!d.video;
      S.remoteMicOn = d.mic !== false;
      if (typeof d.token === 'string' && /^[a-f0-9]{32}$/.test(d.token)) setToken(d.token);
      updatePeerLabels();
      onPartnerJoined();
      send({ type: 'ready' });
      callCam();
      return;

    case 'av': // partnyor avatarını dəyişdi
      if (!S.admitted) return;
      S.peerAv = cleanAv(d.av);
      paintPeer();
      addRecent(S.room, S.peerName);
      return;

    case 'ready': // host ← qonaq (welcome emal olunub, ekran zəngini qəbul etməyə hazırdır)
      if (S.role === 'host' && S.admitted && S.screenStream) callScreen();
      return;

    case 'denied':
      if (S.role !== 'guest') return;
      S.denied = true;
      S.leaving = true;
      clearTimeout(S.retryTimer);
      teardownPeer();
      setStatus('Qoşulma rədd edildi', 'err');
      sys('Otaq sahibi qoşulmanı rədd etdi.', 'warn');
      render();
      return;

    case 'full':
      if (S.role !== 'guest') return;
      closeConn();
      if (++S.fullTries > 6) {
        S.leaving = true;
        teardownPeer();
        setStatus('Otaq doludur', 'err');
        sys('Bu otaqda artıq 2 nəfər var. Çıx və başqa kod seç.', 'warn');
      } else {
        setStatus('Otaq doludur, yenidən yoxlanılır…', 'warn');
        scheduleRetry(5000);
      }
      return;
  }

  if (!S.admitted) return; // aşağıdakılar yalnız təsdiqlənmiş partnyordan
  switch (d.type) {
    case 'chat':
      if (typeof d.text !== 'string') return;
      onChat(d.text.slice(0, 2000), d.id);
      break;
    case 'read':
      if (typeof d.id === 'string') onRead(d.id);
      break;
    case 'typing':
      onTyping();
      break;
    case 'fx':
      if (typeof d.k === 'string') onPeerFx(d.k);
      break;
    case 'nudge':
      onNudge();
      break;
    case 'heart':
      if (!limited(heartInTimes, 6, 2000)) onHeart();
      break;
    case 'media':
      S.remoteVideoOn = !!d.video;
      S.remoteMicOn = d.mic !== false;
      render();
      break;
    case 'react': {
      const i = Number.isInteger(d.i) ? d.i : -1;
      if (i >= 0 && i < REACTIONS.length) showReaction(REACTIONS[i], S.peerName);
      break;
    }
    case 'fm': // paylaşan tərəfdən pleyer vəziyyəti
      if (!S.remoteScreen) return;
      setMedia({ ok: !!d.ok, t: Number(d.t), d: Number(d.d), paused: !!d.p });
      break;
    case 'heal': // paylaşan tərəfdə video avtomatik bərpa olunur
      if (!S.remoteScreen || !['reload', 'ok', 'fail'].includes(d.p)) return;
      sys(d.p === 'reload' ? `🔄 Video ilişdi (${S.peerName} tərəfdə) — avtomatik yenilənir…`
        : d.p === 'ok' ? '✅ Video bərpa olundu' : `⚠️ Video yenə də ilişir (${S.peerName} tərəfdə)`, d.p === 'fail' ? 'warn' : '');
      break;
    case 'fmc': // partnyor filmi idarə edir
      if (typeof d.a === 'string') onPeerMediaCmd(d);
      break;
    case 'cd':
      startCountdown();
      break;
    case 'pin': // partnyor kameramı böyük ekrana çəkdi → paylaşım zamanı da yüksək keyfiyyət göndər
      S.peerPinned = !!d.on;
      tuneCamSender();
      break;
    case 'screen-start':
      if (S.screenStream && yieldShareTo()) {
        stopShare(false);
        sys(`${S.peerName} paylaşımı öz üzərinə götürdü.`);
      }
      break;
    case 'screen-stop':
      if (S.screenIn && (!d.id || S.screenIn.connectionId === d.id)) {
        const c = S.screenIn;
        S.screenIn = null;
        S.remoteScreen = null;
        c.close();
        render();
      }
      break;
  }
}

// Hər ikisi eyni anda paylaşmağa başlasa: host üstünlük qazanır (deterministik)
function yieldShareTo() {
  const fresh = Date.now() - S.shareStartedAt < 2000;
  return !(fresh && S.role === 'host');
}

// ---------- Təsdiq (admission) ----------
function askAdmit() {
  S.pendingAdmit = true;
  el.admitName.textContent = S.peerName;
  showModal(el.admit);
  el.admitYes.focus();
  Sound.play('knock');
  setStatus(`${S.peerName} qoşulmaq istəyir`, 'warn');
}
el.admitYes.onclick = () => {
  hideModal(el.admit);
  if (S.pendingAdmit && S.conn?.open) admit();
  S.pendingAdmit = false;
};
el.admitNo.onclick = () => {
  hideModal(el.admit);
  if (S.pendingAdmit && S.conn) {
    const c = S.conn;
    send({ type: 'denied' });
    setTimeout(() => { if (S.conn === c) { closeConn(); setStatus('Partner gözlənilir', 'warn'); } }, 600);
    sys(`${S.peerName} rədd edildi.`);
  }
  S.pendingAdmit = false;
};

function admit() {
  S.admitted = true;
  S.pendingAdmit = false;
  let token = getToken();
  if (!token) { token = randomHex(16); setToken(token); }
  send({ type: 'welcome', name: S.name, av: myAv, video: S.camOn, mic: micLive(), token });
  onPartnerJoined();
}

function onPartnerJoined() {
  setStatus(`${S.peerName} ilə bağlıdır`, 'ok');
  sys(`${S.peerName} otağa qoşuldu 💜`);
  addRecent(S.room, S.peerName);
  Sound.play('join');
  render();
}

function updatePeerLabels() {
  el.remoteLabel.textContent = S.peerName;
  el.stageLabelText.textContent = S.peerName;
  paintPeer();
  renderChatPeer();
}

// =====================================================================
// Media zəngləri
// =====================================================================
// Opus stereo + yüksək bitrate (film səsi üçün). Hər iki tərəfin SDP-sində olmalıdır.
function stereoOpus(sdp) {
  const m = sdp.match(/a=rtpmap:(\d+) opus\/48000\/2/i);
  if (!m) return sdp;
  const pt = m[1];
  const extra = ['stereo=1', 'sprop-stereo=1', 'maxaveragebitrate=256000'];
  const re = new RegExp(`a=fmtp:${pt} ([^\\r\\n]*)`);
  if (re.test(sdp)) {
    return sdp.replace(re, (_all, p) => {
      const kept = p.split(';').map((x) => x.trim()).filter((x) => x && !/^(stereo|sprop-stereo|maxaveragebitrate)=/.test(x));
      return `a=fmtp:${pt} ${kept.concat(extra).join(';')}`;
    });
  }
  return sdp.replace(m[0], `${m[0]}\r\na=fmtp:${pt} ${extra.join(';')}`);
}

// Ekran zəngi: film başlanğıcda bulanıq olmasın deyə bant genişliyi təxmini ~2.5 Mbps-dən başlasın
// (standart ~300 kbps-dən 1080p-yə çatmaq 15-20 san çəkir). Zəif şəbəkədə WebRTC özü aşağı düşür.
const START_KBPS = 2500;
function screenSdp(sdp) {
  sdp = stereoOpus(sdp);
  const params = `x-google-start-bitrate=${START_KBPS};x-google-min-bitrate=500`;
  for (const [line, pt] of sdp.matchAll(/a=rtpmap:(\d+) (?:VP8|VP9|H264|AV1)\/90000/gi)) {
    const re = new RegExp(`a=fmtp:${pt} ([^\\r\\n]*)`);
    if (re.test(sdp)) {
      sdp = sdp.replace(re, (_all, p) => `a=fmtp:${pt} ${p.split(';').filter((x) => x && !/^x-google-(start|min)-bitrate=/.test(x.trim())).concat(params).join(';')}`);
    } else {
      sdp = sdp.replace(line, `${line}\r\na=fmtp:${pt} ${params}`);
    }
  }
  return sdp;
}

// Ekran üçün aparat (GPU) kodlayıcısı: varsa H.264 seçilir — prosessoru yükləmir, keyfiyyət düşmür.
// Yoxdursa VP8 (proqram) qalır. Əl ilə: localStorage 'wp-codec' = 'h264' | 'vp8'.
// Kino keyfiyyəti: aparat kodlayıcısı 1080p-ni rahat çəkirsə 1920×1080, yoxsa 1600×900.
// Əl ilə: localStorage 'wp-film-q' = '1080' | '900'.
let preferH264 = false;
let filmHD = false;
(async () => {
  const h264 = (width, height, bitrate) => navigator.mediaCapabilities.encodingInfo({
    type: 'webrtc',
    video: { contentType: 'video/H264;level-asymmetry-allowed=1;packetization-mode=1;profile-level-id=42e01f', width, height, bitrate, framerate: 30 },
  }).then((i) => !!(i.supported && i.powerEfficient)).catch(() => false);
  const hw1080 = navigator.mediaCapabilities ? await h264(1920, 1080, 8_000_000) : false;
  const q = localStorage.getItem('wp-film-q');
  filmHD = q === '1080' || (q !== '900' && hw1080);
  const force = localStorage.getItem('wp-codec');
  if (force === 'h264' || force === 'vp8') { preferH264 = force === 'h264'; return; }
  preferH264 = hw1080 || (navigator.mediaCapabilities ? await h264(1600, 900, 5_000_000) : false);
})();
// m=video sətrində H.264 (packetization-mode=1 əvvəl) birinci yerə keçir; cavab verən tərəf bu sıranı saxlayır
function preferH264Sdp(sdp) {
  if (!preferH264) return sdp;
  return sdp.replace(/^(m=video \d+ [^ ]+ )([\d ]+)$/m, (all, head, list) => {
    const pts = list.trim().split(' ');
    const isH264 = (pt) => new RegExp(`^a=rtpmap:${pt} H264/90000`, 'mi').test(sdp);
    const pm1 = (pt) => new RegExp(`^a=fmtp:${pt} .*packetization-mode=1`, 'mi').test(sdp);
    const h = pts.filter(isH264).sort((a, b) => pm1(b) - pm1(a));
    return h.length ? head + [...h, ...pts.filter((pt) => !h.includes(pt))].join(' ') : all;
  });
}
const screenSdpOut = (sdp) => preferH264Sdp(screenSdp(sdp));

function onIncomingCall(call) {
  if (!S.conn || call.peer !== S.conn.peer || !S.admitted) return call.close(); // yalnız təsdiqlənmiş partnyordan
  const kind = call.metadata?.kind;

  if (kind === 'screen') {
    if (S.screenStream) {
      if (!yieldShareTo()) return call.close(); // eyni anda paylaşma — host qalib
      stopShare(false);
    }
    if (S.screenIn) { const old = S.screenIn; S.screenIn = null; old.close(); }
    S.screenIn = call;
    call.on('stream', (s) => {
      if (S.screenIn !== call) return;
      S.remoteScreen = s;
      render();
    });
    call.on('close', () => {
      if (S.screenIn !== call) return;
      S.screenIn = null;
      S.remoteScreen = null;
      render();
    });
    call.on('error', (e) => console.warn('screen in:', e));
    call.answer(undefined, { sdpTransform: screenSdp });
    sys(`${S.peerName} ekranını paylaşır 🎬`);
  } else {
    if (S.camCall) { const old = S.camCall; S.camCall = null; old.close(); }
    S.camCall = call;
    wireCam(call);
    call.answer(S.localStream);
    hookCamPc(call);
  }
}

function callCam() {
  if (!S.peer || !S.conn?.open || !S.admitted) return;
  const call = S.peer.call(S.conn.peer, S.localStream, { metadata: { kind: 'cam' } });
  S.camCall = call;
  wireCam(call);
  hookCamPc(call);
}

function hookCamPc(call) {
  const pc = call.peerConnection;
  pc?.addEventListener('connectionstatechange', () => {
    if (pc.connectionState === 'connected' && S.camCall === call) { camTuneKey = ''; tuneCamSender(); }
  });
}

// Kamera: heç nə paylaşılmayanda 720p/30 (~2 Mbps); film gedəndə 360p/20 (~350 kbps) — film axıcı qalsın.
// Partnyor kameramı böyük ekrana çəkibsə (pin), film zamanı da yüksək keyfiyyət.
let camTuneKey = '';
async function tuneCamSender() {
  const call = S.camCall;
  const sender = call?.peerConnection?.getSenders().find((x) => x.track?.kind === 'video');
  if (!sender) return;
  const hq = !(S.screenStream || S.remoteScreen) || S.peerPinned;
  const key = `${call.connectionId}:${hq}`;
  if (key === camTuneKey) return;
  camTuneKey = key;
  try {
    const p = sender.getParameters();
    if (!p.encodings?.length) { camTuneKey = ''; return; }
    Object.assign(p.encodings[0], hq
      ? { maxBitrate: 2_000_000, maxFramerate: 30, scaleResolutionDownBy: 1 }
      : { maxBitrate: 350_000, maxFramerate: 20, scaleResolutionDownBy: 2 });
    await sender.setParameters(p);
  } catch (e) {
    camTuneKey = '';
    console.warn('cam tune:', e);
  }
}

function wireCam(call) {
  call.on('stream', (s) => {
    if (S.camCall !== call) return;
    S.remoteCam = s;
    Meters.setRemote(s.getAudioTracks()[0] || null);
    render();
  });
  call.on('close', () => {
    if (S.camCall !== call) return;
    S.camCall = null;
    S.remoteCam = null;
    Meters.setRemote(null);
    render();
    // ICE düşdü, amma data bağlantısı sağdır → qonaq yenidən zəng edir
    if (S.role === 'guest') {
      setTimeout(() => { if (!S.camCall && S.conn?.open && S.admitted && !S.leaving) callCam(); }, 1500);
    }
  });
  call.on('error', (e) => console.warn('cam call:', e));
}

function callScreen() {
  if (!S.peer || !S.conn?.open || !S.admitted || !S.screenStream) return;
  if (S.screenOut) { const o = S.screenOut; S.screenOut = null; o.close(); }
  send({ type: 'screen-start' });
  const call = S.peer.call(S.conn.peer, S.screenStream, { metadata: { kind: 'screen' }, sdpTransform: screenSdpOut });
  S.screenOut = call;
  call.on('close', () => {
    if (S.screenOut !== call) return;
    S.screenOut = null;
    // Yalnız bu zəng düşübsə (ICE), paylaşım davam edirsə yenidən zəng et
    setTimeout(() => {
      if (!S.screenOut && S.screenStream && S.conn?.open && S.admitted && !S.leaving) callScreen();
    }, 1500);
  });
  call.on('error', (e) => console.warn('screen out:', e));
  const pc = call.peerConnection;
  pc?.addEventListener('connectionstatechange', () => {
    if (pc.connectionState === 'connected') tuneSenders(pc);
  });
}

async function tuneSenders(pc) {
  for (const sender of pc.getSenders()) {
    if (sender.track?.kind !== 'video') continue;
    try {
      const p = sender.getParameters();
      if (!p.encodings?.length) continue;
      p.encodings[0].maxBitrate = S.filmShare && filmHD ? 8_000_000 : 6_000_000; // Kino 1080p: 8 Mbps, qalanı ~6 Mbps
      p.encodings[0].maxFramerate = 30;
      // "motion" işarəsi standartda kadr sürətini qoruyub ölçünü kəskin salır (144p-yə qədər).
      // Film üçün balans: əvvəl fps bir az düşür, ölçü daha gec və az kiçilir.
      p.degradationPreference = 'balanced';
      await sender.setParameters(p);
    } catch (e) {
      console.warn('bitrate:', e);
    }
  }
}

// =====================================================================
// Ekran paylaşımı
// =====================================================================
function toggleShare() {
  if (!canShare) return;
  if (S.screenStream) stopShare();
  else if (isDesktop) openPicker();
  else captureDisplay(true, false);
}

async function captureDisplay(wantAudio, fromPicker, film = false) {
  try {
    if (film) {
      // Kino brauzeri: sayt birbaşa tutulur, səs yalnız filmdən
      const audio = { echoCancellation: false, noiseSuppression: false, autoGainControl: false, channelCount: 2 };
      const [w, h] = filmHD ? [1920, 1080] : [1600, 900];
      const stream = await navigator.mediaDevices.getDisplayMedia({ video: { width: { ideal: w }, height: { ideal: h }, frameRate: { ideal: 30 } }, audio });
      setupShare(stream, true, true);
      return;
    }
    const opts = {
      video: { frameRate: { ideal: 30 }, width: { ideal: 1920 }, height: { ideal: 1080 } },
      // Film səsi üçün emal söndürülür; restrictOwnAudio — tətbiqin öz səsini (partnyorun səsi) çıxarır
      audio: wantAudio
        ? { echoCancellation: false, noiseSuppression: false, autoGainControl: false, restrictOwnAudio: true, channelCount: 2 }
        : false,
    };
    if (!isDesktop) Object.assign(opts, { systemAudio: 'include', selfBrowserSurface: 'exclude', surfaceSwitching: 'include' });
    setupShare(await navigator.mediaDevices.getDisplayMedia(opts), wantAudio);
  } catch (e) {
    if (fromPicker) sys('Seçilən mənbə tutula bilmədi — pəncərə bağlanıb ola bilər, yenidən cəhd et.', 'warn');
    else if (e.name !== 'NotAllowedError' && e.name !== 'AbortError') sys('Ekran paylaşımı alınmadı: ' + e.message, 'warn');
  }
}

function setupShare(stream, wantAudio, film = false) {
  if (S.screenStream) stopShare(true, !film); // yeni Kino paylaşımı köhnəni əvəz edirsə, Kino-nu bağlama
  S.screenStream = stream;
  S.filmShare = film;
  S.shareStartedAt = Date.now();
  S.lowQ = 0;
  S.lowQWarned = false;
  const v = stream.getVideoTracks()[0];
  if (v) {
    v.contentHint = 'motion'; // film: kəskinlikdən çox axıcılıq vacibdir
    v.onended = () => S.screenStream === stream && stopShare();
  }
  const a = stream.getAudioTracks()[0];
  if (wantAudio && !a) {
    sys(isDesktop ? '⚠️ Səs tutulmadı — yalnız görüntü gedir.'
      : '⚠️ Səs paylaşılmır! Tab seçərkən "Share tab audio" işarələ.', 'warn');
  }
  if (film) sys('🎬 Kino brauzeri paylaşılır. Filmi səhnənin üzərində klikləyib idarə et — arxa fonda dayanmayacaq.');
  else if (a && isDesktop && a.getSettings().restrictOwnAudio !== true) {
    sys('ℹ️ Sistem səsi paylaşılır. Partnyor öz səsini exo kimi eşidirsə, qulaqlıq tax və Partner səsini bir az azalt.', 'warn');
  }
  callScreen();
  render();
}

function stopShare(notify = true, closeFilm = true) {
  const stream = S.screenStream;
  if (!stream) return;
  S.screenStream = null;
  if (S.filmShare) {
    S.filmShare = false;
    setFilmKeys(false);
    if (closeFilm && hasFilm) window.desktop.film.nav('close').catch(() => {});
  }
  const out = S.screenOut;
  S.screenOut = null;
  if (notify) send({ type: 'screen-stop', id: out?.connectionId });
  stream.getTracks().forEach((t) => t.stop());
  if (out) out.close();
  render();
}

// ---------- Desktop ekran seçicisi ----------
let pickerKind = hasFilm ? 'film' : 'window';
el.filmTab.classList.toggle('hidden', !hasFilm);
document.querySelectorAll('.tab').forEach((tab) => {
  tab.onclick = () => { pickerKind = tab.dataset.kind; showPickerKind(); };
});

function showPickerKind() {
  document.querySelectorAll('.tab').forEach((t) => t.classList.toggle('active', t.dataset.kind === pickerKind));
  const film = pickerKind === 'film';
  el.filmPanel.classList.toggle('hidden', !film);
  el.sources.classList.toggle('hidden', film);
  el.audioOpt.classList.toggle('hidden', film || window.desktop.platform !== 'win32');
  el.pickerHint.classList.toggle('hidden', film);
  if (film) setTimeout(() => el.filmUrl.focus(), 30);
  else loadSources();
}

// ---------- Kino brauzeri ----------
function normalizeUrl(v) {
  const s = String(v || '').trim();
  if (!s) return 'https://www.google.com/';
  if (/^https?:\/\//i.test(s)) return s;
  if (!/\s/.test(s) && /^[\w-]+(\.[\w-]+)+(:\d+)?([/?#]\S*)?$/.test(s)) return 'https://' + s;
  return 'https://www.google.com/search?q=' + encodeURIComponent(s);
}

async function startFilm(raw) {
  if (el.filmForm.classList.contains('busy')) return;
  const url = normalizeUrl(raw);
  store.set('wp-film-url', url);
  el.filmForm.classList.add('busy');
  try {
    await window.desktop.film.open(url, filmHD);
    await window.desktop.film.select();
    hideModal(el.picker);
    await captureDisplay(true, true, true);
  } catch (e) {
    sys('Kino brauzeri açılmadı: ' + e.message, 'warn');
  } finally {
    el.filmForm.classList.remove('busy');
  }
}
el.filmUrl.value = store.get('wp-film-url', '') || '';
el.filmForm.onsubmit = (e) => { e.preventDefault(); startFilm(el.filmUrl.value); };

if (hasFilm) {
  window.desktop.film.onState((st) => {
    S.film = st && typeof st === 'object' ? st : { open: false };
    if (!S.film.open && S.filmShare) stopShare(); // pəncərə bağlandı → paylaşım da dayanır
    if (S.film.open && !S.film.loading && S.film.url && S.film.url !== S.histUrl) { S.histUrl = S.film.url; addHistory(S.film.url, S.film.title); }
    renderFilmBar();
  });
}

function renderFilmBar() {
  const on = filmCtl();
  el.filmBar.classList.toggle('hidden', !on);
  el.stage.classList.toggle('film-ctl', on);
  if (!on) { setFilmKeys(false); return; }
  el.fbBack.disabled = !S.film.back;
  el.fbFwd.disabled = !S.film.forward;
  if (document.activeElement !== el.fbUrl) el.fbUrl.value = S.film.url || '';
  el.fbReload.classList.toggle('spin', !!S.film.loading);
  el.fbReload.title = S.film.loading ? 'Dayandır' : 'Yenilə';
  el.fbShow.title = S.film.visible ? 'Ayrıca pəncərəni gizlət' : 'Ayrıca pəncərədə aç (birbaşa idarə)';
  el.fbShow.setAttribute('aria-pressed', String(!!S.film.visible));
  const ab = S.film.adblock || {};
  const abOn = ab.enabled !== false;
  el.fbShield.classList.toggle('off', !abOn);
  el.fbShield.setAttribute('aria-pressed', String(abOn));
  el.fbShield.title = !abOn ? 'Reklam bloklayıcı bağlıdır — açmaq üçün klik'
    : !ab.ready ? 'Reklam bloklayıcı: filtrlər yüklənir…'
    : `Reklam bloklayıcı açıqdır (uBlock Origin filtrləri) — bu səhifədə ${ab.blocked || 0} sorğu bloklandı.\nSayt düzgün işləməsə, söndürmək üçün klik`;
  el.fbShieldCount.textContent = ab.blocked > 99 ? '99+' : String(ab.blocked || 0);
  el.fbShieldCount.classList.toggle('hidden', !abOn || !ab.blocked);
  const starred = isBookmarked(S.film.url);
  el.fbStar.classList.toggle('on', starred);
  el.fbStar.setAttribute('aria-pressed', String(starred));
  el.fbStar.title = starred ? 'Əlfəcinlərdən sil' : 'Əlfəcinlərə əlavə et';
}
el.fbStar.onclick = () => {
  if (!isWebUrl(S.film.url)) return;
  const on = toggleBookmark(S.film.url, S.film.title);
  renderFilmBar();
  sys(on ? `⭐ Əlfəcinlərə əlavə edildi: ${S.film.title || hostOf(S.film.url)}` : 'Əlfəcin silindi.');
};
const filmNav = (a) => window.desktop.film.nav(a).catch(() => {});
el.fbBack.onclick = () => filmNav('back');
el.fbFwd.onclick = () => filmNav('forward');
el.fbReload.onclick = () => filmNav(S.film.loading ? 'stop' : 'reload');
el.fbShow.onclick = () => filmNav(S.film.visible ? 'hide' : 'show');
el.fbClose.onclick = () => stopShare();
el.fbShield.onclick = async () => {
  const on = S.film.adblock?.enabled === false;
  try {
    S.film.adblock = await window.desktop.film.adblock(on);
    renderFilmBar();
    sys(on ? '🛡️ Reklam bloklayıcı açıldı, səhifə yenilənir.' : 'Reklam bloklayıcı söndürüldü, səhifə yenilənir.');
  } catch {}
};
el.fbForm.onsubmit = (e) => {
  e.preventDefault();
  window.desktop.film.open(normalizeUrl(el.fbUrl.value)).catch((err) => sys('Açılmadı: ' + err.message, 'warn'));
  el.fbUrl.blur();
};

// Səhnədəki film gizli Kino pəncərəsinin "canlı görüntüsü"dür — siçan və klaviatura ora ötürülür
const filmCtl = () => S.filmShare && !!S.film.open && !S.pinCam && !!S.screenStream && el.stageVideo.srcObject === S.screenStream;
const modsOf = (e, buttons = 0) => [e.shiftKey && 'shift', e.ctrlKey && 'control', e.altKey && 'alt', e.metaKey && 'meta',
  buttons & 1 && 'leftbuttondown', buttons & 2 && 'rightbuttondown', buttons & 4 && 'middlebuttondown'].filter(Boolean);
const BUTTONS = ['left', 'middle', 'right'];
function filmPoint(e) {
  const v = el.stageVideo;
  const r = v.getBoundingClientRect();
  if (!v.videoWidth || !r.width) return null;
  const k = Math.min(r.width / v.videoWidth, r.height / v.videoHeight); // object-fit: contain
  const w = v.videoWidth * k, h = v.videoHeight * k;
  const x = (e.clientX - r.left - (r.width - w) / 2) / w;
  const y = (e.clientY - r.top - (r.height - h) / 2) / h;
  return x >= 0 && x <= 1 && y >= 0 && y <= 1 ? { x, y } : null;
}
function setFilmKeys(on) {
  if (S.filmKeys === on) return;
  S.filmKeys = on;
  el.filmHint.classList.toggle('hidden', !on);
  if (on && document.activeElement && document.activeElement !== document.body) document.activeElement.blur();
}
el.stageVideo.addEventListener('pointerdown', (e) => {
  if (!filmCtl()) return;
  const p = filmPoint(e);
  if (!p) return;
  e.preventDefault();
  try { el.stageVideo.setPointerCapture(e.pointerId); } catch {}
  setFilmKeys(true);
  window.desktop.film.input({ type: 'mouseDown', ...p, button: BUTTONS[e.button] || 'left', clickCount: e.detail || 1, modifiers: modsOf(e) });
});
el.stageVideo.addEventListener('pointerup', (e) => {
  if (!filmCtl()) return;
  const p = filmPoint(e);
  if (p) window.desktop.film.input({ type: 'mouseUp', ...p, button: BUTTONS[e.button] || 'left', clickCount: e.detail || 1, modifiers: modsOf(e) });
});
let moveQueued = null;
el.stageVideo.addEventListener('pointermove', (e) => {
  if (!filmCtl()) return;
  const first = !moveQueued;
  moveQueued = e;
  if (!first) return;
  requestAnimationFrame(() => {
    const ev = moveQueued;
    moveQueued = null;
    const p = ev && filmPoint(ev);
    if (p) window.desktop.film.input({ type: 'mouseMove', ...p, modifiers: modsOf(ev, ev.buttons) });
  });
});
el.stageVideo.addEventListener('wheel', (e) => {
  if (!filmCtl()) return;
  const p = filmPoint(e);
  if (!p) return;
  e.preventDefault();
  const k = e.deltaMode === 1 ? 40 : e.deltaMode === 2 ? 400 : 1;
  window.desktop.film.input({ type: 'mouseWheel', ...p, deltaX: -e.deltaX * k, deltaY: -e.deltaY * k, modifiers: modsOf(e) });
}, { passive: false });
el.stageVideo.addEventListener('contextmenu', (e) => { if (filmCtl()) e.preventDefault(); });
// Səhnədən kənara klik → klaviatura yenidən tətbiqə qayıdır
document.addEventListener('pointerdown', (e) => { if (S.filmKeys && e.target !== el.stageVideo) setFilmKeys(false); }, true);

const FILM_KEYS = { ' ': 'Space', ArrowUp: 'Up', ArrowDown: 'Down', ArrowLeft: 'Left', ArrowRight: 'Right', Escape: 'Escape',
  Enter: 'Enter', Backspace: 'Backspace', Delete: 'Delete', Tab: 'Tab', Home: 'Home', End: 'End', PageUp: 'PageUp', PageDown: 'PageDown' };
function forwardKey(e, type) {
  const k = FILM_KEYS[e.key] || (/^F\d{1,2}$/.test(e.key) ? e.key : e.key.length === 1 ? e.key : null);
  if (!k) return;
  const mods = modsOf(e);
  window.desktop.film.input({ type, keyCode: k, modifiers: mods });
  // AltGr (Windows-da Ctrl+Alt kimi gəlir) ilə yazılan simvollar da (@, [, € …) mətn kimi getsin
  const altGr = e.getModifierState?.('AltGraph');
  if (type === 'keyDown' && e.key.length === 1 && (altGr || (!e.ctrlKey && !e.metaKey && !e.altKey))) {
    window.desktop.film.input({ type: 'char', keyCode: e.key, modifiers: altGr ? mods.filter((m) => m !== 'control' && m !== 'alt') : mods });
  }
}
document.addEventListener('keyup', (e) => { if (S.filmKeys && filmCtl()) { forwardKey(e, 'keyUp'); e.preventDefault(); } });
// =====================================================================
// Pleyer paneli (Kino): oynat/dayandır, irəli/geri, zaman xətti — hər iki tərəfdə.
// Paylaşan tərəf vəziyyəti main-dən alır və partnyora göndərir; partnyorun əmrləri
// yalnız bu pleyer əmrləridir (klaviatura/siçan ona verilmir).
// =====================================================================
const M = { st: null, at: 0, seeking: false, cmdTimes: [], cd: null };
const fmtTime = (x) => {
  if (!Number.isFinite(x)) return '0:00';
  x = Math.max(0, Math.floor(x));
  const h = Math.floor(x / 3600), m = Math.floor((x % 3600) / 60), sec = String(x % 60).padStart(2, '0');
  return h ? `${h}:${String(m).padStart(2, '0')}:${sec}` : `${m}:${sec}`;
};
const mediaLocal = () => S.filmShare && !!S.screenStream;
const mediaRemote = () => !!S.remoteScreen && !S.screenStream;
function setMedia(st) {
  const ok = !!st?.ok && Number.isFinite(st.t);
  M.st = ok ? { ok, t: st.t, d: Number.isFinite(st.d) && st.d > 0 ? st.d : null, paused: !!st.paused } : null;
  M.at = performance.now();
  renderMedia();
}
function mediaNow() {
  if (!M.st) return 0;
  const t = M.st.paused ? M.st.t : M.st.t + (performance.now() - M.at) / 1000;
  return M.st.d ? Math.min(t, M.st.d) : t;
}
function mediaVisible() {
  if (!M.st || !S.admitted) return false;
  if (mediaLocal()) return filmCtl() || (!S.pinCam && S.film.open);
  return mediaRemote() && !S.pinCam;
}
// Film rejimində aşağı zolaq: pleyer paneli düymələrlə bir sıraya sığırsa — bir sıra, yoxsa iki sıra
function layoutBars() {
  const sm = el.room.classList.contains('screen-mode');
  const th = el.theater;
  const dockW = el.dock.offsetWidth || 560;
  th.style.setProperty('--dock-w', `${dockW}px`);
  th.style.setProperty('--cams-w', sm && !el.cams.classList.contains('collapsed') ? `${el.cams.offsetWidth + 24}px` : '0px');
  const media = sm && !el.mediaBar.classList.contains('hidden');
  const row = media && th.clientWidth - dockW - 36 >= 460;
  el.room.classList.toggle('bars-row', row);
  el.room.classList.toggle('bars-stack', media && !row);
}
let layoutRaf = 0;
const queueLayout = () => { if (!layoutRaf) layoutRaf = requestAnimationFrame(() => { layoutRaf = 0; layoutBars(); }); };
window.addEventListener('resize', queueLayout);
if (window.ResizeObserver) { const ro = new ResizeObserver(queueLayout); ro.observe(el.theater); ro.observe(el.dock); ro.observe(el.cams); }

function renderMedia() {
  const on = mediaVisible();
  el.mediaBar.classList.toggle('hidden', !on);
  el.stage.classList.toggle('has-media', on);
  queueLayout();
  if (!on) return;
  const paused = M.st.paused;
  setIcon(el.mbPlay, paused ? 'play' : 'pause');
  el.mbPlay.classList.toggle('paused', paused);
  el.mbCount.classList.toggle('hidden', !paused || !!M.cd);
  const d = M.st.d;
  const t = mediaNow();
  el.mbTime.textContent = fmtTime(t);
  el.mbDur.textContent = d ? fmtTime(d) : 'canlı';
  el.mbSeek.disabled = !d;
  el.mbBack.disabled = el.mbFwd.disabled = !d;
  if (!M.seeking) el.mbSeek.value = d ? String(Math.round((t / d) * 1000)) : '0';
  el.mbFill.style.width = `${(Number(el.mbSeek.value) / 10).toFixed(2)}%`;
}
setInterval(() => { if (M.st && !M.st.paused && !document.hidden && mediaVisible()) renderMedia(); }, 250);

const MEDIA_CMDS = new Set(['toggle', 'play', 'pause', 'seek', 'seekTo']);
const cmdLabel = (a, v, pausedBefore) => (a === 'toggle' ? (pausedBefore ? '▶' : '⏸') : a === 'pause' ? '⏸' : a === 'play' ? '▶'
  : a === 'seek' ? (v < 0 ? `⟲ ${Math.abs(v)} san` : `⟳ ${v} san`) : `⏩ ${fmtTime(v)}`);
function mediaCmd(a, v) {
  if (!MEDIA_CMDS.has(a) || !M.st) return;
  const label = cmdLabel(a, v, M.st.paused);
  if (mediaLocal()) {
    window.desktop.film.media(a, v).then(setMedia).catch(() => {});
  } else if (mediaRemote()) {
    send({ type: 'fmc', a, v: Number.isFinite(v) ? v : 0 });
    // Dərhal cavab hissi: yerli göstəricini qabaqcadan yenilə (həqiqi vəziyyət 1 san ərzində gəlir)
    const t = mediaNow();
    if (a === 'toggle') M.st.paused = !M.st.paused;
    else if (a === 'play' || a === 'pause') M.st.paused = a === 'pause';
    else if (a === 'seek') M.st.t = Math.max(0, t + v);
    else if (a === 'seekTo') M.st.t = Math.max(0, v);
    if (a !== 'seek' && a !== 'seekTo') M.st.t = t;
    M.at = performance.now();
    renderMedia();
  } else return;
  osd(label, null);
}
// Partnyorun əmri (yalnız Kino paylaşan tərəfdə icra olunur)
function onPeerMediaCmd(d) {
  if (!mediaLocal() || !MEDIA_CMDS.has(d.a)) return;
  const now = Date.now();
  M.cmdTimes = M.cmdTimes.filter((x) => now - x < 1000);
  if (M.cmdTimes.length >= 8) return; // flood olmasın
  M.cmdTimes.push(now);
  const v = Number(d.v);
  const val = Number.isFinite(v) ? Math.max(-86400, Math.min(86400, v)) : 0;
  osd(cmdLabel(d.a, val, M.st?.paused), S.peerName);
  window.desktop.film.media(d.a, val).then(setMedia).catch(() => {});
}
function osd(label, who) {
  el.osd.textContent = who ? `${label}  ·  ${who}` : label;
  el.osd.classList.remove('hidden', 'show');
  void el.osd.offsetWidth; // animasiyanı yenidən başlat
  el.osd.classList.add('show');
  clearTimeout(osd.t);
  osd.t = setTimeout(() => el.osd.classList.add('hidden'), 1100);
}

el.mbPlay.onclick = () => mediaCmd('toggle');
el.mbBack.onclick = () => mediaCmd('seek', -10);
el.mbFwd.onclick = () => mediaCmd('seek', 10);
el.mbSeek.addEventListener('pointerdown', () => { M.seeking = true; });
el.mbSeek.addEventListener('input', () => {
  M.seeking = true;
  el.mbFill.style.width = `${(Number(el.mbSeek.value) / 10).toFixed(2)}%`;
  if (M.st?.d) el.mbTime.textContent = fmtTime((Number(el.mbSeek.value) / 1000) * M.st.d);
});
el.mbSeek.addEventListener('change', () => {
  M.seeking = false;
  if (M.st?.d) mediaCmd('seekTo', Math.round((Number(el.mbSeek.value) / 1000) * M.st.d));
  el.mbSeek.blur();
});
el.mbCount.onclick = () => { send({ type: 'cd' }); startCountdown(); };
if (hasFilm) {
  window.desktop.film.onMedia((st) => {
    if (!mediaLocal()) { if (M.st && !mediaRemote()) setMedia(null); return; }
    setMedia(st);
    send({ type: 'fm', ok: !!st?.ok, t: st?.t, d: st?.d, p: !!st?.paused });
  });
  // Video ilişəndə (YouTube "Something went wrong") Kino səhifəni özü yeniləyib eyni yerdən davam edir
  window.desktop.film.onHeal?.((h) => {
    const phase = h?.phase;
    const at = Number(h?.t) > 1 ? ` (${fmtTime(Number(h.t))})` : '';
    const text = phase === 'reload' ? `🔄 Video ilişdi — səhifə avtomatik yenilənir${at}…`
      : phase === 'ok' ? `✅ Video bərpa olundu${at}`
      : phase === 'fail' ? '⚠️ Video yenə də ilişir. Kino-da 🔄 düyməsi ilə səhifəni yeniləyin və ya başqa video seçin.'
      : '';
    if (!text) return;
    sys(text, phase === 'fail' ? 'warn' : '');
    if (phase !== 'ok') osd(phase === 'reload' ? '🔄 Bərpa olunur…' : '⚠️ Video ilişir');
    if (S.admitted) send({ type: 'heal', p: phase, t: Number(h?.t) || 0 });
  });
}

// Dayanmış filmdə vəziyyət dəyişmir — sonradan qoşulan partnyor da görsün deyə arabir təkrarla
setInterval(() => {
  if (mediaLocal() && M.st && S.admitted) send({ type: 'fm', ok: true, t: mediaNow(), d: M.st.d, p: M.st.paused });
}, 3000);

// ---------- 3-2-1 geri sayım (hər iki ekranda eyni anda) ----------
function startCountdown() {
  if (M.cd) return;
  let n = 3;
  el.countdown.classList.remove('hidden');
  const step = () => {
    if (n > 0) {
      el.cdNum.textContent = String(n);
      el.cdText.textContent = n === 3 ? 'Hazır olun' : n === 2 ? 'Popkornu götür 🍿' : 'Başlayırıq!';
      el.countdown.classList.remove('beat');
      void el.countdown.offsetWidth;
      el.countdown.classList.add('beat');
      Sound.play('tick');
      n--;
      M.cd = setTimeout(step, 1000);
    } else {
      el.cdNum.textContent = '🍿';
      el.cdText.textContent = 'Xoş seyrlər!';
      Sound.play('go');
      if (mediaLocal()) window.desktop.film.media('play').then(setMedia).catch(() => {});
      M.cd = setTimeout(() => { el.countdown.classList.add('hidden'); M.cd = null; renderMedia(); }, 900);
    }
  };
  step();
  renderMedia();
}

el.pickerClose.onclick = () => hideModal(el.picker);
el.picker.addEventListener('mousedown', (e) => e.target === el.picker && hideModal(el.picker));

function openPicker() {
  const win = window.desktop.platform === 'win32';
  el.pickerHint.textContent = win
    ? 'Pəncərə seçsən də, səs bütün sistemdən gəlir — başqa proqramların səsini (musiqi, bildiriş) söndür.'
    : 'Bu əməliyyat sistemində tətbiq sistem səsini paylaşa bilmir, yalnız görüntü gedəcək.';
  showModal(el.picker);
  showPickerKind();
}

async function loadSources() {
  el.sources.replaceChildren(...Array.from({ length: 6 }, () => Object.assign(document.createElement('div'), { className: 'skeleton' })));
  let list = [];
  try {
    list = await window.desktop.getSources();
  } catch (e) {
    el.sources.replaceChildren(Object.assign(document.createElement('div'), { className: 'empty', textContent: 'Mənbələr alınmadı: ' + e.message }));
    return;
  }
  const items = list.filter((s) => (pickerKind === 'screen' ? s.isScreen : !s.isScreen));
  if (!items.length) {
    el.sources.replaceChildren(Object.assign(document.createElement('div'), {
      className: 'empty',
      textContent: pickerKind === 'window' ? 'Açıq pəncərə tapılmadı — "Ekranlar" tabına bax.' : 'Heç nə tapılmadı',
    }));
    return;
  }
  el.sources.replaceChildren(...items.map((s) => {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'source';
    btn.title = s.name;
    const thumb = s.thumb ? Object.assign(document.createElement('img'), { src: s.thumb, alt: '' })
      : Object.assign(document.createElement('div'), { className: 'noimg' });
    const label = Object.assign(document.createElement('span'), { textContent: s.name });
    btn.append(thumb, label);
    btn.onclick = () => pickSource(s.id);
    return btn;
  }));
  el.sources.querySelector('.source')?.focus();
}

async function pickSource(id) {
  if (el.sources.classList.contains('busy')) return; // iki dəfə klik
  el.sources.classList.add('busy');
  try {
    const audio = window.desktop.platform === 'win32' && el.audioCheck.checked;
    await window.desktop.selectSource(id, audio);
    hideModal(el.picker);
    await captureDisplay(audio, true);
  } finally {
    el.sources.classList.remove('busy');
  }
}

// =====================================================================
// Mikrofon / kamera
// =====================================================================
function applyMicEnabled() {
  S.localStream.getAudioTracks().forEach((t) => { if (!SYNTH.has(t)) t.enabled = S.micOn; });
}

async function toggleMic() {
  if (!S.hasMicDevice) {
    // Mikrofon yox idi — yenidən cəhd et (məs. sonradan qoşulub)
    const s = await acquire(true, false);
    const t = s?.getAudioTracks()[0];
    if (!t) { if (S.inRoom) sys('Mikrofon tapılmadı.', 'warn'); return; }
    S.hasMicDevice = true;
    S.micOn = true;
    swapLocalTrack('audio', t);
  } else {
    S.micOn = !S.micOn;
    applyMicEnabled();
  }
  store.set('wp-mic', S.micOn ? '1' : '0');
  send({ type: 'media', video: S.camOn, mic: micLive() });
  renderPreview();
  render();
}

let camBusy = false;
async function toggleCam() {
  if (camBusy) return;
  camBusy = true;
  try {
    if (S.camOn) {
      // Kameranı həqiqətən söndür (LED də sönür), zəngə qara kadr gedir
      S.camOn = false;
      if (S.inRoom) swapLocalTrack('video', blackVideoTrack());
      else { const v = realTrack('video'); if (v) { S.localStream.removeTrack(v); v.stop(); } }
    } else {
      const s = await acquire(false, true);
      const t = s?.getVideoTracks()[0];
      if (!t) { if (S.inRoom) sys('Kamera tapılmadı.', 'warn'); S.camOn = false; renderPreview(); return; }
      S.camOn = true;
      swapLocalTrack('video', t);
    }
    store.set('wp-cam', S.camOn ? '1' : '0');
    send({ type: 'media', video: S.camOn, mic: micLive() });
    renderPreview();
    render();
  } finally {
    camBusy = false;
  }
}

// =====================================================================
// Danışma göstəricisi (yaşıl çərçivə) + lobby səviyyə ölçəni
// =====================================================================
const Meters = {
  local: null, remote: null,
  setLocal(track) {
    if (this.local?.track === track) return;
    this.local?.stop();
    this.local = track ? createMeter(track) : null;
  },
  setRemote(track) {
    if (this.remote?.track === track) return;
    this.remote?.stop();
    this.remote = track ? createMeter(track) : null;
  },
};
setInterval(() => {
  if (document.hidden) return; // pəncərə görünmürsə boşuna hesablama
  const l = Meters.local && micLive() ? Meters.local.level() : 0;
  if (!S.inRoom) {
    el.pvMeter.style.width = `${Math.min(100, l * 400)}%`;
    return;
  }
  el.localTile.classList.toggle('speaking', l > 0.06);
  const r = Meters.remote && S.remoteMicOn ? Meters.remote.level() : 0;
  el.remoteTile.classList.toggle('speaking', r > 0.06 && !el.remoteTile.classList.contains('pinned'));
  el.stage.classList.toggle('speaking', r > 0.06 && el.stage.classList.contains('cam-mode'));
}, 120);

// =====================================================================
// Bağlantı keyfiyyəti
// =====================================================================
const prevStats = new Map();
async function pollStats() {
  if (!S.inRoom || document.hidden) return;
  const call = S.screenIn || S.screenOut || S.camCall;
  const pc = call?.peerConnection;
  if (!S.admitted || !pc || pc.connectionState === 'closed') return setQuality(null);
  let report;
  try { report = await pc.getStats(); } catch { return; }

  let pair = null;
  report.forEach((r) => { if (r.type === 'transport' && r.selectedCandidatePairId) pair = report.get(r.selectedCandidatePairId); });
  if (!pair) report.forEach((r) => { if (!pair && r.type === 'candidate-pair' && r.state === 'succeeded' && r.nominated) pair = r; });
  const local = pair && report.get(pair.localCandidateId);
  const remote = pair && report.get(pair.remoteCandidateId);

  let v = null;
  const bytesOf = (x) => x?.bytesReceived ?? x?.bytesSent ?? 0;
  report.forEach((r) => {
    if ((r.type === 'inbound-rtp' || r.type === 'outbound-rtp') && r.kind === 'video' && (!v || bytesOf(r) > bytesOf(v))) v = r;
  });

  let kbps = null, loss = null;
  if (v) {
    const key = `${call.connectionId}:${v.id}`;
    const bytes = bytesOf(v);
    const prev = prevStats.get(key);
    if (prev && v.timestamp > prev.ts) {
      kbps = ((bytes - prev.bytes) * 8) / ((v.timestamp - prev.ts) / 1000) / 1000;
      if (v.type === 'inbound-rtp') {
        const lost = (v.packetsLost ?? 0) - prev.lost;
        const got = (v.packetsReceived ?? 0) - prev.got;
        loss = lost + got > 0 ? (100 * Math.max(0, lost)) / (lost + got) : 0;
      }
    }
    prevStats.set(key, { bytes, ts: v.timestamp, lost: v.packetsLost ?? 0, got: v.packetsReceived ?? 0 });
    if (prevStats.size > 20) prevStats.delete(prevStats.keys().next().value);
  }

  const codec = v?.codecId && report.get(v.codecId)?.mimeType?.split('/')[1];
  const hw = v?.powerEfficientEncoder ?? v?.powerEfficientDecoder;
  if (v?.type === 'outbound-rtp' && call === S.screenOut) watchShareQuality(v);
  const rtt = pair?.currentRoundTripTime != null ? Math.round(pair.currentRoundTripTime * 1000) : null;
  let level = 'none';
  if (rtt != null) {
    const l = loss ?? 0;
    level = rtt < 120 && l < 1 ? 'good' : rtt < 300 && l < 4 ? 'ok' : 'poor';
  }
  setQuality({
    level, rtt, kbps, loss,
    relay: [local, remote].some((c) => c?.candidateType === 'relay'),
    fps: v?.framesPerSecond, w: v?.frameWidth, h: v?.frameHeight,
    dir: v?.type === 'outbound-rtp' ? 'out' : 'in',
    limit: v?.qualityLimitationReason && v.qualityLimitationReason !== 'none' ? v.qualityLimitationReason : null,
    codec: codec ? `${codec}${hw === true ? ' · aparat (GPU)' : hw === false ? ' · proqram' : ''}` : null,
  });
}

// Paylaşan tərəfə: keyfiyyət 10+ san aşağı qalırsa, səbəbi və nə etmək lazım olduğu bir dəfə yazılır
function watchShareQuality(v) {
  const src = S.screenStream?.getVideoTracks()[0]?.getSettings();
  const reason = v.qualityLimitationReason;
  const low = src?.height && v.frameHeight && v.frameHeight < src.height * 0.6 && (reason === 'cpu' || reason === 'bandwidth');
  S.lowQ = low ? (S.lowQ || 0) + 1 : 0;
  if (S.lowQ < 5 || S.lowQWarned) return;
  S.lowQWarned = true;
  const size = `${v.frameWidth}×${v.frameHeight}`;
  sys(reason === 'cpu'
    ? `⚠️ Film partnyora ${size} gedir: kompüter görüntünü kodlamağa çatdırmır. Ağır proqramları bağla, noutbuku elektrikə qoş.`
    : `⚠️ Film partnyora ${size} gedir: internet sürəti çatmır. 5 GHz Wi-Fi və ya kabel daha yaxşıdır, başqa yükləmələri dayandır.`, 'warn');
}
setInterval(pollStats, 2000);

function setQuality(q) {
  const labels = { good: 'Əla', ok: 'Orta', poor: 'Zəif', none: '—' };
  const level = q?.level || 'none';
  el.qualityBars.className = `bars q-${level}`;
  el.qualityLabel.textContent = q?.rtt != null ? `${q.rtt} ms` : '—';
  el.qualityBtn.title = `Bağlantı keyfiyyəti: ${labels[level]}`;
  const rows = q ? [
    ['Keyfiyyət', labels[level]],
    ['Bağlantı', q.relay ? 'Relay (TURN)' : 'Birbaşa (P2P)'],
    ['Ping', q.rtt != null ? `${q.rtt} ms` : '—'],
    [q.dir === 'out' ? 'Göndərilir' : 'Qəbul edilir', q.w ? `${q.w}×${q.h}${q.fps ? ` · ${Math.round(q.fps)} fps` : ''}` : '—'],
    ['Bitrate', q.kbps != null ? (q.kbps >= 1000 ? `${(q.kbps / 1000).toFixed(1)} Mbps` : `${Math.round(q.kbps)} kbps`) : '—'],
  ] : [['Vəziyyət', 'Partner bağlı deyil']];
  if (q?.loss != null) rows.push(['Paket itkisi', `${q.loss.toFixed(1)}%`]);
  if (q?.codec) rows.push(['Kodek', q.codec]);
  if (q?.limit) rows.push(['Məhdudiyyət', { bandwidth: 'İnternet sürəti', cpu: 'Prosessor', other: 'Digər' }[q.limit] || q.limit]);
  el.qualityList.replaceChildren(...rows.flatMap(([k, v]) => [
    Object.assign(document.createElement('dt'), { textContent: k }),
    Object.assign(document.createElement('dd'), { textContent: v }),
  ]));
}

// =====================================================================
// Reaksiyalar
// =====================================================================
const trayBtn = (emoji, label, key, fn, cls = '') => {
  const b = document.createElement('button');
  b.type = 'button';
  b.className = cls;
  b.setAttribute('role', 'menuitem');
  b.setAttribute('aria-label', label);
  b.title = label;
  b.append(Object.assign(document.createElement('span'), { textContent: emoji }));
  if (key) b.append(Object.assign(document.createElement('kbd'), { textContent: key }));
  b.onclick = fn;
  return b;
};
const rowOf = (cls, kids) => { const d = document.createElement('div'); d.className = cls; d.append(...kids); return d; };
el.reactTray.replaceChildren(
  rowOf('tray-row', REACTIONS.map((e, i) => trayBtn(e, `Reaksiya ${e}`, String(i + 1), () => sendReaction(i)))),
  rowOf('tray-row big', [
    trayBtn('🎉', 'Konfeti — tam ekran', '9', () => sendFx('confetti'), 'wide'),
    trayBtn('💕', 'Ürək yağışı', '0', () => sendFx('hearts'), 'wide'),
    trayBtn('🎆', 'Fişəng', '', () => sendFx('fireworks'), 'wide'),
    trayBtn('👉', 'Partnyoru dürt', 'D', () => sendNudge(), 'wide'),
  ]),
);

const reactTimes = [];
function sendReaction(i) {
  const now = Date.now();
  while (reactTimes.length && now - reactTimes[0] > 2000) reactTimes.shift();
  if (reactTimes.length >= 6) return; // spam olmasın
  reactTimes.push(now);
  showReaction(REACTIONS[i], 'Sən');
  send({ type: 'react', i });
}

function showReaction(emoji, who) {
  if (el.reactLayer.childElementCount > 24) return;
  const f = document.createElement('div');
  f.className = 'float';
  f.style.left = `${8 + Math.random() * 80}%`;
  f.style.setProperty('--dx', `${Math.round(Math.random() * 120 - 60)}px`);
  f.append(Object.assign(document.createElement('b'), { textContent: emoji }),
    Object.assign(document.createElement('small'), { textContent: who }));
  const done = () => f.remove();
  f.addEventListener('animationend', done, { once: true });
  setTimeout(done, 4000);
  el.reactLayer.append(f);
}

// =====================================================================
// Böyük reaksiyalar: konfeti, ürək yağışı, fişəng (canvas, yalnız oynayanda işləyir)
// =====================================================================
const FX_KINDS = new Set(['confetti', 'hearts', 'fireworks']);
const FX = { parts: [], raf: 0, ctx: null, w: 0, h: 0, last: 0 };
const FX_COLORS = ['#ff4d6d', '#ffd166', '#06d6a0', '#4cc9f0', '#b388ff', '#ff9e00', '#ffffff'];
const HEARTS = ['❤️', '💕', '💖', '💗', '💘'];
function fxCanvas() {
  const c = el.fx;
  const r = el.stage.getBoundingClientRect();
  const dpr = Math.min(2, window.devicePixelRatio || 1);
  if (c.width !== Math.round(r.width * dpr) || c.height !== Math.round(r.height * dpr)) {
    c.width = Math.round(r.width * dpr);
    c.height = Math.round(r.height * dpr);
  }
  FX.w = r.width; FX.h = r.height;
  FX.ctx = c.getContext('2d');
  FX.ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
}
const rnd = (a, b) => a + Math.random() * (b - a);
function fxAdd(p) { if (FX.parts.length < 900) FX.parts.push({ age: 0, rot: 0, vr: 0, g: 0, ...p }); }
function playFx(kind, at) {
  if (document.hidden || (kind !== 'burst' && !el.fxCheck.checked)) return;
  fxCanvas();
  const { w, h } = FX;
  if (kind === 'confetti') {
    for (let i = 0; i < 220; i++) fxAdd({ shape: 'rect', x: rnd(0, w), y: rnd(-h * 0.5, -10), vx: rnd(-1.5, 1.5), vy: rnd(2, 5), g: 0.05,
      rot: rnd(0, 6.28), vr: rnd(-0.2, 0.2), size: rnd(6, 11), color: FX_COLORS[i % FX_COLORS.length], life: rnd(3.2, 4.6), sway: rnd(0, 6.28) });
  } else if (kind === 'hearts') {
    for (let i = 0; i < 46; i++) fxAdd({ shape: 'emoji', ch: HEARTS[i % HEARTS.length], x: rnd(0, w), y: h + rnd(10, h * 0.6), vx: 0, vy: rnd(-4.2, -2.2),
      size: rnd(22, 46), life: rnd(3.4, 4.8), sway: rnd(0, 6.28) });
  } else if (kind === 'fireworks') {
    for (let b = 0; b < 5; b++) {
      const cx = rnd(w * 0.15, w * 0.85), cy = rnd(h * 0.15, h * 0.5), col = FX_COLORS[b % FX_COLORS.length], delay = b * 0.35;
      for (let i = 0; i < 70; i++) {
        const a = (i / 70) * 6.283, sp = rnd(1.5, 5.5);
        fxAdd({ shape: 'spark', x: cx, y: cy, vx: Math.cos(a) * sp, vy: Math.sin(a) * sp, g: 0.045, size: rnd(1.6, 3), color: col, life: rnd(1.4, 2.2), delay });
      }
    }
  } else if (kind === 'burst' && at) {
    for (let i = 0; i < 16; i++) {
      const a = rnd(0, 6.283), sp = rnd(1.5, 4.5);
      fxAdd({ shape: 'emoji', ch: HEARTS[i % HEARTS.length], x: at.x, y: at.y, vx: Math.cos(a) * sp, vy: Math.sin(a) * sp - 1.5, g: 0.04, size: rnd(18, 30), life: rnd(1.1, 1.6) });
    }
  }
  el.fx.classList.remove('hidden');
  if (!FX.raf) { FX.last = performance.now(); FX.raf = requestAnimationFrame(fxTick); }
}
function fxTick(now) {
  const dt = Math.min(0.05, (now - FX.last) / 1000);
  FX.last = now;
  const k = dt * 60; // 60 fps-ə normallaşdırılmış addım
  const ctx = FX.ctx;
  ctx.clearRect(0, 0, FX.w, FX.h);
  FX.parts = FX.parts.filter((p) => {
    if (p.delay > 0) { p.delay -= dt; return true; }
    p.age += dt;
    if (p.age > p.life) return false;
    p.vy += p.g * k;
    if (p.shape === 'spark') { p.vx *= 0.985 ** k; p.vy *= 0.985 ** k; }
    const sway = p.sway !== undefined ? Math.sin(p.age * 3 + p.sway) * (p.shape === 'emoji' ? 0.8 : 1.2) : 0;
    p.x += (p.vx + sway) * k;
    p.y += p.vy * k;
    p.rot += p.vr * k;
    const fade = Math.min(1, (p.life - p.age) / 0.6);
    ctx.globalAlpha = Math.max(0, fade);
    if (p.shape === 'rect') {
      ctx.save(); ctx.translate(p.x, p.y); ctx.rotate(p.rot); ctx.fillStyle = p.color;
      ctx.fillRect(-p.size / 2, -p.size / 4, p.size, p.size / 2 * (0.6 + 0.4 * Math.abs(Math.sin(p.age * 8 + p.sway)))); ctx.restore();
    } else if (p.shape === 'emoji') {
      ctx.font = `${p.size}px "Segoe UI Emoji", "Apple Color Emoji", "Noto Color Emoji", sans-serif`;
      ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
      ctx.fillText(p.ch, p.x, p.y);
    } else {
      ctx.fillStyle = p.color; ctx.shadowColor = p.color; ctx.shadowBlur = 8;
      ctx.beginPath(); ctx.arc(p.x, p.y, p.size, 0, 6.283); ctx.fill(); ctx.shadowBlur = 0;
    }
    return true;
  });
  ctx.globalAlpha = 1;
  if (FX.parts.length) FX.raf = requestAnimationFrame(fxTick);
  else { FX.raf = 0; ctx.clearRect(0, 0, FX.w, FX.h); el.fx.classList.add('hidden'); }
}
const fxTimes = [];
const limited = (arr, n, ms) => { const now = Date.now(); while (arr.length && now - arr[0] > ms) arr.shift(); if (arr.length >= n) return true; arr.push(now); return false; };
function sendFx(kind) {
  if (!FX_KINDS.has(kind) || limited(fxTimes, 2, 3000)) return;
  playFx(kind);
  send({ type: 'fx', k: kind });
  togglePop(null, null, false);
}
const fxInTimes = [];
function onPeerFx(kind) {
  if (!FX_KINDS.has(kind) || limited(fxInTimes, 3, 3000)) return;
  playFx(kind);
}

// ---------- Dürt 👉 və ürək 💗 ----------
const nudgeTimes = [];
function sendNudge() {
  togglePop(null, null, false);
  if (!S.admitted || limited(nudgeTimes, 1, 3000)) return;
  send({ type: 'nudge' });
  showToast('Sən', `👉 ${S.peerName} dürtüldü`, true);
}
const nudgeInTimes = [];
function onNudge() {
  if (limited(nudgeInTimes, 1, 2500)) return;
  el.room.classList.remove('shake');
  void el.room.offsetWidth;
  el.room.classList.add('shake');
  setTimeout(() => el.room.classList.remove('shake'), 700);
  Sound.play('nudge');
  showToast(S.peerName, '👉 səni dürtdü!');
  sys(`👉 ${S.peerName} səni dürtdü`);
}
const heartTimes = [];
function sendHeart(e) {
  if (!S.admitted || limited(heartTimes, 4, 2000)) return;
  const r = el.stage.getBoundingClientRect();
  playFx('burst', { x: e.clientX - r.left, y: e.clientY - r.top });
  send({ type: 'heart' });
}
function onHeart() {
  // ürəklər mənim kameramın üzərindən partlayır
  const r = el.stage.getBoundingClientRect();
  const t = (el.localTile.offsetParent ? el.localTile : el.stage).getBoundingClientRect();
  playFx('burst', { x: t.left + t.width / 2 - r.left, y: t.top + t.height / 2 - r.top });
  showReaction('💗', S.peerName);
}

// =====================================================================
// Çat
// =====================================================================
const heartInTimes = [];
const MY_MSGS = []; // { id, li } — "oxundu" işarəsi üçün
let msgSeq = 0;
function sendChat(text) {
  text = text.trim().slice(0, 2000);
  if (!text) return false;
  if (!S.conn?.open || !S.admitted) { sys('Partner hələ qoşulmayıb.', 'warn'); return false; }
  const id = `${randomHex(3)}${(++msgSeq).toString(36)}`;
  send({ type: 'chat', text, id });
  const li = addMsg(S.name, text, true);
  MY_MSGS.push({ id, li });
  if (MY_MSGS.length > MAX_CHAT_ITEMS) MY_MSGS.shift();
  S.typingSent = 0;
  return true;
}
el.chatForm.onsubmit = (e) => {
  e.preventDefault();
  if (sendChat(el.chatInput.value)) el.chatInput.value = '';
};

function onChat(text, id) {
  hideTyping();
  addMsg(S.peerName, text, false);
  const open = el.room.classList.contains('chat-open');
  if (!open) {
    S.unread++;
    el.unread.textContent = S.unread > 9 ? '9+' : String(S.unread);
    el.unread.classList.remove('hidden');
    showToast(S.peerName, text);
  }
  if (!open || document.hidden) Sound.play('msg');
  if (typeof id === 'string' && /^[a-z0-9]{1,16}$/.test(id)) { S.lastInId = id; flushRead(); }
}
// Mesaj ekranda göründüsə (çat açıq və ya film üstündə baloncuk) — "oxundu" göndər
function flushRead() {
  if (!S.lastInId || S.lastInId === S.readSent || document.hidden || !S.admitted) return;
  S.readSent = S.lastInId;
  send({ type: 'read', id: S.lastInId });
}
document.addEventListener('visibilitychange', flushRead);
function onRead(id) {
  const i = MY_MSGS.findIndex((m) => m.id === id);
  if (i < 0) return;
  for (const m of MY_MSGS.splice(0, i + 1)) {
    m.li.classList.add('read');
    const st = m.li.querySelector('.st');
    if (st) { st.textContent = '✓✓'; st.title = 'Oxundu'; }
  }
}

// "yazır…" göstəricisi
function onTypingInput(input) {
  if (!input.value.trim() || !S.admitted) return;
  const now = Date.now();
  if (now - (S.typingSent || 0) > 2000) { S.typingSent = now; send({ type: 'typing' }); }
}
el.chatInput.addEventListener('input', () => onTypingInput(el.chatInput));
el.quickInput.addEventListener('input', () => onTypingInput(el.quickInput));
let typingTimer = null;
function onTyping() {
  el.typingText.textContent = `${S.peerName} yazır…`;
  el.typing.classList.remove('hidden');
  S.peerTyping = true;
  renderChatPeer();
  if (!el.room.classList.contains('chat-open') && !document.getElementById('typingBubble')) {
    const t = document.createElement('div');
    t.className = 'toast typing-bubble';
    t.id = 'typingBubble';
    t.append(miniAvatar(S.peerName),
      Object.assign(document.createElement('span'), { className: 'dots', innerHTML: '<i></i><i></i><i></i>' }));
    el.toasts.append(t);
  }
  clearTimeout(typingTimer);
  typingTimer = setTimeout(hideTyping, 3500);
}
function hideTyping() {
  clearTimeout(typingTimer);
  el.typing.classList.add('hidden');
  document.getElementById('typingBubble')?.remove();
  S.peerTyping = false;
  renderChatPeer();
}

// Film üstündə tez mesaj (Enter)
function openQuickChat() {
  if (!S.admitted || el.room.classList.contains('chat-open')) return false;
  el.quickChat.classList.remove('hidden');
  el.quickInput.focus();
  wake();
  return true;
}
function closeQuickChat() {
  el.quickChat.classList.add('hidden');
  el.quickInput.value = '';
  if (document.activeElement === el.quickInput) el.quickInput.blur();
}
el.quickChat.onsubmit = (e) => {
  e.preventDefault();
  if (el.quickInput.value.trim() && sendChat(el.quickInput.value)) showToast('Sən', el.quickInput.value.trim(), true);
  closeQuickChat();
};
el.quickInput.addEventListener('keydown', (e) => { if (e.key === 'Escape') { e.stopPropagation(); closeQuickChat(); } });
el.quickInput.addEventListener('blur', () => setTimeout(() => { if (document.activeElement !== el.quickInput) closeQuickChat(); }, 120));

// Emoji seçici
const EMOJIS = ['😂', '🤣', '😊', '😍', '🥰', '😘', '😎', '🤔', '😮', '😱', '😢', '😭', '😡', '🥺', '😴', '🤤',
  '👍', '👎', '👏', '🙏', '🤝', '💪', '👀', '🙈', '❤️', '💕', '💔', '🔥', '✨', '🎉', '🍿', '🎬',
  '🍕', '🍫', '🥤', '☕', '🌙', '⭐', '💤', '👻', '🤯', '🥳', '😅', '🙃', '😏', '🤗', '🫶', '💯'];
el.emojiPop.replaceChildren(...EMOJIS.map((e) => {
  const b = Object.assign(document.createElement('button'), { type: 'button', textContent: e });
  b.setAttribute('aria-label', e);
  b.onclick = () => {
    const i = el.chatInput;
    const [a, z] = [i.selectionStart ?? i.value.length, i.selectionEnd ?? i.value.length];
    i.value = (i.value.slice(0, a) + e + i.value.slice(z)).slice(0, 2000);
    i.focus();
    i.setSelectionRange(a + e.length, a + e.length);
  };
  return b;
}));

function addMsg(who, text, me) {
  const li = document.createElement('li');
  if (me) li.className = 'me';
  const w = Object.assign(document.createElement('span'), {
    className: 'who',
    textContent: `${who} · ${new Date().toLocaleTimeString('az-AZ', { hour: '2-digit', minute: '2-digit', hour12: false })}`,
  });
  li.append(w, document.createTextNode(text)); // textContent → HTML injection yoxdur
  if (me) li.append(Object.assign(document.createElement('span'), { className: 'st', textContent: '✓', title: 'Göndərildi' }));
  appendMsg(li);
  return li;
}
function sys(text, kind) {
  appendMsg(Object.assign(document.createElement('li'), { className: `sys ${kind || ''}`, textContent: text }));
}
function appendMsg(li) {
  const m = el.messages;
  const atBottom = m.scrollHeight - m.scrollTop - m.clientHeight < 40;
  m.append(li);
  while (m.childElementCount > MAX_CHAT_ITEMS) m.firstElementChild.remove();
  if (atBottom) m.scrollTop = m.scrollHeight;
}

function showToast(who, text, mine = false) {
  const t = document.createElement('div');
  t.className = `toast${mine ? ' mine' : ''}`;
  const body = document.createElement('div');
  body.append(Object.assign(document.createElement('b'), { textContent: who }), document.createTextNode(text.slice(0, 220)));
  t.append(miniAvatar(who), body);
  t.onclick = () => toggleChat(true);
  const typing = document.getElementById('typingBubble');
  el.toasts.insertBefore(t, typing);
  while (el.toasts.childElementCount > 4) el.toasts.firstElementChild.remove();
  setTimeout(() => { t.classList.add('out'); setTimeout(() => t.remove(), 450); }, mine ? 3500 : 7000);
}

function toggleChat(force) {
  const open = force ?? !el.room.classList.contains('chat-open');
  el.room.classList.toggle('chat-open', open);
  el.chatBtn.setAttribute('aria-pressed', String(open));
  if (open) {
    S.unread = 0;
    el.unread.classList.add('hidden');
    el.toasts.replaceChildren();
    closeQuickChat();
    flushRead();
    el.messages.scrollTop = el.messages.scrollHeight;
    setTimeout(() => el.chatInput.focus(), 50);
  } else if (document.activeElement === el.chatInput) {
    el.chatInput.blur();
  }
  wake();
}

// =====================================================================
// UI vəziyyəti
// =====================================================================
function render() {
  if (!S.inRoom) return;
  const screen = S.remoteScreen || S.screenStream || null;
  if (!screen) S.pinCam = S.peerPinned = false;
  const camLive = S.admitted && !!S.remoteCam && S.remoteVideoOn;
  const pinned = !!screen && S.pinCam;
  // Böyük ekran: film (və ya yer dəyişəndə partnyorun kamerası); heç nə paylaşılmırsa — partnyorun kamerası (Meet kimi)
  const big = screen && !pinned ? screen : camLive ? S.remoteCam : null;
  setSrc(el.stageVideo, big);
  const camStage = S.admitted && (!screen || pinned);
  el.stage.classList.toggle('cam-mode', camStage);
  // Film rejimi: kameralar yuxarı zolaqda, pleyer + düymələr aşağıda bir sırada, film qalan hissəni doldurur
  el.room.classList.toggle('screen-mode', !!screen && !pinned);
  el.stageAvatar.classList.toggle('hidden', !(camStage && !camLive));
  el.stageLabel.classList.toggle('hidden', !camStage);
  el.stageMicOff.classList.toggle('hidden', S.remoteMicOn);
  el.placeholder.classList.toggle('hidden', S.admitted || !!screen);
  renderPlaceholder();

  // Kiçik pəncərə: film gedəndə partnyorun kamerası; yer dəyişəndə isə film
  const tileOn = S.admitted && !!screen;
  el.remoteTile.classList.toggle('hidden', !tileOn);
  el.remoteTile.classList.toggle('pinned', pinned);
  setSrc(el.remoteCam, tileOn ? (pinned ? screen : S.remoteCam) : null);
  el.remoteAvatar.classList.toggle('hidden', pinned || camLive);
  el.remoteLabel.textContent = pinned ? 'Film' : S.peerName;
  el.remoteMicOff.classList.toggle('hidden', pinned || S.remoteMicOn);

  // Səs: video elementlərindən asılı deyil (yer dəyişmə səsi kəsmir)
  setSrc(el.voiceAudio, S.admitted ? S.remoteCam : null);
  setSrc(el.filmAudio, S.remoteScreen); // öz paylaşımımın səsi burada çalınmır (təkrar eşidilməsin)

  renderFilmBar();
  renderChatPeer();
  ambientTick();
  if (!S.remoteScreen && !mediaLocal() && M.st) M.st = null;
  renderMedia();
  layoutBars();
  tuneCamSender();
  el.localAvatar.classList.toggle('hidden', S.camOn);
  el.localMicOff.classList.toggle('hidden', micLive());

  el.micBtn.setAttribute('aria-pressed', String(micLive()));
  setIcon(el.micBtn, micLive() ? 'mic' : 'mic-off');
  el.camBtn.setAttribute('aria-pressed', String(S.camOn));
  setIcon(el.camBtn, S.camOn ? 'cam' : 'cam-off');

  el.shareBtn.disabled = !canShare;
  el.shareBtn.classList.toggle('active', !!S.screenStream);
  setIcon(el.shareBtn, S.screenStream ? 'share-off' : 'share');
  el.shareLabel.textContent = S.screenStream ? 'Dayandır' : 'Ekranı paylaş';
  el.shareBtn.title = S.screenStream ? 'Paylaşımı dayandır (S)' : 'Ekranı paylaş (S)';
  if (!screen) document.body.classList.remove('idle');
}

// Kamera ↔ film yer dəyişməsi (kiçik pəncərəyə klik və ya P)
function togglePin(force) {
  if (!S.admitted || !(S.remoteScreen || S.screenStream)) return;
  S.pinCam = force ?? !S.pinCam;
  send({ type: 'pin', on: S.pinCam });
  render();
  wake();
}

function renderPlaceholder() {
  let title, text, code = false, share = false;
  if (S.denied) {
    title = 'Qoşulma rədd edildi';
    text = 'Otaq sahibi səni qəbul etmədi. Çıx və kodu yoxla.';
  } else if (S.admitted) {
    title = 'Hər şey hazırdır 🍿';
    text = canShare ? 'Filmi aç və ekranı paylaş — və ya partnyorunun paylaşmasını gözlə.' : 'Partnyorun ekranı paylaşanda film burada görünəcək.';
    share = canShare;
  } else if (S.role === 'guest' && S.conn?.open) {
    title = 'Təsdiq gözlənilir';
    text = 'Otaq sahibi səni qəbul etməlidir.';
  } else if (S.role === 'host') {
    title = 'Partner gözlənilir';
    text = 'Bu kodu partnyoruna göndər:';
    code = true;
  } else {
    title = 'Qoşulur…';
    text = 'Otağa bağlantı qurulur.';
    code = true;
  }
  el.phTitle.textContent = title;
  el.phText.textContent = text;
  el.phCode.classList.toggle('hidden', !code);
  el.phShare.classList.toggle('hidden', !share);
}

function setSrc(video, stream) {
  if (video.srcObject !== stream) {
    video.srcObject = stream;
    if (stream) video.play().catch(() => {});
  }
}

function setStatus(text, kind) {
  S.statusBase = text;
  el.status.className = `status ${kind || ''}`;
  showRetryCountdown();
}
el.status.addEventListener('click', () => { if (S.retryAt) retryNow(); });
// Status üzərinə gələndə: hansı siqnal yolları işləyir (PeerJS serveri / ehtiyat Nostr relay-ləri)
window.WPSignal?.onStatus((st) => {
  el.status.title = `Server: ${st.server ? '✓ PeerJS' : '✗ PeerJS'} · Ehtiyat: ${st.relays}/${st.total} relay`
    + (!st.server && st.relays ? '\nPeerJS serveri cavab vermir — ehtiyat kanal işləyir.' : '');
});

// ---------- Səs səviyyələri ----------
function applyVolumes() {
  const clamp = (x) => (Number.isFinite(x) ? Math.min(1, Math.max(0, x)) : 1);
  const v = clamp(Number(store.get('wp-vol', '1')));
  const p = clamp(Number(store.get('wp-voice', '1')));
  el.volume.value = v;
  el.voiceVolume.value = p;
  el.filmAudio.volume = v;
  el.voiceAudio.volume = p;
  el.volumeOut.textContent = `${Math.round(v * 100)}%`;
  el.voiceOut.textContent = `${Math.round(p * 100)}%`;
}
el.volume.oninput = () => { store.set('wp-vol', el.volume.value); applyVolumes(); };
el.voiceVolume.oninput = () => { store.set('wp-voice', el.voiceVolume.value); applyVolumes(); };

// ---------- Popover və modallar ----------
const POPS = [[el.reactBtn, el.reactTray], [el.volBtn, el.volPop], [el.qualityBtn, el.qualityPop], [el.emojiBtn, el.emojiPop],
  [el.settingsBtn, el.settingsPop], [el.avatarBtn, el.avatarPop]];
function setPops(pop, open) {
  for (const [b, p] of POPS) {
    const on = p === pop && open;
    p.classList.toggle('hidden', !on);
    b.setAttribute('aria-expanded', String(on));
  }
}
function togglePop(btn, pop, force) {
  const open = pop ? (force ?? pop.classList.contains('hidden')) : false;
  setPops(pop, open);
  if (open && pop === el.qualityPop) pollStats();
  wake();
}
const anyPopOpen = () => POPS.some(([, p]) => !p.classList.contains('hidden'));
for (const [b, p] of POPS) b.onclick = (e) => { e.stopPropagation(); togglePop(b, p); };
document.addEventListener('mousedown', (e) => {
  if (!e.target.closest?.('.pop-wrap') && anyPopOpen()) togglePop(null, null, false);
});

let lastFocus = null;
function showModal(m) {
  lastFocus = document.activeElement;
  m.classList.remove('hidden');
  document.body.classList.remove('idle');
}
function hideModal(m) {
  if (m.classList.contains('hidden')) return;
  m.classList.add('hidden');
  if (lastFocus?.isConnected) lastFocus.focus();
}
const openModal = () => [el.admit, el.picker, el.help].find((m) => !m.classList.contains('hidden'));
el.helpBtn.onclick = () => showModal(el.help);
el.helpClose.onclick = () => hideModal(el.help);
el.help.addEventListener('mousedown', (e) => e.target === el.help && hideModal(el.help));

// ---------- Düymələr ----------
el.micBtn.onclick = () => toggleMic();
el.camBtn.onclick = () => toggleCam();
el.shareBtn.onclick = () => toggleShare();
el.phShare.onclick = () => toggleShare();
el.chatBtn.onclick = () => toggleChat();
el.chatClose.onclick = () => toggleChat(false);
el.fsBtn.onclick = () => toggleFullscreen();
el.stageVideo.ondblclick = (e) => {
  if (filmCtl()) return;
  if (el.stage.classList.contains('cam-mode') && S.admitted) sendHeart(e); // partnyorun kamerasına iki klik → 💗
  else toggleFullscreen();
};
let tileClickTimer = null;
el.remoteTile.addEventListener('click', (e) => {
  if (e.target === el.tileGrip) return;
  clearTimeout(tileClickTimer);
  tileClickTimer = setTimeout(() => togglePin(), 230); // iki klikdən ayırmaq üçün
});
el.remoteTile.addEventListener('dblclick', (e) => {
  clearTimeout(tileClickTimer);
  if (!S.pinCam) sendHeart(e); // tile-da kamera var → ürək
  else togglePin();
});

const TILE_MIN = 160;
function applyTileWidth(w) {
  const max = Math.max(TILE_MIN, Math.min(window.innerWidth * 0.62, 1100));
  const v = Math.round(Math.min(max, Math.max(TILE_MIN, w || 320)));
  el.cams.style.setProperty('--tile-w', `${v}px`);
  el.stage.style.setProperty('--tile-w', `${v}px`);
  return v;
}
let tileW = applyTileWidth(Number(store.get('wp-tile-w', '320')));
window.addEventListener('resize', () => applyTileWidth(tileW));
el.tileGrip.addEventListener('click', (e) => e.stopPropagation());
el.tileGrip.addEventListener('pointerdown', (e) => {
  e.preventDefault();
  e.stopPropagation();
  const x0 = e.clientX, y0 = e.clientY, w0 = el.remoteTile.getBoundingClientRect().width;
  try { el.tileGrip.setPointerCapture(e.pointerId); } catch {}
  el.remoteTile.classList.add('resizing');
  // Künc solda-aşağıdadır: sola və ya aşağı dartmaq böyüdür
  const move = (ev) => { tileW = applyTileWidth(w0 + Math.max(x0 - ev.clientX, ((ev.clientY - y0) * 16) / 9)); };
  const up = () => {
    el.tileGrip.removeEventListener('pointermove', move);
    el.remoteTile.classList.remove('resizing');
    store.set('wp-tile-w', String(tileW));
  };
  el.tileGrip.addEventListener('pointermove', move);
  el.tileGrip.addEventListener('pointerup', up, { once: true });
  el.tileGrip.addEventListener('pointercancel', up, { once: true });
});
el.camsToggle.onclick = () => toggleCams();
el.soundBtn.onclick = () => toggleSound();
el.roomChip.onclick = () => copyText(inviteText(S.room), el.roomChip);
el.phCode.onclick = () => copyText(inviteText(S.room), el.phCode);
el.leaveBtn.onclick = leave;

function toggleFullscreen() {
  if (document.fullscreenElement) document.exitFullscreen().catch(() => {});
  else el.room.requestFullscreen().catch(() => {}); // bütün otaq: dock və çat da görünsün
}
document.addEventListener('fullscreenchange', () => {
  const fs = !!document.fullscreenElement;
  setIcon(el.fsBtn, fs ? 'min' : 'max');
  el.fsBtn.title = fs ? 'Tam ekrandan çıx (F)' : 'Tam ekran (F)';
});

function toggleCams() {
  const hidden = el.cams.classList.toggle('collapsed');
  el.camsToggle.setAttribute('aria-pressed', String(!hidden));
  queueLayout();
}

function toggleSound() {
  Sound.on = !Sound.on;
  store.set('wp-sound', Sound.on ? '1' : '0');
  el.soundBtn.setAttribute('aria-pressed', String(Sound.on));
  setIcon(el.soundBtn, Sound.on ? 'bell' : 'bell-off');
  if (Sound.on) Sound.play('msg');
}
el.soundBtn.setAttribute('aria-pressed', String(Sound.on));
setIcon(el.soundBtn, Sound.on ? 'bell' : 'bell-off');

function leave() {
  S.leaving = true;
  clearTimeout(S.retryTimer);
  clearTimeout(S.reconnectTimer);
  stopShare();
  teardownPeer();
  S.localStream.getTracks().forEach((t) => t.stop());
  location.reload();
}
window.addEventListener('beforeunload', () => S.peer?.destroy()); // serverdə ID dərhal azad olsun

// =====================================================================
// Avtomatik gizlənən idarəetmə (film zamanı)
// =====================================================================
let idleTimer = null;
let hoverChrome = false;
function wake() {
  document.body.classList.remove('idle');
  clearTimeout(idleTimer);
  idleTimer = setTimeout(() => {
    if (!canIdle()) return;
    setPops(null, false); // açıq qalan reaksiya/səs paneli film zamanı ekranı tutmasın
    document.body.classList.add('idle');
  }, 3000);
}
const isTyping = (t) => !!t && (t.isContentEditable || t.tagName === 'TEXTAREA'
  || (t.tagName === 'INPUT' && !['range', 'checkbox', 'radio', 'button', 'submit'].includes(t.type)));
function canIdle() {
  const a = document.activeElement;
  return S.inRoom && !!(S.remoteScreen || S.screenStream) && !hoverChrome && !openModal()
    && !isTyping(a);
}
['mousemove', 'mousedown', 'wheel', 'touchstart', 'keydown'].forEach((ev) =>
  document.addEventListener(ev, wake, { passive: true }));
for (const node of [el.dock, document.querySelector('.topbar'), el.cams]) {
  node.addEventListener('mouseenter', () => { hoverChrome = true; wake(); });
  node.addEventListener('mouseleave', () => { hoverChrome = false; wake(); });
}

// =====================================================================
// Klaviatura qısayolları (fiziki düymə — klaviatura dilindən asılı deyil)
// =====================================================================
// Siçanla basılan düymə fokusda qalmasın: sonra basılan Enter/Space qısayolları həmin düyməni təkrar işə salmasın
document.addEventListener('click', (e) => {
  const btn = e.detail > 0 && S.inRoom ? e.target.closest?.('button') : null;
  if (btn && document.activeElement === btn) btn.blur();
}, true); // capture: popover düymələri stopPropagation edir
document.addEventListener('keydown', (e) => {
  if (!S.inRoom) return;
  const t = e.target;
  // Film klaviaturanı "tutubsa" — düymələr filmə gedir (Space = pauza, oxlar = irəli/geri və s.)
  if (S.filmKeys && filmCtl() && !isTyping(t) && !openModal()) {
    forwardKey(e, 'keyDown');
    e.preventDefault();
    return;
  }
  if (e.ctrlKey || e.metaKey || e.altKey) return;
  if (e.key === 'Escape') {
    const m = openModal();
    if (m && m !== el.admit) { hideModal(m); return; }
    if (anyPopOpen()) { togglePop(null, null, false); return; }
    if (t?.tagName === 'INPUT') t.blur();
    return;
  }
  if (isTyping(t)) return; // səs slayderi fokusda olsa da qısayollar işləyir
  if (openModal()) return;
  if (mediaVisible() && !e.shiftKey && (e.code === 'Space' || e.code === 'ArrowLeft' || e.code === 'ArrowRight')) {
    if (t?.tagName === 'BUTTON' && e.code === 'Space') t.blur(); // fokusdakı düymə ikinci dəfə basılmasın
    if (e.code === 'Space') mediaCmd('toggle');
    else mediaCmd('seek', e.code === 'ArrowLeft' ? -10 : 10);
    e.preventDefault();
    return;
  }
  const actions = {
    KeyM: toggleMic, KeyV: toggleCam, KeyS: toggleShare, KeyC: () => toggleChat(), KeyF: toggleFullscreen,
    KeyR: () => togglePop(el.reactBtn, el.reactTray), KeyK: toggleCams, KeyN: toggleSound, KeyP: () => togglePin(),
  };
  let handled = true;
  if (actions[e.code]) actions[e.code]();
  else if (/^(Digit|Numpad)[1-8]$/.test(e.code) && !e.shiftKey) sendReaction(Number(e.code.slice(-1)) - 1);
  else if ((e.code === 'Digit9' || e.code === 'Numpad9') && !e.shiftKey) sendFx('confetti');
  else if ((e.code === 'Digit0' || e.code === 'Numpad0') && !e.shiftKey) sendFx('hearts');
  else if (e.code === 'KeyD') sendNudge();
  else if ((e.key === 'Enter' || e.code === 'NumpadEnter') && t?.tagName !== 'BUTTON') handled = openQuickChat();
  else if (e.key === '?' || (e.code === 'Slash' && e.shiftKey)) showModal(el.help);
  else handled = false;
  if (handled) e.preventDefault();
});

// =====================================================================
// Başlanğıc
// =====================================================================
setQuality(null);
renderPreview();
startPreview().catch((e) => console.warn('preview', e));
if (el.nameInput.value) el.joinBtn.focus();
else el.nameInput.focus();

// =====================================================================
// Görünüş ayarları: ambient işıq, böyük reaksiyalar, çat başlığı
// =====================================================================
function renderChatPeer() {
  el.chatPeerName.textContent = S.admitted ? S.peerName : 'Çat';
  const st = !S.admitted ? 'partner gözlənilir' : S.peerTyping ? 'yazır…' : 'onlayn';
  el.chatPeerStatus.textContent = st;
  el.chatPeerStatus.className = !S.admitted ? '' : S.peerTyping ? 'typing-st' : 'on';
  el.chatPeerAvatar.classList.toggle('hidden', !S.admitted);
}

// Ambient: filmin kənar rəngləri səhnənin arxasına yayılır (32×18 piksel, saniyədə ~4 dəfə — demək olar ki, yük yoxdur)
el.ambientCheck.checked = store.get('wp-ambient') === '1';
el.fxCheck.checked = store.get('wp-fx') !== '0';
el.fxCheck.onchange = () => store.set('wp-fx', el.fxCheck.checked ? '1' : '0');
el.ambientCheck.onchange = () => { store.set('wp-ambient', el.ambientCheck.checked ? '1' : '0'); ambientTick(); };
const AMB = { timer: null, ctx: null };
function ambientOn() {
  const screen = S.remoteScreen || S.screenStream;
  return el.ambientCheck.checked && S.inRoom && !!screen && !S.pinCam && !document.hidden;
}
function ambientTick() {
  const on = ambientOn();
  el.ambient.classList.toggle('hidden', !on);
  if (on && !AMB.timer) AMB.timer = setInterval(ambientDraw, 250);
  if (!on && AMB.timer) { clearInterval(AMB.timer); AMB.timer = null; }
}
function ambientDraw() {
  if (!ambientOn()) { ambientTick(); return; }
  const v = el.stageVideo;
  if (v.readyState < 2) return;
  try {
    AMB.ctx ||= el.ambient.getContext('2d', { alpha: false });
    AMB.ctx.drawImage(v, 0, 0, el.ambient.width, el.ambient.height);
  } catch {}
}
document.addEventListener('visibilitychange', ambientTick);

paintMine();
paintPeer();
renderRecent();
renderLibrary();
renderChatPeer();

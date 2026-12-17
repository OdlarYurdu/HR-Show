// Watch Party — renderer (Electron və brauzerdə eyni kod işləyir)
//
// Otaq modeli (PeerJS):
//   otaq kodu "kino-ab12" → host ID "wparty-v1-kino-ab12"
//   İlk gələn bu ID-ni qeydiyyatdan keçirir (host). İkinci gələn "unavailable-id" xətası alır,
//   təsadüfi ID ilə qonaq kimi hosta qoşulur. Host çıxarsa, qonaq özü host olmağa çalışır.
//
// Bağlantılar:
//   DataConnection  → çat, ad, kamera vəziyyəti, ekran start/stop siqnalları
//   MediaCall "cam" → kamera + mikrofon (iki tərəfli)
//   MediaCall "screen" → ekran + sistem səsi (bir tərəfli, paylaşandan izləyənə)
'use strict';

const ID_PREFIX = 'wparty-v1-';
const ROOM_RE = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
const isDesktop = typeof window.desktop === 'object' && window.desktop !== null;

const $ = (s) => document.querySelector(s);
const el = {
  lobby: $('#lobby'), room: $('#room'), name: $('#nameInput'), roomInput: $('#roomInput'),
  camCheck: $('#camCheck'), join: $('#joinBtn'), random: $('#randomBtn'), lobbyError: $('#lobbyError'),
  status: $('#status'), roomCode: $('#roomCode'), copy: $('#copyBtn'), stage: $('#stage'),
  stageVideo: $('#stageVideo'), placeholder: $('#placeholder'),
  remoteCamBox: $('#remoteCamBox'), remoteCam: $('#remoteCam'), remoteAvatar: $('#remoteAvatar'),
  remoteLabel: $('#remoteLabel'), localCam: $('#localCam'), localAvatar: $('#localAvatar'),
  mic: $('#micBtn'), cam: $('#camBtn'), share: $('#shareBtn'), volume: $('#volume'),
  voiceVolume: $('#voiceVolume'), fs: $('#fsBtn'), chatToggle: $('#chatToggle'), leave: $('#leaveBtn'),
  chat: $('#chat'), messages: $('#messages'), chatForm: $('#chatForm'), chatInput: $('#chatInput'),
  picker: $('#picker'), pickerClose: $('#pickerClose'), sources: $('#sources'),
  audioOpt: $('#audioOpt'), audioCheck: $('#audioCheck'), pickerHint: $('#pickerHint'),
};

const S = {
  peer: null, role: null, conn: null,
  camCall: null, screenOut: null, screenIn: null,
  localStream: null, hasMic: false, hasCam: false, screenStream: null,
  remoteCam: null, remoteScreen: null, remoteVideoOn: false, peerReady: false,
  name: '', room: '', peerName: 'Partner',
  connectTimer: null, retryTimer: null, leaving: false,
};

// =====================================================================
// Lobby
// =====================================================================
const params = new URLSearchParams(location.search);
el.roomInput.value = params.get('room') || localStorage.getItem('wp-room') || '';
el.name.value = localStorage.getItem('wp-name') || '';
el.random.onclick = () => (el.roomInput.value = randomCode());
el.join.onclick = join;
[el.name, el.roomInput].forEach((i) => i.addEventListener('keydown', (e) => e.key === 'Enter' && join()));
el.copy.textContent = isDesktop ? '📋 Kodu kopyala' : '🔗 Linki kopyala';

if (!navigator.mediaDevices?.getDisplayMedia) {
  el.share.disabled = true;
  el.share.title = 'Bu cihaz ekran paylaşımını dəstəkləmir (yalnız izləyə bilərsən)';
}

function randomCode() {
  const words = ['kino', 'film', 'gece', 'popcorn', 'ulduz', 'deniz', 'sevgi', 'serial'];
  const r = () => Math.random().toString(36).slice(2, 6);
  return `${words[(Math.random() * words.length) | 0]}-${r()}${r()}`;
}

function normRoom(v) {
  return v.trim().toLowerCase().replace(/[\s_]+/g, '-').replace(/[^a-z0-9-]/g, '')
    .replace(/-+/g, '-').replace(/^-|-$/g, '');
}

async function join() {
  const name = el.name.value.trim();
  const room = normRoom(el.roomInput.value);
  el.lobbyError.textContent = '';
  if (!name) return (el.lobbyError.textContent = 'Adını yaz');
  if (room.length < 3 || room.length > 32 || !ROOM_RE.test(room))
    return (el.lobbyError.textContent = 'Otaq kodu: 3-32 simvol, latın hərfi, rəqəm və "-"');
  if (typeof Peer === 'undefined') return (el.lobbyError.textContent = 'PeerJS yüklənmədi');

  S.name = name.slice(0, 32);
  S.room = room;
  el.roomInput.value = room;
  localStorage.setItem('wp-name', S.name);
  localStorage.setItem('wp-room', room);
  el.join.disabled = true;

  await setupLocalMedia(el.camCheck.checked);

  if (!isDesktop) history.replaceState(null, '', `?room=${encodeURIComponent(room)}`);
  el.lobby.classList.add('hidden');
  el.room.classList.remove('hidden');
  el.roomCode.textContent = `Otaq: ${room}`;
  el.localAvatar.textContent = initial(S.name);
  render();
  startPeer();
}

// =====================================================================
// Lokal media (kamera/mikrofon). Cihaz yoxdursa "boş" track qoyuruq ki,
// WebRTC həmişə audio+video kanalı açsın və qarşı tərəfi qəbul edə bilək.
// =====================================================================
async function setupLocalMedia(withCam) {
  const audio = { echoCancellation: true, noiseSuppression: true, autoGainControl: true };
  const video = { width: { ideal: 640 }, height: { ideal: 360 }, frameRate: { ideal: 24 } };
  const stream = new MediaStream();
  let got = null;
  try {
    got = await navigator.mediaDevices.getUserMedia({ audio, video: withCam ? video : false });
  } catch (e) {
    console.warn('getUserMedia:', e);
    if (withCam) {
      try { got = await navigator.mediaDevices.getUserMedia({ audio }); } catch (e2) { console.warn(e2); }
    }
  }
  if (got) got.getTracks().forEach((t) => stream.addTrack(t));
  S.hasMic = stream.getAudioTracks().length > 0;
  S.hasCam = stream.getVideoTracks().length > 0;
  if (!S.hasMic) { stream.addTrack(silentAudioTrack()); sys('Mikrofon tapılmadı — yalnız eşidə bilərsən.', 'warn'); }
  if (!S.hasCam) stream.addTrack(blackVideoTrack());
  S.localStream = stream;
  el.localCam.srcObject = stream;
  updateLocalUI();
}

function silentAudioTrack() {
  const ctx = new AudioContext();
  const dst = ctx.createMediaStreamDestination();
  const osc = ctx.createOscillator();
  const gain = ctx.createGain();
  gain.gain.value = 0;
  osc.connect(gain).connect(dst);
  osc.start();
  const t = dst.stream.getAudioTracks()[0];
  t.enabled = false;
  return t;
}

function blackVideoTrack() {
  const c = Object.assign(document.createElement('canvas'), { width: 320, height: 180 });
  c.getContext('2d').fillRect(0, 0, 320, 180);
  const t = c.captureStream(1).getVideoTracks()[0];
  t.enabled = false;
  return t;
}

// =====================================================================
// PeerJS: host / guest
// =====================================================================
function newPeer(id) {
  const p = id ? new Peer(id, { debug: 0 }) : new Peer({ debug: 0 });
  p.on('call', (c) => p === S.peer && onIncomingCall(c));
  p.on('disconnected', () => {
    // Signaling server bağlantısı kəsildi. P2P (film, səs) davam edir; serverə yenidən qoşuluruq.
    if (p !== S.peer || p.destroyed || S.leaving) return;
    setTimeout(() => {
      if (p === S.peer && !p.destroyed && p.disconnected) {
        try { p.reconnect(); } catch (e) { console.warn(e); }
      }
    }, 2000);
  });
  return p;
}

function startPeer() {
  if (S.leaving) return;
  clearTimeout(S.retryTimer);
  teardownPeer();
  S.role = null;
  setStatus('Serverə qoşulur…', 'warn');

  const p = newPeer(ID_PREFIX + S.room);
  S.peer = p;
  p.on('open', () => {
    if (p !== S.peer) return;
    S.role = 'host';
    if (!S.conn) setStatus('Partner gözlənilir… otaq kodunu ona göndər', 'warn');
  });
  p.on('connection', (c) => p === S.peer && onIncomingConn(c));
  p.on('error', (err) => {
    if (p !== S.peer) return;
    if (err.type === 'unavailable-id') becomeGuest(); // otaqda artıq host var
    else onPeerError(err);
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
    setupConn(p.connect(ID_PREFIX + S.room, { reliable: true }));
  });
  p.on('connection', (c) => c.close()); // qonaq gələn data bağlantısı qəbul etmir
  p.on('error', (err) => {
    if (p !== S.peer) return;
    if (err.type === 'peer-unavailable') scheduleRetry(800 + Math.random() * 1500); // host yoxdur → host ol
    else onPeerError(err);
  });
}

function onPeerError(err) {
  console.warn('peer error:', err.type, err.message);
  if (err.type === 'browser-incompatible') return setStatus('Bu brauzer WebRTC dəstəkləmir', 'warn');
  if (['network', 'server-error', 'socket-error', 'socket-closed'].includes(err.type)) {
    // P2P bağlantı işləyirsə toxunmuruq — film davam edir
    if (!S.conn?.open) {
      setStatus('Serverə qoşulmaq olmur, yenidən cəhd edilir…', 'warn');
      scheduleRetry(4000);
    }
  }
}

function scheduleRetry(ms) {
  clearTimeout(S.retryTimer);
  S.retryTimer = setTimeout(startPeer, ms);
}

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
  if (S.conn?.open) {
    // Otaq doludur — üçüncü şəxsə bildir və bağla
    conn.on('open', () => {
      conn.send({ type: 'full' });
      setTimeout(() => conn.close(), 1000);
    });
    return;
  }
  closeConn(); // yarımçıq köhnə bağlantı varsa
  setupConn(conn);
}

function setupConn(conn) {
  S.conn = conn;
  clearTimeout(S.connectTimer);
  S.connectTimer = setTimeout(() => {
    if (S.conn !== conn || conn.open) return;
    if (S.role === 'guest') {
      sys('Otağa qoşulmaq alınmadı, yenidən cəhd edilir…', 'warn');
      scheduleRetry(500);
    } else {
      closeConn();
    }
  }, 20000);

  conn.on('open', () => {
    if (S.conn !== conn) return;
    clearTimeout(S.connectTimer);
    setStatus('✅ Bağlıdır', 'ok');
    send({ type: 'hello', name: S.name, video: camOn() });
    if (S.role === 'guest') callCam(); // kamera zəngini həmişə qonaq başladır
    if (S.screenStream) callScreen(); // artıq paylaşırdımsa, yeni gələnə göndər
    render();
  });
  conn.on('data', (d) => S.conn === conn && onData(d));
  conn.on('close', () => onConnClosed(conn));
  conn.on('error', (e) => console.warn('conn error:', e));
}

function onConnClosed(conn) {
  if (S.conn !== conn) return;
  const wasReady = S.peerReady;
  closeConn();
  if (S.leaving) return;
  if (wasReady) sys(`${S.peerName} otaqdan çıxdı.`);
  if (S.role === 'guest') {
    // Host getdi → biz host olmağa çalışırıq (partner geri qayıdanda bizə qoşulacaq)
    setStatus('Bağlantı kəsildi, yenidən qoşulur…', 'warn');
    scheduleRetry(800 + Math.random() * 1500);
  } else {
    setStatus('Partner gözlənilir…', 'warn');
  }
}

function closeConn() {
  clearTimeout(S.connectTimer);
  const c = S.conn;
  S.conn = null;
  for (const call of [S.camCall, S.screenIn, S.screenOut]) if (call) call.close();
  S.camCall = S.screenIn = S.screenOut = null;
  S.remoteCam = S.remoteScreen = null;
  S.remoteVideoOn = false;
  S.peerReady = false;
  if (c) c.close();
  render();
}

function send(msg) {
  if (S.conn?.open) S.conn.send(msg);
}

function onData(d) {
  if (!d || typeof d !== 'object') return;
  switch (d.type) {
    case 'hello':
      S.peerName = String(d.name || 'Partner').slice(0, 32);
      S.peerReady = true;
      S.remoteVideoOn = !!d.video;
      el.remoteLabel.textContent = S.peerName;
      el.remoteAvatar.textContent = initial(S.peerName);
      setStatus(`✅ ${S.peerName} ilə bağlıdır`, 'ok');
      sys(`${S.peerName} otağa qoşuldu 💜`);
      render();
      break;
    case 'chat':
      addMsg(S.peerName, String(d.text || '').slice(0, 2000), false);
      break;
    case 'media':
      S.remoteVideoOn = !!d.video;
      render();
      break;
    case 'screen-start':
      if (S.screenStream) {
        stopShare(false);
        sys(`${S.peerName} paylaşımı öz üzərinə götürdü.`);
      }
      break;
    case 'screen-stop':
      if (S.screenIn) S.screenIn.close();
      S.screenIn = null;
      S.remoteScreen = null;
      render();
      break;
    case 'full':
      S.leaving = true; // yenidən cəhd etmə
      clearTimeout(S.retryTimer);
      teardownPeer();
      setStatus('Otaq doludur', 'warn');
      sys('Bu otaqda artıq 2 nəfər var. Çıx və başqa kod seç.', 'warn');
      break;
  }
}

// =====================================================================
// Media zəngləri
// =====================================================================
function onIncomingCall(call) {
  if (!S.conn || call.peer !== S.conn.peer) return call.close(); // yalnız partnyordan
  const kind = call.metadata?.kind;

  if (kind === 'screen') {
    if (S.screenIn) S.screenIn.close();
    if (S.screenStream) stopShare(false);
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
    call.on('error', (e) => console.warn('screen call:', e));
    call.answer(); // yalnız qəbul edirik
    sys(`${S.peerName} ekranını paylaşır 🎬`);
  } else {
    if (S.camCall) S.camCall.close();
    S.camCall = call;
    wireCam(call);
    call.answer(S.localStream);
  }
}

function callCam() {
  if (!S.peer || !S.conn) return;
  const call = S.peer.call(S.conn.peer, S.localStream, { metadata: { kind: 'cam' } });
  S.camCall = call;
  wireCam(call);
}

function wireCam(call) {
  call.on('stream', (s) => {
    if (S.camCall !== call) return;
    S.remoteCam = s;
    render();
  });
  call.on('close', () => {
    if (S.camCall !== call) return;
    S.camCall = null;
    S.remoteCam = null;
    render();
  });
  call.on('error', (e) => console.warn('cam call:', e));
}

function callScreen() {
  if (!S.peer || !S.conn?.open || !S.screenStream) return;
  if (S.screenOut) S.screenOut.close();
  send({ type: 'screen-start' });
  const call = S.peer.call(S.conn.peer, S.screenStream, { metadata: { kind: 'screen' } });
  S.screenOut = call;
  call.on('close', () => S.screenOut === call && (S.screenOut = null));
  call.on('error', (e) => console.warn('screen out:', e));
  const pc = call.peerConnection;
  if (pc) {
    pc.addEventListener('connectionstatechange', () => {
      if (pc.connectionState === 'connected') tuneSenders(pc);
    });
  }
}

async function tuneSenders(pc) {
  for (const sender of pc.getSenders()) {
    if (sender.track?.kind !== 'video') continue;
    try {
      const p = sender.getParameters();
      if (!p.encodings?.length) continue;
      p.encodings[0].maxBitrate = 6_000_000; // ~6 Mbps: 1080p film üçün kifayətdir
      p.encodings[0].maxFramerate = 30;
      await sender.setParameters(p);
    } catch (e) {
      console.warn('bitrate:', e);
    }
  }
}

// =====================================================================
// Ekran paylaşımı
// =====================================================================
function startShare() {
  if (isDesktop) openPicker();
  else captureDisplay(true);
}

async function captureDisplay(wantAudio) {
  try {
    const opts = {
      video: { frameRate: { ideal: 30 }, width: { ideal: 1920 }, height: { ideal: 1080 } },
      // Film səsi üçün emal söndürülür; restrictOwnAudio — tətbiqin öz səsini (partnyorun səsi) çıxarır
      audio: wantAudio
        ? { echoCancellation: false, noiseSuppression: false, autoGainControl: false, restrictOwnAudio: true }
        : false,
    };
    if (!isDesktop) Object.assign(opts, { systemAudio: 'include', selfBrowserSurface: 'exclude', surfaceSwitching: 'include' });
    const stream = await navigator.mediaDevices.getDisplayMedia(opts);
    setupShare(stream, wantAudio);
  } catch (e) {
    if (e.name !== 'NotAllowedError' && e.name !== 'AbortError') sys('Ekran paylaşımı alınmadı: ' + e.message, 'warn');
  }
}

function setupShare(stream, wantAudio) {
  if (S.screenStream) stopShare();
  S.screenStream = stream;
  const v = stream.getVideoTracks()[0];
  if (v) {
    v.contentHint = 'motion'; // film: kəskinlikdən çox axıcılıq vacibdir
    v.onended = () => S.screenStream === stream && stopShare();
  }
  const a = stream.getAudioTracks()[0];
  if (wantAudio && !a) {
    sys(isDesktop
      ? '⚠️ Səs tutulmadı — yalnız görüntü gedir.'
      : '⚠️ Səs paylaşılmır! Tab seçərkən "Share tab audio" işarələ.', 'warn');
  }
  if (a && isDesktop && a.getSettings().restrictOwnAudio !== true) {
    sys('ℹ️ Sistem səsi paylaşılır. Partnyor öz səsini exo kimi eşidirsə, sən qulaqlıqla danışanda ' +
        '🗣️ səsini azalt və ya mikrofonu söndür.', 'warn');
  }
  callScreen();
  render();
}

function stopShare(notify = true) {
  const stream = S.screenStream;
  if (!stream) return;
  S.screenStream = null;
  stream.getTracks().forEach((t) => t.stop());
  if (S.screenOut) S.screenOut.close();
  S.screenOut = null;
  if (notify) send({ type: 'screen-stop' });
  render();
}

// ---------- Desktop ekran seçicisi ----------
let pickerKind = 'window';
document.querySelectorAll('.tab').forEach((tab) => {
  tab.onclick = () => {
    pickerKind = tab.dataset.kind;
    document.querySelectorAll('.tab').forEach((t) => t.classList.toggle('active', t === tab));
    loadSources();
  };
});
el.pickerClose.onclick = closePicker;
el.picker.onclick = (e) => e.target === el.picker && closePicker();
document.addEventListener('keydown', (e) => e.key === 'Escape' && closePicker());

function openPicker() {
  const win = window.desktop.platform === 'win32';
  el.audioOpt.classList.toggle('hidden', !win);
  el.pickerHint.textContent = win
    ? 'Pəncərə seçsən də, səs bütün sistemdən gəlir — başqa proqramların səsini (musiqi, bildiriş) söndür.'
    : 'Bu əməliyyat sistemində tətbiq sistem səsini paylaşa bilmir, yalnız görüntü gedəcək.';
  el.picker.classList.remove('hidden');
  loadSources();
}

function closePicker() {
  el.picker.classList.add('hidden');
}

async function loadSources() {
  el.sources.textContent = 'Yüklənir…';
  let list = [];
  try {
    list = await window.desktop.getSources();
  } catch (e) {
    el.sources.textContent = 'Mənbələr alınmadı: ' + e.message;
    return;
  }
  const items = list.filter((s) => (pickerKind === 'screen' ? s.isScreen : !s.isScreen));
  el.sources.textContent = items.length ? '' : 'Heç nə tapılmadı';
  for (const s of items) {
    const btn = document.createElement('button');
    btn.className = 'source';
    btn.title = s.name;
    let thumb;
    if (s.thumb) {
      thumb = document.createElement('img');
      thumb.src = s.thumb;
      thumb.alt = '';
    } else {
      thumb = document.createElement('div');
      thumb.className = 'noimg';
    }
    const label = document.createElement('span');
    label.textContent = s.name;
    btn.append(thumb, label);
    btn.onclick = () => pickSource(s.id);
    el.sources.append(btn);
  }
}

async function pickSource(id) {
  const audio = window.desktop.platform === 'win32' && el.audioCheck.checked;
  await window.desktop.selectSource(id, audio);
  closePicker();
  await captureDisplay(audio);
}

// =====================================================================
// UI
// =====================================================================
function render() {
  const stageSrc = S.remoteScreen || S.screenStream || null;
  setSrc(el.stageVideo, stageSrc);
  el.stageVideo.muted = !S.remoteScreen; // öz ekranımın səsini ikinci dəfə eşitməyək
  el.placeholder.classList.toggle('hidden', !!stageSrc);

  el.remoteCamBox.classList.toggle('hidden', !S.conn);
  setSrc(el.remoteCam, S.remoteCam);
  el.remoteAvatar.classList.toggle('hidden', !!S.remoteCam && S.remoteVideoOn);

  el.share.classList.toggle('active', !!S.screenStream);
  el.share.textContent = S.screenStream ? '⏹ Paylaşımı dayandır' : '🖥️ Ekranı paylaş';
}

function setSrc(video, stream) {
  if (video.srcObject !== stream) {
    video.srcObject = stream;
    if (stream) video.play().catch(() => {});
  }
}

const camOn = () => S.hasCam && S.localStream.getVideoTracks().some((t) => t.enabled);
const micOn = () => S.hasMic && S.localStream.getAudioTracks().some((t) => t.enabled);

function updateLocalUI() {
  el.mic.disabled = !S.hasMic;
  el.cam.disabled = !S.hasCam;
  el.mic.classList.toggle('off', !micOn());
  el.cam.classList.toggle('off', !camOn());
  el.localAvatar.classList.toggle('hidden', camOn());
}

el.mic.onclick = () => {
  if (!S.hasMic) return;
  const on = !micOn();
  S.localStream.getAudioTracks().forEach((t) => (t.enabled = on));
  updateLocalUI();
};
el.cam.onclick = () => {
  if (!S.hasCam) return;
  const on = !camOn();
  S.localStream.getVideoTracks().forEach((t) => (t.enabled = on));
  updateLocalUI();
  send({ type: 'media', video: on });
};
el.share.onclick = () => (S.screenStream ? stopShare() : startShare());
el.volume.oninput = () => (el.stageVideo.volume = +el.volume.value);
el.voiceVolume.oninput = () => (el.remoteCam.volume = +el.voiceVolume.value);
el.fs.onclick = () => (document.fullscreenElement ? document.exitFullscreen() : el.stage.requestFullscreen());
el.stageVideo.ondblclick = el.fs.onclick;
el.chatToggle.onclick = () => el.chat.classList.toggle('hidden');
el.leave.onclick = () => {
  S.leaving = true;
  clearTimeout(S.retryTimer);
  stopShare();
  teardownPeer();
  S.localStream?.getTracks().forEach((t) => t.stop());
  location.reload();
};
window.addEventListener('beforeunload', () => S.peer?.destroy()); // serverdə ID dərhal azad olsun

el.copy.onclick = async () => {
  const text = isDesktop
    ? S.room
    : `${location.origin}${location.pathname}?room=${encodeURIComponent(S.room)}`;
  try {
    await navigator.clipboard.writeText(text);
    flash(el.copy, '✔ Kopyalandı');
  } catch {
    prompt('Bunu partnyoruna göndər:', text);
  }
};

el.chatForm.onsubmit = (e) => {
  e.preventDefault();
  const text = el.chatInput.value.trim();
  if (!text) return;
  if (!S.conn?.open) return sys('Partner hələ qoşulmayıb.', 'warn');
  send({ type: 'chat', text });
  addMsg(S.name, text, true);
  el.chatInput.value = '';
};

function addMsg(who, text, me) {
  const li = document.createElement('li');
  if (me) li.className = 'me';
  const w = document.createElement('span');
  w.className = 'who';
  w.textContent = `${who} · ${new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}`;
  li.append(w, document.createTextNode(text)); // textContent → HTML injection yoxdur
  appendMsg(li);
}

function sys(text, kind) {
  const li = document.createElement('li');
  li.className = `sys ${kind || ''}`;
  li.textContent = text;
  appendMsg(li);
}

function appendMsg(li) {
  const atBottom = el.messages.scrollHeight - el.messages.scrollTop - el.messages.clientHeight < 40;
  el.messages.append(li);
  if (atBottom) el.messages.scrollTop = el.messages.scrollHeight;
}

function setStatus(text, kind) {
  el.status.textContent = text;
  el.status.className = `status ${kind || ''}`;
}

function flash(btn, text) {
  const old = btn.textContent;
  btn.textContent = text;
  setTimeout(() => (btn.textContent = old), 1500);
}

function initial(n) {
  return (n || '?').trim().charAt(0).toUpperCase() || '?';
}

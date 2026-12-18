// Watch Party — Reaksiyalar, böyük effektlər (konfeti, ürək, fişəng), dürt
'use strict';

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

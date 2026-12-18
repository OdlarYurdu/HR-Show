// Diaqnostika jurnalı: son hadisələr yaddaşda saxlanılır (fayla yazılmır, heç yerə göndərilmir).
// İstifadəçi "Diaqnostikanı kopyala" basanda mətn kimi verilir — problemi təsvir etmək üçün.
// Şəxsi məlumat yazılmır: saytların yalnız domeni, çat mesajları və tokenlər yox.
'use strict';

const MAX_LINES = 500;
const MAX_LEN = 400;
const lines = [];

function fmt(x) {
  if (x instanceof Error) return `${x.name}: ${x.message}`;
  if (typeof x === 'string') return x;
  try { return JSON.stringify(x); } catch { return String(x); }
}

// src: 'M' (main), 'R' (pəncərə), 'K' (Kino)
function log(src, ...parts) {
  const text = parts.map(fmt).join(' ').replace(/\s+/g, ' ').slice(0, MAX_LEN);
  lines.push(`${new Date().toISOString().slice(11, 23)} ${src} ${text}`);
  if (lines.length > MAX_LINES) lines.splice(0, lines.length - MAX_LINES);
}

// console.warn/error main-də də jurnala düşsün
function hookConsole() {
  for (const k of ['warn', 'error']) {
    const orig = console[k].bind(console);
    console[k] = (...a) => {
      // Node-un rədd edilmiş promise xəbərdarlıqları ayrıca, qısa şəkildə yazılır (main.js) — təkrarlamırıq
      if (!/^\(node:\d+\) UnhandledPromiseRejectionWarning/.test(String(a[0]))) log('M', `[${k}]`, ...a);
      orig(...a);
    };
  }
}

const hostOf = (u) => { try { return new URL(u).host || String(u).slice(0, 40); } catch { return '?'; } };

module.exports = { log, hookConsole, hostOf, lines: () => lines.slice() };

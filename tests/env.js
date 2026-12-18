// Testlər üçün ümumi parametrlər: yollar, portlar, (varsa) proxy
'use strict';
const path = require('path');
const fs = require('fs');

const ROOT = path.resolve(__dirname, '..');
const OUT = path.join(__dirname, 'output'); // ekran şəkilləri, diaqnostika nümunəsi (git-ə düşmür)
fs.mkdirSync(OUT, { recursive: true });

const APP_PORT = 8765; // src/ (brauzer versiyası)
const FILM_PORT = 8766; // tests/fixtures/filmsite (Kino üçün test saytı)
const APP_URL = `http://localhost:${APP_PORT}`;
const FILM_URL = `http://127.0.0.1:${FILM_PORT}`;

// Mühit HTTPS proxy tələb edirsə (məs. bulud konteyneri) — lokal ünvanlar proxy-dən keçmir
const PROXY_SERVER = process.env.HTTPS_PROXY || process.env.https_proxy || '';
const PROXY = PROXY_SERVER ? { server: PROXY_SERVER, bypass: 'localhost,127.0.0.1' } : undefined;
const electronNetArgs = (bypass = 'localhost;127.0.0.1') =>
  PROXY_SERVER ? [`--proxy-server=${PROXY_SERVER}`, `--proxy-bypass-list=${bypass}`] : [];

// Hər test faylında eyni kiçik köməkçilər
function harness() {
  let fails = 0;
  const ok = (c, m) => { console.log((c ? 'PASS ' : 'FAIL ') + m); if (!c) fails++; };
  const t = async (name, fn) => {
    if (process.env.ONLY && !['qoşulma', 'seçici', 'izləyici'].includes(name) && !process.env.ONLY.split(',').includes(name)) return;
    try { await fn(); } catch (e) { ok(false, name + ': ' + e.message.split('\n')[0]); }
  };
  const fail = () => fails++;
  const done = () => { console.log(fails ? `\n${fails} FAIL` : '\nALL PASS'); process.exit(fails ? 1 : 0); };
  return { ok, t, fail, done, get fails() { return fails; } };
}

module.exports = { ROOT, OUT, APP_PORT, FILM_PORT, APP_URL, FILM_URL, PROXY, electronNetArgs, harness };

// Synpeer — "Watch Party"-dən köçmə: tətbiqin adı dəyişəndə ayarların qovluğu da dəyişir
// (%APPDATA%\Watch Party → %APPDATA%\Synpeer). İlk açılışda ayarlar (ad, mövzu, son otaqlar, əlfəcinlər),
// Kino-nun cookie-ləri (YouTube girişi) və reklam bloklayıcı seçimi köhnə qovluqdan bir dəfə köçürülür.
// Elektronsuz yazılıb ki, test oluna bilsin.
'use strict';
const fs = require('fs');
const path = require('path');

const MARKER = '.migrated-from-watch-party';
// Köçürülən yollar (qalanı — keşlər və s. — yenidən yaranır)
const ITEMS = ['Local Storage', 'Local State', path.join('Partitions', 'film'), 'adblock.json'];
// Keşlər və kilid faylları köçürülmür
const SKIP = new Set(['LOCK', 'lockfile', 'Cache', 'Code Cache', 'GPUCache', 'DawnCache', 'DawnGraphiteCache', 'DawnWebGPUCache', 'ScriptCache', 'CacheStorage', 'blob_storage', 'Crashpad']);

function copyTree(src, dst, stats) {
  const st = fs.lstatSync(src);
  if (st.isSymbolicLink()) return; // köhnə qovluqdan link izlənmir
  if (st.isDirectory()) {
    fs.mkdirSync(dst, { recursive: true });
    for (const name of fs.readdirSync(src)) {
      if (SKIP.has(name)) continue;
      copyTree(path.join(src, name), path.join(dst, name), stats);
    }
    return;
  }
  if (!st.isFile()) return;
  try { fs.copyFileSync(src, dst); stats.files++; } catch { stats.failed++; } // açıq/kilidli fayl — keç
}

// Qaytarır: null (köçmə lazım deyil) və ya { files, failed, items }
function migrateUserData(from, to) {
  try {
    if (!from || !to || path.resolve(from) === path.resolve(to)) return null;
    if (!fs.existsSync(from) || fs.existsSync(path.join(to, MARKER))) return null;
    // Yeni tətbiq artıq işlədilib — onun ayarlarının üstünə yazılmır
    if (fs.existsSync(path.join(to, 'Local Storage'))) { fs.writeFileSync(path.join(to, MARKER), 'skip'); return null; }
    fs.mkdirSync(to, { recursive: true });
    const stats = { files: 0, failed: 0, items: [] };
    for (const item of ITEMS) {
      const src = path.join(from, item);
      if (!fs.existsSync(src)) continue;
      copyTree(src, path.join(to, item), stats);
      stats.items.push(item);
    }
    fs.writeFileSync(path.join(to, MARKER), new Date().toISOString());
    return stats;
  } catch (e) {
    return { files: 0, failed: 1, items: [], error: String(e?.message || e) };
  }
}

module.exports = { migrateUserData, MARKER, ITEMS };

// "Watch Party" → "Synpeer" ayarlarının köçürülməsi: lazımi fayllar köçür, keş/kilid/link köçmür,
// yeni tətbiqin ayarlarının üstünə yazılmır, yalnız bir dəfə işləyir.
'use strict';
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { migrateUserData, MARKER } = require('../../main/migrate');

function tmp() { return fs.mkdtempSync(path.join(os.tmpdir(), 'synpeer-mig-')); }
function put(root, rel, text = 'x') { const f = path.join(root, rel); fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, text); }
const has = (root, rel) => fs.existsSync(path.join(root, rel));

test('köhnə ayarlar, Kino cookie-ləri və reklam seçimi köçür; keş və kilid köçmür', (t) => {
  const old = tmp(), neu = path.join(tmp(), 'Synpeer');
  t.after(() => { fs.rmSync(old, { recursive: true, force: true }); fs.rmSync(path.dirname(neu), { recursive: true, force: true }); });
  put(old, 'Local Storage/leveldb/000003.log', 'wp-name=Stark');
  put(old, 'Local Storage/leveldb/LOCK', '');
  put(old, 'Local State', '{"os_crypt":{}}');
  put(old, 'Partitions/film/Network/Cookies', 'cookie');
  put(old, 'Partitions/film/Cache/Cache_Data/data_0', 'big');
  put(old, 'Partitions/film/Code Cache/js/a', 'big');
  put(old, 'Partitions/other/x', 'başqa sessiya');
  put(old, 'adblock.json', '{"enabled":false}');
  put(old, 'adblock-engine-v2.bin', 'yenidən yaranır');
  put(old, 'GPUCache/data_1', 'big');
  try { fs.symlinkSync('/etc', path.join(old, 'Local Storage', 'link')); } catch {}

  const r = migrateUserData(old, neu);
  assert.ok(r && !r.error, JSON.stringify(r));
  assert.deepStrictEqual(r.items, ['Local Storage', 'Local State', path.join('Partitions', 'film'), 'adblock.json']);
  assert.strictEqual(fs.readFileSync(path.join(neu, 'Local Storage/leveldb/000003.log'), 'utf8'), 'wp-name=Stark');
  assert.ok(has(neu, 'Partitions/film/Network/Cookies'));
  assert.ok(has(neu, 'adblock.json'));
  for (const rel of ['Local Storage/leveldb/LOCK', 'Partitions/film/Cache', 'Partitions/film/Code Cache', 'Partitions/other', 'adblock-engine-v2.bin', 'GPUCache', 'Local Storage/link']) {
    assert.ok(!has(neu, rel), `${rel} köçməməli idi`);
  }
  assert.ok(has(neu, MARKER));
  // Köhnə qovluq toxunulmaz qalır
  assert.ok(has(old, 'Local Storage/leveldb/LOCK') && has(old, 'Partitions/film/Cache/Cache_Data/data_0'));
  // İkinci dəfə heç nə etmir
  fs.writeFileSync(path.join(neu, 'adblock.json'), '{"enabled":true}');
  assert.strictEqual(migrateUserData(old, neu), null);
  assert.strictEqual(fs.readFileSync(path.join(neu, 'adblock.json'), 'utf8'), '{"enabled":true}');
});

test('Synpeer artıq işlədilibsə, onun ayarlarının üstünə yazılmır', (t) => {
  const old = tmp(), neu = tmp();
  t.after(() => { fs.rmSync(old, { recursive: true, force: true }); fs.rmSync(neu, { recursive: true, force: true }); });
  put(old, 'Local Storage/leveldb/000003.log', 'köhnə');
  put(neu, 'Local Storage/leveldb/000003.log', 'yeni');
  assert.strictEqual(migrateUserData(old, neu), null);
  assert.strictEqual(fs.readFileSync(path.join(neu, 'Local Storage/leveldb/000003.log'), 'utf8'), 'yeni');
  assert.ok(has(neu, MARKER));
});

test('köhnə qovluq yoxdursa və ya eyni qovluqdursa — heç nə', (t) => {
  const neu = tmp();
  t.after(() => fs.rmSync(neu, { recursive: true, force: true }));
  assert.strictEqual(migrateUserData(path.join(neu, 'yoxdur'), neu), null);
  assert.strictEqual(migrateUserData(neu, neu), null);
  assert.strictEqual(migrateUserData('', neu), null);
  assert.ok(!has(neu, MARKER));
});

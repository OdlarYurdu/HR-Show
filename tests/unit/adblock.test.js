// Reklam bloklayıcının skriptlet inyeksiyası: hər skriptlet öz sahəsində, sorğu göndərən çərçivədə, bir dəfə.
'use strict';
const test = require('node:test');
const assert = require('node:assert');
const path = require('path');
const vm = require('vm');
require('./electron-stub');
const adblock = require(path.resolve(__dirname, '../../main/adblock'));

test('skriptletlər bir-birinin qlobal funksiyalarını əvəz etmir (toString rekursiyası olmur)', () => {
  // Ghostery skriptletlərinin quruluşu: eyni adlı qlobal köməkçi funksiya və toString-i bükən Proxy
  const scriptlet = `function helper(){} helper.native = Function.prototype.toString;
    Function.prototype.toString = new Proxy(Function.prototype.toString, { apply(t, self) { return helper.native.call(self); } });`;
  const run = (wrap) => {
    const ctx = vm.createContext({});
    for (let i = 0; i < 3; i++) vm.runInContext(wrap ? adblock._isolate(scriptlet) : scriptlet, ctx);
    try { return vm.runInContext('String(function f() { return 1; })', ctx); } catch (e) { return e.constructor.name; }
  };
  assert.strictEqual(run(false), 'RangeError'); // Ghostery-nin özü kimi — sonsuz rekursiya
  assert.strictEqual(run(true), 'function f() { return 1; }');
});

test('skript sorğu göndərən çərçivəyə gedir, bir sənəddə bir dəfə; CSS yalnız əsas səhifəyə', async () => {
  const calls = [];
  const mk = (name, parent) => ({ parent, executeJavaScript: async (code) => { calls.push(`${name}:js:${code.includes('(function () {')}`); } });
  const main = mk('main', null), sub = mk('sub', {});
  const sender = { insertCSS: async () => { calls.push('css'); } };
  const ev = (frame, frameId) => ({ senderFrame: frame, sender, frameId, processId: 1 });

  const a = adblock._frameTarget(ev(main, 1), 'https://www.youtube.com/', true);
  a.sender.executeJavaScript('x()', true); a.sender.insertCSS('a{}');
  assert.strictEqual(adblock._frameTarget(ev(main, 1), 'https://www.youtube.com/', true), null, 'ikinci ilk-sorğu — təkrar yox');
  assert.ok(adblock._frameTarget(ev(main, 1), 'https://www.youtube.com/', false), 'yeniləmə sorğuları (DOM) icazəlidir');
  const b = adblock._frameTarget(ev(sub, 7), 'https://ads.example/', true);
  b.sender.executeJavaScript('y()', true); b.sender.insertCSS('b{}');
  await new Promise((r) => setImmediate(r));
  assert.deepStrictEqual(calls, ['main:js:true', 'css', 'sub:js:true']);
  assert.strictEqual(adblock._frameTarget({ sender, frameId: 1, processId: 1 }, 'https://x/', true), null, 'çərçivəsiz sorğu');
});

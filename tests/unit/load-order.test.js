// Renderer modulları (src/js/*.js) adi <script> kimi, index.html-dəki ardıcıllıqla yüklənir və ümumi
// qlobal sahəni bölüşür. Qayda: yüklənmə anında icra olunan kod yalnız ƏVVƏLKİ fayllardakı adlara
// müraciət edə bilər (sonrakı faylın const/let-i hələ yoxdur → ReferenceError). Funksiyaların içi
// (hadisə işləyiciləri və s.) istənilən fayla müraciət edə bilər — onlar sonra çağırılır.
'use strict';
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');
const acorn = require('acorn');
const walk = require('acorn-walk');

const SRC = path.resolve(__dirname, '../../src');
const html = fs.readFileSync(path.join(SRC, 'index.html'), 'utf8');
const order = [...html.matchAll(/<script\s+src="js\/([\w-]+\.js)"/g)].map((m) => m[1]);
const files = order.map((name) => {
  const code = fs.readFileSync(path.join(SRC, 'js', name), 'utf8');
  return { name, code, ast: acorn.parse(code, { ecmaVersion: 'latest', sourceType: 'script', locations: true }) };
});

// Dərhal icra olunan callback-lər (top-level-də arr.forEach(x => …) dərhal işləyir)
const SYNC_CB = new Set(['forEach', 'map', 'filter', 'some', 'every', 'find', 'findIndex', 'reduce', 'flatMap', 'sort']);

// Hər faylın top-level elanları
const declared = new Map(); // ad → { idx, kind, node }
const dups = [];
files.forEach((f, idx) => {
  for (const st of f.ast.body) {
    const names = [];
    if ((st.type === 'FunctionDeclaration' || st.type === 'ClassDeclaration') && st.id) names.push([st.id.name, st.type]);
    if (st.type === 'VariableDeclaration') {
      for (const d of st.declarations) walk.full(d.id, (n) => { if (n.type === 'Identifier') names.push([n.name, st.kind]); });
    }
    for (const [n, kind] of names) {
      if (declared.has(n)) dups.push(`${n}: ${files[declared.get(n).idx].name} və ${f.name}`);
      declared.set(n, { idx, kind, node: st });
    }
  }
});

// Bir node-un içində (funksiya gövdələrinə girmədən) istifadə olunan adlar + dərhal çağırılan funksiyalar
function loadTimeRefs(node) {
  const refs = new Set();
  const visit = (n) => walk.recursive(n, null, {
    Function(fn, st, c) {
      // Funksiya elanı/ifadəsi özü icra olunmur — yalnız default parametrlər
      for (const p of fn.params) if (p.type === 'AssignmentPattern') c(p.right, st);
    },
    CallExpression(call, st, c) {
      const callee = call.callee;
      if (callee.type === 'FunctionExpression' || callee.type === 'ArrowFunctionExpression') visit(callee.body); // IIFE
      else c(callee, st);
      const sync = callee.type === 'MemberExpression' && !callee.computed && SYNC_CB.has(callee.property.name);
      for (const a of call.arguments) {
        if (sync && (a.type === 'ArrowFunctionExpression' || a.type === 'FunctionExpression')) visit(a.body);
        else c(a, st);
      }
      if (callee.type === 'Identifier') refs.add('call:' + callee.name);
    },
    Identifier(id) { refs.add(id.name); },
  });
  visit(node);
  return refs;
}

test('index.html bütün src/js fayllarını yükləyir (artıq/əskik yoxdur)', () => {
  const onDisk = fs.readdirSync(path.join(SRC, 'js')).filter((f) => f.endsWith('.js')).sort();
  assert.deepStrictEqual([...order].sort(), onDisk);
  assert.strictEqual(order[0], 'core.js', 'core.js birinci olmalıdır');
  assert.strictEqual(order.at(-1), 'boot.js', 'boot.js sonuncu olmalıdır');
});

test('vendor skriptləri və signal.js renderer modullarından əvvəl yüklənir', () => {
  const pos = (s) => html.indexOf(`src="${s}"`);
  for (const dep of ['vendor/peerjs.min.js', 'vendor/nostr-crypto.min.js', 'signal.js']) {
    assert.ok(pos(dep) > 0 && pos(dep) < pos('js/core.js'), `${dep} js/core.js-dən əvvəl olmalıdır`);
  }
});

test('top-level adlar fayllar arasında təkrarlanmır', () => {
  assert.deepStrictEqual(dups, []);
});

test('yüklənmə anında heç bir fayl sonrakı fayla müraciət etmir', () => {
  const problems = [];
  files.forEach((f, idx) => {
    for (const st of f.ast.body) {
      if (st.type === 'FunctionDeclaration') continue;
      // Dərhal çağırılan funksiyaları da izlə (keçidli)
      const seen = new Set();
      const queue = [...loadTimeRefs(st)];
      while (queue.length) {
        const r = queue.shift();
        if (seen.has(r)) continue;
        seen.add(r);
        const name = r.startsWith('call:') ? r.slice(5) : r;
        const d = declared.get(name);
        if (!d) continue;
        if (d.idx > idx) problems.push(`${f.name}:${st.loc.start.line} → ${name} (${files[d.idx].name}-də elan olunub)`);
        if (r.startsWith('call:') && d.kind === 'FunctionDeclaration' && !seen.has('body:' + name)) {
          seen.add('body:' + name);
          queue.push(...loadTimeRefs(d.node.body));
        }
      }
    }
  });
  assert.deepStrictEqual([...new Set(problems)], []);
});

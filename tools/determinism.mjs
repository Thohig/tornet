// Determinismen i källkoden: npm run determinism (npm run quick och check kör den)
//
// Simuleringen ska ge samma hus i alla webbläsare (multiplayer: lockstep, UTREDNING-multiplayer.md). JavaScript
// räknar + − × ÷, Math.sqrt, Math.floor och Math.round lika överallt, men Math.sin, Math.exp, Math.log, ** och
// Math.pow får skilja i sista biten mellan V8 (Chrome, Node), JavaScriptCore (Safari) och SpiderMonkey (Firefox).
// Simuleringen använder dsin/dexp/dlog/dpow i util.js i stället. Slumpen och klockan får inte heller användas:
// Math.random (utom grafikens vrand i rng.js), vrand/vpick, Date och performance.now (bara rng.js-strömmarna och S.t).
//
// Simuleringens moduler = allt som sim.js och actions.js importerar, direkt eller via andra moduler (de importerar
// aldrig gränssnittet), och det multiplayer kör med dem: night.js, actcheck.js och klienten net.js. Avslutas med kod 1 om något hittades.
import { readFileSync } from 'node:fs';
import * as acorn from 'acorn';
import * as walk from 'acorn-walk';

const dir = new URL('../src/', import.meta.url).pathname;
const BAD_MATH = new Set(['sin', 'cos', 'tan', 'asin', 'acos', 'atan', 'atan2', 'sinh', 'cosh', 'tanh', 'asinh',
  'acosh', 'atanh', 'exp', 'expm1', 'log', 'log2', 'log10', 'log1p', 'pow', 'hypot', 'cbrt', 'random']);

const files = new Map();
const todo = ['sim.js', 'actions.js', 'night.js', 'actcheck.js', 'net.js'];
while (todo.length) {
  const f = todo.pop();
  if (files.has(f)) continue;
  const src = readFileSync(dir + f, 'utf8');
  const ast = acorn.parse(src, { ecmaVersion: 'latest', sourceType: 'module', locations: true });
  files.set(f, ast);
  for (const n of ast.body) {
    if ((n.type === 'ImportDeclaration' || n.type === 'ExportNamedDeclaration' || n.type === 'ExportAllDeclaration')
      && n.source && n.source.value.startsWith('./')) todo.push(n.source.value.slice(2));
  }
}

const hits = [];
for (const [f, ast] of [...files].sort()) {
  const hit = (n, what) => hits.push(`src/${f}:${n.loc.start.line}: ${what}`);
  walk.simple(ast, {
    MemberExpression(n) {
      const o = n.object, p = n.property;
      if (o.type !== 'Identifier' || n.computed || p.type !== 'Identifier') return;
      if (o.name === 'Math' && BAD_MATH.has(p.name) && !(p.name === 'random' && f === 'rng.js')) {
        hit(n, p.name === 'random' ? 'Math.random – använd rng.js'
          : `Math.${p.name} – kan skilja mellan webbläsare (${p.name === 'sin' ? 'dsin' : p.name === 'pow' ? 'dpow' : 'dsin/dexp/dlog/dpow'} i util.js)`);
      }
      if (o.name === 'performance' || o.name === 'Date') hit(n, `${o.name}.${p.name} – väggklockan (använd S.t)`);
    },
    ImportSpecifier(n) {
      if (/^v(rand|randi|pick)$/.test(n.imported.name)) hit(n, `${n.imported.name} – grafikens slump (använd en stream i rng.js)`);
    },
    NewExpression(n) { if (n.callee.type === 'Identifier' && n.callee.name === 'Date') hit(n, 'new Date – väggklockan (använd S.t)'); },
    BinaryExpression(n) { if (n.operator === '**') hit(n, '** – kan skilja mellan webbläsare (dpow i util.js)'); },
    AssignmentExpression(n) { if (n.operator === '**=') hit(n, '**= – kan skilja mellan webbläsare (dpow i util.js)'); },
  });
}

if (hits.length) {
  console.log(`Simuleringen (${files.size} moduler) räknar med något som inte är deterministiskt:\n` + hits.join('\n'));
  process.exit(1);
}
console.log(`Determinismen: ${files.size} simuleringsmoduler utan Math.sin/exp/log/pow, **, Math.random eller väggklocka.`);

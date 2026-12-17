// Ett år utan att någon tittar: npm run year [-- --days=1000 --seed=42 --tempo=kort]
//
// Kravet i UTREDNING-multiplayer.md: huset på servern ska klara ett år (≈35 000 speldygn) utan att någon är inne.
// Det här kör --days dygn i följd (standard 1 000 korta dygn, ≈12 min) med mjukt dygnsskifte, slumpens nivå Normalt
// och driftchefen, utan spelare, och letar efter det som växer eller fastnar:
//   - ögonblicksbildens storlek kl 17 (tak SAVE_CAP_KB) och minnet,
//   - antalet personer i huset och slitaget,
//   - en hiss som är ur drift längre än CAR_CAP dygn i ett sträck (en hiss som aldrig lagas),
//   - samma incident som pågår längre än INC_CAP dygn (en incident som aldrig tar slut),
//   - en person som är kvar i huset vid dygnsskiftet flera dygn i rad (utom boende och husets personal).
// Var 100:e dygn sparas huset och läses in igen (sync.js), som efter en omstart av servern.
// Inte en del av npm run check (för långsamt för CI); kör det efter ändringar i dygnsskiftet, slitaget eller
// incidenterna. Avslutas med kod 1 om något bröt mot taken.
import { S, hooks, hour } from '../src/state.js';
import { DT, step, newSim } from '../src/sim.js';
import { MAXP, dayLength } from '../src/config.js';
import { saveState, loadState } from '../src/sync.js';

const arg = (k, d) => (process.argv.find(a => a.startsWith(`--${k}=`)) || '').split('=')[1] || d;
const DAYS = +arg('days', 1000), SEED = +arg('seed', 42), TEMPO = arg('tempo', 'kort');
const SAVE_CAP_KB = 1500, STREAK = 3, WEAR_CAP = 3, CAR_CAP = 2, INC_CAP = 4; // (i dygn med tempot; 200 korta dygn gav som mest 0,8 för en hiss och 2,5 för en flytt)
const INCIDENTS = ['fire', 'outage', 'storm', 'move', 'pano', 'heist', 'gondola', 'dog', 'leak', 'crash', 'tunnel',
  'panic', 'party', 'rulltrappa', 'chaos', 'medic'];

newSim(SEED, { strategy: 'smart', incLevel: 'normal', chief: true, tempo: TEMPO, roll: 'mjuk', mistakes: 'lite', maint: 'natt' });
hooks.incident = () => {}; hooks.dayEnd = () => {};

const t0 = performance.now(), fails = [], DAY = dayLength(TEMPO);
let day = S.day, measured = 0, maxKb = 0, maxPeople = 0, maxWear = 0, maxHeap = 0, reloads = 0, worstStay = 0;
// hur länge (simuleringssekunder, S.t går vidare över dygnsskiftet) en hiss har varit ur drift i ett sträck, och hur
// länge samma incident har pågått – det längsta per hiss och per incident skrivs ut
const carOut = new Map(), incOn = new Map(), carMax = new Map(), incMax = new Map(), stay = new Map();
/** @param {Map<string, number>} m @param {string} k @param {number} v */
const top = (m, k, v) => m.set(k, Math.max(m.get(k) || 0, v));

while (S.day <= DAYS) {
  step(DT);
  maxPeople = Math.max(maxPeople, S.people.length);
  if (S.day > measured && hour() >= 17) {
    measured = S.day;
    const json = JSON.stringify(saveState());
    maxKb = Math.max(maxKb, json.length / 1024);
    if (S.day % 100 === 0) { loadState(JSON.parse(json)); reloads++; carOut.clear(); incOn.clear(); }
  }
  if (Math.round(S.t / DT) % 30) continue; // (en gång i sekunden räcker)
  for (const e of S.elevators) {
    if (e.mode === 'normal') { carOut.delete(e.name); continue; }
    if (!carOut.has(e.name)) carOut.set(e.name, S.t);
    const d = S.t - carOut.get(e.name);
    top(carMax, e.name, d);
    if (d > CAR_CAP * DAY && d - 1 < CAR_CAP * DAY) fails.push(`dag ${S.day}: ${e.name} har varit ur drift (${e.mode}) i ${(d / DAY).toFixed(1)} dygn i ett sträck`);
  }
  for (const k of INCIDENTS) {
    const v = /** @type {any} */ (S)[k];
    if (!v || (k === 'move' && v.state === 'planned')) { incOn.delete(k); continue; }
    const was = incOn.get(k);
    if (!was || was.v !== v) incOn.set(k, { v, t: S.t });
    const d = S.t - incOn.get(k).t;
    top(incMax, k, d);
    if (d > INC_CAP * DAY && d - 1 < INC_CAP * DAY) fails.push(`dag ${S.day}: ${k} har pågått i ${(d / DAY).toFixed(1)} dygn`);
  }
  if (S.day === day) continue;
  // dygnsskiftet: personer som fortfarande är kvar (utom boende och husets personal)
  day = S.day;
  for (const e of S.elevators) maxWear = Math.max(maxWear, e.wear);
  const now = S.people.filter(p => !p.dead && p.kind !== 'res' && p.crewId === undefined && !p.role).map(p => p.id);
  for (const k of [...stay.keys()]) if (!now.includes(k)) stay.delete(k);
  for (const k of now) {
    const n = (stay.get(k) || 0) + 1;
    stay.set(k, n); worstStay = Math.max(worstStay, n);
    if (n === STREAK) { const p = S.people.find(q => q.id === k); fails.push(`dag ${day}: ${p?.name} (${p?.kind}, ${p?.state}) har varit kvar i huset vid ${n} dygnsskiften i rad`); }
  }
  maxHeap = Math.max(maxHeap, process.memoryUsage().heapUsed / 1e6);
  if (day % 50 === 0 || day === 2) {
    const min = (performance.now() - t0) / 60000;
    console.log(`dag ${day}/${DAYS} · ${min.toFixed(1)} min · bild ≤ ${maxKb.toFixed(0)} kB · personer ≤ ${maxPeople} · slitage ≤ ${maxWear.toFixed(2)} · minne ${maxHeap.toFixed(0)} MB · nextId ${S.nextId}`);
  }
}
if (maxKb >= SAVE_CAP_KB) fails.push(`ögonblicksbilden blev ${maxKb.toFixed(0)} kB (tak ${SAVE_CAP_KB} kB)`);
if (maxPeople > MAXP + 40) fails.push(`${maxPeople} personer i huset (MAXP ${MAXP})`);
if (maxWear > WEAR_CAP) fails.push(`slitaget nådde ${maxWear.toFixed(2)} (tak ${WEAR_CAP})`);

console.log(`\n${DAYS} dygn (${TEMPO}, frö ${SEED}) på ${((performance.now() - t0) / 60000).toFixed(1)} min, ${reloads} omstarter (spara och läsa in).`);
console.log(`Störst: bild ${maxKb.toFixed(0)} kB, ${maxPeople} personer, slitage ${maxWear.toFixed(2)}, minne ${maxHeap.toFixed(0)} MB, nextId ${S.nextId}.`);
const days = m => [...m].sort((a, b) => b[1] - a[1]).map(([k, v]) => `${k} ${(v / DAY).toFixed(2)}`).join(', ');
console.log(`Längst ur drift i ett sträck (dygn): ${days(carMax)}.`);
console.log(`Längst pågående incident (dygn): ${days(incMax)}.`);
console.log(`Längst kvar i huset: ${worstStay} dygnsskiften.`);
if (fails.length) { console.log(`\n✗ ${fails.length} fel:\n${fails.slice(0, 40).join('\n')}`); process.exit(1); }
console.log('✓ inget växte och inget fastnade');

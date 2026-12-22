// Testsviten för simuleringen. Ingen grafik, HUD eller DOM – samma tester körs i webbläsaren
// (tests.html via browser.js) och i terminalen (npm test via run.mjs).
// Varje test seedar slumpen, så resultaten är exakt reproducerbara.
import { S, hooks, hour, clockStr } from '../src/state.js';
import { floorOpen, FLOOR_HOURS, idx, floorWith, EL, LOBBY, SKY, HOME_FLOORS, OFFICE_FLOORS, CAFE } from '../src/config.js';
import { DT, step, advance, newSim, resetDay } from '../src/sim.js';
import {
  startFire, setFireMode, startOutage, startGenerator, toggleAutoRescue,
  toggleOff, endFire, canRescue,
} from '../src/incidents.js';
import { liftsAvailable, pn, spawnVisitor } from '../src/people.js';
import { TOUR_N } from '../src/tour.js';
import { allowed, allowedPos, posOf, safeFloor, isFull, inFireZone, prio, keyed } from '../src/dispatch.js';
import { RATED_KG, VMAX, DEFAULT_TEMPO, dayLength, hAfter } from '../src/config.js';
import { legDest } from '../src/people.js';
import { fl, dsin, dpow, dexp, dlog } from '../src/util.js';
import { stateHash, saveState, loadState, SAVE_VERSION } from '../src/sync.js';
import { makePerson } from '../src/people.js';
import { makeElevator } from '../src/elevators.js';
import { setSeed, stream, streamNames } from '../src/rng.js';
import { assignCalls, antiNuisance } from '../src/buttons.js';
import { ACTIONS, act, triggers, queueAct } from '../src/actions.js';
import { ARGS, checkAct, choiceKey } from '../src/actcheck.js';
import { powerKw, triggerFault, breakDown, tech, techs, techOf, snapCable, EXTRA_QUEUE, CALL_T, trapBreak, FAULT_KIND, jobFloor, triggerHeat } from '../src/service.js';
import { warnS, FF_ATTACK_S, endOutage } from '../src/incidents.js';
import { forceMove, BLANKET_T, startMedical, visitsRoll } from '../src/visits.js';
import { trafficMode, learnBin, peakHold, PEAK_HOLD } from '../src/dispatch.js';
import { windAt, startStorm } from '../src/weather.js';
import { MEZZ, STATION, TRAIN_X0, TRAIN_X1 } from '../src/config.js';
import { LAST_H } from '../src/train.js';
import { FIRE_FLOORS, INC_LEVELS } from '../src/incidents.js';
import { CONTROL, BREAK } from '../src/config.js';
import { goldenDiff } from './goldendiff.js';
import { CHIEFS, chiefPerson, setChief } from '../src/chief.js';
import { CREW_BY, atPost, crewPerson, postFloor } from '../src/crew.js';
import { CREW, NAMES, CAST } from '../src/config.js';
import { PANO, ladderReach, PANO_CREW_S, PANO_DEFAULT_S } from '../src/pano.js';
import { STOPS as VSTOPS, closedStop } from '../src/visning.js';
import { getLang, setLang, tr } from '../src/lang.js';
import { MADE, sv } from '../src/sv.js';
import EN_TEXTS from '../src/lang-en.js';
import { CUES, PIECES, layout, partOf } from '../src/scoreData.js';
import { hz, onGrid } from '../src/music.js';
import { chaosNames, chaosReady } from '../src/chaos.js';
import { dogLockFloor } from '../src/dog.js';
import { wetIn } from '../src/leak.js';
import { crashRun } from '../src/crash.js';
import { onPlatform, tunnelPossible } from '../src/tunnel.js';
import { panicPossible } from '../src/panic.js';
import { balloons, partyPossible } from '../src/party.js';
import { BOILER_STAND, DOCK, TERRACE_F, SPOTS, floorY } from '../src/config.js';
import { reproQuery, parseRepro, fastForward, MAX_T } from '../src/repro.js';
import { ledW } from '../src/pixart.js';
import { EVENT_NAMES, allowedServer, cleanMsg } from '../src/netsafe.js';
import { attr, hintText } from '../src/util.js';
import { stateInfo } from '../src/describe.js';
import { STATS, lastDay, saveDay, summaryHtml } from '../src/summary.js';
import { LOC } from '../src/local.js';
import { NOTABLE, makeWatcher, nowFp } from './watch.js';
/** @typedef {import('../src/elevators.js').Elevator} Elevator */
/** @typedef {import('../src/people.js').Person} Person */

// ---------- Ramverk ----------
export const tests = [];
// Snabbläget (npm run quick, tests.html?quick): färre slumpade dygn i de tunga testerna, och de statistiska
// jämförelserna mellan styrlogikerna (slow) hoppas över – de kräver många dygn för att säga något.
// Hela sviten (npm test) kör allt; quick är för vardagen mellan ändringarna.
export const QUICK = !!(globalThis.process?.env?.TORNET_QUICK || globalThis.location?.search?.includes('quick'));
/** @param {string} name @param {() => any} fn @param {{ slow?: boolean }} [o] */
const test = (name, fn, o = {}) => { if (!(QUICK && o.slow)) tests.push({ name, fn: () => { watchers = []; return fn(); } }); };
/** @template T @param {T[]} list @param {number} n de n första i snabbläget, annars alla */
const some = (list, n) => QUICK ? list.slice(0, n) : list;
export class Fail extends Error {}
// (när ett test fallerar berättar vakterna var och när det som bröt mot reglerna hände – se whereReport)
function assert(cond, msg) { if (!cond) throw new Fail(msg + whereReport()); }

// ---------- Hjälp ----------
// (driftchefen är avstängd i testerna om inget annat sägs – de flesta testerna styr incidenterna själva)
function sim(seed, opts = {}) {
  newSim(seed, { strategy: 'smart', autoInc: false, mistakes: 'lite', maint: 'natt', tempo: DEFAULT_TEMPO, chief: false, ...opts });
  hooks.incident = () => {}; hooks.dayEnd = () => {};
}
// ---------- Var det hände ----------
// Vakten (watcher) sparar första gången varje regel bröts – och för maxvärdena (längsta väntan …) rekordet – med
// klockslag, hissen och personen. Fallerar testet skrivs de ut med en länk som öppnar just det steget i spelet
// (repro.js: ?seed=…&t=…&follow=…). Länken kontrolleras genom att dygnet spelas om från fröet till samma steg:
// har testet gjort något annat än att köra dygnet (spelaråtgärder, framkallade incidenter) står det vid länken.
/** @type {ReturnType<typeof makeWatcher>[]} */
let watchers = []; // vakterna i testet som körs just nu (nollställs av test())
const BASE = globalThis.location ? `${location.origin}/` : 'http://localhost:8123/';
/** Spela om vaktens dygn från fröet och se om ögonblicken blir desamma (true = länken visar exakt det). @param {ReturnType<typeof makeWatcher>} w @param {string[]} keys */
function replayOk(w, keys) {
  /** @type {Record<string, boolean>} */
  const ok = {};
  const g = w.origin;
  if (!g) return ok;
  try {
    sim(g.seed, { strategy: g.strategy, incLevel: g.incLevel, chief: g.chief, chiefStrat: g.chiefStrat, mistakes: g.mistakes, maint: g.maint, roll: g.roll, tempo: g.tempo });
    for (const k of [...keys].sort((a, b) => w.ex[a].t - w.ex[b].t)) {
      const x = w.ex[k];
      fastForward({ t: x.t });
      ok[k] = S.day === x.day && Math.abs(S.t - x.t) < DT / 2 && nowFp() === x.fp;
    }
  } catch { /* (en krasch i omspelningen = länken stämmer inte) */ }
  return ok;
}
/** Vakternas fynd i testet som körs, som text att hänga på felet ('' = inget). */
function whereReport() {
  const out = [];
  for (const w of watchers) {
    const keys = Object.keys(w.ex).filter(k => k in NOTABLE ? w[k] > NOTABLE[k] : w[k] > 0).slice(0, 6);
    if (!keys.length || !w.origin) continue;
    const ok = replayOk(w, keys);
    out.push(`  ▸ vakten, frö ${w.origin.seed} (${w.origin.strategy}):`);
    for (const k of keys) {
      const x = w.ex[k], max = k in NOTABLE;
      out.push(`    ${k} ${max ? `${w[k].toFixed(0)} s – rekordet` : `×${w[k]} – första gången`} dag ${x.day} kl ${x.clock} (S.t ${x.t.toFixed(2)}): ${x.text}`);
      out.push(`      ${BASE}${reproQuery({ origin: w.origin, t: x.t, follow: x.follow })}${ok[k] ? '' : '  (ungefär: testet gjorde mer än att köra dygnet, länken visar bara samma frö och klockslag)'}`);
    }
  }
  return out.length ? `\n${out.join('\n')}` : '';
}

// Vakt som kontrollerar invarianter efter varje steg
function watcher() { const w = makeWatcher(); watchers.push(w); return w; }
function run(sec, w) {
  const n = Math.round(sec / DT);
  for (let i = 0; i < n; i++) { const b = w && w.before(); step(DT); if (w) w.check(b); }
}
function runDay(w) {
  let guard = 0;
  while (!S.summaryShown) { const b = w && w.before(); step(DT); if (w) w.check(b); if (++guard > 200000) throw new Fail('dagen tog aldrig slut'); }
}
function fingerprint() {
  const st = S.stats;
  return JSON.stringify([st.served, +st.waitSum.toFixed(6), st.angry, st.incidents, st.smoked,
    Math.round(st.trappedSec * 1000), S.log.length, S.nextId, S.elevators.map(e => +e.pos.toFixed(6))]);
}
// vänta tills någon hiss kör med passagerare (så att ett strömavbrott faktiskt stänger in folk)
function untilSomeoneRiding() {
  for (let i = 0; i < 120 / DT; i++) { if (S.elevators.some(e => e.state === 'moving' && e.passengers.length)) return; step(DT); }
  throw new Fail('ingen hiss körde med passagerare');
}
// de boende bor kvar över natten – räkna bara de som ska ha gått hem
const visitors = () => S.people.filter(p => p.kind !== 'res').length;
const avgWait = () => S.stats.waitSum / Math.max(1, S.stats.waitN);
const fmt = (w) => `resor ${S.stats.served}, snittväntan ${avgWait().toFixed(1)}s, längsta väntan ${w ? w.maxWait.toFixed(0) : '?'}s, längsta åktur ${w ? w.maxRide.toFixed(0) : '?'}s`;

// ---------- Determinism ----------
test('Samma frö ger exakt samma dag (även med incidenter)', () => {
  sim(1234, { autoInc: true }); runDay(); const a = fingerprint();
  sim(1234, { autoInc: true }); runDay(); const b = fingerprint();
  assert(a === b, `olika resultat med samma frö:\n${a}\n${b}`);
  return `frö 1234 → ${S.stats.incidents} incidenter, identiskt två gånger`;
});
test('Olika frön ger olika dagar', () => {
  // (ett eget test så att det går parallellt med det ovan; en morgon räcker för att frön ska skilja sig)
  sim(1234, { autoInc: true }); runUntil(9); const a = fingerprint();
  sim(99, { autoInc: true }); runUntil(9); const c = fingerprint();
  assert(a !== c, 'olika frön gav samma morgon');
  return 'frö 1234 och 99 skiljer sig redan kl 09';
});
test('Bildfrekvensen påverkar inte simuleringen', () => {
  sim(555);
  let steps = 0;
  while (S.t < 600) steps += advance(Math.random() * 0.08 + 0.004, [1, 2, 4, 8][Math.floor(Math.random() * 4)]);
  const a = fingerprint();
  sim(555);
  for (let i = 0; i < steps; i++) step(DT);
  const b = fingerprint();
  assert(a === b, `ojämna bildrutor gav annat resultat:\n${a}\n${b}`);
  return `${steps} steg med slumpade bildrutetider och hastigheter = samma resultat som fasta steg`;
});

// ---------- Hela dagar ----------
// gränser: snittväntan och längsta väntan per strategi (lunchrusningen är kapacitetsbegränsad med 4 hissar)
for (const [strategy, maxAvg, maxLongest] of /** @type {[string, number, number][]} */ ([['smart', 18, 200], ['peak', 18, 200], ['eco', 22, 250], ['nearest', 35, 400], ['random', 45, 400], ['buttons', 25, 300]])) {
  test(`Hel dag med strategin ${strategy}: alla kommer fram`, () => {
    sim(2024, { strategy });
    const w = watcher();
    runDay(w);
    assert(w.passes === 0, `hissar åkte förbi passagerares mål ${w.passes} gånger`);
    assert(w.overweight === 0, `hissar körde överlastade ${w.overweight} gånger`);
    assert(w.bypassBroken === 0, `hiss med full last stannade för hämtning ${w.bypassBroken} gånger`);
    assert(S.stats.served > 250, `för få resor: ${S.stats.served}`);
    assert(avgWait() < maxAvg, `snittväntan ${avgWait().toFixed(1)}s (gräns ${maxAvg}s)`);
    assert(w.maxRide < 90, `någon åkte i ${w.maxRide.toFixed(0)}s`);
    assert(w.maxWait < maxLongest, `någon väntade i ${w.maxWait.toFixed(0)}s (gräns ${maxLongest}s)`);
    assert(visitors() < 15, `${visitors()} personer kvar i huset vid stängning`);
    assert(w.badPlatform === 0, `fel på perrongen ${w.badPlatform} steg`);
    assert(w.outOfRange === 0, `hissar utanför sin zon ${w.outOfRange} gånger`);
    assert(w.wrongDoor === 0, `hissar öppnade på våningar utan dörr ${w.wrongDoor} gånger`);
    assert(w.badLeg === 0, `passagerare åkte hiss som inte går till deras delmål ${w.badLeg} gånger`);
    assert(w.badFreight === 0, `fel last i fel hiss ${w.badFreight} gånger`);
    return fmt(w);
  });
}
test('ETA: styrningens förutsagda väntan stämmer i snitt med den faktiska', () => {
  // eta() räknar med dörrarna och med hur många som kliver på och av vid varje stopp (BOARD_S, ALIGHT_S)
  sim(9001); runDay();
  const st = S.stats, bias = st.etaErr / st.etaN, abs = st.etaAbs / st.etaN;
  assert(st.etaN > 300, `bara ${st.etaN} förutsägelser`);
  assert(Math.abs(bias) < 1, `hissen kommer i snitt ${bias.toFixed(1)} s ${bias > 0 ? 'senare' : 'tidigare'} än förutsagt`);
  assert(abs < 6, `förutsägelsen är i snitt ${abs.toFixed(1)} s fel`);
  return `${st.etaN} förutsägelser · i snitt ${bias >= 0 ? '+' : ''}${bias.toFixed(2)} s (medelfel ${abs.toFixed(1)} s)`;
});
test('Smart styrning är bättre än Närmast och Kaos (snitt över tre dygn)', () => {
  // ett enskilt dygn kan ha tur eller otur – jämför snittet över flera frön
  const avg = {};
  for (const strategy of ['smart', 'nearest', 'random']) {
    let sum = 0;
    for (const seed of [1, 2, 3]) { sim(seed, { strategy }); runDay(); sum += avgWait(); }
    avg[strategy] = sum / 3;
  }
  assert(avg.smart < avg.nearest && avg.smart < avg.random,
    `smart ${avg.smart.toFixed(1)}s, närmast ${avg.nearest.toFixed(1)}s, kaos ${avg.random.toFixed(1)}s`);
  return `snittväntan: smart ${avg.smart.toFixed(1)}s · närmast ${avg.nearest.toFixed(1)}s · kaos ${avg.random.toFixed(1)}s`;
}, { slow: true });

// ---------- Dygnet ----------
function runUntil(h, w) { let g = 0; while (hour() < h && !S.summaryShown) { const b = w && w.before(); step(DT); if (w) w.check(b); if (++g > 200000) throw new Fail('kom aldrig fram'); } }
test('Dygnets tempo: det långa dygnet tar ~15 minuter med långa rusningar, det korta 6 minuter', () => {
  const out = [];
  for (const tempo of ['lang', 'kort']) {
    sim(41, { tempo });
    const at = {};
    for (const h of [7, 9.5, 11, 13, 22]) { runUntil(h); at[h] = S.t; }
    runDay();
    const want = dayLength(tempo);
    assert(Math.abs(S.t - want) < want * 0.02, `${tempo}: ett dygn tog ${S.t.toFixed(0)} s (ska vara ${want} s)`);
    out.push(`${tempo} ${(S.t / 60).toFixed(1)} min`);
    if (tempo === 'lang') {
      // per speltimme: morgonrusningen och lunchen får mer än dubbelt så mycket tid som förmiddagen
      const rush = (at[9.5] - at[7]) / 2.5, lunch = (at[13] - at[11]) / 2, mid = (at[11] - at[9.5]) / 1.5;
      assert(rush > 2 * mid && lunch > 2 * mid, `rusningen (${rush.toFixed(0)} s/h) och lunchen (${lunch.toFixed(0)} s/h) är inte långsammare än förmiddagen (${mid.toFixed(0)} s/h)`);
      out.push(`morgonrusning ${(at[9.5] - at[7]).toFixed(0)} s, lunch ${(at[13] - at[11]).toFixed(0)} s`);
    } else {
      const night = S.t - at[22];
      assert(night < at[22] / 2, `natten (${night.toFixed(0)}s) går inte fortare än dagen (${at[22].toFixed(0)}s)`);
    }
  }
  S.tempo = DEFAULT_TEMPO;
  return out.join(' · ');
});
test('Natten: låg belastning, nattpersonal och hissar i nattläge', () => {
  sim(25); runUntil(23.5);
  const roles = new Set(S.people.filter(p => p.role).map(p => p.role));
  for (const r of ['väktare', 'nattdj', 'nattekniker']) assert(roles.has(r), `${r} saknas klockan 23:30`);
  let maxPop = 0, maxWait = 0, maxSleeping = 0; const served0 = S.stats.served;
  while (hour() < 28) {
    step(DT);
    maxPop = Math.max(maxPop, S.people.filter(p => p.state !== 'platform').length); // (perrongen hör till tunnelbanan)
    maxSleeping = Math.max(maxSleeping, S.elevators.filter(e => e.sleep).length);
    for (const p of S.people) if (p.state === 'wait') maxWait = Math.max(maxWait, S.t - p.waitStart);
  }
  const nightTrips = S.stats.served - served0;
  assert(maxPop <= 25 + HOME_FLOORS.length * 4, `${maxPop} personer i huset mitt i natten`);
  assert(maxSleeping >= 1, 'ingen hiss gick i nattläge'); // natten är bara 90 s lång
  assert(maxWait < 40, `någon väntade ${maxWait.toFixed(0)}s på natten`);
  assert(nightTrips > 5, `bara ${nightTrips} hissresor på natten – nattpersonalen åker inte`);
  return `max ${maxPop} personer, ${nightTrips} nattresor, ${maxSleeping} hissar sov, längsta väntan ${maxWait.toFixed(0)}s`;
});
test('Stängda våningar: inga besökare på caféet, banken, tandläkaren eller taket efter stängning', () => {
  sim(43);
  const bad = [];
  while (!S.summaryShown) {
    step(DT);
    if (Math.round(S.t / DT) % 15) continue;
    const h = hour();
    for (const f of [floorWith('cafe'), floorWith('bank'), floorWith('dentist'), floorWith('roof')]) {
      const [open, close] = FLOOR_HOURS[f];
      if (h < close + 1.2 && h >= open) continue; // marginal att gå därifrån (en hissresa tar ungefär en speltimme)
      for (const p of S.people) {
        const there = p.floor === f && p.state === 'office';
        const going = p.goal === f && ['toQueue', 'wait', 'boarding', 'ride'].includes(p.state);
        if ((there || going) && !p.vip && (p.kind === 'vis' || (p.kind === 'emp' && p.home !== f))) bad.push(`${p.name} ${there ? 'på' : 'på väg till'} ${f} kl ${h.toFixed(1)}`);
      }
    }
  }
  assert(bad.length === 0, `${bad.length} fel, t.ex. ${bad.slice(0, 3).join('; ')}`);
  return 'Sky Café 07:30–18, banken 09–16, tandläkaren 08–17, takterrassen 09–20 respekteras';
});
test('Utan Smart-styrning sover inga hissar', () => {
  sim(44, { strategy: 'nearest' }); runUntil(25);
  assert(S.elevators.every(e => !e.sleep), 'en hiss sover trots strategin Närmast');
  return 'nattläget hör till den smarta styrningen';
});

// ---------- Vikt ----------
/** en klump turister med resväskor i entrén (överlasttestet) */
function suitcases(n) {
  for (let i = 0; i < n; i++) {
    const p = spawnVisitor(LOBBY, -30 - i * 24, CAFE, 'Turist på busstur');
    if (p) { p.space = 9; p.cargo = { kind: 'resväska', name: 'resväska', kg: 20 }; }
  }
}
test('Överlast: turister med resväskor – vågen larmar och den sist påstigna kliver av', () => {
  // (överlasten är slumpens sak – den beror på vem som hinner in i vilken korg – så minst tre och upp till sex förmiddagar körs)
  let overloads = 0, maxKg = 0, days = 0;
  for (const seed of [51, 52, 53, 54, 55, 56, 57, 58, 59, 60, 61, 62]) {
    if (days >= 3 && overloads > 0) break;
    days++;
    sim(seed); runUntil(9.6);
    const w = watcher();
    const before = S.stats.overloads;
    // stora bussar: med expresshissarna klarar huset en vanlig busslast (14) utan överlast
    for (let i = 0; i < 4; i++) { suitcases(24); run(6, w); }
    run(150, w);
    overloads += S.stats.overloads - before; maxKg = Math.max(maxKg, w.maxKg);
    assert(w.overweight === 0, `frö ${seed}: en hiss körde iväg överlastad ${w.overweight} gånger`);
    const stuck = S.people.filter(p => p.why === 'Turist på busstur' && p.state === 'wait' && S.t - p.waitStart > 200).length;
    assert(stuck === 0, `frö ${seed}: ${stuck} turister har väntat över 200 s`);
  }
  assert(overloads > 0, `ingen överlast trots fyra busslaster med resväskor (${days} förmiddagar)`);
  return `${overloads} överlaster på ${days} förmiddagar, tyngsta avgång ${Math.round(maxKg)} kg av ${RATED_KG} – ingen hiss körde överlastad`;
});

// ---------- Brand ----------
test('Brand + brandåterkallning: alla hissar till E och avstängda, alla tar trappan', () => {
  sim(7); runUntil(7.67);
  startFire(idx('7')); run(3); setFireMode('recall'); run(25);
  for (const e of S.elevators) {
    if (e.ffCar) continue; // (brandhissen kör brandkåren)
    assert(e.mode === 'locked', `hiss ${e.name} är i läge ${e.mode}, inte låst`);
    assert(Math.abs(e.pos - e.home) < 1e-6, `hiss ${e.name} står på ${e.pos.toFixed(2)}, inte på sin hemvåning ${e.home}`);
    assert(e.passengers.length === 0, `hiss ${e.name} har ${e.passengers.length} passagerare kvar`);
  }
  const waiting = S.people.filter(p => p.state === 'wait' && !p.ff).length;
  assert(waiting === 0, `${waiting} personer väntar fortfarande på hiss`);
  run(90);
  assert(!S.fire, 'branden släcktes aldrig');
  assert(S.elevators.every(e => e.mode === 'normal'), 'hissarna kom inte tillbaka i drift');
  assert(S.stats.evacuated > 5, `bara ${S.stats.evacuated} utrymda`);
  return `${S.stats.evacuated} utrymda, ${S.stats.smoked} rökexponerade, hissarna i drift igen efter släckning`;
});
test('Branden släcks mitt i återkallningen: hissarna bromsar in till en våning, inget hopp', () => {
  sim(3); runUntil(9);
  startFire(idx('10')); setFireMode('recall');
  let e = null, g = 0;
  while (!e && ++g < 300) { step(DT); e = S.elevators.find(x => x.mode === 'recall' && x.rs === 'move' && Math.abs(x.pos - Math.round(x.pos)) > 0.2) || null; }
  assert(e, 'ingen hiss stod mellan två våningar under återkallningen');
  endFire();
  // (hissen får gärna köra vidare efter att ha stannat – den är i normal drift igen – men den ska ha stannat på en våning)
  let maxJump = 0, stopAt = -1;
  for (let i = 0; i < 10 / DT; i++) {
    const p0 = e.pos; step(DT); maxJump = Math.max(maxJump, Math.abs(e.pos - p0));
    if (stopAt < 0 && e.state !== 'moving' && Math.abs(e.pos - Math.round(e.pos)) < 1e-6) stopAt = e.pos;
  }
  assert(maxJump <= VMAX * DT + 1e-6, `${e.name} hoppade ${maxJump.toFixed(2)} våningar på ett steg`);
  assert(stopAt >= 0, `${e.name} stannade inte på en våning (${e.pos.toFixed(2)})`);
  return `${e.name} bromsade in till ${fl(stopAt)} · största steg ${maxJump.toFixed(3)} våningar`;
});
test('Brand + spärrad zon: hissarna håller sig under brandzonen', () => {
  sim(8); runUntil(7.83);
  const fire = idx('7'); // zonen börjar på 6 – höghissarna (6–T) når ingen våning under den
  startFire(fire); run(2); setFireMode('zone'); run(30);
  let above = 0, wrongStops = 0;
  const locked = S.elevators.filter(e => e.zoneLock).map(e => e.name);
  for (let i = 0; i < 30 / DT; i++) {
    step(DT);
    if (!S.fire) break;
    for (const e of S.elevators) {
      const limit = safeFloor(e) ?? e.minF; // spärrade höghissar står på sin lägsta våning
      if (e.pos > limit + 1e-6) above++;
      if (e.state === 'doors' && !allowed(e.floor) && !(e.zoneLock && e.floor === e.minF)) wrongStops++;
    }
  }
  assert(above === 0, `hissar var ovanför sin säkra våning ${above} gånger`);
  assert(wrongStops === 0, `${wrongStops} stopp i brandzonen`);
  assert(locked.length > 0, 'höghissarna borde spärras när de inte når någon våning under zonen');
  return `alla hissar höll sig under zonen · spärrade: ${locked.join(', ')}`;
});
test('Brand + spärrad zon: dubbeldäckaren släpper av dem som ska till E där den får stanna (ingen förbiåkning när branden släcks)', () => {
  // Branden på 2 ⇒ zonen börjar på 1 (mellanplanet). E är tillåten, men X1:s övre däck skulle då öppna på
  // mellanplanet – korgen får inte stanna i E, så de som ska dit måste läggas om till en våning hissen når.
  let e = null, seed = 0;
  for (seed = 1; seed <= 8 && !e; seed++) {
    sim(seed); const x = S.elevators.find(q => q.name === 'X1');
    let g = 0;
    while (++g < 20000 && hour() < 22) {
      step(DT);
      if (x.state === 'moving' && x.dir < 0 && x.pos > LOBBY + 2.5 && x.mode === 'normal' && x.passengers.some(p => posOf(x, p.dest) === LOBBY)) { e = x; break; }
    }
  }
  assert(e, 'X1 åkte aldrig ner mot E med folk ombord');
  const toE = e.passengers.filter(p => posOf(e, p.dest) === LOBBY);
  startFire(MEZZ + 1); setFireMode('zone');
  assert(!allowedPos(e, LOBBY) && allowed(LOBBY), 'testet förutsätter att E är tillåten men inte för dubbeldäckaren');
  let passes = 0, stopsE = 0, g = 0;
  // branden släcks medan hissen är på väg ner, strax ovanför E (då hinner den inte bromsa dit)
  while (++g < 3000 && e.passengers.some(p => toE.includes(p))) {
    if (S.fire && e.pos < LOBBY + 1 && e.state === 'moving') endFire();
    const a = e.pos; step(DT); const b = e.pos;
    if (e.state === 'doors' && e.floor === LOBBY && S.fire) stopsE++;
    for (const p of e.passengers) { const pd = posOf(e, p.dest); if (e.mode === 'normal' && ((a < pd && b > pd) || (a > pd && b < pd))) passes++; }
  }
  assert(passes === 0, `${e.name} åkte förbi en passagerares mål ${passes} gånger`);
  assert(stopsE === 0, `${e.name} stannade i E medan övre däcket var i brandzonen`);
  assert(toE.every(p => p.car !== e), 'de som skulle till E kom aldrig av');
  return `frö ${seed - 1}: ${toE.length} på väg till E släpptes av på ${toE.map(p => fl(p.floor)).join(', ')} · ingen förbiåkning`;
});
test('Brand utan åtgärd: folk åker genom röken', () => {
  sim(9); runUntil(8.08);
  startFire(idx('4'), false); run(60); // (utan larmets automatiska återkallning)
  assert(S.stats.smoked > 0, 'ingen blev rökexponerad trots normal drift');
  return `${S.stats.smoked} rökexponerade`;
});

test('Brandkåren: larmet återkallar hissarna, brandmännen åker brandhissen upp, de utrymda väntar ute och går in igen', () => {
  sim(31); runUntil(10.2);
  const w = watcher(), F0 = idx('10');
  startFire(F0);
  assert(S.fire.mode === 'recall', `larmet återkallade inte hissarna (läge ${S.fire.mode})`);
  let g = 0, rode = false, assembled = 0, firstAt = null;
  while ((S.fire || S.brigade || S.people.some(p => p.state === 'assembly')) && ++g < 300 / DT) {
    const b = w.before(); step(DT); w.check(b);
    const V = S.elevators.find(e => e.freight);
    if (V.passengers.some(p => p.ff)) rode = true;
    if (V.ffCar && V.passengers.some(p => !p.ff)) throw new Fail('någon annan än brandmännen åkte brandhissen');
    assembled = Math.max(assembled, S.people.filter(p => p.state === 'assembly').length);
    if (S.fire && S.fire.outAt !== null && firstAt === null) firstAt = S.t;
  }
  assert(!S.fire && !S.brigade, 'branden släcktes aldrig eller brandkåren åkte aldrig');
  assert(rode, 'brandmännen åkte aldrig brandhissen');
  assert(assembled > 3, `bara ${assembled} på återsamlingsplatsen`);
  assert(!S.people.some(p => p.state === 'assembly' || p.ff), 'någon stod kvar ute eller en brandman blev kvar');
  assert(S.notices.some(n => n.kind === 'fire'), 'ingen sammanfattning när branden var släckt');
  assert(w.passes === 0 && w.brokenUse === 0 && w.badLeg === 0, 'regelbrott under branden');
  return `${assembled} på återsamlingsplatsen · ${S.stats.smoked} rökexponerade · brandmännen åkte brandhissen`;
});
test('Brandkåren utan brandhiss (strömavbrott): brandmännen springer i trappan och kåren släcker ändå', () => {
  sim(32); runUntil(10.2);
  startFire(idx('12')); startOutage(); S.outage.backAt = S.t + 400;
  let g = 0;
  while (S.fire && ++g < 200 / DT) step(DT);
  assert(!S.fire, 'branden släcktes aldrig');
  assert(S.stats.smoked >= 0 && S.brigade && S.brigade.car === null, 'brandkåren fick en brandhiss trots strömavbrottet');
  return `släckt efter ${Math.round(S.t)} s (senast ${FF_ATTACK_S} s efter att kåren kom)`;
});
test('Brandkåren: varuhissen med folk ombord blir brandhiss – de släpps av först och brandmännen får sin hiss', () => {
  const out = [];
  // (utan återkallning kör korgen dit de skulle; en återkallad korg långt hemifrån släpper av dem i hemvåningen)
  for (const [seed, auto] of /** @type {[number, boolean][]} */ ([[3, false], [4, true]])) {
    sim(seed); runUntil(9);
    const V = S.elevators.find(e => e.freight);
    const far = () => (V.state === 'moving' && (!auto || Math.abs(V.pos - V.home) > 5)
      ? V.passengers.find(p => p.dest >= LOBBY + 6 && p.dest - V.pos > 3) : undefined);
    let g = 0;
    while (!far() && ++g < 1500 / DT) step(DT);
    const P = far();
    assert(P, `frö ${seed}: ingen åkte varuhissen högt upp`);
    const w = watcher();
    startFire(P.dest, auto); S.fire.brigadeAt = S.t + 0.5; // (brandkåren kommer medan korgen är på väg)
    const t0 = S.t;
    let rode = false, off = null, still = 0;
    g = 0;
    while (S.fire && ++g < 200 / DT) {
      const b = w.before(); step(DT); w.check(b);
      if (V.passengers.some(p => p.ff)) rode = true;
      if (off === null && !V.passengers.includes(P)) off = S.t - t0;
      if (V.ffCar && V.state === 'idle' && V.passengers.length) still++;
    }
    assert(S.brigade && S.brigade.car === V.id, `frö ${seed}: varuhissen blev aldrig brandhiss`);
    assert(off !== null && off < 30, `frö ${seed}: ${P.name} satt kvar i brandhissen (${off === null ? 'hela branden' : `${Math.round(off)} s`})`);
    assert(still < 1 / DT, `frö ${seed}: brandhissen stod still med folk i ${Math.round(still * DT)} s`);
    assert(rode, `frö ${seed}: brandmännen fick aldrig brandhissen`);
    assert(w.passes === 0 && w.badLeg === 0 && w.intoFire === 0, `frö ${seed}: regelbrott under branden`);
    out.push(`${auto ? 'återkallad' : 'normal drift'}: av efter ${Math.round(off)} s`);
  }
  return out.join(' · ');
});
test('Brandkåren: brand strax ovanför entrén – brandmännen springer upp och släcker (går inte rakt ut igen)', () => {
  const out = [];
  for (const f of FIRE_FLOORS.filter(f => f - 2 <= LOBBY)) {
    sim(33); runUntil(10.2);
    startFire(f);
    let g = 0, reached = false;
    while (S.fire && ++g < 200 / DT) {
      step(DT);
      if (S.people.some(p => p.ff && p.state === 'office' && p.floor === f)) reached = true;
    }
    assert(!S.fire, `branden på ${fl(f)} släcktes aldrig`);
    assert(reached, `brandmännen kom aldrig fram till branden på ${fl(f)}`);
    assert(S.brigade && S.brigade.car === null, 'varuhissen blev brandhiss fast det inte fanns något att åka till');
    out.push(fl(f));
  }
  assert(out.length > 0, 'ingen brandvåning strax ovanför entrén');
  return `framme på ${out.join(', ')}`;
});

// ---------- Tidtabell, förvarningar, kedjor och efterspel ----------
test('Tidtabellen: 1–3 incidenter per dygn spridda över dagen, ibland en på natten, alltid med förvarning', () => {
  const hours = [];
  let nights = 0, days = 0;
  for (let s = 0; s < 40; s++) {
    sim(8000 + s, { autoInc: true });
    const plan = [...S.incPlan];
    const day = plan.filter(x => !x.night);
    assert(day.length >= 1 && day.length <= 3, `frö ${8000 + s}: ${day.length} incidenter på dagen`);
    for (let i = 1; i < plan.length; i++) assert(plan[i].at - plan[i - 1].at >= 1.2 - 1e-9, 'två incidenter för tätt');
    hours.push(...day.map(x => x.at)); nights += plan.length - day.length; days++;
  }
  assert(Math.min(...hours) < 9 && Math.max(...hours) > 16, `incidenterna klumpar sig (${Math.min(...hours).toFixed(1)}–${Math.max(...hours).toFixed(1)})`);
  assert(nights > 3 && nights < 25, `${nights} nattliga strömavbrott på ${days} dygn`);
  // förvarningen kommer före incidenten
  sim(8003, { autoInc: true });
  let warned = null, broke = null, g = 0;
  while (!broke && ++g < 900 / DT) {
    step(DT);
    if (S.warn && !warned) warned = { ...S.warn };
    if (warned && !S.warn) broke = S.t;
  }
  assert(warned && broke !== null && Math.abs(broke - warned.t0 - warnS(warned.type)) < 0.1, `ingen förvarning före incidenten (${JSON.stringify(warned)})`);
  return `${(hours.length / days).toFixed(1)} incidenter per dygn kl ${Math.min(...hours).toFixed(1)}–${Math.max(...hours).toFixed(1)} · ${nights} nattliga avbrott på ${days} dygn · förvarning (${warned.type})`;
});
test('Kedjor: blixten i stormen slår ut strömmen, och hissarna startar om en i taget efteråt', () => {
  sim(41); runUntil(10);
  startStorm(); S.storm.strikeAt = S.t + 3;
  run(4);
  assert(!S.power && S.outage && S.outage.cause === 'blixt', 'blixten slog inte ut strömmen');
  endOutage();
  const order = S.elevators.map(e => e.restartAt);
  assert(order.every((t, i) => i === 0 || t > order[i - 1]), 'hissarna startade inte om en i taget');
  const e = S.elevators.at(-1), pos = e.pos;
  run(0.5);
  assert(e.pos === pos, 'den sista hissen körde innan den hade startat om');
  assert(S.notices.some(n => n.kind === 'power'), 'ingen sammanfattning när strömmen kom tillbaka');
  run(10);
  assert(S.elevators.every(x => S.t >= x.restartAt), 'alla hissar startade inte om');
  return 'blixt → strömavbrott → omstart en i taget';
});
test('Efterspel: folk pratar om incidenten i hissen efteråt', () => {
  sim(42); runUntil(8.5);
  S.lastInc = { id: 999, type: 'fire', t: S.t };
  let talk = 0;
  for (let i = 0; i < 120 / DT; i++) { step(DT); for (const p of S.people) if (p.talkedInc === 999 && p.say && /brand|rök|larm|ute/i.test(p.say.text)) talk++; }
  assert(talk > 0, 'ingen pratade om branden');
  return 'någon pratar om branden';
});
test('Hissfel mellan två våningar: passagerarna sitter kvar tills teknikern har lagat, sedan åker de vidare', () => {
  sim(43); runUntil(9);
  const w = watcher();
  let e = null, g = 0;
  while (!e && ++g < 60 / DT) { step(DT); e = S.elevators.find(x => x.mode === 'normal' && x.state === 'moving' && x.passengers.length >= 2 && !x.deck2 && !x.facade && x.pos - Math.floor(x.pos) > 0.35 && x.pos - Math.floor(x.pos) < 0.75) || null; }
  assert(e, 'ingen hiss körde med folk');
  const who = [...e.passengers];
  trapBreak(e);
  assert(e.mode === 'broken' && e.fault.trapped && e.passengers.length === who.length, 'passagerarna kom ut fast hissen stannade mellan våningarna');
  g = 0;
  while (e.mode === 'broken' && ++g < 300 / DT) { const b = w.before(); step(DT); w.check(b); }
  assert(e.mode === 'normal', 'hissen lagades aldrig');
  g = 0;
  while (who.some(p => p.state === 'ride' && p.car === e) && ++g < 60 / DT) { const b = w.before(); step(DT); w.check(b); }
  assert(!who.some(p => p.state === 'ride' && p.car === e), 'passagerarna kom aldrig fram');
  assert(w.passes === 0 && w.brokenUse === 0, `regelbrott (förbi ${w.passes}, trasig ${w.brokenUse})`);
  assert(S.notices.some(n => n.kind === 'fault'), 'ingen ruta när de instängda kom loss');
  assert(Object.values(FAULT_KIND).every(k => k.need[0] < k.need[1]), 'feltyperna saknar lagningstid');
  return `${who.length} satt fast i ${e.name} · ${Math.round(S.stats.trappedSec)} instängd-sekunder`;
});
test('Instängda går före: teknikern lämnar ett långt jobb för folk som sitter fast mellan två våningar', () => {
  sim(43); runUntil(9);
  const w = watcher();
  // ett långt jobb: teknikern lagar en hiss som tar (nästan) hur lång tid som helst
  const idle = () => S.elevators.find(x => x.mode === 'normal' && !x.passengers.length && !x.deck2 && !x.facade && x.state !== 'moving');
  for (let i = 0; !idle() && i < 60 / DT; i++) step(DT);
  const long = idle();
  assert(long, 'ingen ledig hiss att ha sönder');
  breakDown(long, 'motorn byts'); long.fault.need = 1e6;
  let g = 0;
  while (!(techOf(long) && techOf(long).state === 'office' && techOf(long).workT > 1) && ++g < 200 / DT) { const b = w.before(); step(DT); w.check(b); }
  const t = techOf(long);
  assert(t && t.workT > 1, 'teknikern kom aldrig igång med det långa jobbet');
  // sedan tvärstannar en annan hiss med folk i
  let e = null; g = 0;
  while (!e && ++g < 60 / DT) { step(DT); e = S.elevators.find(x => x !== long && x.mode === 'normal' && x.state === 'moving' && x.passengers.length && !x.deck2 && !x.facade && x.pos - Math.floor(x.pos) > 0.35 && x.pos - Math.floor(x.pos) < 0.75) || null; }
  assert(e, 'ingen hiss körde med folk');
  const extra = techs().length > 1;
  trapBreak(e);
  const t0 = S.t;
  g = 0;
  while (t.job !== e.id && ++g < 3 / DT) step(DT);
  assert(extra || t.job === e.id, `teknikern stannade kvar vid ${long.name} fast folk satt fast i ${e.name}`);
  g = 0;
  while (e.mode === 'broken' && ++g < 150 / DT) { const b = w.before(); step(DT); w.check(b); }
  assert(e.mode === 'normal', `de instängda i ${e.name} blev aldrig fria`);
  const freed = S.t, saved = long.fault.done || 0;
  g = 0;
  while (techOf(long) === null && ++g < 120 / DT) step(DT);
  assert(techOf(long), `ingen gick tillbaka till ${long.name}`);
  assert(saved > 1, 'arbetet på det långa jobbet sparades inte');
  assert(w.passes === 0 && w.brokenUse === 0, `regelbrott (förbi ${w.passes}, trasig ${w.brokenUse})`);
  return `${t.name}: ${long.name} → ${e.name} (fria efter ${Math.round(freed - t0)} s) → ${long.name} igen`;
});
test('Instängda i två hissar: teknikern som räddar de första ringer direkt in en kollega till de andra', () => {
  sim(43); runUntil(9);
  const mid = x => x.mode === 'normal' && x.state === 'moving' && x.passengers.length && !x.deck2 && !x.facade && x.pos - Math.floor(x.pos) > 0.35 && x.pos - Math.floor(x.pos) < 0.75;
  let a = null, g = 0;
  while (!a && ++g < 120 / DT) { step(DT); a = S.elevators.find(mid) || null; }
  assert(a, 'ingen hiss körde med folk');
  trapBreak(a); a.fault.need = 1e6; // (det första jobbet tar lång tid)
  g = 0;
  while (!(techOf(a) && techOf(a).state === 'office') && ++g < 300 / DT) step(DT);
  assert(techOf(a), `ingen tekniker kom till ${a.name}`);
  let b = null; g = 0;
  while (!b && ++g < 120 / DT) { step(DT); b = S.elevators.find(x => x !== a && mid(x)) || null; }
  assert(b, 'ingen annan hiss körde med folk');
  trapBreak(b);
  const t0 = S.t; g = 0;
  while (!S.techCall && ++g < 20 / DT) step(DT);
  assert(S.techCall && S.techCall.trapped === b.name, `teknikern ringde inte efter hjälp till ${b.name} (${JSON.stringify(S.techCall)})`);
  g = 0;
  while (b.mode === 'broken' && ++g < 200 / DT) step(DT);
  assert(b.mode === 'normal', `de instängda i ${b.name} blev aldrig fria`);
  return `teknikern i ${a.name} ringde in en kollega · de i ${b.name} fria efter ${Math.round(S.t - t0)} s`;
});
test('Brandlarm medan folk sitter fast: teknikern vevar ner korgen för hand och släpper ut dem innan hen utryms', () => {
  sim(43); runUntil(9);
  const w = watcher();
  let e = null, g = 0;
  // en hiss högt upp (så att branden kan ligga ovanför entrén och ändå nå teknikern)
  while (!e && ++g < 120 / DT) { step(DT); e = S.elevators.find(x => x.mode === 'normal' && x.state === 'moving' && x.passengers.length && !x.deck2 && !x.facade && x.pos > LOBBY + 3 && x.pos - Math.floor(x.pos) > 0.35 && x.pos - Math.floor(x.pos) < 0.75) || null; }
  assert(e, 'ingen hiss körde med folk högt upp');
  const who = [...e.passengers];
  trapBreak(e); e.fault.need = 1e6; // (lagningen hinner inte bli klar före branden)
  g = 0;
  let t = null;
  while (!(t && t.state === 'office' && t.floor === e.floor) && ++g < 300 / DT) { const b = w.before(); step(DT); w.check(b); t = techOf(e); }
  assert(t, 'teknikern kom aldrig fram till den instängda hissen');
  startFire(Math.max(LOBBY + 1, t.floor)); // teknikerns våning hamnar i brandzonen
  g = 0;
  while (who.some(p => p.state === 'ride' && p.car === e) && ++g < 60 / DT) { const b = w.before(); step(DT); w.check(b); }
  assert(!who.some(p => p.state === 'ride' && p.car === e), `de instängda i ${e.name} sitter kvar under branden`);
  assert(e.mode === 'broken' && !e.fault.trapped && Number.isInteger(e.pos) && e.stops.has(e.pos), `${e.name} står inte trasig vid en våning (${e.mode}, ${e.pos})`);
  assert(who.every(p => p.dead || p.evac || !inFireZone(p.floor)), 'någon som släpptes ut i brandzonen utryms inte');
  g = 0;
  while (!t.dead && t.floor !== t.exitFloor && ++g < 120 / DT) step(DT);
  assert(t.dead || t.floor === t.exitFloor, `${t.name} utrymdes inte efter vevandet`);
  assert(S.notices.some(n => n.kind === 'fault'), 'ingen ruta när de instängda kom ut');
  return `${who.length} ute ur ${e.name} på ${fl(e.floor)} · ${t.name} utryms`;
});

// ---------- Strömavbrott ----------
test('Strömavbrott utan åtgärd: hissarna står still, folk sitter fast, strömmen kommer tillbaka', () => {
  sim(11); runUntil(7.92); untilSomeoneRiding();
  startOutage();
  const pos = S.elevators.map(e => e.pos);
  run(30);
  S.elevators.forEach((e, i) => assert(Math.abs(e.pos - pos[i]) < 1e-9, `hiss ${e.name} rörde sig utan ström`));
  assert(S.stats.trappedSec > 0, 'ingen satt fast');
  run(100);
  assert(S.power && !S.outage, 'strömmen kom aldrig tillbaka');
  assert(S.elevators.every(e => e.mode === 'normal'), 'hissarna återställdes inte');
  return `${Math.round(S.stats.trappedSec)} instängd-sekunder`;
});
test('Strömavbrott + reservkraft med auto-räddning: alla instängda kommer ut', () => {
  sim(12); runUntil(7.92); untilSomeoneRiding();
  startOutage(); S.outage.backAt = S.t + 200; run(1); // längre avbrott än vanligt, så att räddningen hinner
  const trappedAtStart = S.elevators.filter(e => e.passengers.length && !(e.state === 'doors' && e.door >= 0.95)).length;
  startGenerator(); run(6); toggleAutoRescue(true);
  run(70);
  const stillTrapped = S.elevators.filter(e => e.mode === 'normal' && e.passengers.length).reduce((a, e) => a + e.passengers.length, 0);
  assert(!S.power, 'strömmen hann komma tillbaka – testet mäter fel sak');
  assert(stillTrapped === 0, `${stillTrapped} personer sitter fortfarande fast`);
  return `${trappedAtStart} hissar med instängda räddades med reservkraft`;
});
test('Brand + strömavbrott: återkallade hissar kan nödsänkas, och en hiss som kommer tillbaka återkallas också', () => {
  sim(8); runUntil(9.5);
  act('trigger', 'power'); S.outage.backAt = S.t + 200;
  act('trigger', 'fire'); S.fire.brigadeAt = S.t + 1000; // (branden ska pågå längre än strömavbrottet)
  act('fireMode', 'recall'); act('generator'); run(6);
  const n0 = S.elevators.filter(e => e.mode === 'recall' && e.passengers.length).length;
  assert(n0 > 0, 'ingen återkallad hiss hade folk i sig när strömmen gick');
  assert(S.elevators.some(canRescue), 'de instängda i återkallade hissar kan inte nödsänkas');
  act('autoRescue'); run(120);
  const left = S.elevators.reduce((a, e) => a + e.passengers.length, 0);
  assert(left === 0, `${left} sitter fortfarande fast i återkallade hissar`);
  assert(S.stats.trappedSec > 0, 'de instängda räknades inte');
  while (S.outage) step(DT);
  run(2);
  assert(S.fire && S.fire.mode === 'recall', 'branden hann släckas – testet mäter fel sak');
  const loose = S.elevators.filter(e => e.mode === 'normal');
  assert(!loose.length, `${loose.map(e => e.name).join(', ')} går i normal drift mitt under återkallningen`);
  return `${n0} återkallade hissar med instängda nödsänktes · alla återkallade när strömmen kom tillbaka`;
});

test('Hiss ur drift får inga nya resenärer', () => {
  sim(14); runUntil(7.67);
  toggleOff(S.elevators[0], true);
  run(20);
  let assigned = 0;
  for (let i = 0; i < 60 / DT; i++) {
    step(DT);
    assigned += S.people.filter(p => p.state === 'wait' && p.assigned === 0).length;
  }
  assert(assigned === 0, `hiss A fick tilldelningar ${assigned} gånger`);
  return 'hiss A tog inga nya resenärer på 60 s';
});

// ---------- Hela dagar med slumpade incidenter ----------
for (const seed of [31, 32, 33]) {
  test(`Hel dag med slumpade incidenter (frö ${seed}): ingen fastnar`, () => {
    sim(seed, { autoInc: true });
    const w = watcher();
    runDay(w);
    assert(w.passes === 0, `hissar åkte förbi passagerares mål ${w.passes} gånger`);
    assert(w.overweight === 0, `hissar körde överlastade ${w.overweight} gånger`);
    assert(w.maxWait < 300, `någon väntade i ${w.maxWait.toFixed(0)}s med fungerande hissar`);
    assert(visitors() < 20, `${visitors()} personer kvar i huset vid stängning`);
    assert(w.outOfRange === 0 && w.wrongDoor === 0 && w.badLeg === 0, `zonfel: ${w.outOfRange}/${w.wrongDoor}/${w.badLeg}`);
    return `${S.stats.incidents} incidenter · ${fmt(w)}`;
  });
}

// ---------- Det ombyggda huset: zoner, byten, garage, boende, VIP ----------
test('Sky lobbyn: långa resor byter hiss på 6:an, expressen stannar aldrig på vägen', () => {
  sim(61);
  const w = watcher(); runUntil(12, w);
  const tr = S.stats.transfers;
  // (från tunnelbanan går stationsexpressen direkt till sky lobbyn – ett byte färre än via entrén och rulltrappan)
  assert(tr > 20, `bara ${tr} hissbyten på förmiddagen`);
  assert(w.badLeg === 0 && w.wrongDoor === 0 && w.outOfRange === 0, `zonfel: ${w.badLeg} fel delresor, ${w.wrongDoor} fel dörrar, ${w.outOfRange} utanför zon`);
  const x = S.elevators.filter(e => e.express);
  assert(x.every(e => e.trips > 4), `expresshissarna gick nästan inte: ${x.map(e => e.trips).join(', ')}`);
  const low = S.elevators.filter(e => e.group === 'låg');
  return `${tr} hissbyten · expressen ${x.map(e => e.trips).join('+')} stopp · låga zonen ${low.map(e => e.trips).join('+')} stopp`;
});
test('Staplade zoner: låg → hög zon går via entrén (eller mellanplanet), expressen och sky lobbyn', () => {
  sim(1, { strategy: 'nearest' }); // (utan kostnadsstyrning väljer man däck efter udda/jämna våningar)
  const p = /** @type {any} */ ({ cargo: null, kind: 'emp' });
  const route = (from, goal) => { const r = [from]; let f = from; for (let i = 0; i < 6 && f !== goal; i++) { f = legDest(f, goal, p); r.push(f); } return r.map(fl).join('→'); };
  // dubbeldäcken: nedre däcket E ⇄ 6, övre däcket 1 ⇄ 7 (rulltrappa E → 1)
  const cases = [['3', '10', '3→1→7→10'], ['P2', 'T', 'P2→E→T'], ['12', '1', '12→7→1'], ['5', '6', '5→E→6'], ['E', '9', 'E→1→7→9'],
    ['E', '8', 'E→6→8'], ['E', '7', 'E→1→7'], ['7', 'E', '7→1→E'], ['10', 'E', '10→6→E']];
  for (const [a, b, want] of cases) { const got = route(idx(a), idx(b)); assert(got === want, `${a}→${b}: ${got}, väntade ${want}`); }
  // låga och höga zonens hissar delar schakt men når aldrig samma våning
  for (const a of EL) for (const b of EL) if (a !== b && !a.facade && !b.facade && a.col === b.col && a.col !== undefined)
    assert(a.maxF < b.minF || b.maxF < a.minF, `${a.name} och ${b.name} delar schakt men överlappar`);
  return cases.map(c => c[2]).join(' · ');
});
test('Varuhissen: städvagnar och paket åker bara varuhiss, och den tar bara gods och personal', () => {
  // (budet kommer bara några gånger per förmiddag – därför tre frön)
  let deliveries = 0, trips = 0, maxKg = 0;
  for (const seed of [62, 63, 64]) {
    sim(seed);
    const w = watcher(); runUntil(13, w);
    assert(w.badFreight === 0, `frö ${seed}: ${w.badFreight} gånger fel last i fel hiss`);
    const V = S.elevators.find(e => e.freight);
    assert(V.trips > 3, `frö ${seed}: varuhissen gjorde bara ${V.trips} stopp`);
    deliveries += S.stats.deliveries; trips += V.trips; maxKg = Math.max(maxKg, w.maxKg);
  }
  assert(deliveries > 0, 'inga paket levererades från lastkajen');
  return `${deliveries} leveranser · varuhissen ${trips} stopp · tyngsta avgång ${Math.round(maxKg)} kg (tre förmiddagar)`;
});
test('Varuhissen står still länge: städaren och vaktmästaren ställer lasten i förrådet, tar en vanlig hiss och hämtar en ny', () => {
  sim(62);
  runUntil(18.5); // (städarna kommer 17:30)
  const V = /** @type {any} */ (S.elevators.find(e => e.freight));
  breakDown(V, 'motorn byts'); V.fault.need = 1e6;
  const own = p => (p.role === 'städare' || p.role === 'vaktmästare') && p.crewId === undefined;
  /** @type {Set<number>} */
  const gave = new Set(), back = new Set();
  let worst = 0;
  while (hour() < 29.5) {
    step(DT);
    for (const p of S.people) {
      if (!own(p)) continue;
      if (p.state === 'wait' && p.cargo && p.cargo.kg >= 22) worst = Math.max(worst, S.t - p.waitStart);
      if (!p.cargo) gave.add(p.id); else if (gave.has(p.id)) back.add(p.id);
    }
  }
  assert(gave.size > 0, 'ingen ställde lasten i förrådet fast varuhissen stod still');
  assert(worst < 250, `någon med last väntade på varuhissen i ${worst.toFixed(0)} s`);
  assert(back.size > 0, 'ingen hämtade en ny vagn eller låda');
  return `${gave.size} ställde lasten i förrådet, ${back.size} hämtade en ny · längsta väntan med last ${worst.toFixed(0)} s`;
});
test('Garaget: bilar kör in på morgonen och ut på kvällen', () => {
  sim(1);
  // (de boendes bilar räknas inte – de kommer hem på kvällen)
  const notRes = () => S.autos.filter(a => { const p = S.people.find(q => q.id === a.owner); return !p || p.kind !== 'res'; }).length;
  runUntil(10.5); const morning = notRes();
  runUntil(21); const evening = notRes();
  assert(S.stats.carsIn >= 5, `bara ${S.stats.carsIn} bilar körde in`);
  assert(evening < morning, `garaget töms inte på kvällen (${morning} → ${evening} bilar)`);
  return `${S.stats.carsIn} bilar in · ${morning} parkerade 10:30 · ${evening} kvar 21:00 (utom de boendes bilar)`;
});
test('De boende: åker till jobb och skola på morgonen och sover hemma på natten', () => {
  sim(64);
  const res = () => S.people.filter(p => p.kind === 'res');
  const n = res().length;
  assert(n >= 8, `bara ${n} boende`);
  runUntil(11); const away = res().filter(p => p.state === 'away').length;
  runUntil(29.9); // (natten går fort – den som festat kommer hem på morgonkvisten)
  // (ett hushåll som flyttade ut under flyttdagen bor inte här längre)
  const moved = S.move && S.move.state === 'done' ? S.move.family.length : 0;
  const home = res().filter(p => p.floor === p.home && p.state === 'office').length + moved;
  const asleep = res().filter(p => p.sleeping).length;
  assert(away >= 3, `bara ${away} boende var borta klockan 11`);
  assert(home === n, `${n - home} boende är inte hemma klockan 05:55`);
  assert(asleep >= n - 2, `bara ${asleep} av ${n} sover klockan 05:55`);
  return `${n} boende · ${away} borta 11:00 · alla hemma och ${asleep} sover 05:55`;
});
test('VIP-helikoptern: gruppen åker ensam i sin hiss och flyger hem igen', () => {
  sim(65);
  const w = watcher(); runDay(w);
  assert(S.stats.vips === 2, `${S.stats.vips} VIP-besök (väntade 2)`);
  assert(w.vipMixed === 0, `${w.vipMixed} gånger klev någon annan på VIP-hissen`);
  assert(!S.people.some(p => p.vip), 'VIP-gruppen är kvar i huset');
  const P = S.elevators.find(e => e.facade);
  assert(P.trips > 5, `panoramahissen gick bara ${P.trips} stopp`);
  return `2 helikopterbesök · panoramahissen ${P.trips} stopp`;
});

// ---------- KNAPPAR och felknappar ----------
test('Knappar: styrsystemet läser aldrig vart folk ska (bara anrop, korgar och våg)', () => {
  sim(71, { strategy: 'buttons' });
  runUntil(8.5);
  for (let g = 0; !Object.keys(S.calls).length && g < 60 / DT; g++) step(DT);
  assert(Object.keys(S.calls).length > 0, 'inga hallanrop att fördela');
  for (const c of Object.values(S.calls)) c.car = null;
  const real = S.people;
  S.people = new Proxy([], { get() { throw new Fail('styrningen läste S.people'); } });
  try { assignCalls(true); } finally { S.people = real; }
  assert(Object.values(S.calls).some(c => c.car !== null), 'inga anrop fick någon hiss');
  return `${Object.keys(S.calls).length} anrop fördelade utan att titta på personerna`;
});
test('Felknappar: fel knapp ger spökstopp, och utan fel blir det nästan inga', () => {
  const day = mistakes => { sim(72, { strategy: 'buttons', mistakes }); const w = watcher(); runDay(w); assert(w.passes === 0, `förbiåkningar med felknappar=${mistakes}`); return { ...S.stats }; };
  const off = day('av'), many = day('mycket');
  assert(off.wrongPress === 0 && off.kidPresses === 0, `felknappar trots av: ${off.wrongPress}`);
  assert(off.ghostStops < 10, `${off.ghostStops} spökstopp utan felknappar`);
  assert(many.wrongPress > 40, `bara ${many.wrongPress} felknappar på "mycket"`);
  assert(many.ghostStops > off.ghostStops + 15, `spökstopp: av ${off.ghostStops} · mycket ${many.ghostStops}`);
  return `av: ${off.ghostStops} spökstopp · mycket: ${many.wrongPress} felknappar, ${many.kidPresses} barn, ${many.ghostStops} spökstopp`;
});
test('Antinuisance: för många våningsknappar för få passagerare rensas', () => {
  sim(73, { strategy: 'buttons' });
  runUntil(8.5);
  const one = () => S.elevators.find(x => x.passengers.length === 1 && x.serves.size > 5);
  for (let g = 0; !one() && g < 120 / DT; g++) step(DT);
  const e = one();
  assert(e, 'ingen hiss med exakt en passagerare');
  for (const f of e.serves) e.carCalls.add(f);
  const n0 = S.stats.nuisance;
  antiNuisance(e);
  const dest = e.passengers[0].dest;
  assert(e.carCalls.size === 1 && e.carCalls.has(dest), `knappar kvar: ${[...e.carCalls].map(fl).join(',')}`);
  assert(S.stats.nuisance === n0 + 1, 'rensningen räknades inte');
  return `${e.name}: alla knappar rensade, passageraren tryckte ${fl(dest)} igen`;
});

// ---------- Drift: hissfel, tekniker, nattservice ----------
test('Hissfel: hissen går sönder vid nästa stopp, alla kliver ut och teknikern lagar den', () => {
  sim(81);
  runUntil(9);
  const w = watcher();
  triggerFault();
  const e = S.elevators.find(x => x.breakNext || x.mode === 'broken');
  assert(e, 'ingen hiss fick ett fel');
  run(60, w);
  assert(e.mode === 'broken' || S.stats.repairs === 1, `${e.name} gick aldrig sönder (läge ${e.mode})`);
  assert(S.stats.faults === 1, `${S.stats.faults} fel räknades`);
  let g = 0;
  while (e.mode === 'broken' && ++g < 400 / DT) { const b = w.before(); step(DT); w.check(b); }
  assert(e.mode === 'normal', `${e.name} lagades aldrig (läge ${e.mode})`);
  assert(S.stats.repairs === 1, 'lagningen räknades inte');
  assert(w.brokenUse === 0, `den trasiga hissen användes ${w.brokenUse} steg`);
  assert(w.passes === 0 && w.overweight === 0, 'regelbrott medan hissen var trasig');
  return `${e.name} trasig i ${Math.round(S.stats.downSec)} s, lagad av hissteknikern`;
});
test('Extra tekniker: med många hissfel i kö ringer teknikern hissjouren, kollegan lagar kön och åker hem', () => {
  const lagat = withExtra => {
    sim(82, { autoInc: false });
    runUntil(9.5);
    const w = watcher();
    // fyra hissar går sönder samtidigt (inte varuhissen, så att teknikern kommer fram fort)
    const cars = S.elevators.filter(e => e.mode === 'normal' && !e.freight).slice(0, EXTRA_QUEUE + 2);
    for (const e of cars) breakDown(e, 'bromsen kärvar');
    if (!withExtra) S.extraAt = Infinity; // (jämförelsen: kollegan "är redan på väg" och kommer aldrig, så ingen ringer)
    let g = 0, both = 0, call = null, extra = null;
    while (cars.some(e => e.mode === 'broken') && ++g < 900 / DT) {
      const b = w.before(); step(DT); w.check(b);
      if (S.techCall && !call) call = { ...S.techCall, queued: S.elevators.filter(e => e.mode === 'broken' && e.techId === null).length };
      const crew = techs();
      if (crew.length === 2 && crew.every(t => t.job !== null && t.job !== undefined && t.state === 'office')) both++;
      extra = extra || crew.find(t => t.extra) || null;
    }
    assert(cars.every(e => e.mode === 'normal'), `alla hissar lagades inte (${cars.map(e => `${e.name}:${e.mode}`).join(' ')})`);
    assert(w.techClash === 0, `två tekniker på samma hiss i ${w.techClash} steg`);
    return { t: S.t, call, extra, both, w };
  };
  const a = lagat(true);
  assert(a.call && a.call.queued >= EXTRA_QUEUE, `teknikern ringde aldrig (${JSON.stringify(a.call)})`);
  assert(S.notices.some(n => n.kind === 'tech'), 'ingen informationsruta om samtalet');
  assert(a.extra && a.extra.extra && a.extra.id !== a.call.by, 'ingen extra tekniker kom');
  assert(a.both > 30, `teknikerna lagade aldrig samtidigt (${a.both} steg)`);
  assert(S.stats.extraTechs === 1, `${S.stats.extraTechs} samtal – bara ett ska behövas`);
  assert(a.call.until - a.call.t0 === CALL_T, 'samtalet hade fel längd');
  // kollegan åker hem när kön är tom (och tar ingen nattservice)
  run(200);
  assert(!techs().some(t => t.extra) && (a.extra.dead || a.extra.goal === a.extra.exitFloor), `kollegan åkte inte hem (${a.extra.why})`);
  const b = lagat(false);
  assert(a.t < b.t, `med extra tekniker blev det inte fortare (${a.t.toFixed(0)} s mot ${b.t.toFixed(0)} s)`);
  return `samtal med ${a.call.queued} hissar i kö · alla lagade efter ${Math.round(a.t)} s mot ${Math.round(b.t)} s med en tekniker`;
});
test('Linbrott: korgen faller, fångas mellan två våningar, alla tas ut genom takluckan och linorna byts i timmar', () => {
  sim(83, { autoInc: false });
  runUntil(10);
  const w = watcher();
  act('trigger', 'cable');
  const e = S.elevators.find(x => x.mode === 'snapped' || x.snapNext);
  assert(e, 'ingen hiss fick linbrott');
  let g = 0;
  while (e.mode !== 'snapped' && ++g < 120 / DT) { const b = w.before(); step(DT); w.check(b); }
  assert(e.mode === 'snapped', `linorna i ${e.name} gick aldrig av`);
  const p0 = e.pos, trapped = [...e.passengers];
  while (e.snap.ph === 'fall' && ++g < 200 / DT) { const b = w.before(); step(DT); w.check(b); }
  assert(e.pos < p0 && e.pos >= e.minF, `korgen föll inte rätt (${p0.toFixed(2)} → ${e.pos.toFixed(2)})`);
  const fr = e.pos - Math.floor(e.pos);
  assert(fr > 0.05 && fr < 0.95, `korgen stannade vid en våning (${e.pos.toFixed(2)}), inte mellan två`);
  const exitF = e.snap.exitF;
  assert(exitF > e.pos + 0.7 && e.serves.has(exitF), `utrymningsvåningen ${fl(exitF)} ligger inte ovanför korgtaket`);
  while (e.mode === 'snapped' && ++g < 600 / DT) { const b = w.before(); step(DT); w.check(b); }
  assert(e.mode === 'broken' && e.fault && e.fault.cable, `${e.name} gick inte över till linbyte (läge ${e.mode})`);
  assert(!e.passengers.length, 'någon är kvar i korgen');
  assert(trapped.every(p => p.car !== e), 'en instängd sitter fortfarande i hissen');
  const h0 = hour();
  while (e.mode === 'broken' && ++g < 1500 / DT) { const b = w.before(); step(DT); w.check(b); }
  assert(e.mode === 'normal', `${e.name} lagades aldrig (läge ${e.mode})`);
  assert(hour() - h0 >= 3, `linbytet tog bara ${(hour() - h0).toFixed(1)} speltimmar`);
  assert(S.stats.cables === 1 && S.stats.repairs === 1, 'linbrottet eller lagningen räknades inte');
  assert(w.snapUse === 0 && w.brokenUse === 0, `hissen rörde sig eller tog folk (${w.snapUse}/${w.brokenUse} steg)`);
  assert(w.outOfRange === 0 && w.jumps === 0 && w.passes === 0, 'regelbrott under linbrottet');
  return `${e.name}: ${trapped.length} instängda ut via ${fl(exitF)}, linbyte ${(hour() - h0).toFixed(1)} h`;
});
test('Linbrott med hissteknikern ombord: en kollega larmas, räddar alla och byter linorna', () => {
  let g = 0, e = null, t0 = null, w = null;
  for (const seed of [1, 2, 3, 4, 5]) {
  sim(seed, { autoInc: false });
  runUntil(10);
  w = watcher();
  triggerFault();
  g = 0;
  // linorna går av just när teknikern åker hiss till jobbet
  while (!e && ++g < 400 / DT) {
    const b = w.before(); step(DT); w.check(b);
    const t = tech(), c = t && t.state === 'ride' ? t.car : null;
    if (c && c.mode === 'normal' && c.state === 'moving' && !c.facade && c.pos - Math.floor(c.pos) > 0.35 && c.pos - Math.floor(c.pos) < 0.75 && c.pos > c.minF + 0.6) { e = c; t0 = t; snapCable(e); }
  }
  if (e) break; // (teknikern tar ibland trappan till jobbet – då prövas nästa frö)
  }
  assert(e, 'teknikern åkte aldrig hiss');
  while (e.mode === 'snapped' && ++g < 600 / DT) { const b = w.before(); step(DT); w.check(b); }
  assert(e.mode === 'broken' && !e.passengers.length, `de instängda kom aldrig ut (läge ${e.mode}, ${e.passengers.length} kvar)`);
  const t1 = tech();
  assert(t1 && t1 !== t0 && t0.offDuty, 'ingen kollega tog över');
  while (S.elevators.some(x => x.mode === 'broken') && ++g < 2000 / DT) { const b = w.before(); step(DT); w.check(b); }
  assert(S.elevators.every(x => x.mode !== 'broken'), 'en hiss lagades aldrig');
  assert(t0.state === 'away' || !S.people.includes(t0) || t0.leaving, `den utrymda teknikern gick inte hem (${t0.state})`);
  assert(w.outOfRange === 0 && w.jumps === 0 && w.passes === 0, 'regelbrott under linbrottet');
  return `${e.name}: ${pn(t0)} utrymd av ${pn(t1)}, båda hissarna lagade`;
});
test('Två linbrott: de instängda i den andra hissen väntar inte på linbytet i den första', () => {
  sim(84, { autoInc: false });
  runUntil(10);
  const w = watcher();
  const pickCar = () => S.elevators.find(x => !x.facade && x.mode === 'normal' && x.state === 'moving' && x.passengers.length && x.pos > x.minF + 1.5);
  let g = 0, a = null, b = null;
  while (!a && ++g < 300 / DT) { step(DT); a = pickCar(); }
  assert(a, 'ingen första hiss i fart');
  snapCable(a);
  while (!b && ++g < 600 / DT) { const x = w.before(); step(DT); w.check(x); b = pickCar(); }
  assert(b, 'ingen andra hiss i fart');
  snapCable(b);
  const h0 = hour();
  while ((a.mode === 'snapped' || b.mode === 'snapped') && ++g < 2000 / DT) { const x = w.before(); step(DT); w.check(x); }
  assert(a.mode !== 'snapped' && b.mode !== 'snapped', 'någon sitter fortfarande fast');
  const took = hour() - h0;
  // båda är utrymda innan något linbyte är klart (teknikern lämnar linbytet för de instängda)
  assert(a.mode === 'broken' && b.mode === 'broken', `ett linbyte blev klart innan alla var ute (${a.mode}/${b.mode})`);
  while ((a.mode !== 'normal' || b.mode !== 'normal') && ++g < 4000 / DT) { const x = w.before(); step(DT); w.check(x); }
  assert(a.mode === 'normal' && b.mode === 'normal', `linbytena blev aldrig klara (${a.mode}/${b.mode})`);
  assert(w.snapUse === 0 && w.brokenUse === 0 && w.orphanService === 0, 'regelbrott under linbrotten');
  return `${a.name} och ${b.name}: alla ute på ${took.toFixed(1)} h, båda lagade`;
});
test('Hissfel i entrén: teknikern kliver in och lagar direkt (ingen hissresa till samma våning)', () => {
  sim(82);
  runUntil(8);
  const open = () => S.elevators.find(x => !x.freight && x.mode === 'normal' && x.state === 'doors' && x.floor === LOBBY && x.door >= 1);
  let g0 = 0;
  while (!open() && ++g0 < 120 / DT) step(DT);
  const e = open();
  assert(e, 'ingen hiss stod öppen i entrén');
  breakDown(e, 'testfel');
  const w = watcher();
  let g = 0;
  while (e.mode === 'broken' && ++g < 400 / DT) { const b = w.before(); step(DT); w.check(b); }
  assert(e.mode === 'normal', `${e.name} lagades aldrig`);
  assert(w.selfDest === 0, 'teknikern köade till sin egen våning');
  return `${e.name} lagad på ${fl(e.floor)}`;
});
test('Nattservice: de slitna hissarna servas på natten, utan den slits de dag för dag', () => {
  const days = (maint, seed) => {
    sim(seed, { autoInc: true, maint });
    let faults = 0, serviced = 0;
    // (beställd service – efter vattenläckan, ett nivåfel – räknas inte: den kommer i båda lägena)
    for (let d = 1; d <= 3; d++) { runDay(); faults += S.stats.faults; serviced += S.stats.serviced - S.stats.serviceOrdered; S.day++; resetDay(); }
    return { faults, serviced, wear: S.elevators.reduce((a, e) => a + e.wear, 0) / S.elevators.length };
  };
  // (felen räknas över tre frön – med ett enda frö avgör slumpen för mycket)
  const sum = maint => [1, 2, 3].map(seed => days(maint, seed)).reduce((a, b) => ({ faults: a.faults + b.faults, serviced: a.serviced + b.serviced, wear: a.wear + b.wear / 3 }), { faults: 0, serviced: 0, wear: 0 });
  const night = sum('natt'), none = sum('fel');
  assert(night.serviced >= 18, `bara ${night.serviced} hissar servades på 3 × tre nätter`);
  assert(none.serviced === 0, 'service trots "bara vid fel"');
  // (dygn med många hissfel hinner teknikern serva färre på natten – därför en viss marginal)
  assert(night.wear < none.wear * 0.7 && none.wear > 0.4, `snittslitage: nattservice ${night.wear.toFixed(2)} · bara vid fel ${none.wear.toFixed(2)}`);
  assert(night.faults < none.faults, `fel: nattservice ${night.faults} · bara vid fel ${none.faults}`);
  return `3 frön × 3 dygn · nattservice: ${night.serviced} servade, ${night.faults} fel, slitage ${Math.round(night.wear * 100)} % · bara vid fel: ${none.faults} fel, slitage ${Math.round(none.wear * 100)} %`;
}, { slow: true });
test('Nattservice som avbryts (teknikern utryms vid brand): hissen fastnar inte på service', () => {
  sim(1);
  let e = null;
  while (!e && hour() < 28) { step(DT); e = S.elevators.find(x => x.mode === 'service' && x.home === SKY) || null; }
  assert(e, 'ingen hiss med hemvåning i sky lobbyn kom på nattservice');
  startFire(SKY + 1); // sky lobbyn hamnar i brandzonen – teknikern utryms
  let g = 0;
  while (S.fire && ++g < 120 / DT) step(DT);
  assert(!S.fire, 'branden släcktes aldrig');
  g = 0;
  while ((e.mode === 'service' || e.hold) && ++g < 60 / DT) step(DT);
  assert(e.mode === 'normal' && !e.hold, `${e.name} står kvar i läget ${e.mode} (hold ${e.hold}) utan tekniker`);
  return `${e.name} i trafik igen ${Math.round(g * DT)} s efter branden`;
});
test('Nattservice: teknikern utryms medan hissen är återkallad – hissen står inte kvar ”på väg till service” efter branden', () => {
  sim(5, { tempo: 'kort' });
  for (const e of S.elevators) e.wear = 0.01;
  runUntil(21.2);
  const H = S.elevators.find(e => e.name === 'H1');
  H.wear = 0.5;
  let g = 0;
  while (!(H.hold && H.techId !== null) && ++g < 120 / DT) step(DT);
  assert(H.hold && H.techId !== null, 'ingen tekniker tog nattservicen');
  const w = watcher();
  startFire(H.home - 3); // hemvåningen hamnar i brandzonen – teknikern utryms och hissen återkallas
  let lost = false;
  g = 0;
  while (S.fire && ++g < 300 / DT) {
    const b = w.before(); step(DT); w.check(b);
    if (H.techId === null && (H.mode === 'recall' || H.mode === 'locked')) lost = true;
  }
  run(3, w);
  assert(lost, 'teknikern släppte aldrig hissen medan den var återkallad (testet prövar inget)');
  assert(w.orphanHold === 0 && !(H.hold && H.techId === null), `${H.name} står på väg till service utan tekniker (läge ${H.mode})`);
  return `${H.name}: ${H.hold ? 'en tekniker har tagit den igen' : 'i trafik igen'} efter branden`;
});

// ---------- Trappan ----------
test('Trappan: korta resor går ibland till fots, långa resor och tung last aldrig', () => {
  sim(84);
  const bad = [];
  const seen = new Set();
  while (!S.summaryShown) {
    step(DT);
    for (const p of S.people) {
      if (p.state !== 'stairs' || seen.has(p)) continue;
      seen.add(p);
      // bara frivilliga trappresor (inte utrymning, strömavbrott, trasig hiss eller Fia som alltid går)
      if (!p.stairsByChoice || p.quirk === 'trappa') continue;
      const n = Math.abs(p.dest - p.floor);
      if (n > 4) bad.push(`${p.name} gick ${n} våningar`);
      if (p.vip || (p.cargo && p.cargo.kg >= 15)) bad.push(`${p.name} (${p.cargo ? p.cargo.name : 'VIP'}) tog trappan`);
    }
    if (S.summaryShown) break;
    for (const p of S.people) if (p.state !== 'stairs') seen.delete(p);
  }
  assert(bad.length === 0, bad.slice(0, 4).join('; '));
  assert(S.stats.stairsChoice > 15, `bara ${S.stats.stairsChoice} tog trappan frivilligt`);
  assert(S.stats.stairsChoice < S.stats.served * 0.2, `${S.stats.stairsChoice} trappresor mot ${S.stats.served} hissresor – för många`);
  return `${S.stats.stairsChoice} frivilliga trappresor mot ${S.stats.served} hissresor`;
});

// ---------- Energi och strategierna Rusning/Energisnål ----------
test('Energi: strömmen beror på lasten mot motvikten', () => {
  const v = 2.6;
  const heavyUp = powerKw(700, RATED_KG, v, 1), emptyUp = powerKw(0, RATED_KG, v, 1);
  const heavyDown = powerKw(700, RATED_KG, v, -1), emptyDown = powerKw(0, RATED_KG, v, -1), balanced = powerKw(RATED_KG * 0.45, RATED_KG, v, 1);
  assert(heavyUp > 40, `full hiss uppåt drar bara ${heavyUp.toFixed(1)} kW`);
  assert(emptyUp < 0 && heavyDown < 0, `tom upp ${emptyUp.toFixed(1)} kW / full ner ${heavyDown.toFixed(1)} kW borde återmata`);
  assert(emptyDown > balanced && heavyUp > balanced && balanced > 0, 'fel ordning mellan lastfallen');
  sim(85); runUntil(9);
  assert(S.stats.energyRun > 0 && S.stats.regen > 0, 'ingen energi räknades');
  return `full upp ${heavyUp.toFixed(0)} kW · tom ner ${emptyDown.toFixed(0)} kW · balanserad ${balanced.toFixed(0)} kW · tom upp ${emptyUp.toFixed(0)} kW · full ner ${heavyDown.toFixed(0)} kW`;
});
test('Energisnål drar mindre ström än Smart (snitt över sex dygn)', () => {
  const r = {}, N = 6;
  for (const strategy of ['smart', 'peak', 'eco']) {
    let wait = 0, kwh = 0, run = 0;
    for (let seed = 11; seed < 11 + N; seed++) {
      sim(seed, { strategy });
      runDay(); wait += avgWait(); kwh += S.stats.energy; run += S.stats.energyRun;
    }
    r[strategy] = { wait: wait / N, kwh: kwh / N, run: run / N };
  }
  assert(r.eco.kwh < r.smart.kwh && r.eco.run < r.smart.run * 0.9, `energi: smart ${r.smart.kwh.toFixed(1)} (körning ${r.smart.run.toFixed(1)}) · eco ${r.eco.kwh.toFixed(1)} (${r.eco.run.toFixed(1)}) kWh`);
  assert(r.eco.wait < r.smart.wait * 1.3, `eco väntar för länge: ${r.eco.wait.toFixed(1)}s mot ${r.smart.wait.toFixed(1)}s`);
  return `dygn smart ${r.smart.wait.toFixed(1)} · rusning ${r.peak.wait.toFixed(1)} · eco ${r.eco.wait.toFixed(1)} s · energi smart ${r.smart.kwh.toFixed(1)} · eco ${r.eco.kwh.toFixed(1)} kWh (körning ${r.smart.run.toFixed(1)} → ${r.eco.run.toFixed(1)})`;
}, { slow: true });
test('Rusning blir inte sämre än Smart i entrén på morgonen (48 morgnar)', () => {
  /** @type {Record<string, { morning: number, lobby: number }>} */
  const r = {};
  // morgonrusningen varierar mycket mellan dygn – jämför den över 48 frön (bara förmiddagen),
  // totalt och i entrén (väntan för dem som kliver på där)
  for (const strategy of ['smart', 'peak']) {
    let morning = 0, lobby = 0, lobbyN = 0; const M = 48;
    for (let seed = 11; seed < 11 + M; seed++) {
      sim(seed, { strategy });
      runUntil(7); const w0 = S.stats.waitSum, n0 = S.stats.waitN;
      const seen = new WeakMap();
      while (hour() < 10.3) {
        step(DT);
        for (const p of S.people) if (p.state === 'boarding' && p.floor === LOBBY && seen.get(p) !== p.rideStart) { seen.set(p, p.rideStart); lobby += p.lastWait; lobbyN++; }
      }
      morning += (S.stats.waitSum - w0) / Math.max(1, S.stats.waitN - n0);
    }
    r[strategy] = { morning: morning / M, lobby: lobby / Math.max(1, lobbyN) };
  }
  // Rusning är bara lite snabbare i entrén: över 3 200 morgnar (7–10.3) 3–5 % kortare väntan, oavsett slumpgenerator.
  // Dygnen sprider så mycket (kvoten över tolv morgnar 0,63–1,58) att en fördel inte går att visa här –
  // det gamla kravet (< 0,92 över tolv frön) höll bara för just frö 11–22, och föll så fort ett slumptal
  // till drogs någonstans (det som såg ut som ett paritetseffekt i antalet rng()-anrop). Över 48 morgnar är
  // spridningen ±0,08 kring 0,96, så kravet är att Rusning inte blir klart sämre, varken i entrén eller totalt.
  assert(r.peak.lobby < r.smart.lobby * 1.15, `entrén på morgonen: rusning ${r.peak.lobby.toFixed(2)}s · smart ${r.smart.lobby.toFixed(2)}s`);
  assert(r.peak.morning < r.smart.morning * 1.1, `morgonrusning: rusning ${r.peak.morning.toFixed(2)}s · smart ${r.smart.morning.toFixed(2)}s`);
  return `morgon smart ${r.smart.morning.toFixed(1)} · rusning ${r.peak.morning.toFixed(1)} s (entrén ${r.smart.lobby.toFixed(1)} → ${r.peak.lobby.toFixed(1)} s)`;
}, { slow: true });
test('Rusning: på morgonen kör lediga hissar direkt tillbaka till entrén (eller möter tåget)', () => {
  // (i rusningen är hissarna ofta upptagna hela tiden – därför fyra förmiddagar)
  let parked = 0, away = 0, twoMeet = 0; const meets = new Set();
  for (const seed of [1, 2, 3, 4]) {
    sim(seed, { strategy: 'peak' });
    runUntil(7.02); // UPP-läget börjar 07:00
    assert(S.peakMode === 'upp' && trafficMode(8) === 'upp', `rusningsläget är ${S.peakMode}`);
    while (hour() < 9.5) {
      step(DT);
      for (const e of S.elevators) if (e.state === 'moving' && e.targetKind === 'park') {
        if (e.parkTarget === e.home) parked++;
        // (en hiss som går ner till perrongen får möta ett tåg som snart är där – men bara en åt gången)
        else if (e.parkTarget === STATION && e.stops.has(STATION)) { meets.add(`${seed}:${S.trainNext}:${e.id}`); if (S.elevators.filter(o => o.parkTarget === STATION).length > 1) twoMeet++; }
        // (parkTarget null: hissen fick nyss en passagerare – färden räknas om i samma steg)
        else if (e.parkTarget !== null) away++;
      }
    }
  }
  assert(parked > 0 && away === 0, `parkeringar hem ${parked}, någon annanstans ${away}`);
  assert(meets.size > 0 && twoMeet === 0, `hissar som mötte tåget: ${meets.size} (två samtidigt ${twoMeet} steg)`);
  return `${parked} steg med lediga hissar på väg hem i UPP-läget · ${meets.size} gånger mötte en hiss tåget`;
});

test('Rusning och tåget: hissen väntar in klumpen vid perrongen men står inte och väntar i entrén när tåget kommer', () => {
  sim(1, { strategy: 'peak' });
  runUntil(7.3);
  // vänta tills ett tåg står inne och folk fortfarande kliver av
  for (let g = 0; !(S.train && S.train.state === 'stop' && S.train.spawned < S.train.n && S.train.n > 1) && g < 60 / DT; g++) step(DT);
  assert(S.train && S.train.state === 'stop', 'inget tåg stod inne');
  const X1 = S.elevators.find(e => e.express && e.stops.has(STATION)), X2 = S.elevators.find(e => e.express && !e.stops.has(STATION));
  const save = /** @type {const} */ ([X1.dir, X2.dir, X1.passengers, X2.passengers, X1.reserved, X2.reserved]);
  X1.dir = 1; X2.dir = 1; X1.passengers = []; X2.passengers = []; X1.reserved = 0; X2.reserved = 0;
  const atStation = peakHold(X1, STATION), x1Lobby = peakHold(X1, LOBBY), x2Lobby = peakHold(X2, LOBBY);
  [X1.dir, X2.dir, X1.passengers, X2.passengers, X1.reserved, X2.reserved] = save;
  assert(atStation === PEAK_HOLD, `stationsexpressen väntar ${atStation} s vid perrongen medan folk kliver av`);
  assert(x1Lobby === 0, `stationsexpressen väntar ${x1Lobby} s i entrén fast tåget står inne`);
  assert(x2Lobby === PEAK_HOLD, `expressen som inte går till perrongen väntar ${x2Lobby} s i entrén`);
  return `perrongen ${atStation} s · entrén: X1 ${x1Lobby} s, X2 ${x2Lobby} s`;
});

// ---------- Stamgästerna ----------
test('Stamgästerna: samma karaktärer varje dag, med sina egenheter', () => {
  const day = () => {
    const seen = new Set(), fiaRode = [];
    while (!S.summaryShown) {
      step(DT);
      for (const p of S.people) {
        if (!p.cast) continue;
        seen.add(`${p.cast}:${p.name}`);
        if (p.quirk === 'trappa' && (p.state === 'boarding' || p.state === 'ride') && liftsAvailable()) fiaRode.push(hour().toFixed(2));
      }
    }
    return { seen, fiaRode, st: { ...S.stats } };
  };
  sim(92);
  const d1 = day();
  S.day++; resetDay();
  const d2 = day();
  const want = ['gunnar:Gunnar', 'doris:Doris', 'kurt:Kurt', 'fia:Fia', 'majken:Majken', 'olle:Lill-Olle', 'pelle:Pizza-Pelle'];
  for (const d of [d1, d2]) for (const k of want) assert(d.seen.has(k), `${k} dök inte upp dag ${d === d1 ? 1 : 2}`);
  assert(d1.fiaRode.length === 0 && d2.fiaRode.length === 0, `Fia åkte hiss kl ${d1.fiaRode.concat(d2.fiaRode).slice(0, 3).join(', ')}`);
  assert(d1.st.cups + d2.st.cups >= 2, `Kurt drack bara ${d1.st.cups} + ${d2.st.cups} koppar på två dagar`);
  assert(d1.st.chats + d2.st.chats > 0, 'Majken pratade aldrig med någon');
  return `dag 1: ${d1.st.cups} koppar, ${d1.st.gripes} gnäll, ${d1.st.holds} dörrhåll, ${d1.st.chats} pratstunder · dag 2: ${d2.st.cups} koppar, ${d2.st.gripes} gnäll`;
});

// ---------- Rumstimrar: tider passas ----------
test('Rummen: den som sitter inne när det är dags för hemgång eller lunch går direkt, inte en speltimme senare', () => {
  const CAFE = floorWith('cafe');
  const late = { home: [], lunch: [] };
  for (const seed of [5, 17]) {
    sim(seed);
    const watch = new Map(); // person → [vad, klockslag då det var dags]
    let prevH = hour();
    while (!S.summaryShown) {
      step(DT);
      const h = hour();
      for (const p of S.people) {
        if (p.kind !== 'emp' || p.role) continue;
        const w = watch.get(p);
        if (w) {
          if (p.state !== 'office') { late[w[0]].push(h - w[1]); watch.delete(p); }
          continue;
        }
        if (p.state !== 'office' || p.floor !== p.home) continue;
        if (prevH < p.leaveAt && h >= p.leaveAt) watch.set(p, ['home', p.leaveAt]);
        else if (!p.lunched && prevH < p.lunchAt && h >= p.lunchAt && h < 13.6 && floorOpen(CAFE, h)) watch.set(p, ['lunch', p.lunchAt]);
      }
      prevH = h;
    }
  }
  const max = a => Math.max(0, ...a), mins = x => Math.round(x * 60);
  assert(late.home.length > 20 && late.lunch.length > 5, `för få fall: ${late.home.length} hemgångar, ${late.lunch.length} luncher`);
  assert(max(late.home) < 0.05, `någon satt kvar ${mins(max(late.home))} spelminuter efter hemgångstiden`);
  assert(max(late.lunch) < 0.05, `någon satt kvar ${mins(max(late.lunch))} spelminuter efter lunchtiden`);
  return `${late.home.length} hemgångar och ${late.lunch.length} luncher · längsta dröjsmål ${mins(max(late.home))} resp. ${mins(max(late.lunch))} spelminuter`;
});

// ---------- Nya hissmekaniker ----------
test('Storm: i svajläget kör de höga hissarna långsammare och panoramahissen stängs – utan åtgärd blir det vajerlarm', () => {
  const day = (mode, seed = 71) => {
    sim(seed, { autoInc: false });
    runUntil(9.5);
    act('trigger', 'storm'); if (mode) act('stormMode', mode);
    const w = watcher(); let maxV = 0, pMoving = 0;
    while (S.storm) {
      const b = w.before(); step(DT); w.check(b);
      for (const e of S.elevators) if (e.group === 'hög' && windAt() > 0.5) maxV = Math.max(maxV, e.v);
      const P = S.elevators.find(e => e.facade);
      if (P.windLock && P.state === 'moving' && !P.passengers.length && P.parkTarget !== P.home) pMoving++;
    }
    return { maxV, faults: S.stats.stormFaults, w, P: S.elevators.find(e => e.facade), pMoving };
  };
  const sway = day('sway');
  assert(sway.maxV <= VMAX * 0.72 + 1e-6, `svajläget: höga zonen körde ${sway.maxV.toFixed(2)} våningar/s`);
  assert(sway.faults === 0, `${sway.faults} vajerlarm i svajläget`);
  assert(sway.pMoving === 0, 'panoramahissen körde annat än hem trots att den var stängd för vinden');
  assert(!sway.P.windLock, 'panoramahissen öppnade inte igen efter stormen');
  assert(sway.w.passes === 0 && sway.w.overweight === 0, 'invariant bröts under stormen');
  let faults = 0;
  for (let i = 0; i < 4; i++) { const r = day(null, 171 + i); faults += r.faults; }
  assert(faults > 0, 'inga vajerlarm när hissarna körde som vanligt i stormen (fyra försök)');
  return `svajläge: max ${sway.maxV.toFixed(2)} vån/s i höga zonen, 0 vajerlarm · normal drift: ${faults} vajerlarm på fyra stormar`;
});
test('Motorvärme: en het motor löser ut och tar inga nya; extrafläkten kyler fortare', () => {
  const cool = fan => {
    sim(72); runUntil(9);
    const e = S.elevators.find(x => x.group === 'låg');
    e.heat = 1.05;
    run(0.5);
    assert(e.hot, 'överhettningsskyddet löste inte ut');
    if (fan) act('fan', e.id);
    const w = watcher(); let t = 0, n0 = e.passengers.length + e.reserved, took = 0;
    while (e.hot && t < 200) { const b = w.before(); step(DT); w.check(b); t += DT; if (e.passengers.length + e.reserved > n0) took++; n0 = e.passengers.length + e.reserved; }
    assert(!e.hot, 'motorn svalnade aldrig');
    return { t, took };
  };
  const slow = cool(false), fast = cool(true);
  assert(slow.took === 0 && fast.took === 0, 'en överhettad hiss tog nya passagerare');
  assert(fast.t < slow.t * 0.5, `fläkten hjälpte inte: ${fast.t.toFixed(0)} s mot ${slow.t.toFixed(0)} s`);
  return `svalnade på ${slow.t.toFixed(0)} s utan fläkt, ${fast.t.toFixed(0)} s med extrafläkt`;
});
test('Nivåfel och kyla: slitna linor ger nivåjusteringar och snubbel, kyla får dörrarna i entrén att ta emot', () => {
  let rel = [0, 0], stumbles = 0, fights = 0, warmFights = 0;
  for (const seed of [73, 74, 75]) {
    for (const [k, wear] of [[0, 0.1], [1, 0.9]]) {
      sim(seed);
      for (const e of S.elevators) e.wear = wear;
      S.weather.cold = k ? 1 : 0;
      runUntil(12);
      rel[k] += S.stats.relevels;
      if (k) { stumbles += S.stats.stumbles; fights += S.stats.doorFights; } else warmFights += S.stats.doorFights;
    }
  }
  assert(rel[1] > rel[0] * 1.5, `nivåjusteringar: nya linor ${rel[0]}, slitna ${rel[1]}`);
  assert(stumbles > 0, 'ingen snubblade i de slitna hissarna');
  assert(fights > 0 && warmFights === 0, `dörren tog emot ${fights} gånger i kyla och ${warmFights} när det var varmt`);
  return `nivåjusteringar ${rel[0]} → ${rel[1]} med slitna linor · ${stumbles} snubbel · dörren tog emot ${fights} gånger i kylan`;
});
test('Informationsrutor: ett nytt dygn börjar utan gårdagens rutor (bara en kall dag åt gången)', () => {
  // frö 1: både dag 1 och dag 2 är kalla – förr syntes båda rutorna i början av dag 2
  sim(1); runUntil(12);
  const before = S.notices.length;
  S.day++; resetDay();
  const cold = S.notices.filter(n => n.kind === 'cold');
  assert(cold.length <= 1, `${cold.length} rutor om kall dag samtidigt: ${cold.map(n => n.title).join(', ')}`);
  assert(S.notices.every(n => n.t0 <= S.t), 'en ruta från i går ligger kvar');
  return `${before} rutor på dag 1 · ${S.notices.length} när dag 2 börjar (${S.weather.temp} °C)`;
});
test('Hissetikett: folk avstår från trånga hissar, och turistgruppen tränger ihop sig', () => {
  // (det händer bara några gånger per morgon, och vissa morgnar inte alls – därför fem frön)
  let crowdSkips = 0, holds = 0;
  for (const seed of [74, 75, 76, 77, 78]) { sim(seed); runUntil(10.3); crowdSkips += S.stats.crowdSkips; holds += S.stats.holds; }
  assert(crowdSkips > 0, 'ingen avstod från en trång hiss i morgonrusningen');
  assert(holds > 0, 'ingen höll upp dörren');
  sim(76); runUntil(10); act('bus'); run(10);
  const group = S.people.filter(p => p.tour);
  assert(group.length === TOUR_N + 1 && group.every(p => p.space === 9), 'turisterna bryr sig om trängsel');
  return `${crowdSkips} avstod från en trång hiss och ${holds} höll upp dörren i morgonrusningen`;
});
test('Hissetikett: den som avstod en trång hiss omfördelas inte tillbaka till den', () => {
  let shunned = 0, back = 0;
  for (const seed of some([74, 75, 76, 77, 78], 3)) {
    sim(seed);
    /** @type {Map<number, number|null>} */
    const last = new Map(); // hissen var och en hade förra steget, så länge p.avoid gäller
    while (hour() < 10.3) {
      step(DT);
      for (const p of S.people) {
        if (p.state !== 'wait' || p.avoid === undefined) { last.delete(p.id); continue; }
        const was = last.get(p.id);
        if (was === undefined) shunned++;
        // (från en annan hiss till den undvikna = omfördelningen; utan hiss får hen ta den om ingen annan finns)
        else if (was !== null && was !== p.avoid && p.assigned === p.avoid) back++;
        last.set(p.id, p.assigned);
      }
    }
  }
  assert(shunned > 0, 'ingen avstod en hiss (testet prövar inget)');
  assert(back === 0, `${back} av ${shunned} flyttades tillbaka till hissen de just avstod`);
  return `${shunned} avstod eller fick kliva av – ingen flyttades tillbaka`;
});
test('Stadsturen: guiden räknar in gruppen vid varje stopp, och bussen går med dem som hann', () => {
  const ROOF = floorWith('roof');
  let tours = 0, stops = 0, late = 0;
  for (const [seed, strategy] of [[81, 'smart'], [82, 'buttons'], [83, 'peak']]) {
    sim(seed, { strategy }); runUntil(10);
    const w = watcher();
    assert(act('bus') > 0, `frö ${seed}: ingen buss kl 10`);
    assert(act('bus') < 0, `frö ${seed}: två bussar samtidigt`);
    const T = S.tour, seen = [];
    let g = 0, ph = '';
    while (S.tour) {
      const b = w.before(); step(DT); w.check(b);
      if (++g > 30 * 900) throw new Fail(`frö ${seed}: turen tog aldrig slut (${S.tour.ph})`);
      if (S.tour && S.tour.ph + S.tour.si !== ph) {
        ph = S.tour.ph + S.tour.si;
        if (S.tour.ph === 'at') {
          // stoppet börjar först när alla som är med står på stoppets våning
          const f = S.tour.stops[S.tour.si], group = S.people.filter(p => p.tour);
          assert(group.length && group.every(p => p.floor === f && p.state === 'office'), `frö ${seed}: stoppet på ${fl(f)} började innan alla var där`);
          seen.push(f);
        }
      }
      const walker = S.people.find(p => p.tour && p.stairsByChoice);
      assert(!walker, `frö ${seed}: ${walker && walker.name} lämnade gruppen och tog trappan`);
    }
    assert(seen[0] === ROOF && seen.includes(CAFE), `frö ${seed}: rutten var ${seen.map(fl).join(' → ')}, inte taket och Sky Café`);
    assert(T.aboard + T.missed.length + T.lost.length === TOUR_N + 1, `frö ${seed}: ${T.aboard} ombord, ${T.missed.length} missade, ${T.lost.length} tappade – inte ${TOUR_N + 1}`);
    assert(!S.people.some(p => p.tour), `frö ${seed}: turister kvar med turen efter att bussen gått`);
    tours++; stops += seen.length; if (T.missed.length) late++;
  }
  // bussen väntar inte för evigt: med en avgång som redan passerats tutar den och går utan dem som inte hunnit
  sim(84); runUntil(10); act('bus');
  while (S.tour && S.tour.ph !== 'back') step(DT);
  S.tour.departH = hour();
  let honk = false, g = 0;
  while (S.tour && S.tour.ph === 'back') { step(DT); honk ||= S.fx.some(f => f.text === 'TUUT!'); if (++g > 30 * 120) throw new Fail('bussen gick aldrig'); }
  assert(honk, 'bussen tutade inte trots att det var avgång');
  return `${tours} turer, ${stops} stopp – alla inräknade · ${late} med någon som missade bussen · bussen tutar och går när det är avgång`;
});
test('Hundsalongen: hundägare lämnar in raggiga pudlar och går ut med nyklippta', () => {
  const spa = floorWith('spa');
  let dropped = 0, picked = 0, wrongFloor = 0;
  for (const seed of [7, 8, 9]) {
    sim(seed);
    const shaggy = new Set(), clipped = new Set();
    while (hour() < 19) {
      step(DT);
      for (const p of S.people) {
        const k = p.cargo && p.cargo.kind;
        if (k === 'raggig') shaggy.add(p);
        else if (shaggy.has(p) && !p.cargo) { shaggy.delete(p); dropped++; if (p.floor !== spa) wrongFloor++; }
        if (k === 'pudel' && !clipped.has(p)) { clipped.add(p); picked++; if (p.floor !== spa) wrongFloor++; }
      }
    }
  }
  assert(dropped > 0 && picked > 0, `lämnade in ${dropped} · hämtade ${picked} pudlar`);
  assert(wrongFloor === 0, `${wrongFloor} hundar byttes någon annanstans än i hundsalongen`);
  return `tre dygn: ${dropped} raggiga pudlar inlämnade, ${picked} nyklippta hämtade`;
});
test('Flyttdag: hushållets bohag bärs ut och lastas in, oberoende drift tar bara flyttgubbarna, Smart låser varuhissen kortare', () => {
  let ok = 0, smartLate = true, dumbEarly = true, pivots = 0;
  const lockShare = { smart: [], nearest: [] };
  for (let seed = 80; seed < 100 && ok < 3; seed++) {
    for (const strategy of ['smart', 'nearest']) {
      sim(seed, { strategy });
      const M = S.move;
      if (!M) continue;
      if (strategy === 'smart') smartLate = smartLate && M.at >= 12; else dumbEarly = dumbEarly && M.at < 11;
      const V = S.elevators.find(e => e.freight), w = watcher(), fam = S.people.filter(p => M.family.includes(p.id));
      assert(fam.length && M.items.length >= 5, `frö ${seed}: inget hushåll eller för litet bohag (${M.items.length})`);
      let bad = 0, sawIndep = false, leftEarly = 0;
      const was = new Map();
      while (!S.summaryShown && M.state !== 'done') {
        const b = w.before(); step(DT); w.check(b);
        if (V.indep) sawIndep = true;
        for (const p of S.people) {
          // ingen annan kliver på medan varuhissen är låst (de som redan var ombord åker klart)
          if (p.state === 'boarding' && was.get(p.id) !== 'boarding' && p.car === V && V.indep && !p.mover && !p.medic) bad++;
          was.set(p.id, p.state);
          if (p.movedOut && M.items.some(it => it.st === 'home' || it.st === 'packing')) leftEarly++;
        }
      }
      assert(sawIndep, `frö ${seed}: varuhissen gick aldrig i oberoende drift`);
      assert(M.state === 'done' && M.done === M.loads && M.truck === M.loads, `frö ${seed}: flytten blev inte klar (${M.done}/${M.truck}/${M.loads} lass)`);
      assert(bad === 0, `frö ${seed}: ${bad} andra klev på under oberoende drift`);
      assert(leftEarly === 0, `frö ${seed}: familjen gick innan lägenheten var tom`);
      assert(!V.indep, 'varuhissen blev kvar i oberoende drift');
      // familjen flyttar: när flytten är klar är de på väg ut (eller redan borta)
      run(120);
      const still = fam.filter(p => !p.dead && S.people.includes(p) && !p.movedOut);
      assert(!still.length, `frö ${seed}: ${still.map(p => p.name).join(', ')} flyttade aldrig`);
      lockShare[strategy].push(M.indepSec / (M.t1 - M.t0));
      pivots += M.pivots;
      if (strategy === 'smart') ok++;
    }
  }
  assert(ok >= 3, 'för få flyttdagar hittades');
  assert(smartLate && dumbEarly, 'bokningstiderna stämmer inte');
  const avg = a => a.reduce((x, y) => x + y, 0) / a.length;
  // (de enkla lägena låser varuhissen så länge bärarna jobbar – det sista kan gå med hissbalken)
  assert(avg(lockShare.smart) < 0.5 && avg(lockShare.nearest) > 0.75, `varuhissen låst: smart ${Math.round(avg(lockShare.smart) * 100)} %, närmast ${Math.round(avg(lockShare.nearest) * 100)} % av flytten`);
  assert(pivots > 0, 'ingen möbel fastnade någonsin i dörren');
  return `${ok} flyttdagar · varuhissen låst ${Math.round(avg(lockShare.smart) * 100)} % av flytten (smart) mot ${Math.round(avg(lockShare.nearest) * 100)} % (närmast) · ${pivots} pivoteringar`;
});
test('Hissbalken: pianot och kassaskåpet går ut genom lastluckan och ner med panoramahissen, putsaren parkerar och balken stannar i blåst', () => {
  let n = 0, hoisted = 0, windHeld = 0, cleanerWaited = 0;
  for (let seed = 80; seed < 140 && n < 3; seed++) {
    sim(seed);
    const M = S.move;
    if (!M || !M.hoist || !M.items.some(i => i.size === 'XL')) continue;
    n++;
    const V = S.elevators.find(e => e.freight), w = watcher();
    let xlInV = 0, stormed = false, lastY = null;
    while (!S.summaryShown && M.state !== 'done') {
      const b = w.before(); step(DT); w.check(b);
      for (const p of V.passengers) if (p.mover && p.item !== null && M.items[p.item].size === 'XL') xlInV++;
      if (S.hoist.phase !== 'idle' && S.cleaner.crew) cleanerWaited += DT;
      // en storm när lasten hänger ute: balken ska stå still
      // (spelaren väljer att vänta ut blåsten – annars bär Smart ner det som står vid luckan i varuhissen)
      if (!stormed && n === 1 && S.hoist.phase === 'lower') { stormed = true; act('moveWind', 'wait'); startStorm(); S.storm.t0 -= S.storm.len * 0.4; }
      if (S.hoist.halted === 'blåst') { if (lastY !== null && S.hoist.y !== lastY) windHeld = -1e9; else windHeld++; lastY = S.hoist.y; } else lastY = null;
    }
    assert(M.state === 'done' && M.truck === M.loads, `frö ${seed}: flytten blev inte klar (${M.truck}/${M.loads})`);
    const xl = M.items.filter(i => i.size === 'XL').length;
    const xlBalk = M.items.filter(i => i.size === 'XL' && i.via === 'balk').length;
    assert(xlBalk === xl && M.hoisted >= xl && xlInV === 0, `frö ${seed}: ${xlBalk} av ${xl} XL-möbler gick med hissbalken (${xlInV} steg i varuhissen)`);
    assert(w.railClash === 0 && w.liftPass === 0 && w.wrongDoor === 0, `frö ${seed}: regelbrott (skena ${w.railClash}, passagerare i lastläge ${w.liftPass}, dörr ${w.wrongDoor})`);
    hoisted += M.hoisted;
  }
  assert(n >= 2, 'för få flyttdagar med piano eller kassaskåp');
  assert(windHeld > 0, 'balken stannade aldrig i blåsten (eller rörde sig ändå)');
  assert(cleanerWaited > 0, 'putsaren behövde aldrig vänta på balken');
  return `${n} flyttdagar · ${hoisted} möbler med hissbalken · stod still i blåst ${Math.round(windHeld * DT)} s · putsaren väntade ${Math.round(cleanerWaited)} s`;
});
/** kör flytten på frö seed (med flyttdag även om slumpen inte gav någon) med spelarens val, till den är klar */
function runMove(seed, strategy, route, blankets, during) {
  sim(seed, { strategy });
  if (!S.move) forceMove();
  const M = S.move;
  act('moveRoute', route); act('moveBlankets', blankets);
  const w = watcher();
  let g = 0;
  while (!S.summaryShown && M.state !== 'done' && ++g < 40 * 3600) { const b = w.before(); step(DT); w.check(b); if (during) during(M); }
  assert(M.state === 'done' && M.truck === M.loads, `frö ${seed} ${route}: flytten blev inte klar (${M.truck}/${M.loads})`);
  assert(w.moveBad === 0 && w.passes === 0 && w.liftPass === 0 && w.railClash === 0, `frö ${seed} ${route}: regelbrott (lass ${w.moveBad}, förbi ${w.passes}, lastläge ${w.liftPass}, skena ${w.railClash})`);
  return M;
}
test('Flyttdag: spelarens val – allt i varuhissen, tungt utanpå eller planerat, med eller utan skyddsfiltar', () => {
  let lockVaru = 0, lockBalk = 0, scratches = 0, crewLate = 0;
  const seeds = some([200, 201, 202], 1);
  for (const seed of seeds) {
    const varu = runMove(seed, 'smart', 'varu', true);
    assert(varu.hoisted === 0 && varu.items.every(it => it.via === 'varu'), `frö ${seed}: allt i varuhissen – men ${varu.hoisted} gick med balken`);
    lockVaru += varu.indepSec;
    const balk = runMove(seed, 'smart', 'balk', true);
    assert(balk.items.every(it => (it.size === 'L' || it.size === 'XL') === (it.via === 'balk')), `frö ${seed}: tungt utanpå – fel väg för någon möbel`);
    lockBalk += balk.indepSec;
    crewLate += balk.crewAt - balk.t0 >= BLANKET_T - 1e-9 ? 1 : 0;
    const bare = runMove(seed, 'smart', 'auto', false);
    assert(bare.crewAt === bare.t0, 'utan skyddsfiltar ska bärarna börja direkt');
    // (reporna är slumpens sak: med allt i varuhissen går fler stora möbler genom dörren)
    scratches += bare.scratches + runMove(seed, 'smart', 'varu', false).scratches;
  }
  assert(lockBalk < lockVaru / 2, `med hissbalken var varuhissen låst ${Math.round(lockBalk)} s mot ${Math.round(lockVaru)} s i varuhissen`);
  assert(crewLate === seeds.length, 'med skyddsfiltar började bärarna innan filtarna hängde uppe');
  assert(scratches > 0, 'inga repor i varuhissen utan skyddsfiltar');
  return `varuhissen låst ${Math.round(lockVaru)} s (allt i varuhissen) mot ${Math.round(lockBalk)} s (tungt utanpå) · ${scratches} repor utan filtar`;
});
test('Flyttdag: händelser – möbeln fastnar och tar balken, blåsten, varuhissen går sönder, något tappas, lastkajen är upptagen', () => {
  // en möbel som fastnar helt bärs tillbaka och tar hissbalken
  let stuck = 0, broken = 0;
  for (let seed = 200; seed < 230 && (!stuck || !broken); seed++) {
    const M = runMove(seed, 'nearest', 'auto', true);
    stuck += M.items.filter(it => it.pivoted && it.via === 'balk' && it.size === 'L').length > 0 && M.stuck ? 1 : 0;
    broken += M.broken;
  }
  assert(stuck > 0, 'ingen möbel fastnade helt och tog hissbalken');
  assert(broken > 0, 'inget tappades någonsin');
  // blåsten stoppar balken medan något står vid lastluckan: Smart bär ner det i varuhissen, de enkla lägena väntar
  const viaStorm = {};
  for (const strategy of ['smart', 'nearest']) {
    let stormed = false;
    const M = runMove(203, strategy, 'balk', true, M => {
      if (!stormed && M.items.some(it => it.st === 'hatch')) { stormed = true; startStorm(); S.storm.t0 -= S.storm.len * 0.4; S.storm.peak = 1; }
    });
    viaStorm[strategy] = M.items.filter(it => it.forceV).length;
  }
  assert(viaStorm.smart > 0 && viaStorm.nearest === 0, `blåsten: smart bar ner ${viaStorm.smart}, närmast ${viaStorm.nearest} i varuhissen`);
  // varuhissen går sönder när flytten börjar: allt som går tar hissbalken medan den är trasig
  // (hur mycket som hinner ta balken beror på hur snabbt teknikern lagar varuhissen – därför flera frön)
  let broke = false, MB = null;
  for (let seed = 204; seed < 214 && !(broke && MB.hoisted >= 2); seed++) {
    broke = false;
    MB = runMove(seed, 'smart', 'auto', false, M => {
      const V = S.elevators.find(e => e.freight);
      if (!broke && M.state === 'on' && V.mode === 'normal' && V.state !== 'moving' && !V.passengers.length) { broke = true; breakDown(V, 'styrkortet hänger sig'); }
    });
  }
  assert(broke && MB.hoisted >= 2, `varuhissen gick sönder men bara ${MB.hoisted} lass tog balken`);
  // de enkla lägena bokar flytten mitt i leveranserna: flyttbilen får vänta på gatan
  sim(205, { strategy: 'nearest' }); if (!S.move) forceMove();
  runUntil(S.move.at + 0.3);
  assert(S.move.dockWait > 0 || S.move.state === 'on', 'flyttbilen borde ha väntat på leveransbilen');
  const dock = S.move.dockWait;
  return `fastnade och tog balken · ${broken} tappade · i blåsten bar smart ner ${viaStorm.smart} · trasig varuhiss: ${MB.hoisted} lass med balken · flyttbilen väntade ${dock.toFixed(1)} s`;
});
test('Ambulans: personalen får varuhissen med förtur och bär ut patienten på bår', () => {
  const resp = {};
  for (const strategy of ['smart', 'nearest']) {
    sim(77, { strategy }); runUntil(10.5);
    assert(act('trigger', 'medical') !== null || S.medic, 'ingen svimmade');
    const A = S.medic, w = watcher();
    let mixed = 0, crewOther = 0;
    const wasState = new Map();
    while (A.state !== 'done' && !S.summaryShown) {
      const b = w.before(); step(DT); w.check(b);
      for (const p of S.people) if (p.medic && p.state === 'ride' && !p.car.freight) crewOther++;
      // ingen annan får kliva på varuhissen medan den är låst för ambulansen (mellan personalens delresor
      // släpps låset en stund, och då får t.ex. ett bud åka med – sådana kliver av vid nästa stopp)
      const V = S.elevators.find(e => e.freight);
      for (const p of S.people) {
        if (p.state === 'boarding' && p.car === V && wasState.get(p.id) !== 'boarding' && V.vipLock && !p.medic && !p.mover) mixed++;
        wasState.set(p.id, p.state);
      }
    }
    assert(A.state === 'done' && A.taken, `${strategy}: patienten bars aldrig ut`);
    assert(crewOther === 0, `${strategy}: ambulanspersonalen åkte annat än varuhissen`);
    assert(mixed === 0, `${strategy}: andra klev på varuhissen under förturen`);
    assert(!S.people.some(p => p.id === A.pid), 'patienten är kvar i huset');
    assert(w.passes === 0, 'förbiåkning när passagerare fick kliva av');
    resp[strategy] = Math.round(A.t1 - A.t0);
  }
  return `larm till avfärd: smart ${resp.smart} s · närmast ${resp.nearest} s`;
});
test('Ambulans: hissen står kvar på patientens våning och väntar på personalen och båren', () => {
  const out = [];
  for (const strategy of ['smart', 'nearest', 'buttons']) {
    sim(77, { strategy }); runUntil(10.5);
    act('trigger', 'medical');
    const A = S.medic, w = watcher();
    let held = null, heldT = 0, moved = 0, others = 0, backIn = null;
    while (A.state !== 'done' && !S.summaryShown) {
      const b = w.before(); step(DT); w.check(b);
      if (A.car !== null && !held) held = S.elevators[A.car];
      if (held && held.medicHold) {
        heldT += DT;
        if (held.state === 'moving' || Math.abs(held.pos - posOf(held, A.floor)) > 1e-6) moved++;
        if (held.passengers.some(p => !p.medic) || S.people.some(p => p.state === 'boarding' && p.car === held && !p.medic)) others++;
      }
      const bearer = S.people.find(p => p.medic && p.cargo && p.cargo.kind === 'bårP' && p.state === 'ride');
      if (bearer && !backIn) backIn = bearer.car;
    }
    assert(held, `${strategy}: ingen hiss väntade på ambulanspersonalen`);
    assert(heldT > 1, `${strategy}: hissen väntade bara ${heldT.toFixed(1)} s`);
    assert(moved === 0, `${strategy}: den väntande hissen lämnade våningen (${moved} steg)`);
    assert(others === 0, `${strategy}: andra klev på den väntande hissen`);
    assert(backIn === held, `${strategy}: båren åkte ner i ${backIn ? backIn.name : 'ingen hiss'}, inte i ${held.name} som väntade`);
    assert(!held.medicHold && A.car === null, `${strategy}: hissen släpptes aldrig`);
    out.push(`${strategy} ${held.name} väntade ${heldT.toFixed(0)} s`);
  }
  return out.join(' · ');
});
test('Ambulans vid strömavbrott: personalen bär båren i trapporna och räddas först med reservkraft', () => {
  // del 1: strömmen går när ambulansen är larmad – personalen väntar inte på hissar som står still
  sim(77); runUntil(10.5);
  assert(act('trigger', 'medical') !== null || S.medic, 'ingen svimmade');
  const A = S.medic, w = watcher();
  startOutage(); S.outage.backAt = S.t + 400;
  let maxWait = 0, stairs = 0;
  const seen = new Set();
  while (A.state !== 'done' && !S.summaryShown && !S.power) {
    const b = w.before(); step(DT); w.check(b);
    for (const p of S.people) if (p.medic) {
      if (p.state === 'wait') maxWait = Math.max(maxWait, S.t - p.waitStart);
      if (p.state === 'instairs' && !seen.has(p)) { seen.add(p); stairs++; }
      if (p.state !== 'instairs') seen.delete(p);
    }
  }
  assert(!S.power, 'strömmen kom tillbaka – testet mäter fel sak');
  assert(A.state === 'done' && A.taken, 'patienten bars aldrig ut under strömavbrottet');
  assert(maxWait < 0.5, `personalen väntade ${maxWait.toFixed(1)} s på hissar utan ström`);
  assert(stairs >= 4, `bara ${stairs} trappresor (två upp, två ner väntat)`);
  const t1 = Math.round(A.t1 - A.t0);

  // del 2: personalen sitter fast i varuhissen – auto-räddningen tar den hissen först
  sim(77); runUntil(10.5);
  act('trigger', 'medical');
  const V = S.elevators.find(e => e.freight);
  let guard = 0;
  while (!(V.state === 'moving' && V.passengers.some(p => p.medic)) && guard++ < 30 * 300) step(DT);
  assert(V.passengers.some(p => p.medic), 'personalen kom aldrig in i varuhissen');
  // en annan hiss med fler instängda, så att "fullaste först" skulle ha valt den
  startOutage(); S.outage.backAt = S.t + 400;
  startGenerator(); run(6); toggleAutoRescue(true); step(DT);
  assert(S.outage.busy === V.id, `auto-räddningen tog ${S.outage.busy === null ? 'ingen hiss' : S.elevators[S.outage.busy].name} före varuhissen`);
  return `larm till avfärd i mörker: ${t1} s · ${stairs} trappresor · varuhissen räddades först`;
});
test('Flyttdag vid strömavbrott: möblerna bärs inte i trapporna, tomhänta går', () => {
  let seed = 80;
  while (seed < 120) { sim(seed); if (S.move) break; seed++; }
  assert(S.move, 'ingen flyttdag hittades');
  const M = S.move, w = watcher();
  // vänta tills en flyttgubbe står med en möbel och väntar på hissen
  let g = 0;
  while (!S.people.some(p => p.mover && p.state === 'wait' && p.cargo.kg >= 22) && g++ < 30 * 3600) step(DT);
  assert(M.state === 'on', 'flytten kom aldrig igång');
  startOutage();
  let heavyStairs = 0, lightStairs = 0, waitedDark = 0;
  while (!S.power) {
    const b = w.before(); step(DT); w.check(b);
    for (const p of S.people) if (p.mover) {
      if (p.state === 'stairs' && p.cargo.kg >= 15) heavyStairs++;
      if (p.state === 'stairs' && p.cargo.kg < 15) lightStairs++;
      if (p.state === 'wait' && p.cargo.kg >= 22) waitedDark = Math.max(waitedDark, S.t - p.waitStart);
    }
  }
  assert(heavyStairs === 0, 'en flyttgubbe bar en möbel i trapporna');
  assert(waitedDark > 20, `möbeln väntade bara ${waitedDark.toFixed(0)} s – avbrottet borde märkas`);
  while (M.state !== 'done' && !S.summaryShown) { const b = w.before(); step(DT); w.check(b); }
  assert(M.state === 'done' && M.done === M.loads, `flytten blev inte klar (${M.done}/${M.loads})`);
  return `frö ${seed} · möbeln väntade ${Math.round(waitedDark)} s i mörkret · ${lightStairs ? 'tomhänt gick i trappan' : 'ingen tomhänt behövde trappan'}`;
});
test('Flyttdag vid brand: flyttgubbarna utryms, kommer tillbaka efter branden och gör klart flytten', () => {
  let seed = 80;
  while (seed < 120) { sim(seed); if (S.move) break; seed++; }
  assert(S.move, 'ingen flyttdag hittades');
  const M = S.move, w = watcher();
  let g = 0;
  while (M.done < 2 && g++ < 30 * 3600) { const b = w.before(); step(DT); w.check(b); }
  assert(M.state === 'on' && M.done >= 2, 'flytten kom aldrig igång');
  startFire(M.floor);
  while (S.fire) { const b = w.before(); step(DT); w.check(b); }
  const back = () => S.people.filter(p => p.mover && !p.loader).length;
  g = 0;
  while (M.state !== 'done' && !S.summaryShown && g++ < 30 * 3600) { const b = w.before(); step(DT); w.check(b); }
  assert(M.state === 'done' && M.truck === M.loads, `flytten blev inte klar efter branden (${M.truck}/${M.loads} i bilen, ${back()} bärare)`);
  assert(!S.elevators.find(e => e.freight).indep, 'varuhissen blev kvar i oberoende drift');
  return `frö ${seed} · branden på ${fl(M.floor)} · ${M.loads} lass klara ${Math.round(M.t1 - M.t0)} s efter starten`;
});
test('Lärande parkering: minnet byggs upp och följer med till nästa dygn', () => {
  sim(78);
  assert(S.learnMem === null, 'minne redan dag 1');
  runDay();
  const today = S.learnToday.reduce((a, r) => a + r.reduce((x, y) => x + y, 0), 0);
  assert(today > 200, `bara ${today} anrop räknades`);
  S.day++; resetDay();
  assert(S.learnMem && S.learnMem[learnBin(8)][LOBBY] > 5, 'minnet säger inte att det brukar bli kö i entrén på morgonen');
  runUntil(15);
  assert(S.stats.learnedParks > 0, 'Smart parkerade aldrig efter det inlärda');
  sim(78, { strategy: 'nearest' }); runDay(); S.day++; resetDay(); runUntil(15);
  assert(S.stats.learnedParks === 0, 'Närmast parkerade efter det inlärda');
  return `${today} anrop dag 1`;
});
test('Dubbeldäck: däcken stannar samtidigt en våning isär, folk åker rätt däck och rulltrappan går till mellanplanet', () => {
  const X = EL.filter(d => d.deck2);
  assert(X.length === 2 && X.every(d => d.upper.every((f, i) => f === d.stops[i] + 1)), 'dubbeldäcken saknas i huset');
  assert(MEZZ === LOBBY + 1, 'mellanplanet ska vara våningen över entrén');
  let upper = 0, esc = 0, wrongDeck = 0;
  for (const strategy of ['smart', 'buttons', 'nearest']) {
    sim(79, { strategy }); const w = watcher();
    while (hour() < 13) {
      const b = w.before(); step(DT); w.check(b);
      for (const e of S.elevators) if (e.deck2) for (const p of e.passengers) if ((p.deck === 1) !== e.upper.has(p.dest)) wrongDeck++;
    }
    assert(w.passes === 0 && w.wrongDoor === 0 && w.badLeg === 0 && w.outOfRange === 0, `${strategy}: invariant bröts (${w.passes} förbi, ${w.wrongDoor} fel dörr, ${w.badLeg} fel delresa)`);
    upper += S.stats.upperDeck; esc += S.stats.escalator;
  }
  assert(wrongDeck === 0, `${wrongDeck} passagerare på fel däck för sitt mål`);
  assert(upper > 10 && esc > 10, `övre däcket ${upper} resor, rulltrappan ${esc}`);
  return `övre däcket ${upper} resor · rulltrappan ${esc} gånger (tre styrlogiker till 13:00)`;
});
test('Tåget i tunneln mitt i rusningen: de som har samlats längs linjen kommer i klump – även när rusningen är över', () => {
  sim(1, { tempo: 'lang', incLevel: 'av' });
  runUntil(7.7);
  while (!tunnelPossible()) step(DT);
  // ett vanligt tåg i rusningen, att jämföra med
  let usual = 0;
  for (let g = 0; g < 60 / DT; g++) { step(DT); if (S.train && S.train.state === 'stop') usual = Math.max(usual, S.train.emp || 0); }
  while (!tunnelPossible()) step(DT);
  assert(act('trigger', 'tunnel') === true, 'gick inte att framkalla');
  const in0 = S.stats.trainIn, t0 = S.t;
  let g = 0;
  while (!(S.train && S.train.state === 'stop') && ++g < 600 / DT) step(DT);
  const T = S.train;
  assert(T && T.state === 'stop', 'tåget kom aldrig');
  const sec = Math.round(S.t - t0), emp = T.emp || 0, n = T.n;
  assert(sec > 60, `tåget stod bara ${sec} s i tunneln`);
  assert(emp >= 3 * usual && emp >= 15, `bara ${emp} anställda med tåget efter ${sec} s i tunneln (ett vanligt tåg har ${usual})`);
  while (S.train === T && T.state === 'stop') step(DT);
  assert(S.stats.trainIn - in0 === n, `${S.stats.trainIn - in0} av ${n} hann kliva av innan tåget gick`);
  return `${sec} s i tunneln · ${emp} anställda i klump (ett vanligt tåg: ${usual}) · alla ${n} hann av`;
});

// ---------- Tunnelbanan ----------
test('Tunnelbanan: tåget lämnar av folk i klump, tar med dem hem och slutar gå efter sista tåget', () => {
  sim(101);
  const w = watcher();
  let biggest = 0, lateOff = 0, offInFire = 0, onTrainOutside = 0;
  const prevIn = { n: 0 };
  while (!S.summaryShown) {
    const b = w.before(); step(DT); w.check(b);
    const T = S.train;
    if (T && T.state === 'stop') biggest = Math.max(biggest, T.n);
    if (S.stats.trainIn > prevIn.n) {
      if (hour() >= LAST_H) lateOff++;
      if (S.fire) offInFire++;
      prevIn.n = S.stats.trainIn;
    }
    // de som väntar på perrongen står framför tåget
    for (const p of S.people) if (p.state === 'platform' && (p.x < TRAIN_X0 || p.x > TRAIN_X1)) onTrainOutside++;
  }
  const st = S.stats;
  assert(st.trains >= 10, `bara ${st.trains} tåg på ett dygn`);
  assert(st.trainIn > 20 && st.trainOut > 10, `${st.trainIn} klev av och ${st.trainOut} på`);
  assert(biggest >= 5, `som mest ${biggest} av samma tåg – ingen klump`);
  assert(lateOff === 0 && offInFire === 0, `folk klev av efter sista tåget (${lateOff}) eller under brand (${offInFire})`);
  assert(onTrainOutside === 0, 'någon väntade på tåget utanför perrongen');
  assert(w.badPlatform === 0 && w.passes === 0 && w.badLeg === 0 && w.wrongDoor === 0, `invariant bröts: perrong ${w.badPlatform}, förbi ${w.passes}, fel delresa ${w.badLeg}, fel dörr ${w.wrongDoor}`);
  assert(!S.people.some(p => p.exitFloor === STATION), 'någon tänker fortfarande ta tåget efter sista tåget');
  // stationsexpressen går hela vägen ner, den andra expressen och höga zonen gör det inte
  const X1 = S.elevators.find(e => e.stops.has(STATION) && e.express);
  assert(X1 && S.elevators.filter(e => e.express && e !== X1).every(e => !e.serves.has(STATION)), 'stationsexpressen saknas');
  return `${st.trains} tåg · ${st.trainIn} klev av (som mest ${biggest} på en gång) · ${st.trainOut} tog tåget hem`;
});
test('Tunnelbanan: efter sista tåget går de som tänkte ta tåget ut genom entrén', () => {
  sim(103);
  runUntil(LAST_H - 0.3);
  // en sen arbetare som just ska gå hem med tåget
  const p = S.people.find(q => q.kind === 'emp' && q.exitFloor === STATION && q.state === 'office');
  if (p) { p.leaveAt = hour(); p.timer = 0; } // går nu – resan ner tar längre tid än det är kvar till sista tåget
  const w = watcher();
  while (hour() < LAST_H + 1.5) { const b = w.before(); step(DT); w.check(b); }
  assert(S.trainDone, 'sista tåget registrerades aldrig');
  assert(!S.people.some(q => q.state === 'platform'), 'någon står kvar på perrongen efter sista tåget');
  assert(!S.people.some(q => q.exitFloor === STATION), 'någon ska fortfarande ut via stationen');
  assert(w.badPlatform === 0, `fel på perrongen ${w.badPlatform} steg`);
  if (!p) return 'ingen sen tågresenär just då';
  const missed = p.hist.some(h => /Sista tåget har gått|Inga fler tåg/.test(h.text)), caught = p.hist.some(h => /Kliver på tåget/.test(h.text));
  return `${p.name}: ${caught ? 'hann med sista tåget' : missed ? 'missade sista tåget och går ut genom entrén' : 'var fortfarande kvar på jobbet'}`;
});

// ---------- Regression: fingeravtryck mot facit ----------
// Varje fall kör ett helt dygn och sammanfattar det. Facit ligger i tests/golden.json.
// Ändras beteendet oavsiktligt (t.ex. vid en omstrukturering) larmar testet och visar exakt vad som skilde.
// Avsiktliga ändringar godkänns med:  npm run golden
export const GOLDEN_CASES = [
  ...[101, 102, 103, 104, 105, 106, 107, 108].map(seed => ({ seed, strategy: 'smart' })),
  { seed: 201, strategy: 'nearest' }, { seed: 202, strategy: 'nearest' },
  { seed: 301, strategy: 'random' }, { seed: 302, strategy: 'random' },
  { seed: 401, strategy: 'peak' }, { seed: 501, strategy: 'eco' }, { seed: 601, strategy: 'buttons' },
];
export const caseKey = c => `${c.strategy}-${c.seed}`;
export function dayFingerprint(c) {
  sim(c.seed, { strategy: c.strategy, autoInc: true });
  runDay();
  const st = S.stats;
  return {
    resor: st.served, väntSumma: +st.waitSum.toFixed(3), längstaVäntan: +st.waitMax.toFixed(3), arga: st.angry,
    incidenter: st.incidents, rök: st.smoked, instängdSek: +st.trappedSec.toFixed(2),
    överlaster: st.overloads, trappresor: st.stairs, utrymda: st.evacuated,
    hissfel: st.faults, servade: st.serviced, energi: +st.energy.toFixed(4),
    loggrader: S.log.length, personer: S.nextId - 1, kvar: S.people.length,
    hissar: S.elevators.map(e => `${e.name}@${e.pos.toFixed(4)}:${e.trips}stopp:${e.distance.toFixed(2)}vån`).join(' '),
    // hela husets kontrollsumma (sync.js): /tests.html i Safari och Firefox ska ge samma som Node
    kontrollsumma: stateHash(),
  };
}
let golden = null;
export function setGolden(g) { golden = g; }
// i tre delar så att de går parallellt (snabbläget: första dygnet för varje styrlogik, i tre delar om två)
const GOLDEN_RUN = QUICK ? GOLDEN_CASES.filter((c, i) => GOLDEN_CASES.findIndex(d => d.strategy === c.strategy) === i) : GOLDEN_CASES;
const GOLDEN_PART = QUICK ? 2 : 5;
for (let k = 0; k < GOLDEN_RUN.length; k += GOLDEN_PART) {
  const part = GOLDEN_RUN.slice(k, k + GOLDEN_PART);
  test(`Regression: samma frön ger samma dygn som facit (${part.map(caseKey).join(', ')})`, () => {
    if (!golden) throw new Fail('facit saknas (tests/golden.json) – skapa det med:  npm run golden');
    const got = {}, want = {};
    for (const c of part) { got[caseKey(c)] = dayFingerprint(c); want[caseKey(c)] = golden[caseKey(c)]; }
    const d = goldenDiff(want, got, { maxCases: 6 });
    assert(d.changed === 0, `${d.text}\n(avsiktlig ändring? godkänn med: npm run golden)`);
    return `${part.length} dygn identiska med facit`;
  });
}

// ---------- Invarianter över många frön ----------
/** de nyare invarianterna (hopp, service utan tekniker, reserverade platser, väntan bredvid ledig hiss) */
function newInvariantFails(w, tag) {
  const f = [];
  if (w.jumps) f.push(`${tag}: en hiss hoppade ${w.jumps} gånger (mer än VMAX·DT på ett steg)`);
  if (w.orphanService) f.push(`${tag}: hiss på service utan tekniker i ${w.orphanService} steg`);
  if (w.orphanHold) f.push(`${tag}: hiss på väg till service utan tekniker ${w.orphanHold} gånger`);
  if (w.techClash) f.push(`${tag}: två tekniker på samma hiss (eller fler än en extra) i ${w.techClash} steg`);
  if (w.liftPass) f.push(`${tag}: panoramahissen tog passagerare i lastläge ${w.liftPass} steg`);
  if (w.railClash) f.push(`${tag}: last i hissbalken medan putsaren var nere ${w.railClash} steg`);
  if (w.moveBad) f.push(`${tag}: ett flyttlass var på två ställen (eller inget) ${w.moveBad} steg`);
  if (w.badReserved) f.push(`${tag}: e.reserved stämde inte med de som kliver på (${w.badReserved} steg)`);
  if (w.dupNames) f.push(`${tag}: två personer i huset hette samma sak (${w.dupNames} gånger, t.ex. ${w.dupEx})`);
  if (w.deadAssignMax > 0.5) f.push(`${tag}: någon väntade ${w.deadAssignMax.toFixed(1)} s på en hiss som inte kunde komma (${w.deadAssignEx})`);
  if (w.idleWaitMax > 15) f.push(`${tag}: någon stod ${w.idleWaitMax.toFixed(0)} s utan tilldelad hiss medan en ledig hiss som kunde ta hen stod still`);
  if (w.flips) f.push(`${tag}: en korg bytte riktning i fart ${w.flips} gånger`);
  if (w.intoFire) f.push(`${tag}: ${w.intoFire} gick trappan in i brandzonen`);
  if (w.hijackBoard) f.push(`${tag}: ${w.hijackBoard} klev på en hiss som rånarna hade kapat`);
  if (w.wetBoard) f.push(`${tag}: ${w.wetBoard} klev på en hiss som stod still för vattenläckan`);
  if (w.dogLockBoard) f.push(`${tag}: ${w.dogLockBoard} klev på där hissarna var spärrade för hunden`);
  if (w.hostageLeft) f.push(`${tag}: gisslan lämnade Sky Café mitt i kuppen ${w.hostageLeft} gånger`);
  if (w.dogNearMax > 20) f.push(`${tag}: den lösa hunden stod ${w.dogNearMax.toFixed(0)} s bredvid någon som jagade den utan att bli fångad`);
  if (w.techLostMax > 60) f.push(`${tag}: en tekniker stod ${w.techLostMax.toFixed(0)} s på fel våning med ett jobb`);
  return f;
}
// Sällsynta fel visar sig bara med vissa frön – därför körs många hela dygn med slumpade incidenter.
// 40 dygn i fyra tester om tio, så att de går parallellt (strategin och chefen följer dygnets nummer i)
const MANY_SEEDS = Array.from({ length: 40 }, (_, i) => 1000 + i);
const MANY_N = QUICK ? 2 : 10; // dygn per test (snabbläget: de två första i varje tiotal)
for (let k = 0; k < MANY_SEEDS.length; k += 10) test(`Invarianter över slumpade dygn ${k + 1}–${k + MANY_N} av ${MANY_SEEDS.length} (alla strategier, med incidenter)`, () => {
  const strategies = ['smart', 'peak', 'eco', 'nearest', 'random', 'buttons', 'smart', 'buttons'];
  const fails = [];
  let trips = 0, incidents = 0, worstWait = 0, heaviest = 0;
  for (let i = k; i < k + MANY_N; i++) {
    const seed = MANY_SEEDS[i];
    const strategy = strategies[i % strategies.length];
    sim(seed, { strategy, autoInc: true, chief: i % 2 === 0 });
    const w = watcher();
    try { runDay(w); } catch (e) { fails.push(`frö ${seed} (${strategy}): kraschade – ${e.message}`); continue; }
    const tag = `frö ${seed} (${strategy})`;
    if (w.passes) fails.push(`${tag}: ${w.passes} förbiåkningar`);
    if (w.overweight) fails.push(`${tag}: körde överlastad ${w.overweight} gånger`);
    if (w.bypassBroken) fails.push(`${tag}: full last stannade för hämtning ${w.bypassBroken} gånger`);
    if (w.maxWait > 400) fails.push(`${tag}: någon väntade ${w.maxWait.toFixed(0)} s`);
    if (visitors() > 25) fails.push(`${tag}: ${visitors()} kvar i huset på morgonen`);
    if (w.outOfRange || w.wrongDoor) fails.push(`${tag}: hiss utanför zon ${w.outOfRange} / dörr där det saknas ${w.wrongDoor}`);
    if (w.badLeg) fails.push(`${tag}: ${w.badLeg} åkte fel hiss för sitt delmål`);
    if (w.badFreight) fails.push(`${tag}: ${w.badFreight} fel last i fel hiss`);
    if (w.vipMixed) fails.push(`${tag}: ${w.vipMixed} klev på VIP-hissen`);
    if (w.brokenUse) fails.push(`${tag}: trasig hiss/service användes ${w.brokenUse} steg`);
    if (w.snapUse) fails.push(`${tag}: hiss med linbrott rörde sig eller tog folk ${w.snapUse} steg`);
    if (w.holdBoard) fails.push(`${tag}: hiss på väg till service tog nya passagerare ${w.holdBoard} gånger`);
    if (S.elevators.some(e => e.mode === 'broken' && S.t - e.fault.t0 > 400)) fails.push(`${tag}: en hiss stod trasig i över 400 s`);
    if (w.selfDest) fails.push(`${tag}: någon väntade på hiss till sin egen våning (${w.selfDest} steg)`);
    fails.push(...newInvariantFails(w, tag));
    trips += S.stats.served; incidents += S.stats.incidents;
    worstWait = Math.max(worstWait, w.maxWait); heaviest = Math.max(heaviest, w.maxKg);
  }
  assert(fails.length === 0, `${fails.length} fel:\n  ${fails.slice(0, 10).join('\n  ')}`);
  return `${trips} resor och ${incidents} incidenter utan fel · längsta väntan ${worstWait.toFixed(0)} s · tyngsta avgång ${Math.round(heaviest)} kg`;
});

// ---------- Spelarens åtgärder i slumpad ordning ----------
// Spelaren kan göra saker som de automatiska incidenterna aldrig gör: byta brandläge mitt i en brand,
// starta brand på natten, stänga av hissar, nödsänka … Åtgärderna slumpas med en egen generator
// (simuleringens slump rörs inte), och samma invarianter kontrolleras varje steg.
function mulberry(seed) {
  let a = seed >>> 0;
  return () => { a = (a + 0x6D2B79F5) | 0; let t = Math.imul(a ^ (a >>> 15), a | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
}
// Allt går via act() som gränssnittet.
export const PLAYER_ACTIONS = {
  fire: () => act('trigger', 'fire'),
  fireMode: r => act('fireMode', ['recall', 'zone', 'none'][Math.floor(r() * 3)]),
  outage: () => act('trigger', 'power'),
  generator: () => act('generator'),
  autoRescue: () => act('autoRescue'),
  rescue: () => { const e = S.elevators.find(canRescue); if (e) act('rescue', e.id); },
  off: r => act('carOff', Math.floor(r() * S.elevators.length)),
  fault: () => act('trigger', 'fault'),
  bus: () => act('bus'),
  visitor: r => act('visitor', OFFICE_FLOORS[Math.floor(r() * OFFICE_FLOORS.length)], 200 + r() * 200),
  strategy: r => act('strategy', ['smart', 'peak', 'eco', 'nearest', 'random', 'buttons'][Math.floor(r() * 6)]),
  setting: r => (r() < 0.5 ? act('setting', 'mistakes', ['av', 'lite', 'mycket'][Math.floor(r() * 3)]) : act('setting', 'maint', r() < 0.5 ? 'natt' : 'fel')),
  storm: () => act('trigger', 'storm'),
  stormMode: r => act('stormMode', r() < 0.5 ? 'sway' : 'none'),
  heat: () => act('trigger', 'heat'),
  fan: r => act('fan', Math.floor(r() * S.elevators.length)),
  service: r => act('service', Math.floor(r() * S.elevators.length)),
  medical: () => act('trigger', 'medical'),
  cable: () => act('trigger', 'cable'),
  pano: () => act('trigger', 'pano'),
  panoRescue: r => act('panoRescue', r() < 0.5 ? 'rope' : 'ladder'),
  moveRoute: r => act('moveRoute', ['auto', 'varu', 'balk'][Math.floor(r() * 3)]),
  moveBlankets: r => act('moveBlankets', r() < 0.5),
  moveWind: r => act('moveWind', r() < 0.5 ? 'wait' : 'varu'),
  // framkalla händelser (även på en viss våning eller hiss), slumpen och driftchefen
  trigger: r => act('trigger', ['move', 'lightning', 'cold', 'heatwave', 'train', 'vip'][Math.floor(r() * 6)]),
  fireAt: r => act('trigger', 'fire', FIRE_FLOORS[Math.floor(r() * FIRE_FLOORS.length)]),
  carTrigger: r => act('trigger', ['fault', 'heat', 'cable'][Math.floor(r() * 3)], Math.floor(r() * S.elevators.length)),
  incLevel: r => act('incLevel', ['av', 'lugn', 'normal', 'kaos'][Math.floor(r() * 4)]),
  chief: r => act('chief', r() < 0.7),
  visning: r => act('visning', ['start', 'now', 'next', 'end'][Math.floor(r() * 4)]),
  heistTrig: () => act('trigger', 'heist'),
  chaos: () => act('chaos'),
  // vaktmästarens olyckor: gondolen, hunden, vattenläckan – och valen på korten
  accident: r => act('trigger', ['gondola', 'dog', 'leak', 'crash', 'tunnel', 'panic', 'party', 'rulltrappa'][Math.floor(r() * 8)]),
  gondola: r => act('gondola', ['crank', 'hatch', 'rope'][Math.floor(r() * 3)]),
  dog: r => act('dog', r() < 0.5 ? 'lock' : 'free'),
  leak: r => act('leak', r() < 0.5 ? 'stop' : 'run'),
  crash: r => act('crash', r() < 0.5 ? 'nod' : 'boot'),
  tunnel: r => act('tunnel', r() < 0.5 ? 'wait' : 'bus'),
  panic: r => act('panic', r() < 0.5 ? 'talk' : 'crank'),
  party: r => act('party', r() < 0.5 ? 'varu' : 'alla'),
  rulltrappa: r => act('rulltrappa', r() < 0.5 ? 'walk' : 'close'),
  heist: r => act('heist', ['cut', 'wait', 'garage', 'tak', 'stop', 'go', 'storm'][Math.floor(r() * 7)]),
  chiefBack: r => act('chiefBack', ['storm', 'fire', 'power', 'strategy', 'move', 'pano', `heat${Math.floor(r() * S.elevators.length)}`][Math.floor(r() * 7)]),
};
// 24 dygn i fyra tester om sex, så att de går parallellt
const FUZZ_SEEDS = Array.from({ length: 24 }, (_, i) => 5000 + i);
const FUZZ_N = QUICK ? 2 : 6;
for (let k = 0; k < FUZZ_SEEDS.length; k += 6) test(`Spelaråtgärder: invarianter över dygn ${k + 1}–${k + FUZZ_N} av ${FUZZ_SEEDS.length} med slumpade åtgärder (även på natten)`, () => {
  const strategies = ['smart', 'buttons', 'peak', 'eco', 'nearest', 'random'];
  const names = Object.keys(PLAYER_ACTIONS), fails = [];
  let actions = 0;
  for (let i = k; i < k + FUZZ_N; i++) {
    const seed = FUZZ_SEEDS[i];
    const strategy = strategies[i % strategies.length], tag = `frö ${seed} (${strategy})`;
    sim(seed, { strategy, autoInc: i % 2 === 0, maint: 'natt', chief: i % 3 !== 2 });
    const r = mulberry(seed * 7919), w = watcher();
    let next = 5 + r() * 20, guard = 0, did = [];
    try {
      while (!S.summaryShown) {
        if (S.t >= next) {
          // under en brand byts läget ofta (även mitt i en återkallning), annars en slumpad åtgärd
          const a = S.fire && r() < 0.6 ? 'fireMode' : names[Math.floor(r() * names.length)];
          PLAYER_ACTIONS[a](r); did.push(a); actions++;
          next = S.t + 2 + r() * (S.fire || S.outage ? 6 : 25);
        }
        const b = w.before(); step(DT); w.check(b);
        if (++guard > 200000) throw new Fail('dagen tog aldrig slut');
      }
    } catch (e) { fails.push(`${tag}: kraschade – ${e.message} (efter ${did.slice(-5).join(', ')})`); continue; }
    if (w.passes) fails.push(`${tag}: ${w.passes} förbiåkningar`);
    if (w.overweight) fails.push(`${tag}: körde överlastad ${w.overweight} gånger`);
    if (w.outOfRange || w.wrongDoor) fails.push(`${tag}: hiss utanför zon ${w.outOfRange} / dörr där det saknas ${w.wrongDoor}`);
    if (w.badLeg) fails.push(`${tag}: ${w.badLeg} åkte fel hiss för sitt delmål`);
    if (w.badFreight) fails.push(`${tag}: ${w.badFreight} fel last i fel hiss`);
    if (w.badPlatform) fails.push(`${tag}: fel på perrongen ${w.badPlatform} steg`);
    if (w.brokenUse) fails.push(`${tag}: trasig hiss/service användes ${w.brokenUse} steg`);
    if (w.snapUse) fails.push(`${tag}: hiss med linbrott rörde sig eller tog folk ${w.snapUse} steg`);
    if (w.selfDest) fails.push(`${tag}: någon väntade på hiss till sin egen våning (${w.selfDest} steg)`);
    // (en brand eller ett strömavbrott som fortfarande pågår när dygnet slutar låser hissarna med rätta)
    // (en service som teknikern utför eller är på väg till när dygnet tar slut är inte fast)
    /** @param {Elevator} e */
    const working = e => !!techOf(e);
    /** @param {Elevator} e */
    const stuckMode = e => (e.mode === 'service' && !working(e)) || (!S.fire && (e.mode === 'recall' || e.mode === 'locked')) || (!S.outage && (e.mode === 'rescue' || e.mode === 'dead'));
    if (S.elevators.some(stuckMode))
      fails.push(`${tag}: hiss kvar i läge ${S.elevators.filter(stuckMode).map(e => `${e.name}:${e.mode}`).join(' ')} när dygnet tog slut`);
    fails.push(...newInvariantFails(w, tag));
  }
  assert(fails.length === 0, `${fails.length} fel:\n  ${fails.slice(0, 12).join('\n  ')}`);
  return `${actions} spelaråtgärder över sex dygn utan fel`;
});

// ---------- Driftchefen: huset sköter sig självt ----------
/** kör tills villkoret är sant (eller max sekunder) */
function runWhile(cond, maxS, w) { const t0 = S.t; while (cond() && S.t - t0 < maxS && !S.summaryShown) { const b = w && w.before(); step(DT); if (w) w.check(b); } }
const chiefDecs = () => S.chief.log.filter(d => !d.info);
test('Driftchefen: svajläge när det blåser upp, normal drift när det mojnar – inga vajerlarm', () => {
  const out = [];
  for (const seed of [11, 12, 13]) {
    sim(seed, { chief: true }); runUntil(10);
    act('trigger', 'storm');
    assert(S.storm, 'ingen storm');
    const St = S.storm;
    runWhile(() => !!S.storm, 120);
    const ds = chiefDecs().filter(d => d.key === 'storm').map(d => d.text);
    assert(ds.includes('Svajläge'), `frö ${seed}: chefen valde aldrig svajläge (${ds.join(', ')})`);
    assert(St.faults === 0, `frö ${seed}: ${St.faults} vajerlarm trots chefen`);
    const sway = chiefDecs().find(d => d.text === 'Svajläge');
    assert(sway && sway.outcome && sway.outcome.includes('Stormen varade'), `frö ${seed}: beslutet fick ingen efterspelstext (${sway && sway.outcome})`);
    out.push(ds.join(' → '));
  }
  return out.join(' · ');
});
test('Driftchefen: spelaren tar över ett beslut, och lämnar tillbaka det', () => {
  sim(14, { chief: true }); runUntil(10);
  act('trigger', 'storm');
  runWhile(() => S.storm && S.storm.mode !== 'sway', 60);
  assert(S.storm && S.storm.mode === 'sway', 'chefen valde inte svajläge');
  act('stormMode', 'none');
  assert(S.chief.manual.storm && S.chief.dec.storm.by === 'player', 'spelarens val registrerades inte');
  runWhile(() => !!S.storm && windAt() > 0.5, 20);
  assert(!S.storm || S.storm.mode === 'none', 'chefen ändrade spelarens val');
  act('chiefBack', 'storm');
  assert(!S.chief.manual.storm, 'beslutet lämnades inte tillbaka');
  runWhile(() => !!S.storm && S.storm.mode === 'none' && windAt() > 0.5, 5);
  const back = !S.storm || windAt() <= 0.5 || S.storm.mode === 'sway';
  assert(back, 'chefen tog inte tillbaka beslutet');
  runWhile(() => !!S.storm, 120);
  assert(!S.chief.manual.storm && !S.chief.dec.storm, 'beslutet om stormen ligger kvar när stormen är över');
  return `${chiefDecs().length} beslut av chefen · ${S.chief.log.filter(d => d.by === 'player').length} av spelaren`;
});
test('Driftchefen: väljer spelaren själv Rusning är styrlogiken spelarens, inte chefens', () => {
  sim(5, { chief: true });
  // chefen har bytt till Rusning i morgonrusningen (strategyTick)
  S.chief.stratBy = 'chief'; S.strategy = 'peak';
  act('strategy', 'eco'); act('strategy', 'peak');
  assert(S.strategy === 'peak' && S.chief.manual.strategy, 'spelarens val gällde inte');
  assert(S.chief.stratBy === null, `Rusning räknas fortfarande som chefens (${S.chief.stratBy}) – start.js sparar den inte`);
  return 'stratBy nollställs av spelarens val';
});
test('Driftchefen: strömavbrott – reservkraften och auto-räddningen startar av sig själva', () => {
  sim(15, { chief: true }); runUntil(10.2);
  startOutage();
  const O = S.outage, trapped = S.elevators.reduce((a, e) => a + e.passengers.length, 0);
  runWhile(() => !!S.outage && !(S.outage.gen && S.outage.auto), 20);
  assert(trapped === 0 || (O.gen && O.auto), `reservkraften (${O.gen}) eller auto-räddningen (${O.auto}) startade inte (${trapped} instängda)`);
  const w = watcher();
  runWhile(() => !!S.outage, 80, w);
  assert(O.rescued > 0 || trapped === 0, 'ingen hiss nödsänktes');
  return `${trapped} instängda · ${O.rescued} hissar nödsänkta · längst instängd ${Math.round(w.maxTrap)} s`;
});
test('Driftchefen: brand högt upp → brandzon, brand lågt → alla hissar återkallas', () => {
  sim(16, { chief: true }); runUntil(10.5);
  const hi = Math.max(...FIRE_FLOORS.filter(f => f - 2 - LOBBY >= 3));
  startFire(hi);
  runWhile(() => !S.chief.dec.fire, 10);
  assert(S.fire.mode === 'zone', `brand på ${fl(hi)}: läget blev ${S.fire.mode}`);
  endFire(); step(DT);
  const lo = FIRE_FLOORS[0];
  startFire(lo);
  runWhile(() => !S.chief.dec.fire, 10);
  assert(S.fire.mode === 'recall', `brand på ${fl(lo)}: läget blev ${S.fire.mode}`);
  return `${fl(hi)}: zon · ${fl(lo)}: återkallning`;
});
test('Driftchefen: extrafläkten startar när en motor blir överhettad; med chefen på rast händer inget', () => {
  sim(17, { chief: true }); runUntil(9);
  const e = S.elevators.find(x => x.mode === 'normal' && !x.facade);
  act('trigger', 'heat', e.id);
  runWhile(() => !e.hot, 5); step(DT); step(DT);
  assert(e.fan, 'fläkten startade inte');
  sim(17, { chief: false }); runUntil(9);
  const e2 = S.elevators[e.id];
  act('trigger', 'heat', e2.id); act('trigger', 'storm'); startOutage();
  for (let i = 0; i < 20 / DT; i++) step(DT);
  assert(!e2.fan && S.storm.mode === 'none' && S.outage.genAt === null, 'något startade av sig självt med chefen på rast');
  assert(S.chief.log.length === 0, `chefen fattade ${S.chief.log.length} beslut på rasten`);
  return `${e.name}: fläkten på direkt · på rast: inget`;
});
test('Slumpen: Av ger inga incidenter, Kaos fler än Normalt; byte mitt på dagen slumpar om resten', () => {
  const plan = lv => { let n = 0; for (let s = 0; s < 20; s++) { sim(300 + s, { incLevel: lv }); n += S.incPlan.length; } return n / 20; };
  const av = plan('av'), lugn = plan('lugn'), normal = plan('normal'), kaos = plan('kaos');
  assert(av === 0 && lugn < normal && normal < kaos, `incidenter per dygn: av ${av}, lugnt ${lugn}, normalt ${normal}, kaos ${kaos}`);
  sim(320, { incLevel: 'av' });
  runDay();
  assert(S.stats.incidents === 0, `${S.stats.incidents} incidenter med slumpen av`);
  sim(321, { incLevel: 'normal' }); runUntil(13);
  act('incLevel', 'kaos');
  assert(S.incLevel === 'kaos' && S.incPlan.every(x => x.at >= 13), `tidtabellen efter bytet: ${S.incPlan.map(x => x.at.toFixed(1)).join(', ')}`);
  return `per dygn: av ${av} · lugnt ${lugn} · normalt ${normal.toFixed(1)} · kaos ${kaos.toFixed(1)} (${INC_LEVELS.length} lägen)`;
});
test('Framkalla: flyttdag, blixt, tågstörning, VIP, väder och incidenter på en viss våning eller hiss', () => {
  const got = [];
  sim(18); runUntil(10.2);
  // brand på en vald våning
  const f = FIRE_FLOORS[2]; act('trigger', 'fire', f);
  assert(S.fire && S.fire.floor === f, 'branden startade inte på vald våning'); endFire(); step(DT); got.push(`brand ${fl(f)}`);
  // hissfel / het motor / linbrott på en vald hiss
  const e = S.elevators.find(x => x.mode === 'normal' && !x.facade && !x.freight);
  act('trigger', 'heat', e.id); assert(e.heat >= 1, 'motorn blev inte het');
  const c = S.elevators.find(x => x !== e && x.mode === 'normal' && !x.facade && !x.hot);
  act('trigger', 'cable', c.id); assert(c.snapNext, 'linorna knarrar inte i vald hiss');
  const d = S.elevators.find(x => x !== e && x !== c && x.mode === 'normal' && !x.facade);
  act('trigger', 'fault', d.id); assert(d.breakNext || d.trapNext || d.mode === 'broken', 'vald hiss fick inget fel');
  got.push(`fel i ${d.name}, het ${e.name}, linor ${c.name}`);
  // väder
  act('trigger', 'cold'); assert(S.weather.temp < -10 && S.weather.cold > 0, 'ingen kyla');
  act('trigger', 'heatwave'); assert(S.weather.temp > 28, 'ingen värmebölja'); got.push('väder');
  // tågstörning
  if (STATION >= 0) { const before = S.trainNext; runWhile(() => !!S.train, 30); act('trigger', 'train'); assert(S.trainNext > Math.max(before, S.t) + 20, 'tåget blev inte försenat'); got.push('tåg'); }
  // VIP
  runWhile(() => !!S.heli || S.people.some(p => p.vip), 120);
  if (floorWith('roof') >= 0 || S.vipVisits.length) { act('trigger', 'vip'); assert(S.heli, 'ingen helikopter'); got.push('VIP'); }
  // flyttdag
  // (står leveransbilen vid lastkajen väntar flyttbilen på gatan – lastkajen har plats för en bil)
  if (!S.move || S.move.state === 'planned') {
    act('trigger', 'move'); runWhile(() => !S.move || (S.move.state === 'planned' && !S.move.dockWait), 30);
    assert(S.move && (S.move.state !== 'planned' || S.move.dockWait > 0), 'flytten kom inte igång'); got.push('flytt');
  }
  // blixten: strömmen går strax
  act('trigger', 'lightning');
  runWhile(() => S.power, 10);
  assert(!S.power && S.outage && S.outage.cause === 'blixt', 'blixten slog inte ut strömmen');
  got.push('blixt');
  return got.join(' · ');
});
test(`Dockhuset: utan spelaren tar sig huset igenom kaosdygn – incidenterna tar slut av sig själva`, () => {
  const fails = [], seeds = some(Array.from({ length: 8 }, (_, i) => 2200 + i), 3);
  let decs = 0, inc = 0, trap = 0, storm = 0, fire = 0, out = 0;
  for (const seed of seeds) {
    sim(seed, { incLevel: 'kaos', chief: true });
    const w = watcher();
    try { runDay(w); } catch (e) { fails.push(`frö ${seed}: kraschade – ${e.message}`); continue; }
    decs += chiefDecs().length; inc += S.stats.incidents;
    trap = Math.max(trap, w.maxTrap); storm = Math.max(storm, w.maxStorm); fire = Math.max(fire, w.maxFire); out = Math.max(out, w.maxOutage);
    if (w.maxStorm > 80) fails.push(`frö ${seed}: stormen pågick ${Math.round(w.maxStorm)} s`);
    if (w.maxFire > 130) fails.push(`frö ${seed}: branden pågick ${Math.round(w.maxFire)} s`);
    if (w.maxOutage > 60) fails.push(`frö ${seed}: strömavbrottet pågick ${Math.round(w.maxOutage)} s`);
    if (w.maxTrap > DOCK_TRAP_S) fails.push(`frö ${seed}: någon satt instängd ${Math.round(w.maxTrap)} s`);
    const stuck = S.elevators.filter(e => (!S.fire && (e.mode === 'recall' || e.mode === 'locked')) || (!S.outage && (e.mode === 'rescue' || e.mode === 'dead')));
    if (stuck.length) fails.push(`frö ${seed}: hiss kvar i ${stuck.map(e => `${e.name}:${e.mode}`).join(' ')}`);
    fails.push(...newInvariantFails(w, `frö ${seed}`));
  }
  assert(fails.length === 0, `${fails.length} fel:\n  ${fails.slice(0, 10).join('\n  ')}`);
  assert(decs > seeds.length, `bara ${decs} beslut av chefen på ${seeds.length} dygn`);
  return `${inc} incidenter · ${decs} beslut av chefen · längst: instängd ${Math.round(trap)} s, storm ${Math.round(storm)} s, brand ${Math.round(fire)} s, avbrott ${Math.round(out)} s`;
});
test('Murphys lag: kaosknappen startar en kedja av allt som kan gå fel, en gång per dygn – och huset tar sig igenom den själv', () => {
  const fails = [], seeds = some([2301, 2302, 2303], 1);
  let did = 0, missed = 0, trap = 0;
  seeds.forEach((seed, i) => {
    sim(seed, { chief: true });
    const w = watcher();
    try {
      while (hour() < 9 + i * 2) { const b = w.before(); step(DT); w.check(b); }
      if (!act('chaos')) fails.push(`frö ${seed}: knappen gick inte att trycka`);
      if (act('chaos') || chaosReady()) fails.push(`frö ${seed}: knappen gick att trycka två gånger samma dygn`);
      runDay(w);
    } catch (e) { fails.push(`frö ${seed}: kraschade – ${e.message}`); return; }
    const ev = S.stats.events.find(x => x.type === 'chaos');
    if (S.chaos || !ev) { fails.push(`frö ${seed}: kedjan tog aldrig slut (steg ${S.chaos ? S.chaos.i : '?'})`); return; }
    const n = +(ev.text.match(/^(\d+)/) || [0, 0])[1];
    did += n; missed += Object.keys(chaosNames()).length - n;
    if (n < 8) fails.push(`frö ${seed}: bara ${n} saker gick fel – ${ev.text}`);
    trap = Math.max(trap, w.maxTrap);
    if (w.maxTrap > DOCK_TRAP_S) fails.push(`frö ${seed}: någon satt instängd ${Math.round(w.maxTrap)} s`);
    const stuck = S.elevators.filter(e => (!S.fire && (e.mode === 'recall' || e.mode === 'locked')) || (!S.outage && (e.mode === 'rescue' || e.mode === 'dead')));
    if (stuck.length) fails.push(`frö ${seed}: hiss kvar i ${stuck.map(e => `${e.name}:${e.mode}`).join(' ')}`);
    fails.push(...newInvariantFails(w, `frö ${seed}`));
  });
  assert(fails.length === 0, `${fails.length} fel:\n  ${fails.slice(0, 10).join('\n  ')}`);
  // rundvisningen är ingen incident: den kommer bara när spelaren ber om den
  assert(!('visning' in chaosNames()), 'kaoskedjan startar en rundvisning');
  // nästa dygn (mjukt dygnsskifte): locket är plomberat igen, och knappen går att trycka
  sim(2304, { chief: true, roll: 'mjuk' });
  while (hour() < 10) step(DT);
  assert(act('chaos'), 'knappen gick inte att trycka');
  let g = 0;
  while (S.day < 2 && ++g < 400000) step(DT);
  assert(S.day === 2, 'dygnet rullade aldrig över');
  while (S.chaos && ++g < 500000) step(DT);
  assert(!S.chaos && chaosReady(), 'knappen gick inte att trycka dag 2');
  assert(act('chaos') && !act('chaos'), 'dag 2: knappen gick inte att trycka precis en gång');
  return `${did} saker gick fel på ${seeds.length} dygn, ${missed} hann inte hända · längst instängd ${Math.round(trap)} s`;
});
test('Vaktmästaren Bosse: posten vid pannrummet på P1, småjobb på våningarna, hem kl 16 – och kvällsvaktmästaren tittar till pannan', () => {
  sim(7, { chief: true });
  runUntil(7.6);
  const b = crewPerson('bosse');
  assert(b && atPost(b) && b.floor === DOCK && b.spot.x === BOILER_STAND, `Bosse står inte vid pannrummet (${b && `${b.state} på ${fl(b.floor)}`})`);
  const jobs = new Set();
  let evening = false;
  while (hour() < 22) {
    step(DT);
    const q = crewPerson('bosse');
    if (q && q.onBreak && q.breakWhere === 'job' && q.state === 'office') jobs.add(q.floor);
    if (hour() > 16.8) assert(!q, 'Bosse gick aldrig hem');
    if (S.people.some(p => p.role === 'vaktmästare' && !p.crewId && p.floor === DOCK && p.state === 'office')) evening = true;
  }
  assert(jobs.size >= 2, `Bosse gjorde bara småjobb på ${jobs.size} våningar`);
  assert(evening, 'kvällsvaktmästaren tittade aldrig till pannan');
  return `småjobb på ${[...jobs].map(fl).join(', ')} · hem före 16:48 · kvällsvaktmästaren vid pannan`;
});
test('Fönsterputsaren fastnar: vaktmästaren vevar upp gondolen, öppnar lastluckan eller räddningstjänsten firar ner honom', () => {
  const out = [];
  for (const [how, seed, at] of [['crank', 11, 13.4], ['hatch', 11, 9], ['rope', 11, 11]]) {
    sim(seed, { chief: false });
    runUntil(at);
    let g = 0;
    while (!S.gondola && ++g < 3000 / DT) { act('trigger', 'gondola'); if (!S.gondola) step(DT); }
    assert(S.gondola, `${how}: gondolen fastnade aldrig`);
    const y0 = S.cleaner.y, G = S.gondola;
    if (how === 'hatch' && G.hatchF < 0) { out.push('hatch: ingen lucka i närheten'); continue; }
    assert(act('gondola', how), `${how}: valet gick inte`);
    const w = watcher();
    g = 0;
    let still = true;
    while (S.gondola && S.gondola.ph === 'stuck' && ++g < 300 / DT) {
      const b = w.before(); step(DT); w.check(b);
      if (how !== 'crank' && S.gondola && S.gondola.ph === 'stuck' && Math.abs(S.cleaner.y - y0) > 1e-6) still = false;
      assert(S.hoist.phase === 'idle', `${how}: hissbalken körde medan gondolen satt fast`);
    }
    assert(S.gondola === null || S.gondola.ph === 'done', `${how}: Hasse kom aldrig ner`);
    assert(still, `${how}: gondolen rörde sig fast den satt fast`);
    const h = crewPerson('hasse');
    assert(h && h.offDuty, `${how}: Hasse gick inte av passet`);
    run(60, w);
    assert(h.floor === idx('P2') || h.goal === idx('P2') || h.dead, `${how}: Hasse gick inte till personalrummet (${h.state} på ${fl(h.floor)})`);
    assert(!S.people.some(p => p.duty && p.duty.kind === 'gondola'), `${how}: vaktmästaren har kvar uppdraget`);
    const ev = S.stats.events.find(e => e.type === 'gondola');
    assert(ev, `${how}: ingen sammanfattning`);
    const f = newInvariantFails(w, how);
    assert(!f.length, f.join('; '));
    out.push(`${how} ${Math.round(g * DT)} s`);
  }
  return out.join(' · ');
});
test('Hunden rymmer: pudeln springer och åker hiss, ägaren och vaktmästaren jagar den – den blir fångad', () => {
  const out = [];
  for (const [seed, at, lock] of [[3, 10, false], [4, 11.5, false], [6, 14, true], [8, 9.5, false]]) {
    sim(seed, { chief: !lock });
    runUntil(at);
    act('trigger', 'dog');
    assert(S.dog, `frö ${seed}: ingen hund`);
    const D = S.dog, w = watcher();
    let g = 0, locked = false;
    while (S.dog && S.dog.ph === 'loose' && ++g < 500 / DT) {
      const b = w.before(); step(DT); w.check(b);
      const dog = S.people.find(p => p.dog);
      if (lock && !locked && dog && dog.state === 'office' && g * DT > 15) locked = act('dog', 'lock');
    }
    assert(!S.dog || S.dog.ph === 'done', `frö ${seed}: hunden blev aldrig fångad (${Math.round(g * DT)} s)`);
    assert(!S.people.some(p => p.dog && !p.dead), `frö ${seed}: hunden är kvar i huset`);
    run(30, w);
    assert(!S.people.some(p => p.chase), `frö ${seed}: någon jagar fortfarande`);
    assert(!S.people.some(p => p.duty && p.duty.kind === 'dog'), `frö ${seed}: vaktmästaren har kvar uppdraget`);
    assert(dogLockFloor() < 0, `frö ${seed}: hissarna är fortfarande spärrade`);
    const f = newInvariantFails(w, `frö ${seed}`);
    assert(!f.length, f.join('; '));
    out.push(`${D.name} ${Math.round(D.t1 - D.t0)} s, ${D.floors.length} vån${lock ? ' (spärrad)' : ''}`);
  }
  return out.join(' · ');
});
test('Hunden i hisskön: står pudeln och väntar på en hiss som inte kommer fångas den där', () => {
  const out = [];
  for (const [seed, at, chief] of [[3, 10, false], [8, 9.5, true]]) {
    sim(seed, { chief });
    runUntil(at);
    act('trigger', 'dog');
    assert(S.dog, `frö ${seed}: ingen hund`);
    const D = S.dog, dog = S.people.find(p => p.dog);
    let g = 0;
    while (dog.state !== 'wait' && D.ph === 'loose' && ++g < 120 / DT) step(DT);
    assert(dog.state === 'wait', `frö ${seed}: hunden ställde sig aldrig i hisskön`);
    // (ingen hiss tar nya: hunden blir stående i kön)
    for (const e of S.elevators) if (!e.off) act('carOff', e.id);
    const f0 = dog.floor;
    g = 0;
    while (D.ph === 'loose' && ++g < 300 / DT) step(DT);
    assert(D.ph === 'done', `frö ${seed}: hunden i kön på ${fl(f0)} blev aldrig fångad (${Math.round(g * DT)} s)`);
    assert(D.f === f0, `frö ${seed}: hunden kom iväg från ${fl(f0)} fast inga hissar gick`);
    out.push(`${D.name} fångad i kön på ${fl(f0)} efter ${Math.round(g * DT)} s`);
  }
  return out.join(' · ');
});
test('Hunden och branden: pudeln utryms med de andra men springer vidare när det är släckt – den går inte ut', () => {
  const out = [];
  for (const [seed, at] of [[3, 10], [8, 9.5]]) {
    sim(seed);
    runUntil(at);
    act('trigger', 'dog');
    assert(S.dog, `frö ${seed}: ingen hund`);
    const D = S.dog, dog = S.people.find(p => p.dog);
    startFire(idx('2'), false); // (allt från 1 och uppåt utryms)
    let g = 0;
    while (!dog.leaving && D.ph === 'loose' && ++g < 60 / DT) step(DT);
    assert(dog.leaving, `frö ${seed}: hunden utrymdes aldrig`);
    for (let i = 0; i < 5 / DT; i++) step(DT);
    if (D.ph !== 'loose') { out.push(`frö ${seed}: fångad under branden`); continue; }
    endFire();
    assert(!dog.leaving, `frö ${seed}: hunden är fortfarande på väg ut efter branden (${dog.why})`);
    g = 0;
    while (D.ph === 'loose' && ++g < 400 / DT) step(DT);
    assert(!S.dog || S.dog.ph !== 'loose', `frö ${seed}: hunden blev aldrig fångad efter branden`);
    out.push(`${D.name} ${D.by ? 'fångad' : 'ute'} efter branden`);
  }
  return out.join(' · ');
});
test('Vattenläckan: vattnet rinner nedåt tills vaktmästaren stänger huvudkranen – de blöta hissarna står still eller kör vidare', () => {
  const out = [];
  for (const [seed, at, mode] of [[3, 9, 'stop'], [4, 11, 'run'], [5, 26, 'stop'], [6, 14, null]]) {
    sim(seed, { chief: mode === null });
    runUntil(at);
    act('trigger', 'leak');
    assert(S.leak, `frö ${seed}: ingen läcka`);
    const L = S.leak, w = watcher();
    { const b = w.before(); step(DT); w.check(b); } // (vakten ser först vilka som redan är på väg in)
    if (mode) assert(act('leak', mode), `frö ${seed}: valet ${mode} gick inte`);
    const jan = S.people.find(p => p.id === L.jan);
    let g = 0, wetAtShut = -1, grew = false, lockedOk = true;
    while (S.leak && ++g < 400 / DT) {
      const b = w.before(); step(DT); w.check(b);
      if (!S.leak) break;
      if (S.leak.shut && wetAtShut < 0) wetAtShut = S.leak.wet.length;
      if (wetAtShut >= 0 && S.leak.wet.length !== wetAtShut) grew = true;
      if (mode === 'stop' && !S.leak.shut) for (const id of S.leak.cars) if (!S.elevators[id].wetLock && S.elevators[id].mode === 'normal') lockedOk = false;
    }
    assert(!S.leak, `frö ${seed}: läckan tog aldrig slut`);
    assert(wetAtShut > 0 && !grew, `frö ${seed}: vattnet ${wetAtShut < 0 ? 'stängdes aldrig av' : 'fortsatte rinna efter att kranen stängts'}`);
    assert(lockedOk, `frö ${seed}: en hiss i ett blött schakt körde fast den skulle stå still`);
    assert(!S.elevators.some(e => e.wetLock), `frö ${seed}: en hiss står kvar ur drift`);
    const f = newInvariantFails(w, `frö ${seed}`);
    assert(!f.length, f.join('; '));
    out.push(`${fl(L.src)}→${wetAtShut} vån (${jan.crewId ? jan.name : jan.jour ? 'jouren' : 'kvällsvaktmästaren'}${mode ? `, ${mode}` : ''})`);
  }
  return out.join(' · ');
});
test('Vattenläckan: kortslutningsrisken räknar de blöta våningarna i hissens eget schakt', () => {
  sim(3);
  runUntil(10);
  const top = Math.max(...HOME_FLOORS);
  act('trigger', 'leak', top);
  assert(S.leak && S.leak.src === top, 'ingen läcka');
  // vattnet rinner ända ner till entrén (vaktmästaren hinner inte – kranen hålls öppen)
  const L = S.leak;
  L.wet = [];
  for (let f = top; f >= LOBBY; f--) L.wet.push(f);
  const out = [];
  for (const e of S.elevators) {
    const own = L.wet.filter(f => f >= e.minF && f <= e.maxF).length;
    assert(wetIn(e) === (e.facade ? 0 : own), `${e.name}: ${wetIn(e)} blöta våningar i schaktet, väntade ${e.facade ? 0 : own}`);
    out.push(`${e.name} ${wetIn(e)}`);
  }
  const lo = S.elevators.filter(e => !e.facade && e.maxF < top && wetIn(e) > 0), hi = S.elevators.filter(e => !e.facade && e.maxF >= top);
  assert(lo.length && hi.length && lo.every(a => hi.every(b => wetIn(a) < wetIn(b))), 'en låg hiss är lika utsatt som en hög');
  return `${L.wet.length} blöta våningar · ${out.join(', ')}`;
});
test('Driftcheferna är personer: vid bordet, fikar när det är lugnt, skyndar tillbaka vid larm och byter skift kl 22', () => {
  sim(31, { chief: true });
  const gb = chiefPerson(0);
  /** @param {Person} p */
  const atDesk = p => !!p && p.state === 'office' && p.floor === CONTROL && p.spot && p.spot.post === 'chief';
  /** @param {Person} p */
  const inBreak = p => !!p && p.state === 'office' && p.floor === BREAK && p.spot && p.spot.brk;
  assert(atDesk(gb), `${CHIEFS[0].name} sitter inte vid kontrollbordet när dygnet börjar`);
  // en fikarast när det är lugnt (på dagen)
  let fika = false, back = false;
  while (hour() < 16 && !(fika && back)) { step(DT); if (inBreak(gb)) fika = true; else if (fika && atDesk(gb)) back = true; }
  assert(fika && back, `${gb.name}: fika ${fika} · tillbaka vid bordet ${back}`);
  // larm mitt i rasten: chefen reser sig och går tillbaka
  while (hour() < 21 && !inBreak(gb)) step(DT);
  if (!inBreak(gb)) { gb.breaks.forEach(b => { b.done = false; b.at = hour(); }); while (hour() < 21.4 && !inBreak(gb)) step(DT); }
  assert(inBreak(gb), `${gb.name} tog ingen rast`);
  act('trigger', 'heat', 0);
  let g = 0;
  while (!atDesk(gb) && ++g < 90 / DT) step(DT);
  assert(atDesk(gb), `${gb.name} kom inte tillbaka till bordet efter larmet (${gb.state} på ${fl(gb.floor)})`);
  // spelaren skickar chefen på rast: hen går till personalrummet, och tillbaka när chefen slås på igen
  setChief(false); g = 0;
  while (!inBreak(gb) && ++g < 90 / DT) step(DT);
  assert(inBreak(gb), `${gb.name} gick inte på rast när spelaren tog över`);
  setChief(true);
  // skiftbytet: Rune kommer, väntar tills Gun-Britt har gått och tar över bordet – aldrig två vid bordet
  let both = 0;
  while (hour() < 23.5) {
    step(DT);
    if (S.people.filter(p => atDesk(p)).length > 1) both++;
  }
  const ru = chiefPerson(1);
  assert(both === 0, 'två chefer vid bordet samtidigt');
  assert(!chiefPerson(0), `${CHIEFS[0].name} är kvar i huset efter skiftbytet`);
  assert(atDesk(ru), `${CHIEFS[1].name} sitter inte vid bordet efter skiftbytet (${ru ? `${ru.state} på ${fl(ru.floor)}` : 'inte i huset'})`);
  return `${gb.name} fikade och kom tillbaka · skyndade tillbaka vid larm · ${ru.name} tog över bordet`;
});
test('Personalen: alla kommer till sin post, tar raster, går hem efter passet och delar aldrig plats', () => {
  sim(31, { chief: true });
  const posted = {}, breaks = {}, home = {}, seen = new Set();
  let shared = 0, uncovered = 0;
  const ids = CREW.filter(c => c.arrive !== 'event').map(c => c.id);
  while (!S.summaryShown) {
    step(DT);
    const here = S.people.filter(p => p.crewId && !p.dead);
    for (const p of here) {
      seen.add(p.crewId);
      if (atPost(p)) posted[p.crewId] = true;
      if (p.onBreak && p.state === 'office') breaks[p.crewId] = true;
    }
    for (const id of seen) if (!crewPerson(id)) home[id] = true;
    // aldrig två på samma plats
    const spots = here.filter(p => p.state === 'office' && p.spot && !p.spot.temp && p.spot.k !== 'door').map(p => p.spot);
    if (new Set(spots).size !== spots.length) shared++;
    // kontrollrummet: chefen och bildproducenten är aldrig borta samtidigt på rast (utom när spelaren tog över)
    const away = post => here.some(p => CREW_BY[p.crewId].post === post && p.onBreak);
    if (away('chief') && away('producer')) uncovered++;
  }
  for (const id of ids) {
    const c = CREW_BY[id];
    assert(posted[id], `${c.name} kom aldrig till sin post (${c.post})`);
    assert(c.breaks.length === 0 || breaks[id], `${c.name} tog ingen rast`);
    if (c.until !== null) assert(home[id], `${c.name} gick aldrig hem efter passet`);
  }
  assert(shared === 0, `två ur personalen på samma plats i ${shared} steg`);
  assert(uncovered === 0, `chefen och bildproducenten på rast samtidigt i ${uncovered} steg`);
  return `${ids.length} i personalen · alla på post, rast och hem i tid`;
});
test('Fönsterputsaren: gondolen putsar bara med Hasse ombord, och hissas upp innan han går på rast', () => {
  sim(31, { chief: true });
  let scrubAlone = 0, scrubbed = 0, offMid = 0;
  const C = () => S.cleaner;
  while (hour() < 17.8) {
    step(DT);
    const h = crewPerson('hasse'), aboard = !!h && atPost(h);
    if (C().scrub) { scrubbed++; if (!aboard) scrubAlone++; }
    // den som lämnar gondolen gör det bara när den är uppe vid taket
    if (h && h.floor === postFloor('gondola') && h.state !== 'office' && !C().parked) offMid++;
  }
  assert(scrubbed > 0, 'gondolen putsade aldrig');
  assert(scrubAlone === 0, `gondolen putsade utan putsaren i ${scrubAlone} steg`);
  assert(offMid === 0, `putsaren klev av gondolen mitt på fasaden (${offMid} steg)`);
  return `putsade ${Math.round(scrubbed * DT)} s · alltid med Hasse ombord`;
});
test('Arbetsledaren från hissjouren kommer vid ett linbrott och åker när hissen går igen', () => {
  sim(43); runUntil(9);
  const still = () => S.elevators.find(x => x.mode === 'normal' && !x.facade && x.state !== 'moving' && x.pos > x.minF + 1);
  for (let i = 0; !still() && i < 60 / DT; i++) step(DT);
  const e = still();
  assert(e, 'ingen hiss att ha linbrott i');
  snapCable(e);
  let g = 0, stig = null;
  while (!stig && ++g < 120 / DT) { step(DT); stig = S.people.find(p => p.role === 'arbetsledare') || null; }
  assert(stig, 'ingen arbetsledare kom');
  assert(stig.why.includes(` ${e.name}`), `hissens namn står inte som det heter i arbetsledarens skäl (${stig.why})`);
  g = 0;
  while (!(stig.state === 'office' && stig.floor === jobFloor(e)) && !stig.dead && ++g < 200 / DT) step(DT);
  assert(stig.state === 'office', `${stig.name} kom aldrig fram till hissen`);
  // linbytet tar timmar: gör det klart direkt
  g = 0;
  while (e.mode === 'snapped' && ++g < 300 / DT) step(DT);
  if (e.mode === 'broken' && e.fault) e.fault.need = 0;
  g = 0;
  while (!stig.dead && ++g < 300 / DT) step(DT);
  assert(stig.dead, `${stig.name} åkte aldrig tillbaka till jouren (${e.name}: ${e.mode})`);
  return `${stig.name} tittade på ${e.name} och åkte när den gick igen`;
});
/** kör tills panoramahissen sitter fast på fasaden (framkallat), eller kasta */
function panoStuck(w) {
  act('trigger', 'pano');
  let g = 0;
  while (!S.pano && ++g < 900 / DT) { const b = w && w.before(); step(DT); if (w) w.check(b); }
  if (!S.pano) throw new Fail('panoramahissen fastnade aldrig');
  return S.elevators[PANO.id];
}
test('Panoramahissen fast på fasaden: räddningstjänsten firar ner alla med rep, sedan lagas hydrauliken', () => {
  sim(43, { chief: true }); runUntil(9.5);
  const w = watcher(), e = panoStuck(w), who = [...e.passengers], P = S.pano;
  assert(who.length > 0 && e.mode === 'broken' && e.fault.pano, 'korgen fastnade inte med folk i');
  const at = Math.round(e.pos * 1000);
  let g = 0, moved = 0, worked = 0;
  // (var var och en landade – efteråt kan de ha hunnit åka vidare med en annan hiss)
  const landed = new Map(), roping = new Set();
  while (S.pano && S.pano.ph !== 'done' && ++g < 400 / DT) {
    const b = w.before(); step(DT); w.check(b);
    for (const p of who) { if (p.state === 'rope') roping.add(p); else if (roping.has(p) && !landed.has(p)) landed.set(p, p.floor); }
    if (Math.round(e.pos * 1000) !== at) moved++;
    if (techOf(e) && techOf(e).workT > 0 && e.passengers.length) worked++;
  }
  assert(P.ph === 'done', `räddningen blev aldrig klar (${P.ph}, ${e.passengers.length} kvar)`);
  assert(P.setup === 'rope', `chefen valde ${P.setup} fast det var lugnt`);
  assert(moved === 0, 'korgen rörde sig medan den satt fast');
  assert(worked === 0, 'teknikern lagade hydrauliken med folk kvar i korgen');
  // (den som är nere kan redan ha klivit på en annan hiss)
  assert(who.every(p => p.state !== 'rope' && p.car !== e && !e.passengers.includes(p)), 'någon är kvar i korgen eller i repet');
  assert(who.every(p => landed.get(p) === P.toF), `någon landade fel (${who.map(p => fl(landed.get(p) ?? -1)).join(', ')} – skulle till ${fl(P.toF)})`);
  assert(S.chief.log.some(d => d.key === 'pano' && d.by === 'chief'), 'chefen beslutade aldrig');
  g = 0;
  while (e.mode !== 'normal' && ++g < 300 / DT) step(DT);
  assert(e.mode === 'normal', `${e.name} lagades aldrig (${e.mode})`);
  g = 0;
  while (S.pano && ++g < 200 / DT) step(DT);
  assert(!S.pano && !S.people.some(p => p.rescue), 'räddningstjänsten åkte aldrig');
  assert(w.passes === 0 && w.brokenUse === 0, `regelbrott (förbi ${w.passes}, trasig ${w.brokenUse})`);
  return `${who.length} firade ner till ${fl(P.toF)} på ${Math.round(P.t1 - P.t0)} s · ${e.name} lagad`;
});
test('Panoramahissen fast på fasaden: stegbilen (spelarens val) – och utan chef väljer räddningsledaren själv', () => {
  // spelaren väljer stegbilen (när den når) – annars går valet inte igenom
  let ok = null;
  for (const seed of [43, 44, 45, 46]) {
    sim(seed); runUntil(9.5);
    const e = panoStuck(null);
    const reach = ladderReach(e);
    act('panoRescue', 'ladder');
    assert(reach ? S.pano.how === 'ladder' : S.pano.how !== 'ladder', `stegbilen valdes fast den ${reach ? '' : 'inte '}når`);
    if (!reach) continue;
    const P = S.pano;
    let g = 0;
    while (P.ph !== 'done' && ++g < 300 / DT) step(DT);
    assert(P.ph === 'done' && P.setup === 'ladder', `stegbilen fick inte ut dem (${P.ph}/${P.setup})`);
    ok = `${P.n} nerför stegen på ${Math.round(P.t1 - P.t0)} s`;
    break;
  }
  assert(ok, 'panoramahissen fastnade aldrig inom stegens räckvidd');
  // utan chef och utan spelare: räddningsledaren väljer när räddarna har varit på plats en stund
  sim(43); runUntil(9.5);
  panoStuck(null);
  let g = 0;
  while (!S.pano.how && ++g < (PANO_CREW_S + PANO_DEFAULT_S + 5) / DT) step(DT);
  assert(S.pano.how && S.pano.by === 'crew', `ingen valde metod (${S.pano.how}, ${S.pano.by})`);
  return `${ok} · räddningsledaren valde ${S.pano.how} själv`;
});
/** längsta tid någon får sitta instängd när driftchefen sköter huset (linbrott: utrymning genom takluckan) */
const DOCK_TRAP_S = 150;
test('Kontrollrummet finns i huset (en våning med taggen control)', () => {
  assert(CONTROL >= 0 && CONTROL < S.elevators.length + 30, `CONTROL = ${CONTROL}`);
  return `driftcentralen på ${fl(CONTROL)}`;
});

// ---------- Determinism med spelaråtgärder ----------
/** allt som beskriver hur dygnet blev */
function dayPrint() {
  const st = S.stats;
  return JSON.stringify([st, S.nextId, S.people.length, S.elevators.map(e => [e.pos, e.trips, e.distance, e.wear, e.mode, e.kwh])]);
}
// två egna strömmar för testet nedan (en ström per namn och process)
const TEST_A = stream('test-a'), TEST_B = stream('test-b');
test('Slumpströmmar: oberoende per delsystem – ankomsterna beror inte på styrlogiken eller incidenterna', () => {
  // mekaniken: samma frö ger samma följd, olika namn olika följder, och en ström påverkas inte av en annan
  setSeed(7); const a1 = [TEST_A.rng(), TEST_A.rng(), TEST_A.rng()];
  setSeed(7); for (let i = 0; i < 100; i++) TEST_B.rng();
  const a2 = [TEST_A.rng(), TEST_A.rng(), TEST_A.rng()];
  assert(a1.every((x, i) => x === a2[i]), 'ström A ändrades när ström B drog slumptal');
  setSeed(7); assert(TEST_B.rng() !== a1[0], 'två strömmar med olika namn ger samma följd');
  let dup = false; try { stream('test-a'); } catch { dup = true; }
  assert(dup, 'samma strömnamn två gånger borde vara ett fel');
  for (const n of ['anställda', 'besökare', 'gestalt', 'folk', 'styrning', 'incidenter', 'tidtabell', 'väder'])
    assert(streamNames().includes(n), `strömmen ${n} saknas`);
  // i simuleringen: anställda som kommer genom entrén kommer på samma sekunder oavsett styrlogik och slump
  const arrivals = (opts, until) => {
    sim(31, opts);
    const seen = new Set(), out = [];
    while (hour() < until) {
      step(DT);
      for (const p of S.people) if (!seen.has(p.id)) { seen.add(p.id); if (p.kind === 'emp' || (p.kind === 'vis' && !p.vip)) out.push(`${S.t.toFixed(2)}:${p.kind === 'emp' ? p.home : p.goal}:${p.kg}`); }
    }
    return { at: out.join(' '), n: out.length, wear: S.elevators.map(e => e.wear.toFixed(6)).join(), temp: S.weather.temp };
  };
  // (hela dagen: samma personer – hemvåning eller ärende, vikt – på samma sekunder, även de som kommer med tåget)
  const smart = arrivals({ strategy: 'smart' }, 20), near = arrivals({ strategy: 'nearest' }, 20);
  assert(smart.n > 20 && smart.at === near.at, `ankomsterna skiljer sig mellan smart och närmast (${smart.n} mot ${near.n})`);
  // (före sju har ingen incident börjat: slumpens nivå får inte flytta något annat)
  const av = arrivals({ incLevel: 'av' }, 7), kaos = arrivals({ incLevel: 'kaos' }, 7);
  assert(av.at === kaos.at && av.wear === kaos.wear && av.temp === kaos.temp, 'slumpens nivå ändrade ankomsterna, slitaget eller vädret');
  // efter en brand: hur länge den varar beror på styrlogiken, men de som kommer när den är över är samma personer
  // på samma sekunder (slumptalen dras även för dem som inte släpps in; schemalagda som väntat ut branden räknas inte)
  const afterFire = strategy => {
    sim(3, { strategy, chief: true, incLevel: 'av' });
    const seen = new Set(), out = [];
    let lit = false, end = 0;
    while (hour() < 14) {
      if (!lit && hour() >= 8) { lit = true; act('trigger', 'fire', 9); assert(S.fire, 'branden gick inte att framkalla'); }
      step(DT);
      if (S.fire) end = S.t;
      for (const p of S.people) if (!seen.has(p.id)) {
        seen.add(p.id);
        if (!p.cast && !p.crewId && !p.role && !p.vip && (p.kind === 'emp' || p.kind === 'vis')) out.push({ t: S.t, s: `${S.t.toFixed(2)}:${p.kind === 'emp' ? p.home : p.goal}:${p.kg}` });
      }
    }
    assert(lit && end > 0 && !S.fire, `${strategy}: branden kl 8 tog aldrig slut`);
    return { out, end };
  };
  const fires = ['smart', ...some(['nearest', 'buttons'], 1)].map(afterFire);
  const last = Math.max(...fires.map(f => f.end)) + 1;
  const late = fires.map(f => f.out.filter(o => o.t > last).map(o => o.s).join(' '));
  assert(new Set(fires.map(f => f.end)).size > 1, 'branden varade lika länge med alla styrlogiker – testet prövar inget');
  assert(late[0].length > 0 && late.every(l => l === late[0]), `ankomsterna efter branden skiljer sig mellan styrlogikerna:\n${late.join('\n')}`);
  return `${streamNames().length} strömmar · ${smart.n} anställda och besökare – samma personer på samma sekunder med smart och närmast · av = kaos före 07`;
});
test('Determinism: samma frö och samma spelaråtgärder ger exakt samma dygn (även dag 2)', () => {
  const run = () => {
    const r = mulberry(4242);
    sim(77, { autoInc: true, chief: true });
    runDay(); S.day++; resetDay(); // dag 2: slitaget och minnet från dag 1 följer med
    const names = Object.keys(PLAYER_ACTIONS);
    let next = 3, n = 0;
    while (!S.summaryShown) {
      if (S.t >= next) { PLAYER_ACTIONS[names[Math.floor(r() * names.length)]](r); n++; next = S.t + 2 + r() * 12; }
      step(DT);
    }
    return { n, print: dayPrint() };
  };
  const a = run(), b = run();
  assert(a.n > 30, `bara ${a.n} åtgärder`);
  assert(a.print === b.print, `två körningar blev olika dygn:\n${a.print.slice(0, 300)}\n${b.print.slice(0, 300)}`);
  return `${a.n} åtgärder på dag 2 · identiskt dygn`;
});

// ---------- Samma bitar överallt (multiplayer: lockstep, UTREDNING-multiplayer.md fas 1–2) ----------
test('Determinism: dsin, dexp, dlog och dpow stämmer med Math (men räknar bara med + − × ÷)', () => {
  let sin = 0, pow = 0;
  for (let i = -20000; i <= 20000; i++) {
    const x = i * 0.0137;
    sin = Math.max(sin, Math.abs(dsin(x) - Math.sin(x)));
    const y = Math.abs(i) * 0.0011 + 1e-6;
    for (const k of [0.3, 2, -1.5]) pow = Math.max(pow, Math.abs(dpow(y, k) / Math.pow(y, k) - 1));
  }
  assert(sin < 1e-12, `dsin avviker ${sin}`);
  assert(pow < 1e-13, `dpow avviker ${pow}`);
  assert(dexp(0) === 1 && dlog(1) === 0 && dpow(0, 0.3) === 0 && dpow(5, 0) === 1, 'kantfallen (exp 0, log 1, 0^k, x^0)');
  assert(Math.abs(dsin(5e7) - Math.sin(5e7)) < 1e-6, 'dsin efter ett år i sekunder');
  assert(dexp(800) === Infinity && dexp(-800) === 0 && Number.isNaN(dlog(-1)) && dlog(0) === -Infinity, 'utanför talområdet');
  return `sin ±${sin.toExponential(1)} · pow ±${pow.toExponential(1)}`;
});
// (varje tur = 3 steg, servern skickar turer med 10 Hz; snabbläget: varje sekund fram till kl 13)
test('Kontrollsumma: samma frö och samma spelaråtgärder ger samma kontrollsumma i varje tur (även över dygnsskiftet)', () => {
  const STEP = QUICK ? 30 : 3, until = QUICK ? { d: 1, h: 13 } : { d: 2, h: 8 };
  /** @param {string[]|null} want */
  const run = want => {
    const r = mulberry(4243), names = Object.keys(PLAYER_ACTIONS), got = [];
    sim(78, { tempo: 'kort', roll: 'mjuk', autoInc: true, chief: true });
    let next = 3, n = 0, steps = 0;
    while (S.day < until.d || hour() < until.h) {
      if (S.t >= next) { PLAYER_ACTIONS[names[Math.floor(r() * names.length)]](r); n++; next = S.t + 2 + r() * 12; }
      step(DT);
      if (++steps % STEP) continue;
      const h = stateHash();
      if (want && want[got.length] !== h) throw new Fail(`kontrollsumman skiljer sig första gången i steg ${steps} (dag ${S.day} ${clockStr()}): ${h} mot ${want[got.length]}`);
      got.push(h);
    }
    return { n, got };
  };
  const a = run(null), b = run(a.got);
  assert(b.got.length === a.got.length && a.n > (QUICK ? 10 : 30), `${a.n} åtgärder, ${a.got.length} mot ${b.got.length} kontrollsummor`);
  return `${a.n} åtgärder · ${a.got.length} kontrollsummor lika`;
});
test('Kontrollsumma: ändras av simuleringen och slumpen, inte av gränssnittet', () => {
  sim(79, { tempo: 'kort', autoInc: true });
  while (hour() < 9) step(DT);
  const h0 = stateHash();
  assert(stateHash() === h0, 'två anrop i rad gav olika kontrollsumma');
  S.acc = 0.01; S.summaryShown = true; S.logDirty = !S.logDirty;
  S.log.unshift({ time: '09:00', text: 'test', kind: 'info', color: null, pid: null });
  S.fx.push({ x: 0, y: 0, text: '+1', color: '#fff', life: 1 });
  assert(stateHash() === h0, 'fönstrets fält (acc, loggen, texterna i bilden) ändrade kontrollsumman');
  const p = S.people.find(q => q.state !== 'office') || S.people[0], x = p.x;
  p.x = x * (1 + 2 ** -52) || 2 ** -1074; // sista biten
  const h1 = stateHash();
  assert(h1 !== h0, 'en ändring i sista biten på en person syntes inte');
  p.x = x;
  assert(stateHash() === h0, 'samma värde tillbaka gav inte samma kontrollsumma');
  setSeed(S.seed + 1);
  assert(stateHash() !== h0, 'slumpströmmarnas lägen ingår inte');
  return `${h0} · ${S.people.length} personer`;
});
test('Kontrollsumma: inget följer med från en tidigare simulering i samma flik (tillstånd som newSim inte nollställer)', () => {
  const fresh = () => { sim(80, { tempo: 'kort', autoInc: true }); while (hour() < 12) step(DT); return stateHash(); };
  const a = fresh(), strategies = ['smart', 'buttons', 'peak', 'eco', 'nearest', 'random'], names = Object.keys(PLAYER_ACTIONS);
  // dygn emellan med slumpade spelaråtgärder, kaos, driftchefen och mjukt dygnsskifte
  for (let k = 0; k < (QUICK ? 2 : 6); k++) {
    sim(6000 + k, { tempo: 'kort', strategy: strategies[k], chief: k % 2 === 0, roll: k % 3 === 0 ? 'mjuk' : 'ny', incLevel: 'kaos' });
    const r = mulberry(6000 + k);
    let next = 5;
    while (k % 3 === 0 ? S.day < 2 || hour() < 9 : !S.summaryShown) {
      if (S.t >= next) { PLAYER_ACTIONS[names[Math.floor(r() * names.length)]](r); next = S.t + 2 + r() * 10; }
      step(DT);
    }
  }
  const b = fresh();
  assert(a === b, `samma frö gav en annan kontrollsumma efter andra simuleringar (${a} mot ${b}) – något i S nollställs inte i newSim/resetDay`);
  return `${a} före och efter ${QUICK ? 2 : 6} andra dygn`;
});
// Fas 3: spara → läsa in → fortsätta ger samma hus. Spelaråtgärderna dras ur stegnumret (inte ur en löpande
// generator), så att körningen efter inläsningen gör samma åtgärder i samma steg.
/** en spelaråtgärd i vart 97:e steg, slumpad ur stegnumret @param {number} n */
function actAtStep(n) {
  if (n % 97) return;
  const r = mulberry(n * 2654435761), names = Object.keys(PLAYER_ACTIONS);
  PLAYER_ACTIONS[names[Math.floor(r() * names.length)]](r);
}
test('Spara och läsa in: huset fortsätter med samma kontrollsumma varje sekund, mitt i incidenterna och över dygnsskiftet', () => {
  const END = QUICK ? 5400 : 12600, EVERY = QUICK ? 1350 : 700, AFTER = 900, opts = { tempo: 'kort', roll: 'mjuk', incLevel: 'kaos', chief: true };
  sim(81, opts);
  /** @type {Map<number, string>} */
  const want = new Map();
  /** @type {{ n: number, json: string, what: string }[]} */
  const saves = [];
  for (let n = 0; n <= END; n++) {
    if (n % 30 === 0) want.set(n, stateHash());
    if (n && n % EVERY === 0) {
      const what = ['fire', 'outage', 'storm', 'move', 'pano', 'heist', 'gondola', 'dog', 'leak', 'crash', 'tunnel', 'panic', 'party', 'rulltrappa', 'chaos', 'visning', 'tour', 'medic']
        .filter(k => /** @type {any} */ (S)[k]).join(',');
      saves.push({ n, json: JSON.stringify(saveState()), what: `dag ${S.day} ${clockStr()}${what ? ` (${what})` : ''}` });
    }
    actAtStep(n); step(DT);
  }
  let kb = 0, checked = 0;
  const seen = new Set();
  for (const sv0 of saves) {
    // ett annat hus emellan, så att det som ligger på modulnivå (cacher, tempot, slumpen) inte råkar stämma
    sim(9000 + sv0.n, { tempo: 'lang', incLevel: 'kaos' });
    for (let i = 0; i < 400; i++) { actAtStep(i + 7); step(DT); }
    loadState(JSON.parse(sv0.json));
    kb = Math.max(kb, sv0.json.length / 1024);
    for (const k of sv0.what.replace(/.*\(|\)/g, '').split(',')) if (k && sv0.what.includes('(')) seen.add(k);
    for (let n = sv0.n; n <= Math.min(END, sv0.n + AFTER); n++) {
      if (n % 30 === 0) {
        const h = stateHash();
        if (h !== want.get(n)) throw new Fail(`inläst ${sv0.what}: kontrollsumman skiljer sig ${n - sv0.n} steg efter inläsningen (steg ${n})`);
        checked++;
      }
      actAtStep(n); step(DT);
    }
  }
  return `${saves.length} sparningar, ${checked} kontrollsummor lika · störst ${kb.toFixed(0)} kB · mitt i: ${[...seen].join(', ')}`;
});
// (taket: ett hus som lever i veckor får inte samla minne – loggen, driftradion, informationsrutorna, dagböckerna
// och statistiken har tak eller töms vid dygnsskiftet; storleken mäts kl 17, när huset är som fullast)
const SAVE_CAP_KB = 1500;
test('Spara och läsa in: ögonblicksbilden växer inte över dygnen (30 dygn i följd med mjukt dygnsskifte)', () => {
  const DAYS = QUICK ? 6 : 30, kb = [];
  sim(82, { tempo: 'kort', roll: 'mjuk', incLevel: 'normal', chief: true });
  let measured = 0, g = 0;
  while (S.day <= DAYS) {
    step(DT);
    if (S.day > measured && hour() >= 17) { measured = S.day; kb.push(JSON.stringify(saveState()).length / 1024); }
    if (++g > DAYS * 12000) throw new Fail(`kom aldrig fram till dygn ${DAYS}`);
  }
  const max = Math.max(...kb), third = Math.ceil(kb.length / 3);
  const early = Math.max(...kb.slice(0, third)), late = Math.max(...kb.slice(-third));
  assert(max < SAVE_CAP_KB, `ögonblicksbilden blev ${max.toFixed(0)} kB (tak ${SAVE_CAP_KB} kB)`);
  assert(late < early * 1.3 + 30, `ögonblicksbilden växer: störst ${early.toFixed(0)} kB de första dygnen, ${late.toFixed(0)} kB de sista`);
  assert(S.log.length <= 300 && S.feed.length <= 40 && S.notices.length <= 20, `loggen ${S.log.length}, driftradion ${S.feed.length}, rutorna ${S.notices.length}`);
  return `${DAYS} dygn · kl 17: ${early.toFixed(0)} kB först, ${late.toFixed(0)} kB sist (tak ${SAVE_CAP_KB} kB)`;
});
// Äldre ögonblicksbilder (tests/snapshots/v<version>.json, en per SAVE_VERSION, skrivs med npm run snapshot och
// ändras aldrig efteråt): huset ska gå att läsa in med den nya koden och fortsätta som vanligt.
/** filerna i tests/snapshots/ (webbläsaren kan inte lista en mapp) */
export const SNAPSHOT_FILES = Array.from({ length: SAVE_VERSION }, (_, i) => `v${i + 1}.json`);
/** @type {Record<string, any>} */
let snapshots = {};
/** @param {Record<string, any>} s filnamn → innehåll */
export function setSnapshots(s) { snapshots = s || {}; }
/** Ögonblicksbilden för den nuvarande versionen: dag 2 kl 08.30, mitt i en kaosmorgon med spelaråtgärder. */
export function makeSnapshot() {
  sim(83, { tempo: 'kort', roll: 'mjuk', incLevel: 'kaos', chief: true });
  let n = 0;
  while (S.day < 2 || hour() < 8.5) { actAtStep(n++); step(DT); }
  return saveState();
}
test('Äldre ögonblicksbilder: varje sparad version läses in med den nya koden och huset går vidare', () => {
  const out = [];
  for (const f of SNAPSHOT_FILES) {
    const data = snapshots[f];
    if (!data) throw new Fail(`${f} saknas i tests/snapshots/ – skapa den med:  npm run snapshot`);
    sim(1, {});
    loadState(structuredClone(data));
    // fält som en ny person eller hiss alltid har måste finnas i bilden också (annars: höj SAVE_VERSION och
    // skriv en översättning i MIGRATIONS, sync.js)
    const people = S.people.slice(), cars = S.elevators.slice(), served0 = S.stats.served, day0 = S.day;
    const w = watcher();
    for (let i = 0; i < 3000; i++) { actAtStep(i); const b = w.before(); step(DT); w.check(b); }
    const pKeys = Object.keys(makePerson('emp', 1, 0)), eKeys = Object.keys(makeElevator(0));
    const pMiss = pKeys.filter(k => people.some(p => !(k in p))), eMiss = eKeys.filter(k => cars.some(e => !(k in e)));
    assert(!pMiss.length && !eMiss.length, `${f}: fält som saknas i bilden – personer: ${pMiss.join(', ') || '–'}, hissar: ${eMiss.join(', ') || '–'} (höj SAVE_VERSION och skriv en översättning i MIGRATIONS)`);
    assert(S.stats.served > served0 || S.day > day0, `${f}: ingen åkte hiss på 100 s efter inläsningen`);
    assert(!w.passes && !w.overweight && !w.outOfRange, `${f}: förbiåkningar ${w.passes}, överlast ${w.overweight}, utanför zonen ${w.outOfRange}`);
    out.push(`${f}: dag ${day0}, ${people.length} personer`);
  }
  return out.join(' · ');
});
// Fas 4: åtgärder som gäller i ett bestämt steg (queueAct, S.step)
test('Åtgärdskontrollen: varje åtgärd har en form, alla spelaråtgärder klarar den och trasiga argument stoppas', () => {
  const missing = Object.keys(ACTIONS).filter(k => !(k in ARGS)), extra = Object.keys(ARGS).filter(k => !(k in ACTIONS));
  assert(!missing.length && !extra.length, `utan form i ARGS: ${missing.join(', ')}; i ARGS men inte i ACTIONS: ${extra.join(', ')}`);
  // (alla anrop som provspelningens slumpade åtgärder gör – fångade utan att köras)
  sim(5);
  const saved = { ...ACTIONS }, calls = [], { rng } = stream('test-åtgärdskontroll');
  for (const k of Object.keys(ACTIONS)) ACTIONS[k] = (...args) => { calls.push([k, args]); };
  try { for (let i = 0; i < 400; i++) for (const f of Object.values(PLAYER_ACTIONS)) f(rng); } finally { Object.assign(ACTIONS, saved); }
  const bad = calls.filter(([k, args]) => checkAct(k, args)).map(([k, args]) => `${k}(${JSON.stringify(args)}): ${checkAct(k, args)}`);
  assert(calls.length > 1000 && !bad.length, `${bad.length} av ${calls.length} klarade inte kontrollen: ${bad.slice(0, 3).join('; ')}`);
  const wrong = [['carOff', [99]], ['carOff', [-1]], ['carOff', [1.5]], ['carOff', ['1']], ['carOff', []], ['strategy', ['toString']],
    ['trigger', ['fire', 999]], ['trigger', ['nosuch']], ['visitor', [2, Infinity]], ['visitor', [2, 1e9]], ['chief', ['true']],
    ['chiefBack', ['<script>']], ['nosuch', []], ['bus', [1]], ['__proto__', []], ['fireMode', 'zone'], ['setting', ['strategy', 'smart']]];
  const through = wrong.filter(([k, args]) => !checkAct(k, args));
  assert(!through.length, `släpptes igenom: ${through.map(x => JSON.stringify(x)).join(', ')}`);
});
test('Kön: en åtgärd via kön ger samma hus som samma åtgärd direkt i samma steg', () => {
  const plan = [[300, 'strategy', 'eco'], [900, 'visitor', OFFICE_FLOORS[2], 300], [900, 'trigger', 'fire'], [1500, 'fireMode', 'zone'],
    [2400, 'bus'], [2400, 'visitor', OFFICE_FLOORS[0], 250], [3000, 'trigger', 'storm'], [3600, 'chief', true]];
  /** @param {boolean} queued */
  const run = queued => {
    sim(84, { tempo: 'kort' });
    while (hour() < 9) step(DT);
    const s0 = S.step;
    // (utan namn som act() – den som väljer står på beslutet, och det ingår i kontrollsumman)
    if (queued) for (const [at, name, ...args] of plan) queueAct(s0 + /** @type {number} */ (at), '', /** @type {string} */ (name), ...args);
    for (let n = 0; n <= 4000; n++) {
      if (!queued) for (const [at, name, ...args] of plan) if (at === n) act(/** @type {string} */ (name), ...args);
      step(DT);
    }
    return stateHash();
  };
  const a = run(false), b = run(true);
  assert(a === b, `kön gav ett annat hus (${b}) än samma åtgärder direkt (${a})`);
  assert(S.acts.length === 0, `${S.acts.length} åtgärder kvar i kön`);
  return `${plan.length} åtgärder · ${a}`;
});
test('Vem som valde: en spelares val i kön står på beslutet och i loggen', () => {
  sim(86, { tempo: 'kort', chief: true });
  while (hour() < 9) step(DT);
  queueAct(S.step + 2, 'Anna', 'strategy', 'eco');
  for (let n = 0; n < 5; n++) step(DT);
  const d = S.chief.dec.strategy;
  assert(d && d.by === 'player' && d.who === 'Anna', `beslutet: ${JSON.stringify(d)}`);
  assert(S.log.some(l => l.text.includes('Anna valde')), 'ingen loggrad om Annas val');
  act('strategy', 'smart');
  assert(S.chief.dec.strategy.who === '', 'ett val direkt (ingen spelare) fick ett namn');
  return `Anna valde ${d.text}`;
});
test('Vem som ändrade: de gemensamma inställningarna minns vem som ändrade dem senast, också över dygnsskiftet', () => {
  sim(87, { tempo: 'kort', chief: true, roll: 'mjuk' });
  while (hour() < 9) step(DT);
  queueAct(S.step + 1, 'Anna', 'setting', 'mistakes', 'mycket');
  queueAct(S.step + 1, 'Bo', 'incLevel', 'kaos');
  queueAct(S.step + 1, 'Bo', 'chief', false);
  queueAct(S.step + 1, 'Cia', 'strategy', 'eco');
  queueAct(S.step + 1, 'Cia', 'setting', 'maint', 'natt'); // (samma som förut: ingen ändring)
  for (let n = 0; n < 3; n++) step(DT);
  const B = S.setBy;
  assert(B.mistakes?.who === 'Anna' && B.mistakes.text === 'Felknappar: mycket', `felknappar: ${JSON.stringify(B.mistakes)}`);
  assert(B.incLevel?.who === 'Bo' && B.chief?.who === 'Bo' && B.strategy?.who === 'Cia', `vem: ${JSON.stringify(B)}`);
  assert(!B.maint, 'ett val som inte ändrade något räknades som en ändring');
  assert(S.log.some(l => l.text.includes('Anna ändrade: Felknappar: mycket')), 'ingen loggrad om Annas ändring');
  assert(S.chief.log.some(d => d.by === 'player' && d.who === 'Anna' && d.info), 'ändringen står inte i dagens beslut');
  const day = S.day;
  while (S.day === day) step(DT);
  assert(S.setBy.mistakes?.who === 'Anna' && S.setBy.mistakes.day === day, 'vem som ändrade glömdes vid dygnsskiftet');
  sim(87, { tempo: 'kort' });
  assert(!Object.keys(S.setBy).length, 'en ny simulering minns förra husets ändringar');
  return Object.entries(B).map(([k, b]) => `${k}: ${b.who}`).join(' · ');
});
test('Kön: åtgärderna körs i sitt steg och i den ordning de kom, också när stegräknaren passerar 2³¹', () => {
  sim(85, { tempo: 'kort' });
  while (hour() < 8) step(DT);
  S.step = 2 ** 31 - 20; // (efter drygt två år på servern)
  const ran = [];
  const was = hooks.acted;
  hooks.acted = a => ran.push(`${a.name}@${S.step - 2 ** 31}`);
  try {
    queueAct(2 ** 31 + 5, 'b', 'setting', 'mistakes', 'av');
    queueAct(2 ** 31 + 5, 'c', 'setting', 'mistakes', 'mycket');
    queueAct(2 ** 31 - 10, 'a', 'strategy', 'eco');
    queueAct(2 ** 31 + 40, 'd', 'strategy', 'smart');
    for (let i = 0; i < 100; i++) step(DT);
  } finally { hooks.acted = was; }
  assert(ran.join(' ') === 'strategy@-10 setting@5 setting@5 strategy@40', `fel steg eller ordning: ${ran.join(' ')}`);
  assert(S.mistakes === 'mycket' && S.strategy === 'smart', `den senaste gäller inte (${S.mistakes}, ${S.strategy})`);
  assert(S.step === 2 ** 31 + 80 && Number.isInteger(S.step), `stegräknaren blev ${S.step}`);
  return `${ran.length} åtgärder i rätt steg kring 2³¹`;
});

// ---------- Dygnsskiftet ----------
/** kör till klockslaget h på dygn d (det mjuka dygnsskiftet: klockan börjar om, dagen räknas upp) */
function runTo(d, h, w) {
  let g = 0;
  while (S.day < d || hour() < h) { const b = w && w.before(); step(DT); if (w) w.check(b); if (++g > 400000) throw new Fail(`kom aldrig fram till dag ${d} kl ${h}`); }
}
test('Mjukt dygnsskifte: huset rullar vidare kl 06 – fel, brand och folk följer med, nattskiftet avlöses', () => {
  sim(31, { roll: 'mjuk', chief: true, autoInc: true });
  const w = watcher();
  runTo(1, 29.97, w);
  const e = S.elevators.find(x => x.mode === 'normal' && !x.passengers.length && x.state === 'idle');
  assert(e, 'ingen ledig hiss att ha sönder');
  breakDown(e, 'motorn överhettad');
  act('trigger', 'fire', FIRE_FLOORS[0]);
  const t0 = S.t, ids = new Set(S.people.map(p => p.id)), need = e.fault.need;
  runTo(2, 6.005, w);
  assert(S.day === 2 && S.t > t0, 'klockan på simuleringen (S.t) ska löpa vidare över skiftet');
  assert(e.mode === 'broken' && e.fault && e.fault.need === need, `${e.name} blev hel av dygnsskiftet (${e.mode})`);
  assert(S.fire, 'branden försvann vid dygnsskiftet');
  assert(S.people.some(p => ids.has(p.id)), 'folket i huset försvann vid dygnsskiftet');
  assert(S.stats.served === 0 && S.yesterday && S.yesterday.day === 1, 'dagens statistik ska börja om och gårdagens sparas');
  assert(S.notices.some(n => n.kind === 'day'), 'ingen informationsruta om det nya dygnet');
  runTo(2, 10, w);
  assert(!S.fire, 'branden släcktes aldrig');
  assert(!e.fault, `${e.name} lagades aldrig efter skiftet`);
  for (const c of CREW.filter(x => x.until === null)) assert(!crewPerson(c.id), `${c.name} (nattskiftet) gick aldrig hem`);
  for (const c of CREW.filter(x => x.arrive === null)) { const p = crewPerson(c.id); assert(p && (atPost(p) || p.onBreak), `${c.name} (dagskiftet) kom aldrig till sin post`); }
  assert(!S.people.some(p => ['väktare', 'nattdj', 'nattekniker'].includes(p.role)), 'nattpersonalen är kvar på förmiddagen');
  assert(S.people.filter(p => p.kind === 'emp').length > 20, 'de anställda kom inte till jobbet dag 2');
  const res = S.people.filter(p => p.kind === 'res');
  assert(res.every(p => p.sched.length && p.sched.some(x => x.at > 6)), 'de boende fick ingen ny dag att leva');
  assert(w.passes === 0 && w.brokenUse === 0 && w.badLeg === 0, `regelbrott över dygnsskiftet (förbi ${w.passes}, trasig ${w.brokenUse}, delresa ${w.badLeg})`);
  runTo(3, 6.01, w);
  assert(S.day === 3 && w.passes === 0, 'dag 3 rullade inte vidare');
  return `brand och ${e.name} fortsatte in i dag 2 · nattskiftet avlöst · ${res.length} boende · dag 3 nådd`;
});
test('Mjukt dygnsskifte: huset minns gårdagen – beslut, styrlogik, slitage och dagen innan – åt den som inte var med', () => {
  sim(33, { roll: 'mjuk', tempo: 'kort', chief: true, incLevel: 'kaos' });
  runTo(2, 6.005);
  const n1 = S.yesterday.chief.length, served1 = S.yesterday.stats.served;
  assert(S.yesterday.prev === null, 'dag 1 har ingen dag innan');
  runTo(3, 6.005);
  const y = S.yesterday, h0 = stateHash();
  assert(y.day === 2 && y.prev && y.prev.day === 1 && y.prev.stats.served === served1, 'dagen innan följde inte med');
  assert(!('prev' in y.prev) && !('chief' in y.prev), 'dagen innan bär mer än siffrorna – huset skulle växa dygn för dygn');
  assert(y.strategy === 'smart' || y.strategy === 'peak', `styrlogiken: ${y.strategy}`);
  assert(y.worst && y.worst.pct >= 0 && S.elevators.some(e => e.name === y.worst.name), 'den mest slitna hissen saknas');
  assert(n1 + y.chief.length > 0 && y.chief.every(d => d.time && d.text && !('t' in d)), 'chefens beslut följde inte med ett kaosdygn');
  // den som går in efteråt (fönstret sparade inget själv för dag 2): sammanfattningen byggs ur husets bild
  const html = summaryHtml();
  assert(html.includes('class="smeta"') && html.includes(y.worst.name), 'raden med styrlogik, väder och slitage saknas');
  assert(html.includes('mot dag 1'), 'jämförelsen med dagen innan saknas');
  assert(!y.chief.length || html.includes('Beslut:'), 'chefens beslut saknas i sammanfattningen');
  // en äldre bild har bara siffrorna: sammanfattningen visas ändå, utan det som saknas
  try {
    S.yesterday = { day: y.day, stats: y.stats };
    const old = summaryHtml();
    assert(old.includes('Nyckeltal') && !old.includes('class="smeta"') && !old.includes('Beslut:'), 'en äldre bild av gårdagen gick inte att visa');
  } finally { S.yesterday = y; }
  assert(stateHash() === h0, 'sammanfattningen ändrade huset');
  return `dag 2: ${y.chief.length} beslut, ${y.worst.name} ${y.worst.pct} %, mot dag ${y.prev.day}`;
});
test('Börjar om (resetDay): ett hissfel som inte hann lagas följer med till nästa dygn – folket gör det inte', () => {
  sim(32);
  runDay();
  const e = S.elevators[1];
  breakDown(e, 'bromsen kärvar');
  const need = e.fault.need;
  S.day++; resetDay();
  const n = S.elevators[1];
  assert(n.mode === 'broken' && n.fault && n.fault.what === 'bromsen kärvar' && n.fault.need === need, 'felet följde inte med');
  assert(n.stops.has(n.floor) && n.pos === n.floor, 'den trasiga korgen ska stå på en hållplats');
  assert(!n.passengers.length, 'passagerare följde med');
  runUntil(8);
  assert(!n.fault && n.mode === 'normal', `${n.name} lagades aldrig på morgonen (${n.mode})`);
  return `${n.name}: ${n.fault ? 'trasig' : 'lagad'} på morgonen dag 2`;
});
test('Dygnets händelser: incidenter som tar slut sparas i statistiken (dagens sammanfattning)', () => {
  sim(33, { chief: true });
  runUntil(10);
  act('trigger', 'fire', FIRE_FLOORS[0]);
  runUntil(14);
  const ev = S.stats.events;
  assert(ev.some(e => e.type === 'fire'), `branden finns inte bland dygnets händelser (${ev.map(e => e.type).join(', ')})`);
  assert(ev.every(e => /^\d\d:\d\d$/.test(e.time) && e.title && e.text), 'en händelse saknar tid, rubrik eller text');
  return ev.map(e => `${e.time} ${e.type}`).join(' · ');
});
test('Panoramahissen går ner till tunnelbanan: från perrongen rakt upp till taket – men fastnar aldrig under gatan', () => {
  sim(64);
  const P = S.elevators[PANO.id], roof = floorWith('roof');
  assert(P.stops.has(STATION) && P.minF === STATION, 'panoramahissen går inte ner till tunnelbanan');
  // resvägen: från perrongen till taket är en enda resa (förr: expressen till sky lobbyn och sedan höga zonen)
  assert(legDest(STATION, roof, /** @type {any} */ ({ kind: 'vis', cargo: null })) === roof, 'från perrongen till taket blir det fortfarande hissbyte');
  const w = watcher();
  let fromTrain = 0, up = 0, stuckLow = 0;
  const seen = new Set();
  while (hour() < 15) {
    const b = w.before(); step(DT); w.check(b);
    for (const p of P.passengers) if (!seen.has(p) && p.floor === STATION) { seen.add(p); fromTrain++; if (p.dest === roof) up++; }
    // framkalla: hydrauliken ska bara kunna låsa sig ovanför gatan
    if (!S.pano && !P.panoNext && P.passengers.length && P.pos < LOBBY) act('trigger', 'pano');
    if (P.fault && P.fault.pano && P.pos < LOBBY + 0.6) stuckLow++;
  }
  assert(w.passes === 0 && w.badLeg === 0, `regelbrott (förbi ${w.passes}, delresa ${w.badLeg})`);
  assert(fromTrain > 0, 'ingen klev på panoramahissen vid perrongen');
  assert(stuckLow === 0, 'panoramahissen fastnade under gatan');
  return `${fromTrain} klev på vid perrongen (${up} till taket) · perrongen → taket utan byte · aldrig fast under gatan`;
});

test('Brand: ingen går trappan in i brandzonen, och de utrymda kommer tillbaka – även de som kom med tåg eller bil', () => {
  sim(1, { chief: true });
  runUntil(9.6);
  const w = watcher(), f = idx('7');
  startFire(f);
  const evac = new Map();
  let g = 0;
  while (S.fire && ++g < 200 / DT) {
    const b = w.before(); step(DT); w.check(b);
    for (const p of S.people) if (p.evac && p.kind === 'emp') evac.set(p.id, p);
  }
  assert(!S.fire, 'branden tog aldrig slut');
  const commuters = [...evac.values()].filter(p => p.exitFloor !== LOBBY).length;
  run(120, w);
  const gone = [...evac.values()].filter(p => p.dead);
  assert(evac.size > 20 && commuters > 5, `för få utrymda för att testet ska säga något (${evac.size}, ${commuters} med tåg/bil)`);
  assert(w.intoFire === 0, `${w.intoFire} gick trappan in i brandzonen`);
  assert(w.flips === 0, `en korg bytte riktning i fart ${w.flips} gånger vid återkallningen`);
  assert(gone.length <= evac.size * 0.1, `${gone.length} av ${evac.size} utrymda anställda gick hem för dagen (${gone.slice(0, 3).map(p => `${p.name}: ${p.why}`).join('; ')})`);
  return `${evac.size} anställda utrymda (${commuters} kom med tåg eller bil) · ${evac.size - gone.length} tillbaka i huset · ingen in i brandzonen`;
});
test('Brand: husets personal som står i kön i brandzonen går ner till entrén – de lämnar inte huset', () => {
  sim(5, { chief: true });
  runUntil(10.3);
  let hit = null, g = 0;
  while (!hit && ++g < 600 / DT) { step(DT); hit = S.people.find(p => p.crewId && (p.state === 'wait' || p.state === 'toQueue') && p.floor > LOBBY + 2 && p.goal !== LOBBY) || null; }
  assert(hit, 'ingen ur personalen stod i en kö högt upp');
  const id = hit.crewId;
  startFire(Math.min(hit.floor + 1, idx('14')), false);
  assert(hit.goal === LOBBY && hit.leaving === false, `${hit.name} utryms ut ur huset (mål ${fl(hit.goal)}, hemgång ${hit.leaving})`);
  g = 0; while (S.fire && ++g < 200 / DT) step(DT);
  run(30);
  assert(crewPerson(id), `${hit.name} lämnade huset under branden`);
  return `${hit.name} gick ner till entrén och var kvar efter branden`;
});
test('Hissteknikern: den som hamnar på fel våning med ett jobb går till jobbet (hissen blir lagad)', () => {
  sim(12); runUntil(10);
  const free = () => S.elevators.find(x => x.mode === 'normal' && x.state === 'idle' && !x.passengers.length && Math.round(x.pos) > LOBBY + 1 && !x.facade);
  for (let g = 0; !free() && g < 300 / DT; g++) step(DT);
  const e = free();
  assert(e, 'ingen ledig hiss en bit upp');
  breakDown(e, 'bromsen kärvar');
  let g = 0, t = null;
  while (!(t && t.state === 'office' && t.floor === jobFloor(e)) && ++g < 200 / DT) { step(DT); t = techOf(e); }
  assert(t && t.job === e.id, 'teknikern kom aldrig fram');
  // (som när hen släpps ut ur en annan hiss, eller hissen går sönder någon annanstans än där hen väntar)
  t.floor = LOBBY; t.timer = 1e9;
  const w = watcher();
  g = 0; while (e.mode === 'broken' && ++g < 240 / DT) { const b = w.before(); step(DT); w.check(b); }
  assert(e.mode !== 'broken', `${e.name} blev aldrig lagad – ${t.name} står på ${fl(t.floor)} (${t.state})`);
  assert(w.techLostMax < 10, `teknikern stod ${w.techLostMax.toFixed(0)} s på fel våning`);
  return `${t.name} gick tillbaka till ${e.name} och lagade den`;
});
test('Mjukt dygnsskifte: en boende som är borta utan bokad hemkomst kommer hem på morgonen', () => {
  sim(8, { roll: 'mjuk' });
  runTo(1, 29.9);
  const p = S.people.find(q => q.kind === 'res' && q.state === 'office' && q.floor === q.home && !q.moving);
  assert(p, 'ingen boende hemma');
  // (som den som utrymdes sent på kvällen: ute, och inget i schemat som tar hen hem)
  for (const ev of p.sched) ev.done = true;
  p.state = 'away'; p.returnAt = 99; p.spot = null;
  // (hen kan hinna gå till jobbet igen efteråt – det räcker att hen kom hem)
  let home = false, g = 0;
  while ((S.day < 2 || hour() < 9) && ++g < 400000) { step(DT); if (S.day === 2 && p.state !== 'away') home = true; }
  assert(home, `${p.name} kom aldrig hem på morgonen dag 2 (returnAt ${p.returnAt})`);
  return `${p.name} kom hem på morgonen dag 2`;
});
test('Ambulans och brand: patienten som utryms innan ambulansen kommer ligger inte kvar för alltid', () => {
  sim(21, { roll: 'mjuk' });
  runUntil(10);
  assert(act('trigger', 'medical') !== false && S.medic, 'ingen svimmade');
  const pat = S.people.find(p => p.id === S.medic.pid);
  startFire(Math.max(FIRE_FLOORS[0], Math.min(pat.floor, idx('14'))));
  let g = 0; while ((S.fire || S.medic.state !== 'done') && ++g < 400 / DT) step(DT);
  run(60);
  assert(S.medic.state === 'done', 'ambulansen åkte aldrig');
  assert(pat.dead || !pat.collapsed, `${pat.name} ligger kvar avsvimmad (${pat.state} på ${fl(pat.floor)})`);
  return pat.dead ? `${pat.name} ${S.medic.taken ? 'åkte med ambulansen' : 'lämnade huset'}` : `${pat.name} kvicknade till`;
});
test('Hissteknikern sitter själv fast mellan två våningar: hissjouren skickar en kollega som får loss dem', () => {
  sim(12); runUntil(10);
  const high = () => S.elevators.find(x => x.mode === 'normal' && x.state === 'idle' && !x.passengers.length && Math.round(x.pos) > SKY && !x.facade && !x.freight);
  for (let i = 0; !high() && i < 120 / DT; i++) step(DT);
  const far = high();
  assert(far, 'ingen ledig hiss högt upp');
  breakDown(far, 'bromsen kärvar'); far.fault.need = 1e6;
  // teknikern åker upp – och hissen hen åker med tvärstannar mellan två våningar
  let g = 0, t = null, e = null;
  while (!e && ++g < 300 / DT) {
    step(DT); t = techOf(far);
    const c = t && t.state === 'ride' ? t.car : null;
    if (c && c.mode === 'normal' && c.state === 'moving' && c.pos - Math.floor(c.pos) > 0.35 && c.pos - Math.floor(c.pos) < 0.75 && c.pos > c.minF + 0.6) e = c;
  }
  assert(e, 'teknikern åkte aldrig hiss till jobbet');
  trapBreak(e);
  g = 0; while (e.mode === 'broken' && ++g < 300 / DT) step(DT);
  assert(e.mode !== 'broken', `${e.name} blev aldrig lagad – den enda teknikern (${t.name}) satt själv fast i den`);
  const n = S.people.filter(p => p.role === 'hisstekniker').length;
  return `${t.name} satt fast i ${e.name} · en kollega kom och fick igång den (${n} tekniker i huset)`;
});

/** spola tills rundvisningen är över (eller max sekunder): vakar över receptionen och brandzonen under tiden
 * @param {number} max @param {(v: any) => void} [each] */
function runVisning(max, each = () => {}) {
  const w = { unmanned: 0, fireZone: 0, kicki: false, lines: [], stops: [], t0: S.t };
  let lastN = -1;
  while (S.visning && S.t - w.t0 < max) {
    step(DT);
    const v = S.visning;
    if (!v) break;
    each(v);
    const b = v.host >= 0 ? S.people.find(p => p.id === v.host && !p.dead) : null;
    if (crewPerson('kicki')) w.kicki = true;
    // guiden går aldrig från disken förrän vikarien är i huset (och vikarien går först när nästa skift är i huset)
    const desk = S.people.some(p => p.crewId && !p.touring && CREW_BY[p.crewId].post === 'reception');
    if ((v.ph === 'go' || v.ph === 'at') && v.sub && b && !atPost(b) && !desk) w.unmanned++;
    // ingen på rundvisningen går in i brandzonen (utom ut därifrån)
    for (const p of S.people) if (p.touring && S.fire && p.goal !== undefined && inFireZone(p.goal) && !p.evac && p.state !== 'office') w.fireZone++;
    if (v.lineN !== lastN) { lastN = v.lineN; w.lines.push(v.line); }
    for (const k of v.seenStops) if (!w.stops.includes(k)) w.stops.push(k);
  }
  return w;
}

test('Rundvisningen: Berit ringer en vikarie, visar runt i husets vanliga gång och sätter sig vid disken igen', () => {
  sim(5, { roll: 'mjuk' });
  while (hour() < 8.6) step(DT);
  assert(act('visning', 'start') === true, 'rundvisningen gick inte att beställa');
  assert(act('visning', 'start') === false, 'två rundvisningar samtidigt');
  const w = runVisning(1200);
  assert(!S.visning, `rundvisningen tog inte slut (${S.visning && S.visning.ph}, stopp ${S.visning && S.visning.si})`);
  assert(w.kicki, 'vikarien Kicki kom aldrig');
  assert(!w.unmanned, `receptionen stod tom i ${(w.unmanned * DT).toFixed(1)} s`);
  for (const s of VSTOPS) if (s.k !== 'tak') assert(w.stops.includes(s.k), `stoppet ${s.k} blev aldrig av (${w.stops.join(', ')})`);
  assert(w.lines.every(l => l.length > 10 && !/undefined|NaN|\[object/.test(l)), `konstig replik: ${w.lines.find(l => /undefined|NaN|\[object/.test(l))}`);
  const b = crewPerson('berit');
  assert(b ? atPost(b) : hour() >= 19, 'Berit satt inte vid disken efteråt (och passet var inte slut)');
  assert(!crewPerson('kicki'), 'Kicki gick aldrig hem');
  // (gästen som just tackat för sig hinner gå ut genom entrén)
  for (let g = 0; S.people.some(p => p.guest) && g < 60 / DT; g++) step(DT);
  assert(!S.people.some(p => p.guest), 'gästen gick aldrig');
  assert(!S.people.some(p => p.touring), 'någon är kvar på rundvisning');
  return `${w.stops.length} stopp på ${((S.t - w.t0) / 60).toFixed(1)} min · ${w.lines.length} repliker`;
});

test('Rundvisningen anpassar sig efter larmen: Berit visar händelsen, Kicki tar larmet, ingen går in i brandzonen', () => {
  const out = [];
  /** @type {[number, string[]][]} */
  const cases = [[11, ['storm', 'fault']], [14, ['fire']], [13, ['power']], [16, ['cable']]];
  for (const [seed, what] of cases) {
    sim(seed, { roll: 'mjuk', chief: true });
    while (hour() < 9) step(DT);
    act('visning', 'start');
    let done = false;
    const w = runVisning(1500, v => { if (!done && v.ph === 'at' && v.si === 1) { done = true; for (const t of what) act('trigger', t); } });
    assert(done, `${what}: rundvisningen kom aldrig till driftcentralen`);
    assert(!S.visning, `${what}: rundvisningen tog inte slut`);
    assert(!w.unmanned, `${what}: receptionen stod tom`);
    assert(!w.fireZone, `${what}: någon på rundvisningen gick in i brandzonen`);
    const seen = w.lines.some(l => /^(Oj|Hör du|Brandlarm|Panoramahissen|Flyttbilen)/.test(l));
    assert(seen, `${what}: Berit lade aldrig om rutten (${w.lines.slice(0, 6).join(' | ')})`);
    out.push(`${what.join('+')} ✓`);
  }
  return out.join(' · ');
});

test('Rundvisningen efter Berits pass: kvällsvärden Yvonne tar den på kvällen och mitt i natten', () => {
  const out = [];
  for (const [at, from, to] of [[17.75, 19, 19.6], [25, 25, 25.3]]) {
    sim(8, { roll: 'mjuk' });
    while (hour() < at) step(DT);
    assert(act('visning', 'start') === true, `kl ${at}: rundvisningen gick inte att beställa`);
    let g = 0;
    while (S.visning && S.visning.ph === 'order' && ++g < 4000 / DT) step(DT);
    assert(S.visning && S.visning.ph !== 'order', `kl ${at}: rundvisningen började aldrig`);
    const host = S.people.find(p => p.id === S.visning.host);
    assert(host && host.crewId === 'yvonne', `kl ${at}: guiden är ${host && host.name} (ska vara Yvonne)`);
    assert(hour() >= from && hour() < to, `kl ${at}: började kl ${hour().toFixed(2)} (ska vara ${from}–${to})`);
    const w = runVisning(1500);
    assert(!S.visning && w.stops.length >= 4, `kl ${at}: rundvisningen blev inte av (${w.stops.join(', ')})`);
    assert(!w.unmanned, `kl ${at}: receptionen stod tom`);
    out.push(`beställd ${at} → Yvonne ${w.stops.length} stopp`);
  }
  // och Berit tar över receptionen på morgonen
  while (!(S.day === 2 && hour() >= 9)) step(DT);
  const b = crewPerson('berit');
  assert(b && (atPost(b) || b.onBreak) && !crewPerson('yvonne'), 'Berit satt inte i receptionen på morgonen (eller Yvonne gick aldrig hem)');
  return out.join(' · ');
});

test('Rundvisningen direkt (ingen incident – den beställs): börjar med den som kan, stängda stopp låses upp av den som har nycklarna', () => {
  const out = [];
  /** @type {[number, string, string][]} */
  const cases = [[6.2, 'ny', 'gunbritt'], [21, 'mjuk', 'yvonne']];
  for (const [at, roll, who] of cases) {
    sim(8, { roll, chief: true });
    while (hour() < at) step(DT);
    assert(!triggers().includes('visning'), 'rundvisningen går att framkalla som en incident');
    assert(act('visning', 'now') === true, `kl ${at}: rundvisningen gick inte att beställa direkt`);
    assert(act('visning', 'now') === false, `kl ${at}: två rundvisningar samtidigt`);
    let g = 0;
    while (S.visning && S.visning.ph === 'order' && ++g < 60 / DT) step(DT);
    assert(S.visning && S.visning.ph !== 'order', `kl ${at}: rundvisningen började inte direkt`);
    const host = S.people.find(p => p.id === S.visning.host);
    assert(host && host.crewId === who, `kl ${at}: guiden är ${host && host.name} (ska vara ${who})`);
    // (ingen receptionist i huset: driftchefen tar den och säger varför)
    if (who === 'gunbritt') assert(S.chief.log.some(d => d.key === 'visning'), 'driftchefen sade inte varför hen tog rundvisningen');
    const opened = new Set(), closed = new Set();
    let locked = 0;
    const w = runVisning(1500, v => {
      const u = v.unlock;
      if (u && u.ph === 'open') { opened.add(fl(u.f)); if (u.by !== v.host && !S.people.some(p => p.id === u.by && p.floor === u.f)) locked++; }
      // (stopp som är stängda när gruppen går dit – på morgonen hinner takterrassen ibland öppna kl 9 innan de är där)
      const f = VSTOPS[v.si].f();
      if (v.ph === 'go' && !v.detour && closedStop(f)) closed.add(fl(f));
    });
    assert(!S.visning, `kl ${at}: rundvisningen tog inte slut`);
    assert(w.stops.includes('tak'), `kl ${at}: takterrassen blev aldrig av (${w.stops.join(', ')})`);
    assert(at < 9 || opened.size > 0, `kl ${at}: inget stängt stopp låstes upp`);
    const shut = [...closed].filter(f => !opened.has(f));
    assert(!shut.length, `kl ${at}: ${shut.join(', ')} var stängt men låstes aldrig upp`);
    assert(!locked, `kl ${at}: ett stopp stod upplåst utan nyckelbäraren i ${(locked * DT).toFixed(1)} s`);
    assert(!S.people.some(p => p.touring || (p.keys !== undefined && p.keys !== null)), `kl ${at}: någon har kvar sitt uppdrag`);
    out.push(`kl ${at}: ${host.name}, upplåst ${[...opened].join('+') || 'inget (allt var öppet)'}`);
  }
  return out.join(' · ');
});

test('Rundvisningen: avbeställd och avslutad – Berit tillbaka vid disken, Kicki och gästen går', () => {
  sim(21, { roll: 'mjuk' });
  while (hour() < 9) step(DT);
  act('visning', 'start'); act('visning', 'end');
  assert(!S.visning, 'avbeställningen tog inte');
  act('visning', 'start');
  let g = 0;
  while (S.visning && S.visning.ph !== 'at' && ++g < 400 / DT) step(DT);
  act('visning', 'next'); act('visning', 'next'); act('visning', 'end');
  const w = runVisning(900);
  assert(!S.visning, 'rundvisningen tog inte slut efter Avsluta');
  assert(w.stops.includes('slut'), 'Berit sade aldrig adjö i entrén');
  assert(!crewPerson('kicki') && !S.people.some(p => p.guest || p.touring), 'någon blev kvar');
  return `${w.stops.join(' → ')}`;
});

/** framkalla kuppen och spola tills den är över: vakar över de kapade hissarna och gisslan
 * @param {number} max @param {(H: any) => void} [each] */
function runHeist(max, each = () => {}) {
  const w = watcher(), seen = { hold: false, hijacked: 0, cafe: 0, heroStep: 0, route: '', caught: false, outcome: '', policeSiren: false };
  const t0 = S.t;
  while (S.heist && S.t - t0 < max) {
    const b = w.before(); step(DT); w.check(b);
    const H = S.heist;
    if (!H) break;
    each(H);
    if (H.ph === 'hold') { seen.hold = true; seen.hijacked = Math.max(seen.hijacked, S.elevators.filter(e => e.hijack).length); }
    seen.cafe = Math.max(seen.cafe, S.people.filter(p => p.hostage && p.floor === CAFE && p.state === 'office').length);
    seen.heroStep = Math.max(seen.heroStep, H.heroStep);
    if (H.route) seen.route = H.route;
    if (H.ph === 'done') { seen.caught = H.caught; seen.outcome = H.outcome; }
  }
  return { w, seen, s: S.t - t0 };
}
test('Kuppen på 5:an: gänget kapar hissarna, gisslan samlas i Sky Café, hjälten smyger och polisen griper dem – av sig själv', () => {
  sim(7, { roll: 'mjuk', chief: true });
  while (hour() < 14.2) step(DT);
  assert(act('trigger', 'heist') === true, 'kuppen gick inte att framkalla');
  assert(act('trigger', 'heist') === false, 'två kupper samtidigt');
  const { w, seen, s } = runHeist(1200);
  assert(!S.heist, `kuppen tog inte slut (${S.heist && S.heist.ph})`);
  assert(seen.hold, 'gänget tog aldrig driftcentralen');
  assert(seen.hijacked === S.elevators.filter(e => !e.freight).length, `bara ${seen.hijacked} hissar kapades`);
  assert(seen.cafe >= 20, `bara ${seen.cafe} av gisslan kom fram till Sky Café`);
  assert(seen.heroStep >= 5, `hjälten kom bara till steg ${seen.heroStep}`);
  assert(seen.caught && /412 av 412/.test(seen.outcome), `gänget greps inte: ${seen.outcome}`);
  assert(!w.hijackBoard && !w.hostageLeft, `regelbrott: kapad ${w.hijackBoard}, gisslan ${w.hostageLeft}`);
  assert(!S.elevators.some(e => e.hijack) && !S.people.some(p => p.hostage || p.robber || p.hero), 'något hängde kvar efter kuppen');
  assert(S.stats.events.some(e => e.type === 'heist'), 'kuppen kom inte med i dagens händelser');
  return `${(s / 60).toFixed(1)} min · ${seen.cafe} i Sky Café · ${seen.outcome.split('.')[0]}`;
});

test('Kuppen: klipps strömmen öppnas valvet och gänget flyr – aldrig den väg polisen har spärrat', () => {
  const out = [];
  /** @type {[string[], (r: string) => boolean][]} */
  const cases = [[['cut'], r => r !== 'van'], [['cut', 'tak', 'stop'], r => r === 'van'], [['cut', 'stop'], r => r === 'heli']];
  for (const [acts, ok] of cases) {
    sim(7, { roll: 'mjuk', chief: true });
    while (hour() < 14.2) step(DT);
    act('trigger', 'heist');
    const todo = [...acts];
    const { seen } = runHeist(1200, H => { if (H.police && todo.length) assert(act('heist', todo.shift()) === true, 'polisens val gick inte att göra'); });
    assert(!S.heist, `${acts}: kuppen tog inte slut`);
    assert(seen.route && ok(seen.route), `${acts}: flydde med ${seen.route || 'inget'} (${seen.outcome})`);
    out.push(`${acts.join('+')} → ${seen.route}${seen.caught ? ' (gripna)' : ''}`);
  }
  return out.join(' · ');
});

test('Kuppen när lastkajen är upptagen: gänget kör runt kvarteret och backar in när flyttbilen har kört', () => {
  sim(5, { roll: 'mjuk', chief: true, incLevel: 'av' });
  while (hour() < 10) step(DT);
  act('trigger', 'move');
  let g = 0;
  while (!(S.move && S.move.state === 'on') && ++g < 600 / DT) step(DT);
  assert(S.move && S.move.state === 'on', 'flytten kom aldrig igång');
  assert(act('trigger', 'heist') === true, 'kuppen gick inte att beställa');
  assert(!S.heist && S.heistWait !== null, 'kuppen började fast flyttbilen står vid lastkajen');
  assert(act('trigger', 'heist') === false, 'kuppen gick att beställa två gånger');
  while (!S.heist && ++g < 9000 / DT) { step(DT); assert(S.heist === null || !S.move || S.move.state !== 'on', 'skåpbilen backade in medan flyttbilen stod kvar'); }
  assert(S.heist && S.heistWait === null, 'gänget kom aldrig');
  return `skåpbilen backade in kl ${hour().toFixed(1)}`;
});

test('Flyttdag under kuppen: flyttbilen väntar på gatan tills skåpbilen har kört från lastkajen', () => {
  sim(5, { roll: 'mjuk', chief: true, incLevel: 'av' });
  while (hour() < 12 || S.truck) step(DT);
  assert(act('trigger', 'heist') === true, 'kuppen gick inte att framkalla');
  let g = 0;
  while (!(S.heist && S.heist.van === 'park') && ++g < 120 / DT) step(DT);
  assert(S.heist && S.heist.van === 'park', 'skåpbilen backade aldrig in');
  act('trigger', 'move');
  let waited = 0;
  while (S.move && S.move.state === 'planned' && ++g < 9000 / DT) {
    step(DT);
    const on = S.move && /** @type {string} */ (S.move.state) === 'on'; // (step() kan ha ändrat läget)
    assert(!(on && S.heist && S.heist.van !== 'gone'), 'flyttbilen backade in medan skåpbilen stod vid lastkajen');
    if (S.heist) waited += DT;
  }
  assert(S.move && S.move.state === 'on', 'flytten kom aldrig igång');
  assert(S.move.dockWait > 0, 'flyttbilen väntade aldrig');
  return `flyttbilen väntade ${Math.round(S.move.dockWait)} s · kom igång kl ${hour().toFixed(1)}`;
});

test('Kuppen under rundvisningen: Berit och gästen blir över, smyger i trapporna och rundvisningen fortsätter efteråt', () => {
  sim(12, { roll: 'mjuk', chief: true });
  while (hour() < 14.4) step(DT);
  act('visning', 'start');
  let g = 0;
  while (!(S.visning && S.visning.ph === 'at' && S.visning.si >= 1) && ++g < 900 / DT) step(DT);
  assert(S.visning && S.visning.ph === 'at', 'rundvisningen kom aldrig igång');
  const berit = S.visning.host;
  assert(act('trigger', 'heist') === true, 'kuppen gick inte att framkalla');
  const lines = [];
  let n = -1;
  const { seen } = runHeist(1200, () => { if (S.visning && S.visning.lineN !== n) { n = S.visning.lineN; lines.push(S.visning.line); } });
  assert(seen.hold, 'gänget tog aldrig huset');
  assert(seen.heroStep >= 5, `Berit kom bara till steg ${seen.heroStep}`);
  assert(/Berit blev över/.test(seen.outcome), `Berit var inte hjälten: ${seen.outcome}`);
  while (S.visning && ++g < 3000 / DT) { step(DT); if (S.visning && S.visning.lineN !== n) { n = S.visning.lineN; lines.push(S.visning.line); } }
  assert(!S.visning, 'rundvisningen tog aldrig slut efter kuppen');
  assert(lines.some(l => /var var vi/.test(l)), 'Berit fortsatte aldrig rundvisningen');
  assert(S.people.some(p => p.id === berit) || hour() >= 19, 'Berit försvann');
  return `${seen.caught ? 'gripna' : 'borta'} · ${lines.length} repliker efteråt`;
});

test('sv`…`: samma svenska sträng som utan sv, och engelskan ur mallen med värdena översatta för sig', () => {
  const car = 'X1', floor = 'Entrén';
  const s = sv`${car} går varm – fläkten på.`;
  assert(s === `${car} går varm – fläkten på.`, `sv ändrade strängen: ${s}`);
  assert(sv`Utan värden` === 'Utan värden', 'sv utan värden');
  assert(MADE.get(s)?.key === '{0} går varm – fläkten på.', `mallen: ${MADE.get(s)?.key}`);
  // ett värde som själv är gjort av sv översätts med sin egen mall
  const inner = sv`${floor} är ur funktion – går till ${'6'} i stället`;
  setLang('en');
  try {
    assert(tr(s) === 'X1 is running hot – fan on.', tr(s));
    assert(tr(inner) === 'The lobby is out of order – walking to 6 instead', tr(inner));
    const outer = sv`${inner} går varm – fläkten på.`;
    assert(tr(outer) === 'The lobby is out of order – walking to 6 instead is running hot – fan on.', tr(outer));
  } finally { setLang('sv'); }
  assert(tr(s) === s, 'svenska ska visas som den är');
  return 'samma sträng · mallen ur lang-en.js · värden med egna mallar';
});

test('Hiss-O-Matic kraschar: nödläget stannar på varje våning utan tilldelningar, omstarten stoppar hissarna och allt går igen', () => {
  const out = [];
  for (const [seed, at, mode] of [[3, 9, 'nod'], [4, 12, 'boot'], [5, 17.3, null], [8, 8.4, null]]) {
    sim(seed, { chief: mode === null });
    runUntil(at);
    assert(act('trigger', 'crash') === true, `frö ${seed}: gick inte att framkalla`);
    const w = watcher();
    { const b = w.before(); step(DT); w.check(b); }
    if (mode) assert(act('crash', mode), `frö ${seed}: valet ${mode} gick inte`);
    let g = 0, assigned = 0, skipped = 0, boarded = 0, frozen = 0, booted = false;
    const sweeping = new Set();
    while (S.crash && ++g < 600 / DT) {
      const ph = S.crash.ph, pos0 = S.elevators.map(e => e.pos);
      const b = w.before(); step(DT); w.check(b);
      if (ph === 'nod' && S.crash && S.crash.ph === 'nod') {
        for (const p of S.people) if (p.state === 'wait' && p.assigned !== null && !keyed(p) && !prio(p)) assigned++;
        // en hiss i nödläge kör aldrig förbi en våning den får stanna på, utom när den är full (räknas från första stoppet)
        for (const e of S.elevators) {
          if (!crashRun(e)) { sweeping.delete(e.id); continue; }
          if (e.state === 'doors') sweeping.add(e.id);
          const a = Math.min(pos0[e.id], e.pos), z = Math.max(pos0[e.id], e.pos);
          if (sweeping.has(e.id) && !isFull(e)) for (const f of e.stops) if (f > a + 1e-3 && f < z - 1e-3 && allowedPos(e, f)) skipped++;
        }
      }
      if (ph === 'boot' && S.crash && S.crash.ph === 'boot') { booted = true; for (const e of S.elevators) if (e.mode === 'normal' && e.state === 'moving' && e.v > 0) frozen++; }
      boarded += S.people.filter(p => p.state === 'boarding').length > 0 ? 1 : 0;
    }
    assert(!S.crash, `frö ${seed}: kraschen tog aldrig slut`);
    assert(!assigned, `frö ${seed}: ${assigned} väntande fick en hiss tilldelad trots att styrsystemet låg nere`);
    assert(!skipped, `frö ${seed}: en hiss i nödläge åkte förbi en våning ${skipped} gånger`);
    assert(!frozen, `frö ${seed}: en hiss rörde sig under omstarten`);
    assert(boarded > 0, `frö ${seed}: ingen klev på under kraschen`);
    // efteråt fördelas hissarna igen
    for (let i = 0; i < 20 / DT; i++) step(DT);
    assert(S.people.some(p => p.state === 'wait' && p.assigned !== null) || !S.people.some(p => p.state === 'wait'), `frö ${seed}: ingen fick en hiss efteråt`);
    const f = newInvariantFails(w, `frö ${seed}`);
    assert(!f.length, f.join('; '));
    out.push(`${Math.round(g * DT)} s${booted ? ' (omstart)' : ''}`);
  }
  return out.join(' · ');
});

test('Tåget står i tunneln: inga tåg medan det står still, bussarna tömmer perrongen och tåget kommer med en klump', () => {
  const out = [];
  for (const [seed, at, mode] of [[3, 17, 'wait'], [4, 16.5, 'bus'], [5, 8, null]]) {
    sim(seed, { chief: mode === null });
    runUntil(at);
    while (!tunnelPossible()) step(DT);
    assert(act('trigger', 'tunnel') === true, `frö ${seed}: gick inte att framkalla`);
    const w = watcher();
    if (mode) assert(act('tunnel', mode), `frö ${seed}: valet ${mode} gick inte`);
    let g = 0, trainWhileStuck = false, platAfterBus = 0;
    const trains0 = S.stats.trains;
    while (S.tunnel && ++g < 600 / DT) {
      const b = w.before(); step(DT); w.check(b);
      if (S.tunnel && S.tunnel.ph === 'stuck') {
        if (S.train && S.train.state !== 'out') trainWhileStuck = true;
        if (S.tunnel.mode === 'bus') platAfterBus = Math.max(platAfterBus, onPlatform().length);
      }
    }
    assert(!S.tunnel, `frö ${seed}: tåget kom aldrig`);
    assert(!trainWhileStuck, `frö ${seed}: ett tåg kom in medan tåget stod i tunneln`);
    assert(!platAfterBus, `frö ${seed}: ${platAfterBus} stod kvar på perrongen fast bussarna var insatta`);
    assert(S.stats.trains === trains0 + 1, `frö ${seed}: ${S.stats.trains - trains0} tåg kom in`);
    const f = newInvariantFails(w, `frö ${seed}`);
    assert(!f.length, f.join('; '));
    out.push(`${Math.round(g * DT)} s${mode ? `, ${mode}` : ''}, ${S.train ? S.train.n : 0} av tåget`);
  }
  return out.join(' · ');
});

test('Panik i hissen: korgen tvärstannar, larmet ringer – vevas ner eller lagas med dem i och stannar där hen tryckte', () => {
  const out = [];
  for (const [seed, at, mode] of [[3, 8.5, 'talk'], [4, 9, 'crank'], [6, 17.2, null]]) {
    sim(seed, { chief: mode === null });
    runUntil(at);
    let g = 0;
    while (!panicPossible() && ++g < 200 / DT) step(DT);
    assert(act('trigger', 'panic') === true, `frö ${seed}: gick inte att framkalla`);
    const w = watcher();
    g = 0;
    while (S.panic && S.panic.ph === 'wait' && ++g < 60 / DT) { const b = w.before(); step(DT); w.check(b); }
    assert(S.panic && S.panic.ph === 'on', `frö ${seed}: korgen tvärstannade aldrig`);
    const P = S.panic, e = S.elevators[P.car];
    if (mode) assert(act('panic', mode), `frö ${seed}: valet ${mode} gick inte`);
    let rideStops = 0;
    g = 0;
    while (S.panic && ++g < 900 / DT) {
      const ph = S.panic.ph, st = e.state;
      const b = w.before(); step(DT); w.check(b);
      if (ph === 'ride' && st !== 'doors' && e.state === 'doors') rideStops++;
    }
    assert(!S.panic, `frö ${seed}: paniken tog aldrig slut`);
    assert(P.alarms > 0, `frö ${seed}: larmet ringde aldrig`);
    assert(!e.passengers.some(p => p.id === P.who) || e.mode === 'normal', `frö ${seed}: hen sitter kvar`);
    const f = newInvariantFails(w, `frö ${seed}`);
    assert(!f.length, f.join('; '));
    out.push(`${e.name} ${Math.round(P.onT)} s, ${P.alarms} larm, ${P.mode}${rideStops ? `, ${rideStops} stopp efteråt` : ''}`);
  }
  return out.join(' · ');
});

test('Firmafesten: gästerna kommer med ballonger, tårtan åker varuhissen, ballongerna fastnar i dörrarna och alla går tillbaka', () => {
  const out = [];
  for (const [seed, at, mode] of [[3, 14, 'varu'], [4, 15, 'alla'], [5, 14.5, null]]) {
    sim(seed, { chief: mode === null });
    runUntil(at);
    let g = 0;
    while (!partyPossible() && ++g < 200 / DT) step(DT);
    assert(act('trigger', 'party') === true, `frö ${seed}: gick inte att framkalla`);
    assert(act('trigger', 'party') !== true, `frö ${seed}: två fester samma dygn`);
    const P = S.party, w = watcher();
    if (mode) assert(act('party', mode), `frö ${seed}: valet ${mode} gick inte`);
    let maxThere = 0, cakeIn = '', balloonsOutside = 0;
    g = 0;
    while (S.party && ++g < 900 / DT) {
      const b = w.before(); step(DT); w.check(b);
      if (!S.party) break;
      maxThere = Math.max(maxThere, P.guests.filter(id => S.people.some(p => p.id === id && p.floor === P.f && p.state === 'office')).length);
      const c = S.people.find(p => p.id === P.cake);
      if (c && c.state === 'ride' && c.cargo && c.car && !cakeIn) cakeIn = c.car.name;
      if (P.mode === 'varu') for (const e of S.elevators) if (!e.freight && e.passengers.some(balloons)) balloonsOutside++;
    }
    assert(!S.party, `frö ${seed}: festen tog aldrig slut`);
    assert(maxThere >= Math.min(3, P.guests.length), `frö ${seed}: bara ${maxThere} gäster kom fram`);
    assert(P.caked && cakeIn === 'V', `frö ${seed}: tårtan ${P.caked ? `åkte ${cakeIn}` : 'kom aldrig fram'}`);
    assert(!balloonsOutside, `frö ${seed}: ballonger i en vanlig hiss fast de skulle ta varuhissen`);
    assert(!S.people.some(p => p.party), `frö ${seed}: någon är fortfarande gäst`);
    const f = newInvariantFails(w, `frö ${seed}`);
    assert(!f.length, f.join('; '));
    out.push(`${P.guests.length} gäster på ${fl(P.f)} (${P.mode}), fast ${P.stuck}×, poff ${P.popped}`);
  }
  return out.join(' · ');
});

test('Rulltrappan stannar: folk går i den långsamt eller tar nedre däcket när den är avspärrad, och vaktmästaren startar den', () => {
  const out = [];
  for (const mode of ['walk', 'close']) {
    sim(3, { roll: 'mjuk', incLevel: 'av' });
    while (hour() < 8) step(DT);
    assert(act('trigger', 'rulltrappa') === true, `${mode}: gick inte att framkalla`);
    assert(S.rulltrappa && S.rulltrappa.ph === 'stopp', `${mode}: S.rulltrappa sattes inte`);
    assert(act('rulltrappa', mode), `${mode}: valet gick inte`);
    const jan = S.rulltrappa.jan;
    let g = 0, slow = 0, onAfterClose = 0, viaMezz = 0;
    const was = new Set(S.people.filter(p => p.escalator).map(p => p.id));
    while (S.rulltrappa && ++g < 600 / DT) {
      step(DT);
      for (const p of S.people) {
        if (!p.escalator || p.state !== 'instairs') continue;
        if ((p.escT || 0) > 3) slow++;
        if (mode === 'close' && !was.has(p.id)) onAfterClose++;
      }
      if (mode === 'close') viaMezz += S.people.filter(p => p.floor === LOBBY && p.dest === MEZZ && p.goal !== MEZZ && p.state !== 'ride').length;
    }
    assert(!S.rulltrappa, `${mode}: rulltrappan startades aldrig igen`);
    assert(!S.people.some(p => p.id === jan && p.duty && p.duty.kind === 'rulltrappa'), `${mode}: vaktmästaren blev kvar på uppdraget`);
    if (mode === 'walk') assert(slow > 0, 'ingen gick i den stillastående rulltrappan (långsammare än när den rullar)');
    else assert(!onAfterClose && !viaMezz, `avspärrad: ${onAfterClose} steg i rulltrappan, ${viaMezz} på väg till mellanplanet`);
    out.push(`${mode} ${Math.round(g * DT)} s`);
  }
  return out.join(' · ');
});

test('Rulltrappan stannar: driftchefen låter folk gå i den i rusningen och spärrar av den när det är lugnt', () => {
  const out = [];
  for (const [h, want] of /** @type {[number, string][]} */ ([[8, 'walk'], [11, 'close']])) {
    sim(3, { roll: 'mjuk', incLevel: 'av', chief: true });
    while (hour() < h) step(DT);
    assert(act('trigger', 'rulltrappa') === true, `kl ${h}: gick inte att framkalla`);
    let g = 0;
    while (S.rulltrappa && !S.rulltrappa.mode && ++g < 30 / DT) step(DT);
    assert(S.rulltrappa && S.rulltrappa.by === 'chief', `kl ${h}: driftchefen bestämde inget`);
    // (blir det för trångt i rulltrappan spärrar chefen av den – det får hända i rusningen)
    assert(S.rulltrappa.mode === want, `kl ${h}: ${S.rulltrappa.mode}, väntade ${want}`);
    out.push(`kl ${h}: ${want}`);
  }
  return out.join(' · ');
});

test('Språket: svenska är standard, loggen och dagböckerna blir engelska och svenska visar allt som det är', () => {
  assert(getLang() === 'sv', `standardspråket är ${getLang()}`);
  setLang('en');
  // varje engelsk mall har samma värden som den svenska
  const ph = t => (t.match(/\{\w+\}/g) || []).sort().join();
  const bad = Object.entries(EN_TEXTS).filter(([sv, en]) => en && ph(sv) !== ph(en));
  assert(!bad.length, `fel värden i ${bad.length} mallar, t.ex. ${bad.slice(0, 2).map(b => b.join(' → ')).join(' | ')}`);
  // ett kaosdygn med rundvisning och kupp: allt som skrivs i loggen och dagböckerna översätts
  sim(3, { roll: 'mjuk', incLevel: 'kaos', chief: true, tempo: 'kort' });
  const lines = new Set();
  let t = 0;
  while (hour() < 29.5) {
    step(DT);
    if (++t % 30 === 0) { for (const l of S.log.slice(0, 20)) lines.add(l.text); for (const p of S.people) if (p.hist[0]) lines.add(p.hist[0].text); }
    if (t === 30 * 120) act('visning', 'start');
    if (t === 30 * 500) act('trigger', 'heist');
  }
  const names = new Set([...NAMES, ...CAST.map(c => c.name), ...CREW.map(c => c.name), 'Gästen', 'Stig', 'Ronny', 'Roger', 'Tompa', 'Benke', 'Jojje']);
  const strip = x => x.replace(/\p{Lu}[\p{L}-]*/gu, w => (names.has(w) ? '' : w))
    .replace(/Guldbanken|Glada Tanden Tandvård|Spelstudio|Rymdkakan|Reklambyrå|Kvarnström|Advokater|Modemkungen|Vovve|Laboratorium|Fasad & Fönster|Lyft & Bär|Klart Glas|Tornplan T-bana|Svettis|Kontorsservice|Hiss-O-Matic/g, '');
  const swedish = x => /[åäöÅÄÖ]|\b(och|är|på|med|för|går|hiss|våning|inte|kliver|ska)\b/.test(strip(x));
  const all = [...lines], left = all.filter(x => swedish(tr(x)));
  assert(left.length <= all.length * 0.01, `${left.length} av ${all.length} texter är kvar på svenska, t.ex.\n    ${left.slice(0, 8).join('\n    ')}`);
  // trasig engelska: ett ord som inte finns i någon engelsk mall men är ett som finns + en svensk ändelse
  // ("on their owna", "3 incidenter") – en svensk ändelse som eget värde (`själv${n > 1 ? 'a' : ''}`), se CLAUDE.md
  const vocab = new Set(Object.values(EN_TEXTS).join(' ').toLowerCase().match(/[a-z]+/g));
  const glued = w => !vocab.has(w) && ['a', 'ar', 'er', 'or', 'na', 'en', 'et'].some(s => w.endsWith(s) && vocab.has(w.slice(0, -s.length)) && w.length - s.length > 2);
  const broken = all.map(x => tr(x)).filter(x => (strip(x).toLowerCase().match(/[a-z]+/g) || []).some(glued));
  assert(!broken.length, `${broken.length} engelska texter med en svensk ändelse på ett engelskt ord, t.ex.\n    ${broken.slice(0, 6).join('\n    ')}`);
  // ett inledande värde sväljer inte en avskiljare ("TB · 2 stopp …" är inte "{0} stopp …" med "TB · 2"),
  // och " + " delar en text (hissens nästa stopp: "Isak ska av + hämtar Zainab ▼")
  assert(tr('Rutt: P2 → TB · målet efter 2 stopp') === 'Route: P2 → TB · destination after 2 stops', `rutten: ${tr('Rutt: P2 → TB · målet efter 2 stopp')}`);
  assert(!swedish(tr('Isak ska av + hämtar Zainab ▼')), `nästa stopp: ${tr('Isak ska av + hämtar Zainab ▼')}`);
  // svenska: ingenting översätts
  setLang('sv');
  const same = all.every(x => tr(x) === x);
  assert(same, 'på svenska ändrades en text');
  return `${Object.keys(EN_TEXTS).length} mallar · ${all.length} texter, ${left.length} kvar på svenska`;
});

test('Rytmen i huset: engångsljuden hamnar på musikens sextondelar', () => {
  const near = (a, b) => Math.abs(a - b) < 1e-9;
  assert(near(onGrid(10, null), 10.02), 'utan musik ska ljudet låta genast');
  const g = { next: 10.2, step: 5, st: 0.125 };
  for (const now of [9.5, 9.99, 10.0, 10.18, 10.31, 11.7]) {
    const t = onGrid(now, g), k = (t - g.next) / g.st;
    assert(t >= now + 0.02 - 1e-9, `kl ${now}: ${t} är för tidigt`);
    assert(t < now + 0.02 + g.st + 1e-9, `kl ${now}: ${t} väntar mer än en sextondel`);
    assert(near(k, Math.round(k)), `kl ${now}: ${t} ligger inte i rutnätet`);
  }
  // swing: varannan åttondel kommer sent, och ljudet hamnar på den svängda tiden
  const sw = { next: 10, step: 0, st: 0.1, swing: 0.5 };
  assert(near(onGrid(10.13, sw), 10.25), `svängd åttondel: ${onGrid(10.13, sw)}`);
  assert(near(onGrid(10.21, sw), 10.25), `svängd åttondel, sent: ${onGrid(10.21, sw)}`);
  assert(near(onGrid(10.26, sw), 10.3), `efter den svängda: ${onGrid(10.26, sw)}`);
  return 'rutnät, swing och utan musik';
});

test('Husmusiken: alla stycken går att lägga ut och dygnet har musik i varje del', () => {
  // noterna i scoreData.js: varje ton finns, ligger inom takten och har ett instrument (layout kastar annars)
  const out = [];
  for (const [k, P] of Object.entries(PIECES)) {
    const ev = layout(P);
    assert(ev.length === P.bars.length * P.bar, `${k}: fel längd`);
    const n = ev.flat().filter(e => e.f.length).length;
    assert(n > P.bars.length, `${k}: nästan inga toner`);
    for (const e of ev.flat()) for (const f of e.f) assert(f > 40 && f < 2000, `${k}: tonen ${f.toFixed(0)} Hz är orimlig`);
    for (const a of P.ans) assert(hz(a) > 0, `${k}: svaret ${a}`);
    out.push(`${k} ${n}`);
  }
  for (const c of Object.values(CUES)) for (const [, n] of c) assert(hz(n) > 0, `inslaget ${n}`);
  // dygnets delar: rusning, lunch, kväll och natt får var sitt stycke
  const parts = new Set();
  for (let h = 6; h < 30; h += 0.25) { const p = partOf(h, trafficMode(h)); assert(PIECES[p], `kl ${h}: ${p}`); parts.add(p); }
  for (const p of ['rag', 'waltz', 'jazz', 'lounge', 'box']) assert(parts.has(p), `${p} spelas aldrig`);
  return out.join(' · ');
});

// ---------- Rättade fel ----------
// (ett test per fel som har rättats: varje test fallerar med felet kvar)
test('Nattpersonalen: natteknikerns kaffe i entrén och väktarens runda är ingen hemgång – de går hem när passet är slut', () => {
  const out = [];
  for (const seed of some([7, 3], 1)) {
    sim(seed);
    /** @type {Map<number, Person>} */
    const night = new Map();
    let wrong = '';
    while (hour() < 26.9) {
      step(DT);
      for (const p of S.people) if (p.role === 'nattekniker' || p.role === 'väktare') {
        night.set(p.id, p);
        if (p.leaving && p.why !== 'Passet är slut – går hem' && !wrong) wrong = `${p.role} ${p.name} kl ${clockStr()}: ${p.why}`;
      }
    }
    const gone = [...night.values()].filter(p => !S.people.includes(p)).map(p => `${p.role} ${p.name} (${p.why})`);
    assert([...night.values()].some(p => p.role === 'nattekniker'), `frö ${seed}: ingen nattekniker`);
    assert(!wrong, `frö ${seed}: på väg ut ur huset mitt i passet – ${wrong}`);
    assert(!gone.length, `frö ${seed}: gick hem före kl 03: ${gone.join(', ')}`);
    out.push(`frö ${seed}: ${night.size} i nattpersonalen kvar kl 03`);
  }
  return out.join(' · ');
});
test('Slumpströmmar: stamgästerna och hundägarnas ärende är desamma med alla styrlogiker (även med incidenter)', () => {
  const SPA = floorWith('spa');
  /** @param {number} seed @param {string} strategy @param {string} inc @param {number} until */
  const who = (seed, strategy, inc, until) => {
    sim(seed, { strategy, incLevel: inc });
    const seen = new Set(), cast = [], dog = [];
    while (hour() < until) {
      step(DT);
      for (const p of S.people) if (!seen.has(p.id)) {
        seen.add(p.id);
        if (p.cast && p.kind === 'emp') cast.push(`${S.t.toFixed(2)}:${p.cast}:${p.kg}:${p.patience}:${p.fit}:${p.space}:${p.polite}`);
        if (p.kind === 'vis' && p.goal === SPA) dog.push(`${S.t.toFixed(2)}:${p.cargo ? p.cargo.kind : '-'}:${p.why}`);
      }
    }
    return { cast: cast.join(' '), dog: dog.join(' '), nc: cast.length, nd: dog.length };
  };
  const out = [];
  for (const seed of some([2, 3], 1)) {
    const a = who(seed, 'smart', 'kaos', 9), b = who(seed, 'nearest', 'kaos', 9);
    assert(a.nc > 0, `frö ${seed}: inga stamgäster före kl 9`);
    assert(a.cast === b.cast, `frö ${seed}: stamgästerna skiljer sig mellan smart och närmast:\n${a.cast}\n${b.cast}`);
    out.push(`frö ${seed}: ${a.nc} stamgäster`);
  }
  for (const seed of some([1, 2, 3], 1)) {
    const a = who(seed, 'smart', 'av', 18), b = who(seed, 'nearest', 'av', 18);
    assert(a.nd > 0, `frö ${seed}: inga hundägare`);
    assert(a.dog === b.dog, `frö ${seed}: hundägarnas ärenden skiljer sig mellan smart och närmast:\n${a.dog}\n${b.dog}`);
    out.push(`frö ${seed}: ${a.nd} hundägare`);
  }
  return out.join(' · ');
});
test('Besökare med ett ärende: kvällspasset och takterrassen – ingen får ärendet till ett annat mål när det har stängt', () => {
  const GYM = floorWith('aerobic'), ROOF = floorWith('roof');
  const WHY = /** @type {Record<string, number>} */ ({ 'Kvällspass på Svettis': GYM, 'Utsikt från takterrassen': ROOF });
  let n = 0;
  for (const seed of some([6, 5, 1], 1)) {
    sim(seed, { incLevel: 'av' });
    const seen = new Set();
    while (hour() < 21) {
      step(DT);
      for (const p of S.people) if (!seen.has(p.id)) {
        seen.add(p.id);
        if (!(p.why in WHY)) continue;
        n++;
        assert(p.goal === WHY[p.why], `frö ${seed} kl ${hour().toFixed(2)}: ${p.name} har ärendet ”${p.why}” men ska till ${fl(p.goal)}`);
      }
    }
  }
  // ett mål som har stängt: besökaren får ett annat mål, med det målets ärende
  sim(6, { incLevel: 'av' });
  runUntil(20.2);
  const v = spawnVisitor(LOBBY, -30, GYM, 'Kvällspass på Svettis');
  assert(!v || (v.goal !== GYM && v.why !== 'Kvällspass på Svettis'), `efter stängning: ärendet ”${v && v.why}” till ${v && fl(v.goal)}`);
  assert(n > 3, `bara ${n} besökare med ett ärende`);
  return `${n} besökare till Svettis och takterrassen – alla till rätt våning`;
});
test('Rulltrappan spärras av: den som är på väg dit vänder och väljer om – ingen kliver in i den avspärrade', () => {
  let walking = 0;
  for (const seed of some([1, 2, 3, 4], 2)) {
    sim(seed, { incLevel: 'av' });
    runUntil(8.2);
    let g = 0;
    while (!S.people.some(p => p.escalator && p.state === 'stairs') && ++g < 3000) step(DT);
    assert(act('trigger', 'rulltrappa') === true && act('rulltrappa', 'close'), `frö ${seed}: gick inte att spärra av rulltrappan`);
    const inside = new Set(S.people.filter(p => p.escalator && p.state === 'instairs').map(p => p.id));
    walking += S.people.filter(p => p.escalator && p.state === 'stairs').length;
    const t0 = S.t;
    let entered = 0;
    while (S.rulltrappa && S.t - t0 < 60) {
      step(DT);
      if (S.rulltrappa && S.rulltrappa.mode === 'close') for (const p of S.people) if (p.escalator && p.state === 'instairs' && !inside.has(p.id)) entered++;
    }
    assert(!entered, `frö ${seed}: någon klev in i den avspärrade rulltrappan (${entered} steg)`);
  }
  assert(walking > 0, 'ingen var på väg till rulltrappan när den spärrades av');
  return `${walking} på väg till rulltrappan vände`;
});
test('Mjukt dygnsskifte mitt i en brand: trappresorna räknas över skiftet (aldrig negativt)', () => {
  sim(3, { roll: 'mjuk', chief: true, incLevel: 'av' });
  runTo(1, 29.5);
  const s0 = S.stats.stairs;
  act('trigger', 'fire', 9);
  assert(S.fire, 'branden gick inte att framkalla');
  runTo(2, 6);
  const y = S.yesterday.stats.stairs;
  let g = 0;
  while (S.fire && ++g < 600 / DT) step(DT);
  assert(!S.fire, 'branden släcktes aldrig');
  const ev = S.stats.events.find(e => e.type === 'fire');
  const text = ev ? JSON.stringify(ev) : [...S.notices].map(n => n.text).find(t => /Branden på våning/.test(t)) || '';
  const want = y - s0 + S.stats.stairs;
  assert(!/-\d+ tog trapporna/.test(text), `negativt antal trappresor: ${text}`);
  assert(want > 0 && text.includes(`${want} tog trapporna`), `väntade ${want} trappresor (gårdagens rest + dagens): ${text}`);
  return `${want} tog trapporna över dygnsskiftet`;
});
test('Instängda i brandzonen: teknikern lämnar inte sitt jobb för en hiss som ingen får gå till', () => {
  sim(3, { tempo: 'kort' });
  runUntil(9);
  const A = S.elevators[0];
  let g = 0;
  while (!(A.state === 'doors' && A.door >= 1) && ++g < 3000) step(DT);
  breakDown(A, 'bromsen kärvar');
  const t = () => S.people.find(p => p.role === 'hisstekniker' && p.job === A.id && p.state === 'office' && p.floor === jobFloor(A));
  g = 0;
  while (!t() && ++g < 20000) step(DT);
  const T = t();
  assert(T, 'teknikern kom aldrig fram till jobbet');
  /** @type {Elevator|undefined} */
  let B;
  g = 0;
  while (!B && ++g < 20000) {
    step(DT);
    B = S.elevators.find(e => e !== A && e.mode === 'normal' && e.state === 'moving' && e.passengers.length && e.pos > 9.3 && e.pos % 1 > 0.4 && e.pos % 1 < 0.7);
  }
  assert(B, 'ingen hiss med folk högt upp');
  trapBreak(B);
  startFire(jobFloor(B) + 1);
  assert(inFireZone(jobFloor(B)), 'den instängda hissen står inte i brandzonen');
  const w0 = T.workT;
  for (let i = 0; i < 40; i++) {
    step(DT);
    assert(T.job === A.id, `teknikern lämnade ${A.name} för ${B.name} i brandzonen (job ${T.job})`);
  }
  assert(T.workT > w0, 'teknikern arbetar inte på sitt jobb');
  return `${T.name} lagar ${A.name} medan ${B.name} står i brandzonen`;
});
test('Strömmen tillbaka: de som sitter fast i en korg som tvärstannat sitter kvar (tiden och humöret följer med)', () => {
  sim(3, { tempo: 'kort' });
  runUntil(8.5);
  /** @type {Elevator|undefined} */
  let B;
  let g = 0;
  while (!B && ++g < 20000) { step(DT); B = S.elevators.find(e => e.mode === 'normal' && e.state === 'moving' && e.passengers.length && e.pos % 1 > 0.4 && e.pos % 1 < 0.7 && e.pos > 1); }
  assert(B, 'ingen hiss i rörelse med folk');
  trapBreak(B);
  const p = B.passengers[0];
  for (let i = 0; i < 30 / DT; i++) step(DT);
  const t0 = p.trapT || 0;
  assert(t0 > 25 && p.mood === 2, `sitter inte fast som väntat (${t0.toFixed(1)} s, humör ${p.mood})`);
  startOutage(); step(DT); endOutage(); step(DT);
  assert(B.mode === 'broken' && B.passengers.includes(p), 'korgen blev hel av strömmen');
  assert((p.trapT || 0) >= t0 && p.mood === 2, `strömmen nollställde de instängdas tid (${(p.trapT || 0).toFixed(1)} s, humör ${p.mood})`);
  return `${p.name} har suttit fast ${p.trapT.toFixed(0)} s`;
});
test('Utpekat hissfel eller het motor: en hiss som inte längre kan drabbas byts inte mot en annan', () => {
  sim(5, { tempo: 'kort' });
  runUntil(9);
  const tgt = S.elevators.find(e => e.mode === 'normal' && !e.freight);
  assert(tgt, 'ingen hiss i drift');
  tgt.hold = true;
  const bad = () => S.elevators.filter(e => e.breakNext || e.trapNext || e.mode === 'broken').length;
  const hot = () => S.elevators.filter(e => e.heat >= 1).length;
  const b0 = bad(), h0 = hot();
  assert(triggerFault(tgt) === false, 'hissfelet gick till en annan hiss');
  assert(triggerHeat(tgt) === false, 'den heta motorn gick till en annan hiss');
  assert(bad() === b0 && hot() === h0, `en annan hiss drabbades (${b0} → ${bad()} trasiga, ${h0} → ${hot()} heta)`);
  tgt.hold = false;
  assert(triggerFault(tgt) === true && (tgt.breakNext || tgt.trapNext || tgt.mode === 'broken'), 'hissen som kan drabbas fick inget fel');
  return 'den utpekade hissen eller ingen';
});
test('Brand + spärrad zon strax ovanför entrén: ingen hiss parkerar på en spärrad våning (pendlar inte dit och tillbaka)', () => {
  const out = [];
  for (const off of [1, 2]) {
    sim(7, { tempo: 'kort' }); runUntil(10.5);
    startFire(LOBBY + off, false); setFireMode('zone');
    const prev = S.elevators.map(e => e.parkTarget);
    let parks = 0, bad = '', g = 0;
    while (S.fire && ++g < 300 / DT) {
      step(DT);
      S.elevators.forEach((e, i) => {
        if (e.parkTarget !== null && prev[i] === null) { parks++; if (!allowedPos(e, e.parkTarget) && !e.zoneLock) bad = `${e.name} till ${fl(e.parkTarget)}`; }
        prev[i] = e.parkTarget;
      });
    }
    assert(!bad, `brand på ${fl(LOBBY + off)}: ${bad} som är spärrad`);
    assert(parks < 12, `brand på ${fl(LOBBY + off)}: hissarna fick ${parks} parkeringsmål (pendlar)`);
    out.push(`${fl(LOBBY + off)}: ${parks} parkeringar`);
  }
  return out.join(' · ');
});
test('Brand + spärrad zon: dubbeldäckaren får ingen (omfördelning, öppen korg eller hallanrop) när ena däcket skulle stå i zonen', () => {
  const out = [];
  for (const strategy of ['smart', 'buttons']) {
    let bad = 0, badCall = 0, ex = '';
    for (const seed of some(strategy === 'smart' ? [1, 2, 3, 4] : [8, 10], 1)) {
      sim(seed, { strategy, incLevel: 'av' });
      runUntil(12);
      startFire(idx('8'), false); setFireMode('zone');
      const t0 = S.t, prev = new Map(S.people.map(p => [p.id, p.assigned]));
      while (S.fire && S.t < t0 + 120) {
        step(DT);
        for (const p of S.people) {
          const a = p.assigned, was = prev.get(p.id);
          prev.set(p.id, a);
          if (strategy === 'buttons' || p.state !== 'wait' || a === null || a === was) continue;
          const e = S.elevators[a];
          if (e.deck2 && (!allowedPos(e, posOf(e, p.floor)) || !allowedPos(e, posOf(e, p.dest)))) { bad++; ex ||= `frö ${seed}: ${p.name} ${fl(p.floor)}→${fl(p.dest)} fick ${e.name}`; }
        }
        // (KNAPPAR: anropen och hämtningarna – styrningen vet inte vart folk ska)
        if (strategy === 'buttons') for (const c of Object.values(S.calls)) {
          if (c.car === null) continue;
          const e = S.elevators[c.car];
          if (!allowedPos(e, posOf(e, c.f))) { badCall++; ex ||= `frö ${seed}: anropet på ${fl(c.f)} gick till ${e.name}`; }
        }
      }
    }
    assert(!bad && !badCall, `${strategy}: ${bad} tilldelningar och ${badCall} anrop till en dubbeldäckare med ett däck i zonen (${ex})`);
    out.push(`${strategy} ok`);
  }
  return out.join(' · ');
});
test('Ambulansen: en avslutad ambulans hindrar inte nästa dygns, och patientens bil kör ut ur garaget', () => {
  sim(4, { incLevel: 'av' });
  runUntil(10);
  S.medicAt = null;
  const ok = S.people.filter(p => p.state === 'office' && (p.kind === 'emp' || p.kind === 'vis') && !p.cast && !p.vip && !p.role && p.floor !== LOBBY && !p.collapsed);
  const pat = ok.find(p => p.auto);
  assert(pat, 'ingen som kom med bil sitter inne');
  const car = pat.auto;
  // (bara den med bil kan svimma)
  for (const p of ok) if (p !== pat) p.collapsed = true;
  assert(startMedical(), 'ingen svimmade');
  for (const p of ok) if (p !== pat) p.collapsed = false;
  assert(S.medic && S.medic.pid === pat.id, 'fel person svimmade');
  runUntil(29.5);
  assert(S.medic.state === 'done' && S.medic.taken, `patienten bars aldrig ut (${S.medic.state})`);
  assert(car.state !== 'parked', 'patientens bil står kvar i garaget utan ägare');
  // mjukt dygnsskifte: den avslutade ambulansen glöms, en pågående följer med
  const done = S.medic;
  visitsRoll();
  assert(S.medic === null, 'en avslutad ambulans följde med till nästa dygn (dygnets ambulans kan inte komma)');
  const A = { ...done, state: 'transport' };
  S.medic = A;
  visitsRoll();
  assert(S.medic === A, 'en pågående ambulans försvann vid dygnsskiftet');
  return `${pat.name}s bil: ${car.state}`;
});
test('Kuppen: driftchefen tar tillbaka insatsledarens beslut, och skåpbilen kör ut innan kuppen är över', () => {
  sim(3, { chief: true });
  runUntil(14);
  assert(act('trigger', 'heist') === true, 'kuppen gick inte att framkalla');
  let g = 0;
  while (!(S.heist && S.heist.police) && ++g < 900 / DT) step(DT);
  assert(S.heist && S.heist.police, 'polisen kom aldrig');
  for (let i = 0; i < 15 / DT; i++) step(DT);
  assert(act('heist', 'tak') && act('heist', 'stop'), 'spelarens val gick inte');
  assert(S.heist.plan === 'tak' && S.heist.train === 'stop', 'spelarens val gällde inte');
  act('chiefBack', 'heist');
  for (let i = 0; i < 30 / DT; i++) step(DT);
  assert(S.heist, 'kuppen tog slut för tidigt');
  assert(S.heist.plan !== 'tak' && S.heist.train === 'go', `spelarens val gäller fortfarande (plan ${S.heist.plan}, tåg ${S.heist.train})`);
  assert(!S.chief.dec.heist || S.chief.dec.heist.by !== 'player', 'beslutet är fortfarande spelarens');
  const back = `plan ${S.heist.plan}, tåg ${S.heist.train}`;
  // skåpbilen kör ut (förbi gatans kant) innan kuppen räknas som över
  let lastX = 0, lastVan = '';
  g = 0;
  while (S.heist && ++g < 1200 / DT) { lastX = S.heist.vanX; lastVan = S.heist.van; step(DT); }
  assert(!S.heist, 'kuppen tog aldrig slut');
  // (sista steget: bilen passerar gatans kant, x < −300, och kuppen är över – inte medan den står kvar vid lastkajen)
  assert(lastVan === 'out' && lastX < -250, `kuppen var över med skåpbilen kvar (${lastVan}, x ${lastX.toFixed(0)})`);
  return `tillbaka hos insatsledaren: ${back} · skåpbilen ute`;
});
test('Hiss-O-Matic kraschar: en hiss som vänds tillbaka till våningen den nyss lämnade stannar där', () => {
  // Expressen har inga stopp mellan E och 6: vänds den på vägen upp (en brandåterkallning som blir zonläge) kommer
  // den tillbaka till E utan att ha stannat någon annanstans – nödläget släppte då stoppet precis före målet.
  sim(3);
  runUntil(9);
  assert(act('trigger', 'crash') === true && act('crash', 'nod'), 'nödläget gick inte att framkalla');
  const e = S.elevators.find(x => x.name === 'X1');
  let g = 0;
  while (!(crashRun(e) && e.state === 'moving' && e.floor === LOBBY && e.dir === 1 && e.pos > LOBBY + 1.5) && ++g < 400 / DT) step(DT);
  assert(S.crash && crashRun(e) && e.floor === LOBBY && e.pos > LOBBY + 1.5, `X1 lämnade aldrig E uppåt i nödläget (läge ${e.pos.toFixed(2)}, ${e.state})`);
  // som efter återkallningen: på väg ner mot E igen, i sista biten av inbromsningen (läget och farten ur dygnet där
  // det hände: frö 42, dag 170 med en buss per dygn – 0,0009 våning kvar)
  e.dir = -1; e.pos = LOBBY + 0.0009; e.v = 0.15; e.target = LOBBY; e.targetKind = 'stop'; e.carCalls.add(LOBBY);
  let low = e.pos;
  for (g = 0; e.state === 'moving' && g < 60 / DT; g++) { step(DT); low = Math.min(low, e.pos); }
  assert(e.state === 'doors' && e.pos === LOBBY && low >= LOBBY - 1e-6, `X1 stannade inte på E: ${e.state} på ${e.pos.toFixed(3)}, som lägst ${low.toFixed(3)}`);
  return 'stannade på E';
});
test('Hiss-O-Matic kraschar under ambulansen: förturen behåller sin hiss och VIP-låset', () => {
  let n = 0;
  for (const seed of some([1, 2, 3, 4], 2)) {
    sim(seed, { incLevel: 'av' });
    runUntil(10.5);
    assert(startMedical(), `frö ${seed}: ingen svimmade`);
    /** @type {Elevator|undefined} */
    let e;
    let g = 0;
    const waiting = () => S.people.filter(p => p.medic && p.state === 'wait' && p.assigned !== null);
    while (!(e = S.elevators.find(x => x.vipLock && waiting().some(p => p.assigned === x.id))) && ++g < 600 / DT) step(DT);
    if (!e) continue;
    const before = waiting();
    assert(act('trigger', 'crash') === true, `frö ${seed}: kraschen gick inte att framkalla`);
    step(DT);
    assert(e.vipLock, `frö ${seed}: VIP-låset på ${e.name} släpptes av kraschen`);
    const lost = before.filter(p => p.assigned !== e.id).map(p => p.name);
    assert(!lost.length, `frö ${seed}: ambulanspersonalen tappade sin hiss (${lost.join(', ')})`);
    // förturen får hiss även medan styrsystemet ligger nere (returresan med båren): uppdraget tar ~30 s som utan krasch
    const t0 = S.t;
    g = 0;
    while (S.medic && S.medic.state !== 'done' && ++g < 600 / DT) step(DT);
    assert(S.medic?.state === 'done' && S.t - t0 < 90, `frö ${seed}: ambulansen tog ${(S.t - t0).toFixed(0)} s under kraschen`);
    n++;
  }
  assert(n > 0, 'ambulanspersonalen väntade aldrig på en låst hiss');
  return `${n} ambulanser behöll sin hiss`;
});
test('Hissfel: den som måste kliva av fortsätter samma resa – personalen går inte hem för att målet är utgången', () => {
  let n = 0;
  for (const seed of [1, 2, 3]) {
    sim(seed, { incLevel: 'av' });
    runUntil(7);
    // någon ur personalen på väg till entrén eller lastkajen utan att vara på väg hem: hissen går sönder vid nästa stopp
    /** @type {Person|undefined} */
    let p;
    while (hour() < 20) {
      step(DT);
      p = S.people.find(q => q.state === 'ride' && q.goal === q.exitFloor && !q.leaving && !q.evac && q.car.mode === 'normal' && q.car.passengers.length < 4);
      if (!p) continue;
      const e = p.car, trips = p.trips;
      if (!act('trigger', 'fault', e.id)) continue;
      let g = 0;
      while (p.state === 'ride' && ++g < 90 / DT) step(DT);
      if (e.mode !== 'broken' || p.trips !== trips || p.state === 'ride') continue; // (var framme innan den gick sönder)
      assert(!p.leaving, `frö ${seed}: ${pn(p)} (${p.role || p.kind}) blev på väg hem när ${e.name} gick sönder på ${fl(p.floor)}`);
      n++;
      break;
    }
  }
  assert(n > 0, 'ingen fick kliva av i förtid');
  return `${n} fick kliva av och fortsatte till jobbet`;
});
test('Hissen tas ur drift: den som väntar på den eller är på väg till kön tar en annan väg i stället för trappan', () => {
  const P = EL.findIndex(d => d.facade);
  let vip = 0, walking = 0, max = 0;
  for (const seed of some([1, 2, 3], 1)) {
    for (const st of ['wait', 'toQueue']) {
      sim(seed, { incLevel: 'av', tempo: 'kort' });
      runUntil(st === 'wait' ? 10.5 : 11);
      /** @type {Person|undefined} */
      let p;
      const only = q => !S.elevators.some(e => e.id !== P && e.legs.some(l => l.includes(q.floor) && l.includes(q.dest)) && !e.freight);
      while (hour() < 26 && !(p = S.people.find(q => q.state === st && only(q) && (st === 'wait' ? q.vip && q.assigned === P : q.kind === 'vis')))) step(DT);
      if (!p) continue;
      const from = p.floor, dest = p.dest, t0 = S.t;
      act('carOff', P);
      let g = 0;
      while (p.floor === from && p.dest === dest && !['stairs', 'boarding'].includes(p.state) && ++g < 120 / DT) step(DT);
      assert(p.state !== 'stairs' || p.escalator, `frö ${seed}: ${pn(p)} går i trappan ${fl(from)}→${fl(p.goal)} fast det finns en annan väg`);
      assert(p.dest !== dest, `frö ${seed}: ${pn(p)} står kvar på ${fl(from)} efter ${(S.t - t0).toFixed(0)} s (${st})`);
      if (st === 'wait') { vip++; max = Math.max(max, S.t - t0); assert(S.t - t0 < 20, `VIP:n väntade ${(S.t - t0).toFixed(0)} s på en hiss ur drift`); } else walking++;
    }
  }
  assert(vip > 0 && walking > 0, `ingen att pröva (${vip} VIP, ${walking} på väg till kön)`);
  // en hiss som är borta bara ett ögonblick skickar inte iväg den som nyss ställt sig i kön
  sim(1, { incLevel: 'av', tempo: 'kort' });
  runUntil(11);
  const fresh = () => S.people.find(q => q.state === 'wait' && q.assigned === P && q.waited < 1 && q.patience > 7);
  while (hour() < 20 && !fresh()) step(DT);
  const q = fresh();
  assert(q, 'ingen ställde sig i kön till panoramahissen');
  const d = q.dest;
  act('carOff', P);
  for (let i = 0; i < 3 / DT; i++) step(DT);
  act('carOff', P);
  for (let i = 0; i < 5 / DT && q.state === 'wait'; i++) step(DT);
  assert(q.dest === d, `${pn(q)} bytte väg för ett avbrott på 3 s`);
  return `${vip} VIP bytte väg inom ${max.toFixed(0)} s, ${walking} på väg till kön`;
});
test('Flyttdagen: personalen åker runt varuhissen när den går i oberoende drift', () => {
  sim(2, { incLevel: 'av' });
  runUntil(10);
  assert(act('trigger', 'move'), 'flytten gick inte att framkalla');
  const V = S.elevators.find(e => e.freight);
  let g = 0;
  while (!V.indep && ++g < 600 / DT) step(DT);
  assert(V.indep, 'varuhissen gick aldrig i oberoende drift');
  const p = makePerson('staff', DOCK, 0), to = idx('8');
  const via = legDest(DOCK, to, p);
  assert(S.elevators.some(e => e !== V && e.legs.some(l => l.includes(DOCK) && l.includes(via))), `personalen skickas via ${fl(via)}, dit bara varuhissen går`);
  p.mover = true;
  assert(legDest(DOCK, to, p) === to, 'flyttgubbarna får inte längre åka varuhissen direkt');
  return `${fl(DOCK)}→${fl(to)} via ${fl(via)}`;
});
test('Varuhissen ur drift: den som ställt undan lasten tar vanliga hissar, även när det kräver ett byte', () => {
  let n = 0;
  for (const seed of some([1, 2], 1)) {
    sim(seed, { incLevel: 'av', chief: true });
    runUntil(18);
    act('carOff', S.elevators.findIndex(e => e.freight));
    const had = new Set();
    while (hour() < 27 && n < 2) {
      step(DT);
      for (const p of S.people) {
        if (p.role !== 'städare' && p.role !== 'vaktmästare') continue;
        if (p.state === 'wait' && p.cargo) had.add(p.id);
        else if (had.has(p.id)) {
          had.delete(p.id);
          if (p.cargo || !p.hist.slice(0, 3).some(h => h.text.includes('i förrådet och tar en vanlig hiss'))) continue;
          assert(p.dest === legDest(p.floor, p.goal, p) || p.state === 'stairs', `frö ${seed}: ${pn(p)} på ${fl(p.floor)} väntar på en hiss till ${fl(p.dest)} fast vägen till ${fl(p.goal)} går via ${fl(legDest(p.floor, p.goal, p))}`);
          n++;
        }
      }
    }
  }
  assert(n > 0, 'ingen ställde undan sin last');
  return `${n} ställde undan lasten`;
});
test('Garaget: den som kommer med bil räknas inte som åkande i rulltrappan', () => {
  let cars = 0;
  for (const seed of [4, 5]) {
    sim(seed, { incLevel: 'av' });
    while (hour() < 10) {
      step(DT);
      const p = S.people.find(q => q.escalator && q.state !== 'stairs' && q.state !== 'instairs');
      assert(!p, p && `frö ${seed}: ${pn(p)} räknas i rulltrappan men är i läget ${p.state}`);
    }
    cars += S.stats.carsIn;
  }
  assert(cars > 0, 'ingen kom med bil');
  return `${cars} bilar`;
});
test('Brandzonen: den som måste ut ur en trasig hiss skickas inte ner i trappan vid nästa hissbyte', () => {
  let n = 0;
  for (let seed = 1; seed <= 12 && !n; seed++) {
    sim(seed, { incLevel: 'av', chief: true, roll: 'mjuk', tempo: 'lang' });
    runUntil(8.3);
    act('trigger', 'fire', 14);
    act('fireMode', 'zone');
    const cut = () => S.people.find(p => p.state === 'ride' && p.viaStairs && p.car.mode === 'normal');
    let g = 0;
    while (!cut() && ++g < 60 / DT) step(DT);
    const p = cut();
    if (!p) continue;
    const e = p.car;
    act('trigger', 'fault', e.id);
    g = 0;
    while (p.state === 'ride' && ++g < 90 / DT) step(DT);
    if (p.state === 'ride' || e.mode !== 'broken') continue;
    assert(!p.viaStairs, `frö ${seed}: ${pn(p)} klev av på ${fl(p.floor)} och ska fortfarande ta trappan efter nästa hissresa`);
    n++;
  }
  assert(n > 0, 'ingen med avkortad resa fick kliva av');
  return `${n} klev av`;
});
test('Knappar: fel knapp i korgen är aldrig den som redan lyser (dubbeldäckarna räknas i korgens lägen)', () => {
  let n = 0;
  const old = hooks.pev;
  try {
    for (const seed of some([1, 2, 3], 1)) {
      sim(seed, { incLevel: 'av', strategy: 'buttons', mistakes: 'mycket' });
      hooks.pev = p => {
        const m = /^Kom åt (\S+) också/.exec(p.hist[0].text);
        if (!m) return;
        const e = p.car, f = idx(m[1]);
        assert(posOf(e, f) !== posOf(e, p.dest), `frö ${seed}: ${pn(p)} i ${e.name} kom åt ${m[1]}, samma stopp som målet ${fl(p.dest)}`);
        assert(e.carCalls.has(posOf(e, f)), `frö ${seed}: ${e.name} stannar inte på ${m[1]} fast knappen trycktes`);
        n++;
      };
      while (hour() < 12) step(DT);
    }
  } finally { hooks.pev = old; }
  assert(n > 0, 'ingen kom åt fel knapp');
  return `${n} fel knappar`;
});
/** stega tills villkoret gäller, högst s sekunder. Returnerar om det hände. @param {() => any} ok @param {number} s */
function stepUntil(ok, s) { for (let g = 0; g < s / DT; g++) { if (ok()) return true; step(DT); } return !!ok(); }
test('Stadsturen: en tur som pågår över kl 06 får sin avgångstid flyttad till det nya dygnet', () => {
  sim(84, { roll: 'mjuk', incLevel: 'av', tempo: 'kort' }); runUntil(10);
  assert(act('bus') > 0 && stepUntil(() => !!S.tour && S.tour.ph === 'at', 400), 'gruppen kom aldrig fram till första stoppet');
  // (gruppen blir kvar över natten: bussen ska gå tre minuter efter dygnsskiftet)
  const T = S.tour;
  T.stay = 1e9; T.hurried = true; T.departH = 30.05;
  let g = 0;
  while (S.day === 1) { step(DT); if (++g > 30 * 900) throw new Fail('dygnet tog aldrig slut'); }
  assert(S.tour === T && T.ph === 'at', `turen skulle stå kvar vid stoppet över dygnsskiftet (${S.tour && S.tour.ph})`);
  assert(Math.abs(T.departH - 6.05) < 1e-9 && T.arriveH < 0, `avgången står kvar i gårdagens klocka: ${T.departH} (kom ${T.arriveH})`);
  // när klockan har gått förbi avgången är bussen sen: den tutar, och den går fast alla inte har hunnit ut
  let honk = false;
  T.stay = 0;
  for (g = 0; S.tour && S.tour.ph !== 'out'; g++) {
    step(DT); honk ||= S.fx.some(f => f.text === 'TUUT!');
    if (g > 30 * 600) throw new Fail(`bussen gick aldrig (${S.tour.ph}, kl ${hour().toFixed(2)}, avgång ${T.departH})`);
  }
  assert(honk, 'bussen tutade inte fast avgångstiden hade passerat');
  assert(hour() < 12, `bussen gick först kl ${hour().toFixed(2)}`);
  return `avgången 30,05 blev ${T.departH.toFixed(2)} · bussen tutade och gick kl ${hour().toFixed(2)}`;
});
test('Stadsturen: den som svimmar ligger kvar till ambulansen och följer inte med gruppen', () => {
  let n = 0;
  for (let seed = 116; seed < 130 && !n; seed++) {
    sim(seed, { incLevel: 'av' }); runUntil(10);
    if (!(act('bus') > 0) || !stepUntil(() => !S.tour || S.tour.ph === 'at', 400) || !S.tour) continue;
    if (!act('trigger', 'medical')) continue;
    const A = S.medic, pat = S.people.find(p => p.id === A.pid), T = S.tour;
    if (!T.members.includes(pat.id)) continue;
    const f = pat.floor;
    stepUntil(() => {
      assert(pat.dead || !pat.collapsed || (pat.floor === f && pat.state === 'office'), `frö ${seed}: ${pat.name} gick i väg avsvimmad (${pat.state} på ${fl(pat.floor)})`);
      return A.state === 'done';
    }, 400);
    assert(A.taken, `frö ${seed}: ambulansen åkte tom (${A.state})`);
    assert(stepUntil(() => !S.tour, 900), `frö ${seed}: turen tog aldrig slut`);
    assert(T.lost.includes(pat.name) && T.aboard + T.missed.length + T.lost.length === TOUR_N + 1, `frö ${seed}: ${T.aboard} ombord, ${T.missed.length} missade, ${T.lost.length} kvar i huset`);
    n++;
  }
  assert(n > 0, 'ingen turist svimmade');
  return 'den avsvimmade turisten hämtades av ambulansen, gruppen gick vidare';
});
test('Stadsturen: efter en kupp eller en brand samlas gruppen igen och turen tar slut', () => {
  const out = [];
  for (const how of ['heist', 'fire']) {
    sim(116, { incLevel: 'av', chief: true }); runUntil(10);
    assert(act('bus') > 0, `${how}: ingen buss kl 10`);
    // kuppen kommer medan gruppen är på väg till första stoppet, branden när den står där
    assert(stepUntil(() => !!S.tour && S.tour.ph === (how === 'fire' ? 'at' : 'go'), 400), `${how}: gruppen kom aldrig i väg`);
    const T = S.tour;
    assert(stepUntil(() => act('trigger', how) === true || !!S[how], 60) && stepUntil(() => !!S[how], 300), `${how}: gick inte att framkalla`);
    let n = 0;
    stepUntil(() => {
      n = Math.max(n, S.people.filter(p => p.tour && (how === 'heist' ? p.hostage : p.evac)).length);
      return !S[how] || (how === 'heist' && S.heist.ph === 'done');
    }, 1500);
    assert(n > 0, `${how}: ingen i gruppen drabbades`);
    assert(stepUntil(() => !S.tour, 900), `${how}: turen tog aldrig slut (${S.tour && S.tour.ph}, stopp ${S.tour && S.tour.si})`);
    assert(T.aboard + T.missed.length + T.lost.length === TOUR_N + 1, `${how}: ${T.aboard} ombord, ${T.missed.length} missade, ${T.lost.length} tappade – inte ${TOUR_N + 1}`);
    assert(!S.people.some(p => T.members.includes(p.id) && p.state === 'office'), `${how}: turister står kvar i huset efter att bussen gått`);
    assert(act('bus') >= 0, `${how}: en ny buss får inte komma`);
    out.push(`${how === 'heist' ? 'kuppen' : 'branden'}: ${n} drabbade, ${T.aboard} ombord`);
  }
  return out.join(' · ');
});
test('Brandkåren: är varuhissen avstängd eller blöt springer brandmännen direkt och hinner släcka', () => {
  const out = [];
  for (const how of ['off', 'leak']) {
    sim(31, { incLevel: 'av' }); runUntil(14);
    const V = S.elevators.find(e => e.freight);
    if (how === 'off') act('carOff', V.id);
    else {
      assert(act('trigger', 'leak'), 'ingen läcka');
      act('leak', 'stop');
      assert(stepUntil(() => V.wetLock, 120), 'varuhissen blev aldrig blöt');
    }
    act('trigger', 'fire', idx('11'));
    const F = S.fire;
    assert(F && stepUntil(() => S.brigade, 120), `${how}: brandkåren kom aldrig`);
    assert(V.off || V.wetLock, `${how}: varuhissen hann bli ledig`);
    assert(!V.ffCar && S.brigade.car === null, `${how}: ${V.name} blev brandhiss fast den inte tar någon`);
    assert(stepUntil(() => F.outAt !== null, 120) && S.t < F.attackBy, `${how}: brandmännen nådde aldrig branden`);
    out.push(`${how} ${Math.round(S.t - F.t0)} s`);
  }
  return out.join(', ');
});
test('Driftchefen berättar planen för varje flytt, inte bara husets första', () => {
  sim(3, { chief: true, incLevel: 'av' }); runUntil(10);
  const plans = () => S.chief.log.filter(d => d.text.startsWith('Flytten: vägen planeras')).length;
  for (const nr of ['första', 'andra']) {
    // (gårdagens flytt är klar, som efter ett mjukt dygnsskifte)
    if (S.move) S.move.state = 'done';
    step(DT);
    S.move = null; S.chief.log.length = 0;
    assert(act('trigger', 'move'), `${nr} flytten gick inte att beställa`);
    assert(stepUntil(() => S.move && S.move.state === 'on', 400), `${nr} flytten började aldrig`);
    step(DT); step(DT);
    assert(plans() === 1, `${nr} flytten: planen berättades ${plans()} gånger`);
  }
  return 'planen berättades för båda flyttarna';
});
test('Överhettade motorer: utfallet skrivs bara på den egna hissens beslut', () => {
  sim(41, { chief: true, incLevel: 'av' }); runUntil(11);
  act('trigger', 'heat', 0);
  assert(stepUntil(() => S.elevators[0].hot, 60), 'den första motorn blev aldrig het');
  for (let i = 0; i < 6 / DT; i++) step(DT);
  act('trigger', 'heat', 2);
  assert(stepUntil(() => S.elevators[0].hot && S.elevators[2].hot, 30), 'motorerna var aldrig heta samtidigt');
  assert(stepUntil(() => !S.elevators[0].hot, 120), 'den första motorn svalnade aldrig');
  step(DT);
  const dec = car => S.chief.log.find(d => d.inc === 'heat' && d.car === car);
  assert(S.elevators[2].hot && dec(0).outcome && dec(2) && !dec(2).outcome, `fel utfall (${dec(0)?.outcome} / ${dec(2)?.outcome})`);
  assert(stepUntil(() => !S.elevators[2].hot, 120), 'den andra motorn svalnade aldrig');
  step(DT);
  assert(dec(2).outcome, 'den andra hissens beslut fick inget utfall');
  return `${S.elevators[0].name}: ${dec(0).outcome} ${S.elevators[2].name}: ${dec(2).outcome}`;
});
test('Vajerlarmet i stormen följer inte med till nästa fel när korgen tvärstannar', () => {
  sim(5, { incLevel: 'av' }); runUntil(10);
  const storm = e => { e.breakNext = true; e.stormFault = true; };
  const pano = panoStuckWith(storm);
  assert(!pano.stormFault, `${pano.name} har kvar vajerlarmet efter att den fastnat på fasaden`);
  const e = S.elevators.find(x => x.mode === 'normal' && !x.facade && x.passengers.length);
  storm(e); trapBreak(e);
  assert(e.mode === 'broken' && !e.stormFault, `${e.name} har kvar vajerlarmet efter tvärstoppet`);
  const v = S.elevators.find(x => x.mode === 'normal' && !x.facade);
  storm(v); breakDown(v, 'bromsen kärvar');
  assert(!v.stormFault, `${v.name} har kvar vajerlarmet efter felet`);
  return `${pano.name}, ${e.name} och ${v.name}: nästa fel skylls inte på stormen`;
});
/** panoramahissen fastnar på fasaden; mark körs på hissen steget innan @param {(e: Elevator) => void} mark */
function panoStuckWith(mark) {
  const e = S.elevators[PANO.id];
  act('trigger', 'pano');
  // (larmet får inte ta hissen ur trafik vid ett vanligt stopp först: det sätts medan korgen är på väg)
  assert(stepUntil(() => {
    if (S.pano) return true;
    if (e.state === 'moving' && e.passengers.length) mark(e); else { e.breakNext = false; e.stormFault = false; }
    return false;
  }, 900), 'panoramahissen fastnade aldrig');
  return e;
}
/** fönsterputsarens gondol fastnar vid en lastlucka, minst 440 ner (en bit under takets vinsch), utan driftchef */
function gondolaAtHatch(seed) {
  sim(seed, { incLevel: 'av' }); runUntil(9.5);
  assert(stepUntil(() => { if (S.cleaner && S.cleaner.y > 440) act('trigger', 'gondola'); return S.gondola; }, 3000), 'gondolen fastnade aldrig');
  assert(S.gondola.hatchF >= 0, 'gondolen fastnade inte vid en lastlucka');
  return S.gondola;
}
test('Fönsterputsaren: utryms Hasse ur gondolen av en brand väntar räddningen tills han är tillbaka', () => {
  let left = 0;
  for (const how of ['crank', 'hatch']) {
    sim(11); runUntil(9);
    let g = 0;
    while (!(S.gondola && (how === 'crank' || S.gondola.hatchF >= 0)) && ++g < 3000 / DT) { S.gondola = null; act('trigger', 'gondola'); if (!S.gondola) step(DT); }
    assert(S.gondola && act('gondola', how), `${how}: gondolen fastnade aldrig`);
    const h = S.people.find(p => p.role === 'fönsterputsare' && p.crewId);
    stepUntil(() => false, 8);
    act('trigger', 'fire', LOBBY + 4);
    let out = false, prev = h.state;
    assert(stepUntil(() => {
      if (h.state !== 'office') out = true;
      const car = S.elevators.find(e => e.passengers.includes(h));
      assert(!car || h.state === 'ride', `${how}: Hasse är ${h.state} på ${fl(h.floor)} men ligger kvar i ${car && car.name}`);
      assert(!(S.gondola && S.gondola.ph === 'done' && h.offDuty && prev !== 'office'), `${how}: Hasse togs ur gondolen medan han var ${prev}`);
      prev = h.state;
      return !S.gondola || S.gondola.ph === 'done';
    }, 1500), `${how}: räddningen blev aldrig klar`);
    if (out) left++;
  }
  assert(left > 0, 'branden utrymde aldrig Hasse ur gondolen');
  return 'räddningen väntade på Hasse, ingen spökpassagerare';
});
test('Fönsterputsaren: har gondolen vevats bort från lastluckan kliver Hasse in genom nästa, inte genom den gamla', () => {
  const G = gondolaAtHatch(50), y0 = S.cleaner.y, f0 = G.hatchF;
  assert(act('gondola', 'crank'), 'vevandet gick inte att välja');
  assert(stepUntil(() => G.hatchF !== f0 || G.ph === 'done', 200) && G.ph === 'stuck', `luckan på ${fl(f0)} räknas som nära hela vägen upp`);
  const up = Math.round(y0 - S.cleaner.y);
  // den hänger vid nästa lucka i stället: Hasse kliver in där
  assert(G.hatchF === idx('14') && act('gondola', 'hatch'), `nästa lucka gick inte att välja (${G.hatchF})`);
  assert(stepUntil(() => G.ph === 'done', 300), 'Hasse kom aldrig ner');
  assert(crewPerson('hasse').floor === idx('14'), `Hasse klev in på ${fl(crewPerson('hasse').floor)}`);
  return `luckan på ${fl(f0)} släpptes efter ${up} enheter, Hasse klev in på 14`;
});
test('Fönsterputsaren: firandet med repet görs klart innan metoden kan bytas', () => {
  const G = gondolaAtHatch(50);
  assert(act('gondola', 'rope'), 'repet gick inte att välja');
  assert(stepUntil(() => G.rigged, 200), 'repet riggades aldrig');
  for (let i = 0; i < 1 / DT; i++) step(DT);
  assert(G.ropeY !== null, 'firandet började aldrig');
  assert(act('gondola', 'crank') === false && act('gondola', 'hatch') === false && G.how === 'rope', 'metoden byttes med Hasse i repet');
  assert(stepUntil(() => G.ph === 'done', 200) && crewPerson('hasse').floor === TERRACE_F, 'Hasse kom aldrig ner till takterrassen');
  return 'Hasse firades ner hela vägen';
});
test('Panoramahissen fast på fasaden: ingen firas ner utan räddare på taket när det börjar brinna', () => {
  let n = 0;
  for (let seed = 70; seed < 90 && !n; seed++) {
    sim(seed, { incLevel: 'av' }); runUntil(12);
    panoStuck(null);
    const P = S.pano;
    if (P.n < 3) continue;
    act('panoRescue', 'rope');
    if (!stepUntil(() => P.out >= 1 || P.ph === 'done', 300) || P.ph === 'done') continue;
    act('trigger', 'fire', idx('11'));
    let last = P.rider?.id;
    const done = stepUntil(() => {
      if (P.rider && P.rider.id !== last) {
        last = P.rider.id;
        assert(S.people.some(p => p.rescue && !p.dead && p.state === 'office' && p.floor === floorWith('roof')), `frö ${seed}: någon firades ner utan räddare på taket`);
      }
      return P.ph === 'done';
    }, 600);
    assert(done && P.out === P.n, `frö ${seed}: räddningen blev aldrig klar efter branden (${P.ph}, ${P.out}/${P.n})`);
    n++;
  }
  assert(n > 0, 'läget uppstod aldrig');
  return 'räddarna väntades in efter branden, och alla kom ner';
});
test('Sista tåget: står det inne vid stängningsdags tar det med sig folket först', () => {
  // (utan störning är inget tåg inne just då: tidtabellen förskjuts så att ett kommer strax före)
  sim(301, { incLevel: 'av' }); runUntil(LAST_H - 0.12);
  assert(stepUntil(() => !S.train, 60) && hour() < LAST_H, 'perrongen blev aldrig tom');
  S.trainNext = S.t;
  assert(stepUntil(() => S.train && S.train.state === 'stop', 60), 'tåget kom aldrig');
  let inside = 0;
  assert(stepUntil(() => {
    if (S.train && S.train.state !== 'out' && hour() >= LAST_H) { inside++; assert(!S.trainDone, 'sista tåget "har gått" medan det står inne'); }
    return S.trainDone;
  }, 120), 'sista tåget gick aldrig');
  assert(inside > 0, 'tåget var inte inne vid stängningsdags');
  return `tåget stod inne ${(inside * DT).toFixed(1)} s efter stängningsdags`;
});
test('Stormen: blixten får inte skulden för strömmen när den redan var borta', () => {
  const story = first => {
    sim(4, { incLevel: 'av' }); runUntil(10);
    act('trigger', 'storm'); S.storm.strikeAt = null;
    if (first) act('trigger', 'power');
    assert(act('trigger', 'lightning'), 'blixten gick inte att framkalla');
    assert(stepUntil(() => S.storm.struck !== null, 5), 'blixten slog aldrig ner');
    assert(!S.power, 'strömmen är på');
    assert(stepUntil(() => !S.storm, 120), 'stormen tog aldrig slut');
    return S.stats.events.find(e => e.type === 'storm').text;
  };
  assert(!story(true).includes('Blixten slog ut'), 'blixten fick skulden fast strömmen redan var borta');
  assert(story(false).includes('Blixten slog ut'), 'blixten slog ut strömmen men det står inte i sammanfattningen');
  return 'sammanfattningen stämmer';
});

/** platser i S.occ vars innehavare har lämnat huset eller sitter någon annanstans */
const ghostSpots = () => { const by = new Map(S.people.map(p => [p.id, p])); return [...S.occ].filter(([s, id]) => by.get(id)?.spot !== s).length; };

test('Firmafesten: en flytt som är klar eller inte har börjat hindrar inte ballongerna från att ta varuhissen', () => {
  // (läget byggs: ett dygn utan flytt körs till festtid, en flytt bokas, och samma ögonblick spelas tre gånger –
  // flytten inte börjad, klar och igång)
  sim(9, { chief: true, incLevel: 'av', tempo: 'kort' }); runUntil(13.2);
  assert(!S.move && partyPossible(), 'dygnet har redan en flytt eller går inte att festa i');
  forceMove();
  const V = S.elevators.find(e => e.freight);
  assert(S.move && S.move.state === 'planned' && V.mode === 'normal' && !V.indep && !V.medicHold, 'flytten gick inte att boka med varuhissen i vanlig trafik');
  const snap = JSON.stringify(saveState()), got = {};
  for (const state of ['planned', 'done', 'on']) {
    loadState(JSON.parse(snap));
    S.move.state = state;
    if (state === 'planned') S.move.at = 99; // (flyttbilen kommer inte under testet)
    assert(act('trigger', 'party') === true, `flytten ${state}: festen gick inte att framkalla`);
    assert(stepUntil(() => !!S.chief.dec.party, 30), `flytten ${state}: chefen bestämde inget`);
    assert(S.move.state === state, `flytten skulle vara ${state} men blev ${S.move.state}`);
    got[state] = S.party.mode;
    const want = state === 'on' ? 'alla' : 'varu';
    assert((S.party.mode === 'varu') === (want === 'varu'), `flytten är ${state}, men chefen valde ${S.party.mode} (${S.chief.dec.party.why})`);
  }
  return `flytten inte börjad: ${got.planned}, klar: ${got.done}, igång: ${got.on}`;
});
test('Firmafesten: en bokad flytt som börjar innan festen är slut får behålla varuhissen', () => {
  const got = {};
  // (flyttbilen kommer om 100 s, mitt under festen på 150–210 s, om 300 s, medan gästerna går hem, eller om 1 000 s, långt efter)
  for (const s of [100, 300, 1000]) {
    sim(9, { chief: true, incLevel: 'av', tempo: 'kort' }); runUntil(13.2);
    assert(!S.move && partyPossible(), 'dygnet har redan en flytt eller går inte att festa i');
    forceMove();
    S.move.at = hAfter(hour(), s);
    assert(act('trigger', 'party') === true, `flytten om ${s} s: festen gick inte att framkalla`);
    assert(stepUntil(() => !!S.chief.dec.party, 30), `flytten om ${s} s: chefen bestämde inget`);
    assert(S.move.state === 'planned', `flytten om ${s} s hade redan börjat`);
    const why = S.chief.dec.party.why, want = s < 400 ? 'alla' : 'varu';
    assert(S.party.mode === want, `flytten börjar om ${s} s, men chefen valde ${S.party.mode} (${why})`);
    if (want === 'alla') assert(why.includes('flyttbilen'), `skälet säger inget om flytten: ${why}`);
    got[s] = S.party.mode;
  }
  return `flytten om 100 s: ${got[100]} · om 300 s: ${got[300]} · om 1 000 s: ${got[1000]}`;
});
test('Firmafesten: gästerna lämnar sina platser, och dygnsskiftet städar bort platser utan innehavare', () => {
  sim(9, { roll: 'mjuk', incLevel: 'av' });
  runUntil(14);
  assert(!ghostSpots(), `${ghostSpots()} platser var upptagna av ingen redan före festen`);
  assert(act('trigger', 'party') === true, 'festen gick inte att framkalla');
  assert(!ghostSpots(), `${ghostSpots()} gäster gick till festen med sin plats kvar bokad`);
  let g = 0;
  while (S.party && ++g < 900 / DT) step(DT);
  assert(!S.party && !ghostSpots(), `${ghostSpots()} platser upptagna av ingen efter festen`);
  // ett hus som redan har läckt platser (före rättningen): de blir lediga kl 06, och alla andra sitter kvar
  while (S.day === 1 && hour() < 29.99) step(DT);
  const free = SPOTS[OFFICE_FLOORS[1]].filter(s => s.staff && !S.occ.has(s)).slice(0, 2);
  assert(free.length === 2, 'inga lediga platser att låsa');
  for (const s of free) S.occ.set(s, 1e6);
  while (S.day === 1) step(DT);
  assert(free.every(s => S.occ.get(s) !== 1e6) && !ghostSpots(), 'platserna var fortfarande upptagna av ingen efter dygnsskiftet');
  for (const p of S.people) if (p.state === 'office' && p.spot && !p.spot.temp && p.spot.k !== 'door') assert(S.occ.has(p.spot), `${p.name} tappade sin plats`);
  return `${free.length} låsta platser lediga igen`;
});

test('Den som har svimmat ligger kvar: varken festen eller kuppen flyttar patienten, och ambulansen hämtar hen', () => {
  const out = [];
  /** @type {[string, number][]} */
  const cases = [['heist', 12], ['party', 13]];
  for (const [what, seed] of cases) {
    sim(seed, { incLevel: 'av' });
    runUntil(14);
    assert(startMedical(), `${what}: ingen svimmade`);
    const pat = S.people.find(p => p.collapsed);
    assert(act('trigger', what) === true, `${what}: gick inte att framkalla`);
    let g = 0;
    while (S.medic && !S.medic.taken && !pat.dead && pat.collapsed && ++g < 400 / DT) {
      step(DT);
      assert(!pat.party && !pat.hostage, `${what}: ${pat.name} har svimmat men gick med på ${what === 'party' ? 'festen' : 'kuppen som gisslan'}`);
    }
    assert(S.medic && S.medic.taken, `${what}: ambulansen hittade ingen patient`);
    out.push(what);
  }
  return out.join(', ');
});

test('Kuppen: den som kommer när polisen har spärrat av vänds i dörren i stället för att bli gisslan', () => {
  sim(5, { incLevel: 'av' });
  runUntil(9);
  assert(act('trigger', 'heist') === true, 'kuppen gick inte att framkalla');
  let g = 0;
  while (!(S.heist && S.heist.police) && ++g < 900 / DT) step(DT);
  assert(S.heist && S.heist.police, 'polisen kom aldrig');
  const from = S.nextId;
  const seen = new Set(), taken = new Set(), turned = new Set();
  while (S.heist && S.heist.ph !== 'done' && ++g < 1800 / DT) {
    step(DT);
    for (const p of S.people) {
      if (p.id < from || p.role || (p.kind !== 'emp' && p.kind !== 'vis')) continue;
      seen.add(p.id);
      if (p.hostage) taken.add(p.id);
      if (/Polisen har spärrat av/.test(p.why || '')) turned.add(p.id);
    }
  }
  assert(turned.size >= 5, `bara ${turned.size} av ${seen.size} vändes i dörren`);
  assert(!taken.size, `${taken.size} av ${seen.size} som kom efter polisen blev gisslan`);
  return `${turned.size} av ${seen.size} vändes i dörren`;
});

test('Brand under kuppen: rånarna väntar vid skåpbilen och går tillbaka – alla fem finns kvar när de grips', () => {
  sim(5, { incLevel: 'av' });
  runUntil(14);
  assert(act('trigger', 'heist') === true, 'kuppen gick inte att framkalla');
  let g = 0;
  while (!(S.heist && S.heist.police) && ++g < 900 / DT) step(DT);
  assert(act('trigger', 'fire', idx('5')) !== false && S.fire, 'branden gick inte att framkalla');
  const gang = () => S.people.filter(p => p.robber && !p.dead);
  let out = false, back = false, zone = 0;
  while (S.heist && S.heist.ph !== 'done' && ++g < 1800 / DT) {
    step(DT);
    if (S.heist.ph === 'done') break;
    assert(gang().length === 5, `bara ${gang().length} rånare kvar i huset medan kuppen pågår`);
    const dock = gang().filter(p => p.floor === DOCK && p.state === 'office').length;
    if (S.fire && dock >= 4) out = true;
    // (den som skickas in i brandzonen från ett rum utanför den)
    if (S.fire && gang().some(p => p.state === 'toQueue' && !inFireZone(p.floor) && inFireZone(p.goal))) zone++;
    if (!S.fire && out && gang().some(p => p.floor === idx('5') && p.state === 'office')) back = true;
  }
  assert(out, 'gänget utrymdes aldrig till lastkajen');
  assert(!zone, 'en rånare skickades tillbaka in i brandzonen');
  assert(gang().length === 5 || !S.heist.caught, 'alla fem är gripna – men alla fem fanns inte kvar');
  return `${S.heist.caught ? 'gripna' : 'undan'}, ${back ? 'tillbaka vid valvet efter branden' : 'hann inte tillbaka'}`;
});

test('Kuppen på kvällen: gisslan går till Sky Café fast det har stängt, och stannar där', () => {
  sim(5, { incLevel: 'av' });
  runUntil(20);
  assert(!floorOpen(CAFE, hour()), 'Sky Café har öppet');
  assert(act('trigger', 'heist') === true, 'kuppen gick inte att framkalla');
  let g = 0, most = 0;
  while (S.heist && S.heist.ph !== 'done' && ++g < 1800 / DT) {
    step(DT);
    for (const p of S.people) if (p.hostage) assert(!/har hunnit stänga/.test(p.why || ''), `${p.name} är gisslan men vände: ${p.why}`);
    most = Math.max(most, S.people.filter(p => p.hostage && p.floor === CAFE && p.state === 'office').length);
  }
  const n = S.heist ? S.heist.hostages : 0;
  assert(n > 3 && most >= n * 0.7, `bara ${most} av ${n} i gisslan kom till Sky Café`);
  return `${most} av ${n} samlade i Sky Café`;
});

test('Rundvisningen: brandlarm medan vikarien är på väg vid skiftbytet – rundvisningen fastnar inte', () => {
  sim(11, { roll: 'mjuk', incLevel: 'av' });
  runUntil(18.85);
  assert(act('visning', 'now') === true, 'rundvisningen gick inte att beställa');
  let g = 0;
  while (S.visning && S.visning.ph !== 'swap' && ++g < 60 / DT) step(DT);
  assert(S.visning && S.visning.ph === 'swap', 'rundvisningen väntade aldrig på vikarien');
  assert(act('trigger', 'fire', 10) !== false && S.fire, 'branden gick inte att framkalla');
  let gone = false;
  while (S.fire && ++g < 900 / DT) { step(DT); if (!crewPerson('kicki')) gone = true; }
  assert(gone, 'Kicki gick aldrig hem under larmet (testet når inte läget)');
  while (S.visning && S.visning.ph === 'swap' && ++g < 1500 / DT) step(DT);
  assert(S.visning && S.visning.ph !== 'swap', 'rundvisningen väntar fortfarande på en vikarie som har gått hem');
  return 'Kicki gick hem under larmet';
});

test('Rundvisningen och uppdragen: vaktmästaren har aldrig både nycklarna och ett uppdrag', () => {
  const out = [];
  for (const seed of [1, 2]) for (const first of ['visning', 'rulltrappa']) {
    sim(seed, { roll: 'mjuk', incLevel: 'av', chief: true });
    runUntil(22);
    if (first === 'rulltrappa') assert(act('trigger', 'rulltrappa') !== false, 'rulltrappan gick inte att stoppa');
    assert(act('visning', 'now') === true, 'rundvisningen gick inte att beställa');
    let keys = 0, duty = 0, hit = first === 'rulltrappa';
    for (let g = 0; S.visning && g < 500 / DT; g++) {
      step(DT);
      // (rulltrappan stannar medan någon låser upp)
      if (!hit && S.visning && S.visning.unlock) { hit = true; act('trigger', 'rulltrappa'); }
      for (const p of S.people) {
        const k = p.keys !== undefined && p.keys !== null;
        if (k) keys++;
        if (p.duty) duty++;
        assert(!k || !p.duty, `frö ${seed}: ${p.name} ska låsa upp ${k && fl(p.keys)} mitt i sitt uppdrag (${p.duty && p.duty.kind})`);
      }
    }
    assert(keys && duty, `frö ${seed}: ingen låste upp eller lagade något`);
    out.push(`${seed} ${first}`);
  }
  return out.join(', ');
});

test('Rundvisningen: huset går att spara mitt under en omväg och fortsätter exakt likadant', () => {
  const out = [];
  for (const what of some(['fire', 'storm', 'power', 'fault', 'cable', 'pano', 'move'], 5)) {
    sim(14, { roll: 'mjuk', incLevel: 'av', chief: true });
    runUntil(9);
    act('visning', 'now');
    let g = 0;
    while (S.visning && !(S.visning.ph === 'at' && S.visning.si === 1) && ++g < 400 / DT) step(DT);
    assert(act('trigger', what) !== false, `${what}: gick inte att framkalla`);
    while (S.visning && !S.visning.detour && ++g < 900 / DT) step(DT);
    assert(S.visning && S.visning.detour, `${what}: guiden lade aldrig om rutten`);
    const kind = S.visning.detour.k.split(':')[0];
    // på väg dit och framme: spara, fortsätt, läs in och fortsätt igen
    for (const at of [false, true]) {
      while (S.visning && S.visning.detour && S.visning.detour.at !== at && ++g < 900 / DT) step(DT);
      if (!S.visning || !S.visning.detour) break; // (det var över innan de kom fram)
      const snap = JSON.stringify(saveState()), h0 = stateHash();
      const on = () => { for (let i = 0; i < 40 / DT; i++) step(DT); return stateHash(); };
      const h1 = on();
      loadState(JSON.parse(snap));
      assert(stateHash() === h0, `${what}: kontrollsumman ändrades av sparningen`);
      assert(on() === h1, `${what}: huset fortsatte annorlunda efter inläsningen`);
      loadState(JSON.parse(snap));
      out.push(`${kind}${at ? ' framme' : ''}`);
    }
  }
  return out.join(', ');
});

test('Ljudorden i bilden (VOFF!, PLASK!, FATAL ERROR) ritas på våningen där det händer', () => {
  const at = [];
  /** @type {[string, RegExp, () => number][]} */
  const cases = [['dog', /VOFF/, () => S.people.find(p => p.dog).floor], ['leak', /PLASK/, () => S.leak.src], ['crash', /FATAL/, () => CONTROL]];
  for (const [what, re, floor] of cases) {
    sim(3, { incLevel: 'av' });
    runUntil(11);
    S.fx = [];
    assert(act('trigger', what) !== false, `${what}: gick inte att framkalla`);
    const fx = S.fx.find(x => re.test(x.text));
    assert(fx, `${what}: inget ljudord`);
    const d = floorY(floor()) - fx.y;
    assert(d > 0 && d < 100, `${what}: ${fx.text} ritas på y ${fx.y}, ${d} över golvet`);
    at.push(fx.text);
  }
  return at.join(' ');
});
test('På/av-knapparna: två som vill samma sak samtidigt tar inte ut varandra, och gamla loggrader växlar som förr', () => {
  sim(8); runUntil(9.5);
  const e = S.elevators[2];
  for (const who of ['Anna', 'Bo']) queueAct(S.step, who, 'carOff', e.id, true);
  step(DT);
  assert(e.off === true, 'två som tog hissen ur drift satte den i drift igen');
  act('carOff', e.id, false);
  assert(e.off === false, 'hissen gick inte att sätta i drift');
  act('trigger', 'power');
  const was = S.outage.auto;
  for (const who of ['Anna', 'Bo']) queueAct(S.step, who, 'autoRescue', !was);
  step(DT);
  assert(S.outage.auto === !was, 'två som slog på auto-räddningen stängde av den');
  // (serverns logg från före ändringen har inget läge: då växlar åtgärden)
  act('autoRescue'); act('carOff', e.id);
  assert(S.outage.auto === was && e.off === true, 'utan läge växlar åtgärden inte');
  for (const [k, args] of [['autoRescue', []], ['autoRescue', [true]], ['carOff', [2]], ['carOff', [2, false]]]) assert(!checkAct(k, args), `${k}(${JSON.stringify(args)}) stoppades`);
  assert(checkAct('carOff', [2, 1]) && checkAct('autoRescue', ['ja']), 'ett läge som inte är sant/falskt släpptes igenom');
  assert(choiceKey('carOff', [2, true]) && choiceKey('carOff', [2, true]) !== choiceKey('carOff', [3, true]), 'hissen ur drift är inget val per hiss');
});
test('Panelens texter: instängda efter ett linbrott, och andras val i det gemensamma huset är inte dina', () => {
  sim(3, { incLevel: 'av' });
  runUntil(8.5);
  const e = S.elevators.find(x => x.name === 'L1');
  act('trigger', 'cable', e.id);
  let g = 0;
  while (!(e.mode === 'snapped' && e.passengers.length) && ++g < 900 / DT) step(DT);
  assert(e.mode === 'snapped' && e.passengers.length > 0, 'linorna gick aldrig av med folk i korgen');
  const p = e.passengers[0], [label] = stateInfo(p);
  assert(label === 'INSTÄNGD I L1!', `${p.name} sitter fast men står som ”${label}”`);
  // sammanfattningen: ett val av någon annan, ett eget och ett gammalt utan namn
  const me = LOC.me, C = S.chief, log0 = C.log;
  try {
    LOC.me = 'David';
    const d = who => ({ key: 'x', text: 'Val', why: '', t: S.t, time: '08', by: /** @type {'player'} */ ('player'), who, info: false, inc: null, floor: null, car: null, outcome: null });
    C.log = [d('Juni'), d('Juni'), d('David')];
    saveDay();
    const html = summaryHtml();
    assert(html.includes('Beslut: 0 av driftchefen, 1 av dig, 2 av andra'), `fel räkning: ${html.match(/Beslut:[^<]*/)}`);
    setLang('en');
    const en = tr(html.match(/<summary>([^<]*Beslut[^<]*)/)[1]);
    assert(en.includes('0 by the duty manager, 1 by you, 2 by others'), `engelskan: ${en}`);
    assert(tr(sv`inne ${'5'}`) === 'in 5' && tr(sv`sover ${'12'}`) === 'asleep 12', 'registret är inte översatt');
  } finally { LOC.me = me; C.log = log0; setLang('sv'); }
  return `${label} · 1 av dig, 2 av andra`;
});
test('Sammanfattningen: fönstrets sparade dygn gäller bara huset de sparades i', () => {
  // fönstret var med när dag 1 tog slut i ett hus …
  sim(3, { incLevel: 'av' });
  S.stats.served = 111;
  saveDay();
  assert(lastDay().st.served === 111, 'det egna husets dygn ska visas');
  // … och hamnar sedan i ett nytt hus (servern bygger om efter MAX_DAYS) som också har haft sin dag 1
  sim(4, { incLevel: 'av' });
  assert(lastDay() === null, `ett nytt hus utan gårdag visar det gamla husets dag ${lastDay()?.day}`);
  S.yesterday = { day: 1, stats: { ...S.stats, served: 222 }, strategy: S.strategy, temp: 0, worst: null, chief: [], prev: null };
  assert(lastDay().st.served === 222, `samma dagnummer i ett nytt hus visar fönstrets gamla sammanfattning (${lastDay().st.served} resor)`);
  // i samma hus går fönstrets egen bild före husets (den har chefens beslut och vädret)
  S.stats.served = 333; saveDay();
  assert(lastDay().st.served === 333 && summaryHtml().includes('333'), 'fönstrets egen bild av samma hus och dag ska gälla');
  return 'hus 3 → hus 4, samma dagnummer';
});
test('Språket: stamgästernas rader i sammanfattningen är helt på engelska', () => {
  const was = getLang();
  try {
    setLang('en');
    const bad = STATS.filter(s => s.fun).flatMap(s => [1, 5].map(n => tr(s.fun(n))))
      .filter(t => /[åäö]|\b(kopp|koppar|gång|gånger|pratade|drack)\b/i.test(t));
    assert(!bad.length, `svenska kvar: ${bad.join(' · ')}`);
  } finally { setLang(was); }
  return 'en och flera av varje';
});

// ---------- Det som kommer utifrån: adressen, servern och texter i verktygstipset ----------
test('Ögonblicket i adressen: bara tider och klockslag som går att spola till', () => {
  const r = q => parseRepro(q);
  assert(r('?t=5') === null && r('?seed=x') === null, 'utan frö finns inget ögonblick');
  assert(r(`?seed=7&t=${MAX_T}`).t === MAX_T && r('?seed=7&t=12.5').t === 12.5, 'en tid inom gränsen ska gälla');
  for (const t of [MAX_T + 1, '1e12', 'Infinity', 'abc']) assert(r(`?seed=7&t=${t}`).t === null, `t=${t} skulle låsa sidan men släpptes igenom`);
  assert(r('?seed=7&h=6').h === 6 && r('?seed=7&h=17.5').h === 17.5 && r('?seed=7&h=30').h === 30, 'klockslagen 6–30 ska gälla');
  for (const h of [5.9, 30.1, -1, 1e9, 'NaN']) assert(r(`?seed=7&h=${h}`).h === null, `h=${h} finns inte i dygnet men släpptes igenom`);
  const o = r('?seed=7&tempo=constructor&inc=__proto__&chief=1&strategy=eco').opts;
  assert(!('tempo' in o) && !('incLevel' in o) && o.chief === true && o.strategy === 'eco', `okända värden släpptes igenom: ${JSON.stringify(o)}`);
  // felknapparna, underhållet och dygnsskiftet: bara de värden simuleringen känner till når newSim
  const ok = r('?seed=7&mistakes=mycket&maint=fel&roll=ny').opts;
  assert(ok.mistakes === 'mycket' && ok.maint === 'fel' && ok.roll === 'ny', `giltiga värden föll bort: ${JSON.stringify(ok)}`);
  for (const v of ['constructor', '__proto__', 'toString', '', 'MYCKET', '1e9']) {
    const bad = r(`?seed=7&mistakes=${v}&maint=${v}&roll=${v}`).opts;
    assert(!('mistakes' in bad) && !('maint' in bad) && !('roll' in bad), `”${v}” släpptes igenom: ${JSON.stringify(bad)}`);
  }
  return `t ≤ ${MAX_T}, h 6–30`;
});
test('Ögonblicket i adressen: ett klockslag som inte hanns med stannar vid det mjuka dygnsskiftet', () => {
  sim(3, { roll: 'mjuk', tempo: 'kort', incLevel: 'av' });
  runUntil(29.7);
  const snap = JSON.stringify(saveState());
  const max = 20_000; // (en dryg kvart på klockan i det korta dygnet är några hundra steg)
  const n = fastForward({ h: 30 });
  assert(S.day === 2 && n > 0 && n < max, `spolningen stannade inte vid dygnsskiftet: dag ${S.day}, ${n} steg`);
  assert(hour() < 6.1, `klockan gick vidare till ${hour().toFixed(2)} efter dygnsskiftet`);
  assert(fastForward({ h: 5 }) === 0, 'ett klockslag som redan har varit ska inte spola alls');
  // (till en tid t går det över dygnsskiftet)
  loadState(JSON.parse(snap));
  const t = S.t + 30;
  assert(S.day === 1, 'bilden före dygnsskiftet lästes inte in');
  fastForward({ t });
  assert(S.day === 2 && Math.abs(S.t - t) < DT, `tiden ${t.toFixed(1)} nåddes inte över dygnsskiftet (S.t ${S.t.toFixed(1)}, dag ${S.day})`);
  return `${n} steg till dygnsskiftet`;
});
test('LED-skylten: TB är bredare än T (bokstaven B finns i typsnittet)', () => {
  assert(ledW('TB') > ledW('T') && ledW('B') > 0, `TB är ${ledW('TB')} bred och T ${ledW('T')}`);
  assert(ledW('TB') === ledW('TE'), `B (${ledW('TB')}) ska vara lika bred som E (${ledW('TE')})`);
  return `TB ${ledW('TB')} px, T ${ledW('T')} px`;
});
test('Serverns meddelanden: inget fält och ingen nyckel kan bli html eller något annat än sin sort', () => {
  const X = '<img src=x onerror=alert(1)>"\'', evil = () => new Proxy({}, { get: () => X }); // (varje fält är html)
  const types = { [X]: 3, constructor: 2, __proto__: 1, toString: 4, fire: 2, party: X, [`fire${X}`]: 1 };
  const chron = { day: X, max: X, house: X, total: { days: X, served: X, incidents: X }, last: [{ day: X, served: X, wait: X, types }, X, null], alarms: [{ dag: X, text: X }, X] };
  const away = { since: X, now: X, n: X, kept: X, served: X, types, best: { day: X, wait: X }, choices: [{ day: X, time: X, who: X, text: X }], alarms: [{ dag: X, text: X }] };
  const msgs = { welcome: { name: X, players: [X, 5, { a: X }], away, chron }, queue: { pos: X }, players: { list: [X, null] }, chron, name: { name: X },
    vote: { open: X, skipping: X, by: X, yes: X, no: X, need: X, left: X, stopped: { code: X, by: X } }, err: { code: X, by: X, left: X }, reload: { v: X }, bye: { why: X } };
  // texterna som får vara fri text (gränssnittet skyddar dem med esc när de visas) och deras längsta längd
  const TEXT = { name: 40, by: 40, who: 40, text: 200, time: 8, code: 16, why: 16, v: 64 };
  let n = 0;
  const walk = (v, path) => {
    n++;
    if (v === null || typeof v === 'number' || typeof v === 'boolean') { assert(typeof v !== 'number' || Number.isFinite(v), `${path} är inget tal`); return; }
    if (typeof v === 'string') {
      const k = path.split('.').pop().replace(/\[\d+\]$/, ''), max = k === 'players' || k === 'list' ? 40 : TEXT[k];
      assert(max && v.length <= max, `${path}: text där det inte ska vara text, eller för lång (${v.length})`);
      return;
    }
    assert(typeof v === 'object', `${path} är ${typeof v}`);
    if (Array.isArray(v)) { v.forEach((x, i) => walk(x, `${path}[${i}]`)); return; }
    for (const [k, x] of Object.entries(v)) {
      assert(/^[a-zåäö]+$/i.test(k), `${path}: nyckeln ${k} släpptes igenom`);
      if (path.endsWith('.types')) assert(Object.hasOwn(EVENT_NAMES, k) && typeof x === 'number', `${path}: sorten ${k} är inte känd`);
      walk(x, `${path}.${k}`);
    }
  };
  for (const [t, m] of Object.entries(msgs)) {
    const c = cleanMsg(t, m);
    walk(c, t);
    for (const bad of [evil(), X, null, 7, [X]]) walk(cleanMsg(t, bad), `${t}(skräp)`);
  }
  const ty = cleanMsg('chron', chron).last[0].types;
  assert(Object.keys(ty).join() === 'fire,party' && ty.fire === 2 && ty.party === 0, `sorterna blev ${JSON.stringify(ty)}`);
  assert(cleanMsg('chron', chron).last.length === 1 && cleanMsg('welcome', msgs.welcome).away.types.fire === 2, 'listorna ska bara ha poster');
  assert(cleanMsg('welcome', {}).chron === null && cleanMsg('welcome', X).away === null, 'en krönika som saknas är null');
  return `${n} värden kontrollerade`;
});
test('Serverns adress: ?server= gäller bara lokalt, och bara ws/wss', () => {
  const ok = [['ws://localhost:8803/tornet', 'thohig.github.io'], ['ws://127.0.0.1:8803/tornet', 'exempel.se'], ['wss://[::1]:8803/tornet', 'exempel.se'],
    ['wss://annan.exempel.se/tornet', 'localhost'], ['ws://192.168.1.5:8803/tornet', '127.0.0.1']];
  const no = [['wss://ond.exempel.se/tornet', 'thohig.github.io'], ['ws://localhost.ond.se/tornet', 'thohig.github.io'], ['ws://ond.se/localhost', 'thohig.github.io'],
    ['ws://localhost@ond.se/tornet', 'thohig.github.io'], ['https://localhost:8803/tornet', 'localhost'], ['javascript:alert(1)', 'localhost'],
    ['inte en adress', 'localhost'], ['', 'localhost'], ['wss://ond.se/tornet', 'localhost.ond.se'], ['wss://ond.se/tornet', '']];
  for (const [q, page] of ok) assert(allowedServer(q, page) === true, `${q} på ${page} ska få gälla`);
  for (const [q, page] of no) assert(allowedServer(q, page) === false, `${q} på ${page || '(ingen sida)'} får inte gälla`);
  return `${ok.length} tillåtna, ${no.length} nekade`;
});
test('Verktygstipset: ett värde i data-hint är text även efter att det har avkodats två gånger', () => {
  // webbläsaren avkodar attributet en gång och tipsets innerHTML en gång till (panels.js showTip)
  const dec = s => s.replace(/&(amp|lt|gt|quot|#39);/g, (_, k) => ({ amp: '&', lt: '<', gt: '>', quot: '"', '#39': "'" }[k]));
  for (const x of ['<img src=x onerror=alert(1)>', 'Kalle "Kula" & Co', "O'Hara", '&lt;b&gt;', 'H1 · Låga zonen']) {
    const a = hintText(x), once = dec(a);
    assert(!/[<>"']/.test(a), `${x}: tecknen tar sig ur attributet (${a})`);
    assert(!/[<>]/.test(once), `${x}: blir html i tipset (${once})`);
    assert(dec(once) === x, `${x}: visas som ${dec(once)}`);
    assert(!/[<>"']/.test(attr(x)) && dec(attr(x)) === x, `${x}: attr ger ${attr(x)}`);
  }
  return 'html, citattecken och & visas som text';
});


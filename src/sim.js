// Simuleringssteget, fast tidssteg och nollställning av dagar.
import { setSeed, stream } from './rng.js';
import { sv } from './sv.js';
// ankomsterna har en ström per sort, så att t.ex. fler besökare inte flyttar när de anställda kommer
const EMP = stream('anställda'), VIS = stream('besökare'), DOG = stream('hundägare'), TOUR = stream('turister'), GYM = stream('kvällspass');
const WEAR = stream('slitage');
import { K, fl, dpow } from './util.js';
import { END_H, FLOORS, MAXP, timeScale, pace, setTempo, LOBBY, CAFE, floorWith, floorOpen, EL, ROOF, STATION } from './config.js';
const SPA = floorWith('spa');
import { S, hooks, hour, log, newStats, notice } from './state.js';
import { spawnEmployee, spawnStaff, spawnVisitor, updatePerson, spawnPizza, rerouteStranded, spawnDogOwner } from './people.js';
import { canTake, costBased, dispatchPerson, rebuildPicks, reoptimize, stopFloors, trafficMode, keyed, prio, learnBlend, emptyLearn, outReason } from './dispatch.js';
import { keptFault, restoreFault, serviceTick } from './service.js';
import { castSchedule, spawnCast } from './cast.js';
import { makeElevator, updateElevator, releaseCalls } from './elevators.js';
import { buttonsMode, buttonWaitTick, dispatchCalls } from './buttons.js';
import { incidentTick, planIncidents } from './incidents.js';
import { TRAIN_SHARE } from './train.js';
import { medicClear } from './visits.js';
import { chiefReset, chiefRoll, chiefTick } from './chief.js';
import { panoTick } from './pano.js';
import { chaosReset, chaosTick } from './chaos.js';
import { systems } from './systems.js';
import { crewArrivals, crewRoll, crewStart, spawnCrew } from './crew.js';
import { crashed } from './crash.js';
import { runActs } from './actions.js';
/** @typedef {import('./elevators.js').Elevator} Elevator */

// ---------- Planerad rutt (för HUD) ----------
/** @param {Elevator} e */
export function plannedRoute(e) {
  if (e.mode === 'recall') return [e.home];
  if (e.mode === 'rescue') return [e.rescueTarget];
  if (e.mode === 'lift') return [e.target ?? e.terraceF];
  const items = [];
  for (const f of e.carCalls) items.push({ f, k: 'car' });
  for (const k in e.pick) items.push({ f: parseInt(k, 10), k: k.endsWith('u') ? 1 : -1 });
  if (!items.length) return e.parkTarget !== null ? [e.parkTarget] : [];
  const pos = e.pos;
  let d = e.dir;
  if (!d) {
    const n = items.reduce((a, b) => (Math.abs(b.f - pos) < Math.abs(a.f - pos) ? b : a));
    d = Math.sign(n.f - pos) || (n.k === 'car' ? 1 : n.k);
  }
  const leg1 = items.filter(i => (i.f - pos) * d > -0.01 && (i.k === 'car' || i.k === d));
  const rest = items.filter(i => !leg1.includes(i));
  leg1.sort((a, b) => (a.f - b.f) * d);
  rest.sort((a, b) => (b.f - a.f) * d);
  const out = [];
  for (const i of [...leg1, ...rest]) if (out[out.length - 1] !== i.f) out.push(i.f);
  return out;
}

// ---------- Simuleringssteg ----------
// Trafikprofil över dygnet (personer per simuleringssekund). ARRIVAL_MUL höjer inflödet så att huset
// fylls under den korta dagen (6-minutersdygnet, se EMP_K för det långa) – testerna larmar om hissarna blir överbelastade.
const ARRIVAL_MUL = 1.6;
// Anställda i ett längre dygn: rusningen varar längre i verklig tid. Med EMP_K = 0 är trycket per sekund
// detsamma (många fler anställda), med 1 kommer lika många som i 6-minutersdygnet (glesa, lugna rusningar).
// 0.3 ger ungefär samma väntetider över dygnet som det korta dygnet (p50 ≈ 9 s, p95 ≈ 38 s) med knappt
// dubbelt så många anställda – mätt med sex frön, Smart.
export const EMP_K = 0.3;
export function arrivalRate(h) { return ARRIVAL_MUL * baseRate(h) * dpow(pace(h), EMP_K); }
function baseRate(h) {
  if (h < 6.5) return 0.02; if (h < 7) return 0.08; if (h < 7.3) return 0.21;
  if (h < 9.3) return 0.56; if (h < 10.2) return 0.18; if (h < 15) return 0.03;
  return 0;
}
// Kvälls- och nattpersonalens schema (klockslag 6–30)
// Schemat är data (inga funktioner), så att huset kan sparas (sync.js): vad varje sort gör står i SCHED_RUN.
/** @type {Record<string, (arg: any) => void>} */
const SCHED_RUN = {
  staff: (/** @type {[string, number]} */ [role, n]) => { for (let i = 0; i < n; i++) spawnStaff(role); },
  pizza: () => spawnPizza(),
  serverlarm: () => spawnVisitor(LOBBY, -30, floorWith('server'), 'Akut serverlarm – ringde in från jouren'),
  cast: id => spawnCast(id),
  crew: id => spawnCrew(id),
};
/** @returns {import('./state.js').SchedEv[]} */
function makeSchedule() {
  return [
    { at: 17.5, kind: 'staff', arg: ['städare', 3] },
    { at: 20.5, kind: 'staff', arg: ['vaktmästare', 1] },
    { at: 21.5, kind: 'staff', arg: ['nattdj', 1] },
    { at: 22, kind: 'staff', arg: ['väktare', 1] },
    { at: 22.2, kind: 'staff', arg: ['nattekniker', 1] },
    { at: 24.5, kind: 'pizza', arg: null },
    { at: 26.8, kind: 'serverlarm', arg: null },
    ...castSchedule().map(({ at, id }) => ({ at, kind: 'cast', arg: id })), // stamgästerna kommer på sina vanliga tider
    ...crewArrivals().map(({ at, id }) => ({ at, kind: 'crew', arg: id })), // husets personal (crew.js)
  ];
}
export function spawnTick(dt) {
  const h = hour();
  // (vid brand släpps ingen in: schemat väntar tills den är över)
  if (!S.fire) for (const ev of S.sched) if (!ev.done && h >= ev.at) { ev.done = true; SCHED_RUN[ev.kind](ev.arg); }
  // Vid brand eller fullt hus blir ankomsterna inte av – men slumptalen dras ändå (ghost), för hur länge branden
  // varar och hur många som är kvar i huset beror på styrlogiken: alla styrlogiker ska se samma dygn efteråt.
  const ghost = !!S.fire || S.people.length >= MAXP;
  // en del av de anställda kommer med tunnelbanan i stället (train.js tar med dem)
  if (EMP.rng() < arrivalRate(h) * (STATION >= 0 ? 1 - TRAIN_SHARE : 1) * dt) spawnEmployee(null, ghost);
  const lunch = h >= 11.2 && h < 12.8;
  let v = h >= 9 && h < 17 ? 0.045 : 0;
  if (lunch) v += 0.07;
  // besökarna räknas per speltimme (pace): ett längre dygn ger inte fler besökare, bara glesare
  const pc = pace(h);
  v *= ARRIVAL_MUL * pc;
  if (VIS.rng() < v * dt) spawnVisitor(LOBBY, -30, lunch && VIS.rng() < 0.7 ? CAFE : null, null, ghost);
  // dit man ska måste ha öppet en stund till (som i spawnVisitor) – annars kommer ingen med det ärendet
  const openFor = f => floorOpen(f, h) && floorOpen(f, h + 1.2);
  // hundägarna till hundsalongen
  if (SPA >= 0 && openFor(SPA) && DOG.rng() < 0.02 * pc * dt) spawnDogOwner(ghost);
  // turister åker panoramahissen upp till takterrassen
  if (ROOF >= 0 && h >= 9.5 && h < 19 && openFor(ROOF) && TOUR.rng() < 0.02 * pc * dt) spawnVisitor(LOBBY, -30, ROOF, 'Utsikt från takterrassen', ghost);
  const gym = floorWith('aerobic');
  if (h >= 17 && h < 20.5 && openFor(gym) && GYM.rng() < 0.03 * pc * dt) spawnVisitor(LOBBY, -30, gym, 'Kvällspass på Svettis', ghost);
}
// Nattläge (Smart, Rusning, Energisnål): överflödiga hissar somnar i entrén för att spara energi och vaknar vid kö.
// Energisnål låter dessutom lediga hissar sova dygnet runt, där de står.
function nightModeTick(dt) {
  const h = hour();
  const eco = S.strategy === 'eco';
  const night = costBased() && S.power && (eco || (h >= 22.5 && h < 29.5));
  const waiting = S.people.filter(p => p.state === 'wait');
  if (!night) {
    for (const e of S.elevators) if (e.sleep) { e.sleep = false; log(sv`☀️ ${e.name} vaknar ur nattläget`, 'park', e.color); }
    return;
  }
  // gruppens vakthiss: den första som kan köra (en trasig hiss, en på service eller en avstängd räknas inte)
  /** @param {Elevator} e */
  const usable = e => !outReason(e) && !e.indep;
  const keeper = g => S.elevators.find(x => x.group === g && usable(x));
  for (const e of S.elevators) {
    const k = keeper(e.group);
    if (k === e && e.sleep) { e.sleep = false; e.sleepT = 0; log(sv`☀️ ${e.name} vaknar – den ska hålla vakt i gruppen`, 'park', e.color); }
  }
  // (natten går fort: 8 s väntan är nästan en speltimme)
  if ((waiting.length > 3 || waiting.some(p => S.t - p.waitStart > 8)) && S.t >= (S.wakeAt || 0)) {
    // väck en hiss som kan ta någon i kön (den som har väntat längst först) – en åt gången, med en kort paus,
    // så att inte alla hissar vaknar för samma kö
    const queue = [...waiting].sort((a, b) => a.waitStart - b.waitStart);
    for (const p of queue) {
      const z = S.elevators.find(e => e.sleep && usable(e) && canTake(e, p));
      if (z) { z.sleep = false; z.sleepT = 0; S.wakeAt = S.t + 3; log(sv`⏰ ${z.name} väcks ur nattläget – det bildas kö`, 'park', z.color); return; }
    }
  }
  // (en kö som en hiss inte kan ta – t.ex. i en annan zon – hindrar den inte från att somna)
  for (const e of S.elevators) {
    const idle = usable(e) && !e.medicHold && e.state === 'idle' && (eco ? e.stops.has(Math.round(e.pos)) : Math.round(e.pos) === e.home)
      && !e.passengers.length && !stopFloors(e).length;
    e.sleepT = idle ? (e.sleepT || 0) + dt : 0;
    // en hiss per grupp är alltid vaken
    if (e !== keeper(e.group) && !e.sleep && e.sleepT > 8 && !waiting.some(p => canTake(e, p))) {
      e.sleep = true; log(sv`🌙 ${e.name} går i viloläge på ${fl(Math.round(e.pos))} – sparar energi`, 'park', e.color);
    }
  }
}
export function step(dt) {
  runActs(); // (spelarens åtgärder som gäller i det här steget, actions.js)
  S.t += dt;
  S.clock += dt * timeScale(hour());
  spawnTick(dt);
  for (const s of systems()) if (s.tick) s.tick(dt); // (husets delsystem i registrets ordning, systems.js)
  nightModeTick(dt);
  for (const p of S.people) updatePerson(p, dt);
  if (S.people.some(p => p.dead)) S.people = S.people.filter(p => !p.dead);
  incidentTick(dt);
  chaosTick(dt);
  panoTick();
  chiefTick(dt);
  rebuildPicks();
  const wl = Array.from({ length: FLOORS }, () => ({ u: [], d: [] }));
  for (const p of S.people) {
    if (p.state !== 'wait') continue;
    wl[p.floor][K(p.dir)].push(p);
    // KNAPPAR: folk trycker på knappar; VIP-gruppen har nyckel och styrs som vanligt
    if (buttonsMode() && !keyed(p)) { buttonWaitTick(p, dt); continue; }
    // (en tilldelning som inte längre går – brandmännen ska ta brandhissen när den går igen – släpps)
    if (p.assigned !== null && !canTake(S.elevators[p.assigned], p)) p.assigned = null;
    if (p.assigned === null && !(p.retypeAt > S.t)) dispatchPerson(p);
  }
  if (buttonsMode() && !crashed()) dispatchCalls();
  S.wl = wl;
  // VIP-läge: hissen som tar VIP-gruppen tar inga andra under tiden
  // (VIP-gästerna plockas ut en gång – loopen nedan ändrar bara vanliga personer)
  const vips = S.people.filter(prio);
  for (const e of S.elevators) {
    if (!vips.length) { e.vipLock = false; continue; } // (nästan alltid: ingen VIP eller ambulans i huset)
    const holders = vips.filter(p => ((p.state === 'wait' && p.assigned === e.id) || ((p.state === 'boarding' || p.state === 'ride') && p.car === e)));
    // (ambulansens hiss är låst även medan den står och väntar på personalen)
    const lock = holders.length > 0 || e.medicHold;
    if (lock && !e.vipLock) {
      const medic = e.medicHold || holders.some(p => p.medic), rescue = !medic && holders.some(p => p.rescue);
      const who = medic ? 'ambulansen' : rescue ? 'räddningstjänsten' : 'VIP-gruppen';
      log(medic ? sv`🚑 Förtur: ${e.name} reserveras för ambulansen` : rescue ? sv`🚒 Förtur: ${e.name} reserveras för räddningstjänsten`
        : sv`👔 VIP-läge: ${e.name} reserveras för VIP-gruppen`, 'alert', e.color);
      // de som redan hade fått hissen får en annan
      e.vipLock = lock;
      releaseCalls(e, sv`reserveras för ${who}`, prio);
      // ambulansen har förtur: passagerarna som inte ska åt samma håll kliver av vid nästa stopp
      if (medic) medicClear(e);
      rebuildPicks();
      // den som bara kunde åka med den här hissen tar en annan väg (t.ex. från taket via höga zonen)
      rerouteStranded();
      for (const p of S.people) if (p.state === 'wait' && p.assigned === null && !prio(p) && !(buttonsMode() && !keyed(p))) dispatchPerson(p);
    }
    e.vipLock = lock;
  }
  for (const e of S.elevators) updateElevator(e, dt);
  serviceTick(dt);
  if (S.strategy === 'peak') {
    const m = trafficMode(hour());
    if (m !== S.peakMode) {
      S.peakMode = m;
      log(m === 'upp' ? '🚦 Rusningsläge UPP: lediga hissar kör direkt till entrén och väntar på fler'
        : m === 'ned' ? '🚦 Rusningsläge NED: lediga hissar väntar högst upp i sina zoner'
          : m === 'lunch' ? '🚦 Rusningsläge LUNCH: hissarna sprids ut över huset' : '🚦 Rusningsläget av – jämn trafik', 'park');
    }
  } else S.peakMode = null;
  if ((costBased() || buttonsMode()) && S.power && !crashed()) {
    S.reoptT -= dt;
    if (S.reoptT <= 0) { S.reoptT = 1.5; if (buttonsMode()) dispatchCalls(true); else reoptimize(); }
  }
  if (hour() >= END_H) {
    // mjukt dygnsskifte: gränssnittet sparar gårdagens sammanfattning, sedan rullar huset vidare
    if (S.roll === 'mjuk') { hooks.dayEnd(); rollDay(); }
    else if (!S.summaryShown) { S.summaryShown = true; hooks.dayEnd(); }
  }
  // (stegräknaren: ett vanligt tal, aldrig |0 eller >> – den passerar 2³¹ efter drygt två år på servern)
  S.step++;
}
// Fast tidssteg: verklig tid samlas på hög och simuleringen tar alltid exakt lika långa steg.
// Då beter sig spelet likadant oavsett bildfrekvens och hastighet.
export const DT = 1 / 30;
export function advance(realDt, speed) {
  S.acc = Math.min((S.acc || 0) + realDt * speed, 2);
  let n = 0;
  while (S.acc >= DT) { step(DT); S.acc -= DT; n++; }
  return n;
}
// En ny dag: allt nollställs och slumpen seedas om, så att varje dag är reproducerbar (resetDay), eller så
// rullar huset vidare in i nästa dygn (rollDay). Fröet är detsamma i båda: dygnets nummer.
export const daySeed = () => (Math.imul(S.seed >>> 0, 1000003) + S.day) >>> 0;
export function resetDay() {
  setSeed(daySeed());
  // hissfel och linbyten som inte hann bli klara följer med (som slitaget) – men inte folket i dem
  const kept = S.day > 1 && S.elevators.length === EL.length ? S.elevators.map(keptFault) : null;
  // lärande parkering: gårdagens anrop vägs in i minnet (följer med till nästa dygn, som slitaget)
  learnBlend(); S.learnToday = emptyLearn();
  S.t = 0; S.clock = 0; S.sched = makeSchedule(); S.acc = 0; S.summaryShown = false; S.nextId = 1; S.wl = null; S.reoptT = 0;
  S.people = []; S.stats = newStats(); S.calls = {};
  S.fire = null; S.power = true; S.outage = null; S.foreman = null; S.pano = null;
  S.techCallAt = null; S.techCall = null; S.extraAt = null; S.powerBack = null; S.brigade = null; S.peakMode = null; S.wakeAt = 0;
  S.notices = []; S.feed = []; // gårdagens informationsrutor visas inte igen (klockan S.t börjar om från 0)
  S.occ = new Map();
  // slitaget följer med från gårdagen (dag 1: slumpat – huset är inte nytt)
  const carry = S.day > 1 && S.elevators.length === EL.length ? S.elevators.map(e => e.wear) : null;
  S.elevators = EL.map((_, i) => makeElevator(i));
  for (const e of S.elevators) { const w0 = WEAR.rand(0.1, 0.5); e.wear = carry ? carry[e.id] : w0; }
  if (kept) for (const e of S.elevators) if (kept[e.id]) restoreFault(e, kept[e.id]);
  for (const s of systems()) if (s.reset) s.reset(); // (systems.js)
  chaosReset();
  planIncidents(); // (sist: tidtabellen slumpas när allt annat är på plats)
  S.lastInc = null;
  chiefReset();
  crewStart(); // (dagens driftchef och bildproducent sitter redan på sina platser)
}
/** Nattpersonal som går hem när dygnet rullar över (deras pass slutar annars kl 03 på gårdagens klocka) */
const NIGHT_ROLES = ['väktare', 'nattdj', 'nattekniker'];
/**
 * Mjukt dygnsskifte kl 06: klockan börjar om och dygnets planer (ankomster, incidenter, besök, väder, tåg)
 * görs på nytt, men huset fortsätter som det är – hissarna, folket, fel och reparationer, incidenter som
 * pågår och driftchefens beslut om dem. S.t löper vidare, så alla timrar fortsätter. Slumpen seedas om ur
 * dygnets frö som i resetDay, så samma frö ger fortfarande samma förlopp.
 */
export function rollDay() {
  // gårdagen som huset minns den (summary.js: den som går in i det gemensamma huset efter skiftet var inte med när
  // dygnet tog slut): siffrorna, styrlogiken, vädret, slitaget, chefens beslut och dagen innan för jämförelsen
  const Y = S.yesterday, worst = S.elevators.reduce((a, e) => (e.wear > a.wear ? e : a));
  S.yesterday = { day: S.day, stats: S.stats, strategy: S.strategy, temp: S.weather.temp,
    worst: { name: worst.name, pct: Math.round(worst.wear * 100) },
    chief: S.chief.log.filter(d => !d.info).map(d => ({ time: d.time, by: d.by, who: d.who || '', text: d.text, why: d.why, outcome: d.outcome })),
    prev: Y && Y.day === S.day - 1 ? { day: Y.day, stats: Y.stats } : null };
  S.day++;
  setSeed(daySeed());
  learnBlend(); S.learnToday = emptyLearn();
  S.clock = 0; S.sched = makeSchedule(); S.summaryShown = false;
  S.stats = newStats();
  for (const e of S.elevators) e.kwh = 0;
  for (const p of S.people) {
    // anställda som är kvar sedan i går går hem nu (de har redan ätit lunch); nattpersonalen är klar
    if (p.kind === 'emp') { p.leaveAt = 0; p.lunched = true; }
    if (NIGHT_ROLES.includes(p.role)) p.shiftEnd = true;
  }
  // (en plats vars innehavare har gått hem eller sitter någon annanstans är ledig igen: huset rullar i många dygn)
  const by = new Map(S.people.map(p => [p.id, p]));
  for (const [s, id] of S.occ) if (by.get(id)?.spot !== s) S.occ.delete(s);
  for (const s of systems()) if (s.roll) s.roll(); // (systems.js – delsystem utan roll fortsätter som de är)
  const W = S.warn;
  planIncidents(); S.warn = W; // (en förvarning som pågår bryter ut som planerat)
  chiefRoll();
  crewRoll();
  const y = S.yesterday.stats, avg = y.waitN ? y.waitSum / y.waitN : 0;
  notice('day', sv`🌅 Dag ${S.day} börjar`, y.incidents === 1 ? sv`I går: ${y.served} resor, snittväntan ${avg.toFixed(1)} s, en incident. Huset rullar vidare – det som pågick fortsätter.`
    : sv`I går: ${y.served} resor, snittväntan ${avg.toFixed(1)} s, ${y.incidents} incidenter. Huset rullar vidare – det som pågick fortsätter.`,
    { act: 'yesterday', actLabel: 'Gårdagen' });
  log(sv`🌅 Dag ${S.day} börjar – huset rullar vidare`, 'sys');
}
/** servern bygger ett nytt hus när det gamla har rullat sina dygn (MAX_DAYS i server/house.mjs): rutan i det nya
 * @param {number} days hur många dygn det gamla huset hann med */
export function newHouseNotice(days) {
  notice('day', sv`🏗️ Ett nytt Tornet`, sv`Det förra huset rullade i ${days} dygn. Nu börjar Hiss-O-Matic 3000 om från dag 1 med nya hyresgäster.`);
  log(sv`🏗️ Ett nytt Tornet – det förra rullade i ${days} dygn`, 'sys');
}
export function newSim(seed, opts = {}) {
  S.seed = seed >>> 0; S.day = opts.day || 1; S.log = []; S.fx = []; S.elevators = [];
  S.learnMem = null; S.learnToday = null; S.notices = []; S.noticeId = 1; S.step = 0; S.acts = [];
  S.heistDay = 0; // (en ny simulering: ingen kupp har varit – annars följer en tidigare simulerings kupp med i samma process)
  if (opts.strategy) S.strategy = opts.strategy;
  // slumpen: incLevel (av/lugn/normal/kaos), eller autoInc (sant = normal, falskt = av) som förr
  if (opts.incLevel !== undefined) S.incLevel = opts.incLevel;
  else if (opts.autoInc !== undefined) S.incLevel = opts.autoInc ? 'normal' : 'av';
  // driftchefen: på från början (chief: false = allt väntar på spelaren); chiefStrat = får byta styrlogik i rusningen
  S.chief = null;
  chiefReset();
  if (opts.chief !== undefined) S.chief.on = !!opts.chief;
  if (opts.chiefStrat !== undefined) S.chief.strat = !!opts.chiefStrat;
  if (opts.mistakes !== undefined) S.mistakes = opts.mistakes;
  if (opts.maint !== undefined) S.maint = opts.maint;
  S.setBy = {};
  S.roll = opts.roll ?? 'ny'; // (testerna och ligan kör ett dygn i taget; spelet rullar vidare, se main.js)
  S.yesterday = null;
  S.tempo = setTempo(opts.tempo ?? S.tempo);
  S.origin = { seed: S.seed, strategy: S.strategy, incLevel: S.incLevel, chief: S.chief.on, chiefStrat: S.chief.strat,
    mistakes: S.mistakes, maint: S.maint, roll: S.roll, tempo: S.tempo };
  resetDay();
}

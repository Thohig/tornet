// Vakten: reglerna som alltid ska gälla i huset, kontrollerade efter varje steg (w.check). Testsviten kör den över
// slumpade dygn (tests/suite.js), och servern kör den i drift (server/house.mjs) och larmar när en regel bryts.
// Första gången en regel bryts sparas ögonblicket (spot: klockslag, hissen, personen och ett fingeravtryck), och för
// maxvärdena rekordet. Ändrar ingenting i simuleringen.
//
// Översikt:
// `makeWatcher()` (w.before/w.check, räknarna och w.ex), `spot`, `nowFp`, `NOTABLE`; `stuckWatch()` = det som kan
// fastna över dygnen (en hiss ur drift, en incident som pågår, någon som köar), som servern och `npm run year` frågar
import { S, clockStr } from '../src/state.js';
import { CAFE, STATION, FULL_LOAD, VMAX, dayLength } from '../src/config.js';
import { DT } from '../src/sim.js';
import { fl } from '../src/util.js';
import { inFireZone, loadKg, posOf, prio, benched, canTake, operational, stopFloors, isFull, costBased } from '../src/dispatch.js';
import { liftsAvailable, needsFreight, mayUseFreight } from '../src/people.js';
import { techOf, techs, jobFloor } from '../src/service.js';
import { canBrakeTo } from '../src/elevators.js';
import { dogLockFloor, dogStill } from '../src/dog.js';
/** @typedef {import('../src/elevators.js').Elevator} Elevator */
/** @typedef {import('../src/people.js').Person} Person */

/** hur länge sedan simuleringstiden t, i text @param {number} t */
export const ago = t => `${(S.t - t).toFixed(0)} s`;
// maxvärden som visas när de är större än så här (under testernas gränser); allt annat visas när det hänt alls
/** @type {Record<string, number>} */
export const NOTABLE = { maxWait: 120, maxRide: 60, maxTrap: 120, deadAssignMax: 0.5, idleWaitMax: 15, techLostMax: 60, dogNearMax: 20 };
/** ett kort fingeravtryck av läget just nu – samma steg i en omspelning ger samma */
export const nowFp = () => `${S.nextId}|${S.stats.served}|${S.people.length}|${S.elevators.map(e => e.pos.toFixed(6)).join(',')}`;
/** Ett ögonblick: när, var och vem. @param {Elevator|null|undefined} e @param {Person|null|undefined} p @param {string} [text] */
export function spot(e, p, text) {
  return { t: S.t, day: S.day, clock: clockStr(), fp: nowFp(), follow: e ? e.name : p ? p.name : null,
    text: [e && `${e.name} (${e.mode}/${e.state}, läge ${e.pos.toFixed(2)})`,
      p && `${p.name} (${p.state}, ${fl(p.floor)}→${p.dest != null ? fl(p.dest) : '–'})`, text].filter(Boolean).join(' · ') };
}
export function makeWatcher() {
  const w = { passes: 0, maxRide: 0, maxWait: 0, n: 0, overweight: 0, maxKg: 0, bypassBroken: 0, prev: [],
    outOfRange: 0, wrongDoor: 0, liftPass: 0, railClash: 0, moveBad: 0, badLeg: 0, badFreight: 0, vipMixed: 0, vipSet: [], selfDest: 0, brokenUse: 0, snapUse: 0, prevSnapN: [], holdBoard: 0, prevN: [], prevHold: [],
    jumps: 0, orphanService: 0, orphanHold: 0, holdT: [], techClash: 0, badReserved: 0, dupNames: 0, dupEx: '', idleWait: new Map(), idleWaitMax: 0, badPlatform: 0,
    deadAssign: new Map(), deadAssignMax: 0, deadAssignEx: '', prevMode: [], prevFM: [], late: [],
    // dockhuset: hur länge någon har suttit instängd, och hur länge en incident har pågått
    maxTrap: 0, maxStorm: 0, maxFire: 0, maxOutage: 0,
    // en korg vänder aldrig i fart, ingen går trappan in i brandzonen, och ingen tekniker står kvar med ett jobb på fel våning
    flips: 0, prevVel: [], intoFire: 0, prevState: new Map(), techLost: new Map(), techLostMax: 0,
    // kuppen: ingen kliver på en kapad hiss, och gisslan lämnar inte Sky Café förrän det är över
    hijackBoard: 0, hostageLeft: 0,
    // vaktmästarens olyckor: ingen kliver på en hiss i ett blött schakt som tagits ur drift, och ingen utom de som
    // jagar hunden kliver på där hissarna är spärrade för den
    wetBoard: 0, dogLockBoard: 0,
    // den lösa hunden: står den still med någon som jagar den bredvid sig ska den bli fångad (CATCH_T)
    dogNear: null, dogNearMax: 0,
    // var det hände (whereReport): simuleringens start och första gången/rekordet per räknare
    origin: S.origin && { ...S.origin }, ex: /** @type {Record<string, ReturnType<typeof spot>>} */ ({}) };
  /** en regel bröts: räkna, och spara första gången @param {string} k @param {Elevator|null|undefined} e @param {Person|null|undefined} p @param {string} [text] */
  w.hit = (k, e, p, text) => { w[k]++; if (!w.ex[k]) w.ex[k] = spot(e, p, text); };
  /** nytt rekord för ett maxvärde @param {string} k @param {number} v @param {Elevator|null|undefined} e @param {Person|null|undefined} p @param {string} [text] */
  w.top = (k, v, e, p, text) => { w[k] = v; w.ex[k] = spot(e, p, text); };
  w.before = () => S.elevators.map(e => e.pos);
  w.check = before => {
    for (const e of S.elevators) for (const p of e.passengers) if ((p.trapT || 0) > w.maxTrap) w.top('maxTrap', p.trapT, e, p);
    if (S.storm) w.maxStorm = Math.max(w.maxStorm, S.t - S.storm.t0);
    if (S.fire) w.maxFire = Math.max(w.maxFire, S.t - S.fire.t0);
    if (S.outage) w.maxOutage = Math.max(w.maxOutage, S.t - S.outage.t0);
    for (const p of S.people) {
      // (den som redan gick i trappan när larmet gick räknas inte)
      if (S.fire && S.t > S.fire.t0 && !p.role && !p.vip && !p.evac && p.state === 'stairs' && w.prevState.get(p.id) !== 'stairs' && !p.escalator && !inFireZone(p.floor) && inFireZone(p.dest)) w.hit('intoFire', null, p, 'gick trappan in i brandzonen');
      if (p.state === 'boarding' && p.car && p.car.hijack && w.prevState.get(p.id) !== 'boarding') w.hit('hijackBoard', p.car, p, 'klev på en kapad hiss');
      if (p.state === 'boarding' && p.car && p.car.wetLock && w.prevState.get(p.id) !== 'boarding') w.hit('wetBoard', p.car, p, 'klev på en hiss i ett blött schakt');
      if (p.state === 'boarding' && w.prevState.get(p.id) !== 'boarding' && p.floor === dogLockFloor() && !p.chase && !p.duty) w.hit('dogLockBoard', p.car, p, 'klev på där hissarna var spärrade för hunden');
      if (p.hostage && S.heist && S.heist.ph !== 'done' && p.floor === CAFE && !inFireZone(CAFE) && p.state === 'toQueue' && w.prevState.get(p.id) === 'office') w.hit('hostageLeft', null, p, 'gisslan lämnade Sky Café'); // (brand: utrymningen går före)
      w.prevState.set(p.id, p.state);
      if (p.role === 'hisstekniker' && !p.offDuty && p.job !== null && p.job !== undefined && p.state === 'office' && p.floor !== jobFloor(S.elevators[p.job]) && !inFireZone(p.floor)) {
        const since = w.techLost.get(p.id) ?? S.t; w.techLost.set(p.id, since); if (S.t - since > w.techLostMax) w.top('techLostMax', S.t - since, S.elevators[p.job], p, `står på fel våning med ett jobb i ${ago(since)}`);
      } else w.techLost.delete(p.id);
    }
    const dog = S.dog && S.dog.ph === 'loose' ? S.people.find(p => p.id === S.dog.dog && !p.dead) : null;
    const chaser = dog && dogStill(dog) ? S.people.find(p => !p.dead && p.floor === dog.floor && p.state === 'office' && (p.chase || (p.duty && p.duty.kind === 'dog'))) : null;
    if (chaser) {
      w.dogNear ??= S.t;
      if (S.t - w.dogNear > w.dogNearMax) w.top('dogNearMax', S.t - w.dogNear, null, dog, `står still bredvid ${chaser.name} utan att bli fångad i ${ago(w.dogNear)}`);
    } else w.dogNear = null;
    S.elevators.forEach((e, i) => {
      const vel = e.v * e.dir;
      if (w.prevVel[i] !== undefined && vel * w.prevVel[i] < 0 && Math.abs(vel) > 0.3 && Math.abs(w.prevVel[i]) > 0.3) w.hit('flips', e, null, 'bytte riktning i fart');
      w.prevVel[i] = vel;
      const kg = loadKg(e);
      // en hiss får aldrig köra iväg överlastad
      if (e.state === 'moving' && kg > e.ratedKg + 1e-6) w.hit('overweight', e, null, `körde med ${kg.toFixed(0)} kg (max ${e.ratedKg})`);
      // zonerna: hissen håller sig inom sitt schakt och öppnar bara där den har dörrar
      if (e.pos < e.minF - 1e-6 || e.pos > e.maxF + 1e-6) w.hit('outOfRange', e, null, 'utanför sin zon');
      // (panoramahissen i lastläge öppnar sin lastdörr mot takterrassen – bara för flyttlasset)
      if (e.state === 'doors' && !e.stops.has(e.floor) && !(e.mode === 'lift' && e.floor === e.terraceF)) w.hit('wrongDoor', e, null, `öppnade på ${fl(e.floor)} där den inte har dörr`);
      if (e.mode === 'lift' && (e.passengers.length || e.reserved)) w.hit('liftPass', e, e.passengers[0], 'tog passagerare i lastläge');
      for (const p of e.passengers) {
        if (p.state === 'ride' && !e.serves.has(p.dest)) w.hit('badLeg', e, p, 'åker en hiss som inte går till delmålet');
        if (p.state === 'ride' && (e.freight ? !mayUseFreight(p) : needsFreight(p))) w.hit('badFreight', e, p, 'fel last i fel hiss');
        if (e.vipLock && !prio(p) && w.vipSet[i] && !w.vipSet[i].has(p)) w.hit('vipMixed', e, p, 'åker med i en VIP-låst hiss');
      }
      if (e.state === 'moving') w.maxKg = Math.max(w.maxKg, kg);
      // en trasig hiss eller en hiss på service rör sig aldrig och har ingen ombord;
      // en hiss som väntar på service tar aldrig nya passagerare
      // (ett hissfel mellan två våningar har kvar sina instängda – men ingen ny kliver på)
      // (en korg som vevas ner för hand vid brandlarm rör sig – service.js fireCrank)
      if ((e.mode === 'broken' || e.mode === 'service') && ((e.passengers.length && !(e.fault && e.fault.trapped)) || e.reserved || (Math.abs(e.pos - before[i]) > 1e-9 && !(e.fault && e.fault.crank)))) w.hit('brokenUse', e, e.passengers[0], 'trasig hiss eller hiss på service användes');
      // (de som redan var på väg in genom dörren när hissen kallades till service får åka med)
      const aboard = e.passengers.length + e.reserved;
      // (bara om hissen var hållen redan före steget – den som klev på i samma steg som servicen beställdes hann före)
      if (e.hold && w.prevHold[i] && aboard > (w.prevN[i] ?? 0)) w.hit('holdBoard', e, null, 'tog nya passagerare på väg till service');
      w.prevN[i] = aboard; w.prevHold[i] = e.hold;
      // full last: över 80 % stannar hissen bara för avstigning, inte för nya hämtningar
      if (e.state === 'doors' && w.prev[i] === 'moving' && e.mode === 'normal' && kg >= e.ratedKg * FULL_LOAD
        && !e.passengers.some(p => p.dest === e.floor) && !e.carCallStop) w.hit('bypassBroken', e, null, `stannade för hämtning på ${fl(e.floor)} med full last`);
      w.prev[i] = e.state;
      // de som redan var ombord eller på väg in när VIP-läget slogs på får åka med
      if (!e.vipLock) w.vipSet[i] = null;
      else if (!w.vipSet[i]) w.vipSet[i] = new Set(S.people.filter(p => p.car === e && (p.state === 'ride' || p.state === 'boarding')));
      const a = before[i], b = e.pos;
      // en hiss hoppar aldrig: den flyttar sig högst VMAX·DT per steg
      if (Math.abs(b - a) > VMAX * DT + 1e-6) w.hit('jumps', e, null, `hoppade från ${a.toFixed(3)} till ${b.toFixed(3)}`);
      // en hiss på service har alltid en tekniker som jobbar med den
      if (e.mode === 'service' && !techOf(e)) w.hit('orphanService', e, null, 'på service utan tekniker');
      // en hiss på väg till service (e.hold) har en tekniker som har tagit den – annars står den ur trafik tills nästa natt
      w.holdT[i] = e.hold && e.techId === null && e.mode !== 'service' ? (w.holdT[i] ?? 0) + 1 : 0;
      if (w.holdT[i] === 30) w.hit('orphanHold', e, null, 'på väg till service utan tekniker i en sekund');
      // reserverade platser = de som är på väg in genom dörren
      if (e.reserved !== S.people.filter(p => p.state === 'boarding' && p.car === e).length) w.hit('badReserved', e, null, `e.reserved = ${e.reserved} stämmer inte med de som kliver på`);
      // Återgår hissen till normal drift mitt i farten (återkallning/nödsänkning avbruten) hinner den inte bromsa till
      // våningar inom bromssträckan – de får den köra förbi tills den har stannat (sedan vänder den tillbaka)
      /** @param {Person} p */
      const pdOf = p => posOf(e, p.dest), crossed = pd => (a < pd && b > pd) || (a > pd && b < pd);
      if (e.mode !== 'normal' || e.state !== 'moving') w.late[i] = null;
      // (likaså när spelaren byter brandläge mitt i farten: brandzonen flyttas eller försvinner)
      const fm = S.fire ? S.fire.mode : '', fmChanged = (w.prevFM[i] ?? fm) !== fm;
      w.prevFM[i] = fm;
      if (e.mode === 'normal' && e.state === 'moving' && fmChanged) w.late[i] = new Set(e.passengers.map(pdOf).filter(pd => crossed(pd) || !canBrakeTo(e, pd)));
      else if ((w.prevMode[i] ?? 'normal') !== 'normal') w.late[i] = new Set(e.passengers.map(pdOf).filter(pd => crossed(pd) || !canBrakeTo(e, pd)));
      // linbrott: korgen faller bara nedåt, står sedan helt still, och ingen ny kliver på (de instängda tas bara ut)
      if (e.mode === 'snapped' && w.prevMode[i] === 'snapped') {
        const n = e.passengers.length;
        if (e.reserved || n > (w.prevSnapN[i] ?? n) || b > a + 1e-9 || (e.snap.ph !== 'fall' && S.t > e.snap.caughtT && Math.abs(b - a) > 1e-9)) w.hit('snapUse', e, null, 'rörde sig eller tog folk efter linbrottet');
      }
      w.prevSnapN[i] = e.passengers.length;
      w.prevMode[i] = e.mode;
      for (const p of e.passengers) {
        // en hiss i normal drift får aldrig köra förbi en passagerares mål
        // (dubbeldäck: målet räknas i korgens läge – övre däcket står en våning högre)
        const pd = pdOf(p);
        if (e.mode === 'normal' && p.state === 'ride' && crossed(pd) && !w.late[i]?.has(pd)) w.hit('passes', e, p, `åkte förbi målet ${fl(p.dest)}`);
        if (S.power && e.mode === 'normal' && S.t - p.rideStart > w.maxRide) w.top('maxRide', S.t - p.rideStart, e, p, `åker i ${ago(p.rideStart)}`);
      }
    });
    // flyttdagen: varje lass är på ett ställe – den som bär eller packar det, balken, panoramahissen
    if (S.move && S.move.state === 'on') for (const it of S.move.items) {
      const holders = S.people.filter(p => p.mover && p.item === it.id).length;
      const ok = it.st === 'packing' || it.st === 'carried' ? holders === 1 : holders === 0;
      if (!ok || (it.st === 'hoist' && S.hoist.item !== it.id) || (it.st === 'lift' && S.hoist.liftItem !== it.id)) w.hit('moveBad', null, null, `flyttlasset ${it.id} (${it.st}) är på ${holders} ställen`);
    }
    // takskenan: ingen last hänger i hissbalken medan putsarens gondol är nere
    if (S.hoist && S.hoist.item !== null && !S.cleaner.parked) w.hit('railClash', null, null, 'last i hissbalken medan gondolen är nere');
    // ingen väntar på en hiss som inte kan komma: tilldelningen till en hiss som är ur drift, på väg till service,
    // sover, är spärrad, reserverad för någon annan eller inte går dit släpps inom ett par steg
    // (vid strömavbrott och brandåterkallning står alla hissar, och då väntar man ut det eller tar trappan)
    if (S.power && !(S.fire && S.fire.mode === 'recall')) {
      for (const p of S.people) {
        const e = p.state === 'wait' && p.assigned !== null ? S.elevators[p.assigned] : null;
        const why = !e ? '' : e.mode !== 'normal' ? e.mode : benched(e) ? 'benched' : e.hold ? 'hold' : e.sleep ? 'sleep' : e.zoneLock ? 'zoneLock'
          : e.vipLock && !prio(p) ? 'vipLock' : !canTake(e, p) ? 'canTake' : '';
        if (!why) { w.deadAssign.delete(p); continue; }
        const since = w.deadAssign.get(p) ?? S.t;
        w.deadAssign.set(p, since);
        if (S.t - since > w.deadAssignMax) { w.top('deadAssignMax', S.t - since, e, p, `väntar på en hiss som inte kan komma (${why})`); w.deadAssignEx = `${p.name} → ${e.name} (${why})`; }
      }
    } else w.deadAssign.clear();
    // tunnelbanan: på perrongen står bara den som ska med tåget – och efter sista tåget ingen alls
    for (const p of S.people) if (p.state === 'platform' && (p.floor !== STATION || p.exitFloor !== STATION || !p.toTrain || S.trainDone)) w.hit('badPlatform', null, p, 'står på perrongen utan att ska med tåget');
    // två tekniker har aldrig samma hiss som jobb, och högst en extra tekniker är inringd
    { const crew = techs(), jobs = crew.filter(t => t.job !== null && t.job !== undefined).map(t => t.job);
      if (new Set(jobs).size !== jobs.length || crew.filter(t => t.extra).length > 1) w.hit('techClash', null, null, 'två tekniker på samma hiss (eller fler än en extra)'); }
    if (++w.n % 30 === 0 && liftsAvailable() && !S.fire) {
      for (const p of S.people) if (p.state === 'wait' && S.t - p.waitStart > w.maxWait) w.top('maxWait', S.t - p.waitStart, null, p, `väntar i ${ago(p.waitStart)}`);
      // ingen ska stå i kön för att åka till våningen hen redan står på
      for (const p of S.people) if (p.state === 'wait' && p.dest === p.floor) w.hit('selfDest', null, p, 'väntar på hiss till våningen hen står på');
      // namnen är unika i huset
      const seen = new Set();
      for (const p of S.people) { if (seen.has(p.name)) { w.hit('dupNames', null, p, 'två i huset heter så'); w.dupEx = w.dupEx || p.name; } seen.add(p.name); }
      // ingen står länge utan tilldelad hiss medan en ledig hiss som kan ta hen står tom och stilla (kostnadsstyrningen –
      // inte medan Hiss-O-Matic ligger nere: då fördelar ingen hissarna, crash.js)
      if (S.crash) w.idleWait.clear();
      else if (costBased()) {
        const idle = S.elevators.filter(e => operational(e) && e.state === 'idle' && !e.passengers.length && !stopFloors(e).length && !isFull(e) && !e.vipLock);
        for (const p of S.people) {
          if (p.state !== 'wait' || p.vip || p.assigned !== null || p.retypeAt > S.t || !idle.some(e => canTake(e, p))) { w.idleWait.delete(p); continue; }
          const since = w.idleWait.get(p) ?? S.t;
          w.idleWait.set(p, since);
          if (S.t - since > w.idleWaitMax) w.top('idleWaitMax', S.t - since, null, p, `utan tilldelad hiss i ${ago(since)} medan en ledig hiss står still`);
        }
      }
    }
  };
  return w;
}

// ---------- Det som kan fastna över dygnen ----------
// Incidenterna vars tillstånd ligger på S (en flytt som bara är planerad räknas inte).
export const INCIDENTS = ['fire', 'outage', 'storm', 'move', 'pano', 'heist', 'gondola', 'dog', 'leak', 'crash', 'tunnel',
  'panic', 'party', 'rulltrappa', 'chaos', 'medic', 'tour'];
/** gränserna: car och inc i dygn med husets tempo (1 000 korta dygn gav som mest 0,97 för en hiss och 3,4 för en
 * flytt), wait i sekunder (testerna tillåter 300 s med fungerande hissar) */
export const STUCK = { car: 2, inc: 5, wait: 600 };
/**
 * Hur länge en hiss har varit ur drift i ett sträck, samma incident har pågått och någon har köat. `tick()` en gång i
 * sekunden (simuleringstid) ger det som just gick över sin gräns (en gång per sträck); `reset()` efter loadState
 * (objekten är nya). `carMax`/`incMax` = det längsta hittills (sekunder).
 */
/** @param {typeof STUCK} [caps] */
export function stuckWatch(caps = STUCK) {
  /** @type {Map<string, number>} */
  const carOut = new Map(), carMax = new Map(), incMax = new Map();
  /** @type {Map<string, { v: any, t: number }>} */
  const incOn = new Map();
  /** @type {Set<number>} */
  const waited = new Set();
  /** @param {Map<string, number>} m @param {string} k @param {number} v */
  const top = (m, k, v) => m.set(k, Math.max(m.get(k) || 0, v));
  return {
    carMax, incMax,
    reset() { carOut.clear(); incOn.clear(); },
    /** @returns {{ key: string, text: string, follow: string|null }[]} */
    tick() {
      const DAY = dayLength(S.tempo), out = [];
      for (const e of S.elevators) {
        if (e.mode === 'normal') { carOut.delete(e.name); continue; }
        if (!carOut.has(e.name)) carOut.set(e.name, S.t);
        const d = S.t - /** @type {number} */ (carOut.get(e.name)), cap = caps.car * DAY;
        top(carMax, e.name, d);
        if (d > cap && d - 1 <= cap) out.push({ key: 'car', follow: e.name, text: `${e.name} har varit ur drift (${e.mode}) i ${(d / DAY).toFixed(1)} dygn i ett sträck` });
      }
      for (const k of INCIDENTS) {
        const v = /** @type {any} */ (S)[k];
        if (!v || (k === 'move' && v.state === 'planned')) { incOn.delete(k); continue; }
        const was = incOn.get(k);
        if (!was || was.v !== v) incOn.set(k, { v, t: S.t });
        const d = S.t - /** @type {{ t: number }} */ (incOn.get(k)).t, cap = caps.inc * DAY;
        top(incMax, k, d);
        if (d > cap && d - 1 <= cap) out.push({ key: 'inc', follow: null, text: `${k} har pågått i ${(d / DAY).toFixed(1)} dygn` });
      }
      for (const p of S.people) {
        if (p.state !== 'wait' || waited.has(p.id) || S.t - p.waitStart <= caps.wait) continue;
        waited.add(p.id);
        out.push({ key: 'wait', follow: p.name, text: `${p.name} har köat i ${S.t - p.waitStart < 120 ? `${(S.t - p.waitStart).toFixed(0)} s` : `${((S.t - p.waitStart) / 60).toFixed(0)} min`} på ${fl(p.floor)}` });
      }
      if (waited.size > 5000) waited.clear();
      return out;
    },
  };
}

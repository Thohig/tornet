// Incidenter: brand och strömavbrott.
//
// Översikt:
// slumpen `S.incLevel` (`INC_LEVELS`: av/lugn/normal/kaos, `setIncLevel` slumpar om resten av dygnet; tidtabellen
// har en egen slumpström, så nivån flyttar inget annat), dygnets tidtabell (`planIncidents` → `S.incPlan`: 1–3
// incidenter spridda över dagen med tyngd i rusningarna, ibland ett strömavbrott på natten; ibland Kuppen på 5:an,
// högst en per dygn – `S.heistDay`, heist.js) med förvarning (`S.warn`, `WARN_S`) före varje; brand (larmet
// återkallar hissarna automatiskt; brandkåren `S.brigade`: brandmän `p.ff` åker varuhissen som brandhiss `e.ffCar`
// och springer sista biten, branden släcks när de är framme; de som jobbar, bor eller är på besök utryms genom
// entrén (`evacFloor`) – även de som kom med tåg eller bil – och väntar på återsamlingsplatsen, läget `assembly`,
// och går in igen dit de var (`p.evacFrom`, `fireReturn`); den som inte hann ut när det släcktes vänder
// (`p.evacBack`); ingen går trappan in i brandzonen – den som ska dit väntar också utanför (`fireDivert` i
// people.js); husets personal går ner till entrén och stannar i huset), strömavbrott (de instängda pratar, hissarna
// startar om en i taget `e.restartAt`, startströmmen kan överhetta en motor) + spelarens åtgärder. När en incident
// är över: `incidentOver()` (state.js) ger en sammanfattningsruta och folk pratar om den i hissen en stund
// (`incidentTalk` i cast.js)
import { stream } from './rng.js';
import { sv } from './sv.js';
const { pick, rand, rng } = stream('incidenter');
// dygnets tidtabell har en egen ström: slumpens nivå (av/lugn/normal/kaos) ändrar inte hur incidenterna själva förlöper
const T = stream('tidtabell');
import { fl } from './util.js';
import { FL, LOBBY, OFFICE_FLOORS, TOP } from './config.js';
import { S, hooks, hour, incidentOver, log } from './state.js';
import { trappedTalk } from './cast.js';
import { arriveOnFloor, evacFloor, makePerson, pev, pn, setTrip, toStairs } from './people.js';
import { fireReturn } from './life.js';
import { allowedDest, allowedFor, allowedPos, benched, ffAllowed, inFireZone, posOf, rebuildPicks, safeFloor } from './dispatch.js';
import { canBrakeTo, deckFloor, exitAll, recallCar, releaseCalls, restoreElevator, setMode } from './elevators.js';
import { cableCandidate } from './service.js';
import { systems, system } from './systems.js';
/** @typedef {import('./elevators.js').Elevator} Elevator */
/** @typedef {import('./people.js').Person} Person */

// ---------- Incidenter ----------
/** våningar där spelaren kan starta en brand: allt ovanför entrén utom takterrassen */
export const FIRE_FLOORS = FL.map((_, f) => f).filter(f => f > LOBBY && f <= TOP && FL[f].theme !== 'roof');
/** Utlös en incident nu. target: våningen som brinner, eller hissen (id) som går sönder / blir het / får linbrott. */
export function trigger(type, target = null) {
  const s = system(type);
  if (!s || !s.trigger) return;
  const e = target !== null && target !== undefined && type !== 'fire' ? S.elevators[target] || null : null;
  return s.trigger(target, e); // (posterna i systems.js)
}
/** incidenternas egen slump (våningen som börjar brinna, hissen som går sönder – systems.js) */
export const incPick = pick;
/** Trappresor sedan incidenten började (räknaren stairs0 på dag day0). Det mjuka dygnsskiftet byter S.stats mitt i
 *  incidenten: då räknas gårdagens rest (S.yesterday) och dagens resor ihop. */
function stairsSince(stairs0, day0) {
  if (S.day === day0) return S.stats.stairs - stairs0;
  const y = S.yesterday && S.yesterday.day === day0 ? S.yesterday.stats.stairs - stairs0 : 0;
  return Math.max(0, y) + S.stats.stairs;
}
export function incidentStarted(floor) {
  S.stats.incidents++;
  hooks.incident(floor);
}
// --- Brand ---
/** Branden (S.fire) @typedef {{ floor: number, t0: number, mode: string, brigadeAt: number, brigade: boolean, outAt: number|null,
 *   attackBy: number, smoked: number, evac: number, stairs0: number, day0: number, assembled: number }} Fire */
/** Brandkåren på plats (S.brigade): när, brandhissen och brandvåningen @typedef {{ t0: number, car: number|null, floor: number }} Brigade */
/** Brand på våning f. Larmet återkallar hissarna automatiskt (auto = false: spelaren/testet väljer själv). */
export function startFire(f = pick(OFFICE_FLOORS.slice(1)), auto = true) {
  if (S.fire) return;
  S.fire = { floor: f, t0: S.t, mode: 'none', brigadeAt: S.t + rand(22, 30), brigade: false, outAt: null, attackBy: 0,
    smoked: 0, evac: 0, stairs0: S.stats.stairs, day0: S.day, assembled: 0 };
  log(sv`🔥 BRAND på våning ${fl(f)}! Larmet går – våning ${fl(f - 1)} och uppåt utryms`, 'alert');
  for (const p of S.people) {
    if (!inFireZone(p.floor)) continue;
    const queued = p.state === 'wait' || p.state === 'toQueue', out = evacFloor(p);
    if (p.state === 'office') p.timer = rand(0.2, 3);
    // (husets personal går ner till entrén och väntar där – de lämnar inte huset, som när de sitter på sin post)
    else if (queued && p.crewId) {
      if (p.goal !== LOBBY) { const x = p.x; p.onBreak = false; setTrip(p, LOBBY, 'BRANDLARM – går ner till entrén', false); p.x = x; }
    } else if (queued && !(p.goal === out && p.leaving)) {
      p.evac = true; p.evacFrom = p.goal; const x = p.x; setTrip(p, out, 'BRANDLARM – utrymning!', true); p.x = x;
      pev(p, sv`Brandlarmet går! Ändrar mål till ${fl(out)}`);
      // står redan vid utgången (t.ex. VIP-gästerna vid helikoptern på taket): gå ut direkt i stället för att köa
      if (p.floor === out) arriveOnFloor(p);
    } else if (['wait', 'toQueue', 'stairs', 'instairs'].includes(p.state) && p.goal === out && p.leaving) p.evac = true; // redan på väg ut
  }
  rebuildPicks();
  if (auto) { log('🚨 Brandlarmet återkallar alla hissar automatiskt', 'alert'); setFireMode('recall'); }
  incidentStarted(f);
}
export function setFireMode(m) {
  const F = S.fire;
  if (!F || F.mode === m) return;
  F.mode = m;
  // först: hissar som var låsta/återkallade får köra igen
  for (const e of S.elevators) { e.zoneLock = false; if (e.mode === 'recall' || e.mode === 'locked') restoreElevator(e); }
  // (brandzonen strök de stopp som låg i zonen: de som fortfarande är ombord ska av där – zonläget stryker dem igen nedan)
  for (const e of S.elevators) if (e.mode === 'normal') for (const p of e.passengers) if (p.state === 'ride') e.carCalls.add(posOf(e, p.dest));
  if (m === 'recall') {
    for (const e of S.elevators) if (e.mode === 'normal' && !e.ffCar) recallCar(e); // (brandhissen kör brandkåren)
    for (const p of S.people) if (p.state === 'wait') p.assigned = null;
    log('🚒 BRANDÅTERKALLNING: alla hissar kör direkt till sin hemvåning (oftast E) och stängs av', 'alert');
  } else if (m === 'zone') {
    const zmax = F.floor - 2; // högsta våningen hissarna får köra till
    for (const p of S.people) if (p.state === 'wait' && (!allowedFor(p, p.floor) || !allowedFor(p, p.dest))) toStairs(p, sv`Hissarna kör bara upp till ${fl(zmax)} – tar trapporna`);
    for (const e of S.elevators) {
      const safe = safeFloor(e), drop = safe ?? e.minF;
      // hissar som inte når någon våning utanför zonen kör ner till sin lägsta våning och spärras
      e.zoneLock = safe === null;
      for (const g of [...e.carCalls]) if (!allowedPos(e, g)) e.carCalls.delete(g);
      for (const p of e.passengers) {
        if (allowedDest(e, p)) continue;
        // hinner hissen inte bromsa till den säkra våningen läggs den om vid nästa stopp (zoneReroute)
        if (!canBrakeTo(e, drop)) continue;
        p.viaStairs = true; p.dest = deckFloor(e, p, drop); e.carCalls.add(drop);
        pev(p, sv`Brandzonen spärrad – hiss ${e.name} släpper av mig på ${fl(drop)}, sen trappan`);
      }
      if (e.zoneLock) log(sv`🚧 ${e.name} når ingen våning utanför brandzonen – kör till ${fl(drop)} och stängs av`, 'alert', e.color);
      if (e.parkTarget !== null && !allowedPos(e, e.parkTarget)) e.parkTarget = drop;
    }
    // den som väntar på en dubbeldäckare som inte längre får stanna där (eller vid målet) får en ny hiss
    for (const p of S.people) {
      const e = p.state === 'wait' && p.assigned !== null ? S.elevators[p.assigned] : null;
      if (e && (!allowedPos(e, posOf(e, p.floor)) || !allowedDest(e, p))) p.assigned = null;
    }
    log(sv`🚧 BRANDZON SPÄRRAD: hissarna kör bara upp till ${fl(zmax)}`, 'alert');
  } else {
    log('Brandläge: normal drift – hissarna kör som vanligt (genom röken!)', 'alert');
  }
  rebuildPicks();
}
export function fireTick() {
  const F = S.fire;
  if (!F.brigade && S.t >= F.brigadeAt) {
    F.brigade = true; F.attackBy = S.t + FF_ATTACK_S;
    log('🚒 Brandkåren är på plats – brandmännen går in', 'alert');
    brigadeArrives(F);
  }
  // branden släcks när brandmännen är framme (hinner de inte dit släcker kåren utifrån med stegbilen)
  if (F.brigade && F.outAt === null) {
    const at = S.people.find(p => p.ff && !p.dead && p.state === 'office' && p.floor === F.floor);
    if (at || S.t >= F.attackBy) {
      F.outAt = S.t + FIRE_OUT_S;
      log(at ? sv`🚒 Brandmännen är framme på ${fl(F.floor)} och släcker` : '🚒 Brandkåren släcker utifrån med stegbilen', 'alert');
    }
  }
  if (F.outAt !== null && S.t >= F.outAt) { endFire(); return; }
  // rök: hissar i eller ovanför brandzonen, och folk som väntar på brandvåningen
  for (const e of S.elevators) {
    if (e.pos < F.floor - 0.5) continue;
    for (const p of e.passengers) {
      if (p.smoked) continue;
      p.smoked = true; F.smoked++; S.stats.smoked++; p.mood = 2;
      pev(p, sv`Rök i hisschaktet! *host host* (hiss ${e.name} vid våning ${fl(Math.round(e.pos))})`);
      log(sv`💨 ${pn(p)} fick rök i sig i hiss ${e.name}`, 'alert', e.color, p.id);
    }
  }
  for (const p of S.people) {
    if (p.state === 'wait' && p.floor === F.floor && S.t - p.waitStart > 4 && !p.smoked) {
      p.smoked = true; F.smoked++; S.stats.smoked++;
      pev(p, 'Står och väntar på hissen mitt i röken! *host*');
      log(sv`💨 ${pn(p)} står i röken på ${fl(F.floor)} och väntar på hiss`, 'alert', null, p.id);
    }
  }
}
export function endFire() {
  const F = S.fire;
  log(sv`✅ Branden på ${fl(F.floor)} är släckt · ${F.evac} utrymda · ${F.smoked} rökexponerade`, 'alert');
  S.fire = null;
  for (const e of S.elevators) {
    e.zoneLock = false;
    if (e.mode === 'recall' || e.mode === 'locked') restoreElevator(e);
    if (e.ffCar) { e.ffCar = false; e.indep = false; } // brandhissen går i vanlig trafik igen
  }
  for (const p of S.people) {
    // den som inte hann ut vänder: den som står i kön direkt, den som är i trappan eller hissen när hen är nere
    // (den lösa hunden ska inte gå ut: den springer runt som förut och kan fångas igen – dog.js)
    if (p.dog && p.leaving) {
      p.leaving = false; p.why = 'Faran över – springer vidare';
      if (p.state === 'wait' || p.state === 'toQueue') { const x = p.x; setTrip(p, p.floor, p.why, false); p.x = x; }
    }
    if (p.evac && !p.role && p.state !== 'assembly' && p.evacFrom !== undefined) {
      if (p.state === 'wait' || p.state === 'toQueue') { p.evac = false; fireReturn(p, 'Faran över – tillbaka in'); }
      else p.evacBack = true;
    }
    p.evac = false;
    // brandmännen går tillbaka till brandbilen, de utrymda på återsamlingsplatsen går in igen (i omgångar)
    if (p.ff && p.state === 'office') p.timer = Math.min(p.timer, rand(1, 3));
    if (p.state === 'assembly') p.backAt = S.t + rand(2, 14);
  }
  const back = S.people.filter(p => p.state === 'assembly').length, stairs = stairsSince(F.stairs0, F.day0);
  incidentOver('fire', '✅ Branden är släckt',
    sv`Branden på våning ${fl(F.floor)} varade ${Math.round(S.t - F.t0)} s. ${F.evac} utrymdes${back ? sv` – ${back} väntade på återsamlingsplatsen och går in igen` : ''}`
    + `${stairs ? sv`, ${stairs} tog trapporna` : ''}. ${F.smoked ? sv`${F.smoked} fick rök i sig.` : 'Ingen fick rök i sig.'}`, { floor: F.floor });
}
// --- Brandkåren ---
/** så lång tid tar släckningen när brandmännen är framme (s) – grafiken räknar förloppet på den (fireProg i pixroof.js) */
export const FIRE_OUT_S = 16;
/** så länge brandmännen har på sig att nå branden innan kåren släcker utifrån (s) */
export const FF_ATTACK_S = 45;
/** Brandkåren kommer: varuhissen blir brandhiss (om den når upp) och tre brandmän åker upp till två våningar
 *  under branden och springer resten i trappan. Når hissen inte dit (eller är den avstängd, blöt eller
 *  kapad, eller strömmen borta) springer de hela vägen.
 *  Brinner det högst två våningar över entrén finns inget att åka till: de springer direkt upp till branden
 *  (annars vore entrén deras mål – de vore "framme" och gick rakt ut igen). */
function brigadeArrives(F) {
  const V = S.elevators.find(e => e.freight), low = F.floor - 2 <= LOBBY, tf = low ? F.floor : F.floor - 2;
  let car = null;
  if (!low && V && V.stops.has(tf) && V.stops.has(LOBBY) && ['normal', 'recall', 'locked'].includes(V.mode) && !benched(V) && !V.hold && S.power) {
    V.ffCar = true; // (före återställningen – annars återkallas den direkt igen)
    // de som redan är ombord ska av innan brandmännen åker: en återkallad korg var på väg hem med dem och släpper av dem där
    // (sedan trappan); annars får brandhissen stanna där de skulle av (allowedPos i dispatch.js) – den kör inte runt med dem
    if (V.mode === 'recall') {
      for (const p of V.passengers) {
        if (ffAllowed(posOf(V, p.dest)) || !canBrakeTo(V, V.home)) continue;
        p.viaStairs = true; p.dest = deckFloor(V, p, V.home);
        pev(p, sv`Hiss ${V.name} blir brandhiss – släpper av mig på ${fl(V.home)}, sen trappan`);
      }
    }
    if (V.mode !== 'normal') restoreElevator(V);
    // (stopp som brandhissen inte får göra stryks – de som lades om ovan, och gamla stopp utan passagerare)
    for (const g of [...V.carCalls]) if (!allowedPos(V, g)) V.carCalls.delete(g);
    V.indep = true; V.zoneLock = false; V.parkTarget = null; V.sleep = false;
    releaseCalls(V, 'blir brandhiss åt brandkåren');
    car = V;
    log(sv`🚒 ${V.name} blir brandhiss – brandmännen åker upp till ${fl(tf)}`, 'alert', V.color);
  }
  S.brigade = { t0: S.t, car: car ? car.id : null, floor: F.floor };
  for (let i = 0; i < 3; i++) spawnFirefighter(tf, i, !car);
}
function spawnFirefighter(tf, i, walk) {
  const p = makePerson('staff', LOBBY, -30 - i * 18);
  p.role = 'brandman'; p.ff = true; p.fit = 1; p.task = 'Släcker branden';
  // mörk utryckningsdräkt och gul hjälm
  p.look.shirt = '#2b2f45'; p.look.pants = '#2b2f45'; p.look.tie = false; p.look.acc = 0; p.look.hair = 1; p.look.hairC = '#ffd23f';
  setTrip(p, tf, walk ? sv`Brandkåren: springer upp till ${fl(tf)}` : sv`Brandkåren: upp till ${fl(tf)} med brandhissen`);
  S.people.push(p);
  if (walk && p.state === 'toQueue') toStairs(p, 'Brandkåren: springer upp i trapphuset');
  pev(p, sv`Springer in i entrén i rökdykarutrustning · ${p.why}`);
  log(sv`🚒 ${pn(p)} (brandman) går in`, 'person', null, p.id);
}
/** brandmannens nästa beslut (anropas från personernas rollogik) @param {Person} p */
export function ffNext(p) {
  const F = S.fire;
  if (!F) return [p.exitFloor, 'Branden är släckt – tillbaka till brandbilen'];
  if (p.floor < F.floor) { p.ffStairs = true; return [F.floor, 'Springer de sista våningarna upp till branden']; }
  return null;
}
/** brandkåren åker när alla brandmän har gått ut */
function brigadeTick() {
  if (S.brigade && !S.fire && !S.people.some(p => p.ff && !p.dead)) { S.brigade = null; log('🚒 Brandbilen åker iväg', 'alert'); }
}
// --- Strömavbrott ---
/** Strömavbrottet (S.outage). busy = hissen som nödsänks just nu; för efterspelet: orsak, instängda, längst instängd …
 * @typedef {{ t0: number, backAt: number, genAt: number|null, gen: boolean, auto: boolean, busy: number|null,
 *   cause: string|null, trapIds: number[], maxTrap: number, stairs0: number, day0: number, rescued: number, nextTalk: number }} Outage */
export function startOutage() {
  if (!S.power) return;
  S.power = false;
  S.outage = { t0: S.t, backAt: S.t + rand(40, 55), genAt: null, gen: false, auto: false, busy: null,
    // för efterspelet: orsak, vilka som satt fast, längst instängd, trappresor och räddade hissar; när någon säger något
    cause: null, trapIds: [], maxTrap: 0, stairs0: S.stats.stairs, day0: S.day, rescued: 0, nextTalk: S.t + rand(3, 6) };
  for (const e of S.elevators) { e.v = 0; if (e.state === 'moving') e.stuck = true; }
  for (const p of S.people) if (p.state === 'wait') p.assigned = null;
  rebuildPicks();
  log('⚡ STRÖMAVBROTT! Alla hissar stannar där de är', 'alert');
  incidentStarted(null);
}
/** hissar där folk sitter fast när strömmen går: i normal drift, eller på väg hem i en brandåterkallning @param {Elevator} e */
const stranded = e => e.mode === 'normal' || e.mode === 'recall';
/** @param {Elevator} e */
export const canRescue = e => !S.power && S.outage && S.outage.gen && S.outage.busy === null && stranded(e)
  && e.passengers.length > 0 && !(e.state === 'doors' && e.door >= 0.95);
/** @param {Elevator} e */
export function startRescue(e, how) {
  if (!canRescue(e)) return;
  // nödsänk till närmaste våning nedanför där hissen har dörrar (expresshissar har inga dörrar på vägen)
  let below = e.minF;
  for (const f of e.stops) if (f <= e.pos + 1e-6 && f > below) below = f;
  setMode(e, 'rescue'); e.rs = 'move'; e.rescueTarget = below; e.v = 0;
  S.outage.busy = e.id; S.outage.rescued++;
  log(sv`🔋 ${how === 'auto' ? 'Auto-räddning' : 'Du'} nödsänker hiss ${e.name} till ${fl(e.rescueTarget)} (${e.passengers.length} instängda${e.passengers.some(p => p.medic) ? ', ambulanspersonalen först' : ''})`, 'alert', e.color);
  for (const p of e.passengers) pev(p, sv`Hiss ${e.name} nödsänks på reservkraft – snart ute!`);
}
export function outageTick(dt) {
  const O = S.outage;
  if (O.genAt !== null && !O.gen && S.t >= O.genAt) { O.gen = true; log('🔋 Reservkraften är igång – räcker till EN hiss i taget', 'alert'); }
  for (const e of S.elevators) {
    if (!stranded(e)) continue;
    if (e.state === 'doors' && e.door >= 0.95) { if (e.passengers.length) exitAll(e, e.floor, 'Strömavbrott – dörrarna står öppna, går ut'); continue; }
    for (const p of e.passengers) {
      p.trapT = (p.trapT || 0) + dt; S.stats.trappedSec += dt;
      if (p.trapT > O.maxTrap) O.maxTrap = p.trapT;
      if (!p.trapNoted) { if (!O.trapIds.includes(p.id)) O.trapIds.push(p.id); p.trapNoted = true; pev(p, sv`Hiss ${e.name} tvärstannade – vi sitter fast${Math.abs(e.pos - Math.round(e.pos)) > 0.05 ? ' mellan våningarna' : ''}!`); }
      p.mood = p.trapT > 25 ? 2 : p.trapT > 8 ? 1 : 0;
    }
  }
  // de instängda pratar (och stamgästerna har egna repliker)
  if (S.t >= O.nextTalk) {
    O.nextTalk = S.t + rand(6, 11);
    const cars = S.elevators.filter(e => stranded(e) && e.passengers.length && !(e.state === 'doors' && e.door >= 0.95));
    if (cars.length) trappedTalk(pick(cars));
  }
  if (O.gen && O.auto && O.busy === null) {
    // ambulanspersonalen först, sedan den fullaste hissen
    /** @param {Elevator} e */
    const medics = e => e.passengers.some(p => p.medic) ? 1 : 0;
    const c = S.elevators.filter(canRescue).sort((a, b) => medics(b) - medics(a) || b.passengers.length - a.passengers.length)[0];
    if (c) startRescue(c, 'auto');
  }
  if (S.t >= O.backAt) endOutage();
}
export function endOutage() {
  const O = S.outage;
  S.power = true; S.powerBack = S.t;
  const trapped = Math.round(S.stats.trappedSec);
  S.outage = null;
  for (const e of S.elevators) { e.stuck = false; if (e.mode === 'dead' || e.mode === 'rescue') restoreElevator(e); }
  // (de som sitter fast efter ett linbrott eller i en korg som tvärstannat sitter kvar – strömmen hjälper inte dem)
  for (const e of S.elevators) if (e.mode !== 'snapped' && !(e.mode === 'broken' && e.fault && e.fault.trapped)) for (const p of e.passengers) { if (p.trapNoted) pev(p, 'Strömmen är tillbaka – hissen rullar igen!'); p.trapT = 0; p.trapNoted = false; }
  // hissarna startar om en i taget, nerifrån och upp (inte alla motorer på en gång)
  S.elevators.forEach((e, i) => { e.restartAt = S.t + 0.8 + i * 0.7; });
  log(sv`💡 Strömmen är tillbaka! (totalt ${trapped} instängd-sekunder idag) – hissarna startar om en i taget`, 'alert');
  // startströmmen: ibland blir en motor het när allt går igång samtidigt (en kedja av incidenter)
  if (rng() < 0.4) {
    const c = S.elevators.filter(e => e.mode === 'normal' && !e.hot && !e.hold).sort((a, b) => b.passengers.length - a.passengers.length || b.heat - a.heat)[0];
    if (c) { c.heat = Math.max(c.heat, 1.02); log(sv`🌡️ Startströmmen värmer motorn i ${c.name} – överhettningsskyddet löser ut`, 'alert', c.color); }
  }
  if (O) {
    const n = O.trapIds.length, st = stairsSince(O.stairs0, O.day0);
    incidentOver('power', '💡 Strömmen är tillbaka',
      `Avbrottet${O.cause === 'blixt' ? ' (blixtnedslaget)' : ''} varade ${Math.round(S.t - O.t0)} s. `
      + (n ? sv`${n} satt fast i hissarna, längst ${Math.round(O.maxTrap)} s.` : 'Ingen satt fast i hissarna.')
      + (O.rescued > 1 ? sv` Reservkraften nödsänkte ${O.rescued} hissar.` : O.rescued ? ' Reservkraften nödsänkte en hiss.' : '')
      + (st ? sv` ${st} tog trapporna.` : '') + ' Hissarna startar om en i taget.');
  }
}
// ---------- Dygnets incidenter: tidtabell och förvarningar ----------
// Varje dygn får 1–3 slumpade incidenter, spridda över dagen med tyngdpunkt i rusningarna och lunchen,
// och ibland ett strömavbrott mitt i natten. Före varje incident kommer en förvarning (det luktar bränt,
// lamporna flimrar, det mörknar, motorn brummar, linorna knarrar) så att man hinner titta dit.
/** hur troligt en incident börjar vid klockan h (rusningarna och lunchen mest) */
const INC_WEIGHT = h => (h < 7 ? 0 : h < 7.5 ? 0.6 : h < 9.5 ? 1.6 : h < 11 ? 1 : h < 13 ? 1.5 : h < 15.5 ? 1 : h < 18.5 ? 1.6 : h < 22 ? 0.7 : 0);
/** minsta avstånd mellan två planerade incidenter (speltimmar) */
const INC_GAP = 1.2;
/** dygnets tidtabell (anropas av resetDay) */
/** Slumpen: hur ofta incidenterna kommer (spelarens reglage). 'av' = bara det spelaren framkallar. */
export const INC_LEVELS = ['av', 'lugn', 'normal', 'kaos'];
export const INC_LEVEL_NAMES = { av: 'Av', lugn: 'Lugnt', normal: 'Normalt', kaos: 'Kaos' };
/** Dygnets tidtabell (anropas av resetDay, och från klockslaget from när spelaren ändrar slumpen). */
export function planIncidents(from = 6) {
  S.warn = null;
  const lv = S.incLevel;
  if (lv === 'av') { S.incPlan = []; return; }
  const h0 = Math.max(7, from), left = Math.max(0, (22 - h0) / 15);
  const day = () => { for (;;) { const h = T.rand(h0, 22); if (T.rng() * 1.6 < INC_WEIGHT(h)) return h; } };
  let n = lv === 'normal' ? 1 + (T.rng() < 0.6 ? 1 : 0) + (T.rng() < 0.25 ? 1 : 0)
    : lv === 'lugn' ? (T.rng() < 0.6 ? 1 : 0) : 3 + (T.rng() < 0.6 ? 1 : 0) + (T.rng() < 0.4 ? 1 : 0);
  if (from > 6) n = Math.round(n * left);
  /** @type {{ at: number, night: boolean }[]} */
  const plan = [];
  if (h0 < 22) for (let i = 0; i < n; i++) plan.push({ at: day(), night: false });
  const night = lv === 'normal' ? 0.3 : lv === 'lugn' ? 0.1 : 0.6;
  if (T.rng() < night) plan.push({ at: T.rand(Math.max(23.5, from), 28.5), night: true }); // strömavbrott i mörkret
  plan.sort((a, b) => a.at - b.at);
  const gap = lv === 'kaos' ? INC_GAP / 2 : INC_GAP;
  for (let i = 1; i < plan.length; i++) plan[i].at = Math.max(plan[i].at, plan[i - 1].at + gap);
  S.incPlan = plan.filter(x => x.at < 29.5 && x.at >= from);
}
/** Spelaren ändrar slumpen: resten av dygnets tidtabell slumpas om (en förvarning som pågår får fortsätta). */
export function setIncLevel(v) {
  if (!INC_LEVELS.includes(v) || S.incLevel === v) return;
  S.incLevel = v;
  const W = S.warn;
  planIncidents(hour());
  if (v !== 'av') S.warn = W;
  else if (W && W.car !== undefined) S.elevators[W.car].creak = false;
  log(sv`🎲 Slumpen: ${INC_LEVEL_NAMES[v]}${v === 'av' ? ' – inga fler incidenter av sig själva i dag' : S.incPlan.length === 1 ? ' – en incident kvar i dagens tidtabell' : sv` – ${S.incPlan.length} incidenter kvar i dagens tidtabell`}`, 'sys');
}
/** linorna i den mest slitna hissen kan gå av (bara om de är rejält slitna) */
export const cableRisk = () => {
  const c = S.elevators.filter(e => cableCandidate(e) && e.wear >= 0.25).sort((a, b) => b.wear - a.wear)[0];
  return c ? { e: c, w: (c.wear - 0.2) * 1.2 } : null;
};
/** hissar som kan få ett fel eller en het motor (de som kör som vanligt) */
export const busyCars = () => S.elevators.filter(e => e.mode === 'normal' && !e.hold && !e.breakNext && !e.indep && !e.hot);
/** välj incident (viktad, i registrets ordning – systems.js) och var den händer */
function chooseIncident(night) {
  if (night) return S.power && !S.fire ? { type: 'power' } : null;
  /** @type {[import('./systems.js').System, number][]} */
  const opts = [];
  for (const s of systems()) {
    const w = s.weight ? s.weight() : 0;
    if (w) opts.push([s, w]);
  }
  if (!opts.length) return null;
  let r = rng() * opts.reduce((a, o) => a + o[1], 0), chosen = opts[0][0];
  for (const [s, w] of opts) { r -= w; if (r <= 0) { chosen = s; break; } }
  return { type: chosen.key, ...(chosen.pick ? chosen.pick() : {}) };
}
/** förvarningens längd i sekunder (verklig tid) per incidenttyp (warnS i systems.js) */
export const warnS = type => system(type).warnS;
/** En incident i tidtabellen som ska bryta ut: typen och var (våning för brand, hiss för fel/värme/linbrott/panorama)
 * @typedef {{ type: string, floor?: number, car?: number }} IncPick */
/** Förvarningen som pågår (S.warn) @typedef {IncPick & { t0: number, until: number }} Warn */
/** förvarningen startar: incidenten bryter ut när den är slut @param {IncPick} inc */
function startWarn(inc) {
  const e = inc.car !== undefined ? S.elevators[inc.car] : null;
  S.warn = { ...inc, t0: S.t, until: S.t + warnS(inc.type) };
  log(system(inc.type).warn(e, inc), 'alert', e ? e.color : null);
  if (inc.type === 'fire') for (const p of S.people) if (p.floor === inc.floor && p.state === 'office') pev(p, 'Känner ni lukten? Det luktar bränt…');
  if (inc.type === 'cable' && e) { e.creak = true; for (const p of e.passengers) pev(p, 'Det knarrar i linorna ovanför korgen…'); }
}
/** förvarningen är slut: incidenten bryter ut (om den fortfarande kan) */
function fireWarn(W) {
  system(W.type).hit(W, W.car !== undefined ? S.elevators[W.car] : null);
}
export function incidentTick(dt) {
  if (S.fire) fireTick();
  brigadeTick();
  if (S.outage) outageTick(dt);
  if (S.incLevel === 'av') { if (S.warn) { const e = S.warn.car !== undefined ? S.elevators[S.warn.car] : null; if (e) e.creak = false; S.warn = null; } return; }
  if (S.warn) { if (S.t >= S.warn.until) { const W = S.warn; S.warn = null; fireWarn(W); } return; }
  const next = S.incPlan[0];
  if (!next || hour() < next.at) return;
  S.incPlan.shift();
  const inc = chooseIncident(next.night);
  if (inc) startWarn(inc);
}

// ---------- Spelarens åtgärder (används av knapparna och av testerna) ----------
export function startGenerator() {
  if (!S.outage || S.outage.genAt !== null) return;
  S.outage.genAt = S.t + 5; log('🔋 Reservkraften startar… (5s)', 'alert');
}
export function toggleAutoRescue(on = !(S.outage && S.outage.auto)) {
  if (!S.outage) return;
  S.outage.auto = on; log(sv`Auto-räddning ${on ? 'PÅ – ambulansen först, sedan fullaste hissen' : 'AV'}`, 'alert');
}
/** @param {Elevator} e */
export function toggleOff(e, off = !e.off) {
  e.off = off;
  log(`${e.name} ${off ? 'tas ur drift – kör klart sina passagerare men tar inga nya' : 'är i drift igen'}`, 'alert', e.color);
}

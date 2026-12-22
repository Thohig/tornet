// Spelarens åtgärder. Allt spelaren gör som påverkar simuleringen går via act(), så att gränssnittet aldrig
// ändrar simuleringens tillstånd direkt. Rör aldrig DOM – gränssnittet anropar act().
//
// Översikt:
// spelarens åtgärder via `act()` (tabellen `ACTIONS`), `changeStrategy`, `triggers()` (registrets incidenter och
// händelserna i `EXTRA_TRIGGERS` – allt som kan framkallas: `act('trigger', typ, mål)` där mål är våning för brand
// och hiss-id för fel/värme/linbrott)
import { BX0, LOBBY, STRAT_NAMES, WAIT_X1, surf } from './config.js';
import { S, clockStr, hooks, log } from './state.js';
import { clamp } from './util.js';
import { pev, spawnVisitor } from './people.js';
import { busFrom, spawnBus } from './tour.js';
import { endVisning, nextVisning, orderVisning } from './visning.js';
import { heistChoice } from './heist.js';
import { systems } from './systems.js';
import { rebuildPicks } from './dispatch.js';
import { INC_LEVEL_NAMES, setFireMode, setIncLevel, startGenerator, startRescue, toggleAutoRescue, toggleOff, trigger } from './incidents.js';
import { setStormMode, setWeather, strikeNow } from './weather.js';
import { moveNow, setMoveBlankets, setMoveRoute, setMoveWind } from './visits.js';
import { orderService, startFan } from './service.js';
import { delayTrain } from './train.js';
import { vipNow } from './life.js';
import { chiefBack, playerChose, playerSet, setChief } from './chief.js';
import { panoText, setPanoHow } from './pano.js';
import { startChaos } from './chaos.js';
import { gondolaText, setGondolaHow } from './gondola.js';
import { setDogLock } from './dog.js';
import { setLeakMode } from './leak.js';
import { setCrashMode } from './crash.js';
import { setTunnelMode } from './tunnel.js';
import { setRulltrappaMode } from './rulltrappa.js';
import { setPanicMode } from './panic.js';
import { setPartyMode } from './party.js';
import { sv } from './sv.js';

/** Byt styrlogik: hallknapparna nollställs och alla väntande fördelas om. */
export function changeStrategy(k) {
  if (S.strategy === k) return;
  S.strategy = k;
  S.calls = {};
  for (const p of S.people) if (p.state === 'wait') { p.assigned = null; p.bank = null; p.fixAt = 0; pev(p, 'Styrlogiken byttes – får en ny hiss'); }
  for (const e of S.elevators) { e.parkTarget = null; e.sleep = false; }
  S.peakMode = null;
  rebuildPicks();
  log(sv`Styrlogik bytt till ${STRAT_NAMES[k]} – alla väntande fördelas om`, 'sys');
}
/** inställningar som spelaren kan ändra under dygnet, och hur ändringen skrivs i loggen */
const SETTINGS = ['mistakes', 'maint'];
const SETTING_TEXT = { mistakes: { av: 'Felknappar: av', lite: 'Felknappar: lite', mycket: 'Felknappar: mycket' },
  maint: { natt: 'Underhåll: nattservice', fel: 'Underhåll: bara vid fel' } };
/** Händelser som bara kan framkallas (de har ingen post med trigger i registret, systems.js). */
const EXTRA_TRIGGERS = {
  move: () => moveNow(), lightning: () => strikeNow(), cold: () => setWeather('cold'), heatwave: () => setWeather('heatwave'),
  train: () => delayTrain(), vip: () => vipNow(),
};
/** Allt spelaren kan framkalla: registrets incidenter och händelserna ovan.
 * target = våning (brand, vattenläcka) eller hiss (hissfel, het motor, linbrott); utelämnat = slumpen väljer. */
export const triggers = () => [...systems().filter(s => s.trigger).map(s => s.key), ...Object.keys(EXTRA_TRIGGERS)];
function triggerAny(type, target = null) {
  return EXTRA_TRIGGERS[type] ? EXTRA_TRIGGERS[type]() : trigger(type, target);
}
const FIRE_TEXT = { recall: 'Brandåterkallning', zone: 'Brandzon', none: 'Normal drift i branden' };
const car = id => S.elevators[id];

/** Alla spelaråtgärder. Argumenten är rena data (id, våningsindex, strängar). */
export const ACTIONS = {
  trigger: (type, target = null) => triggerAny(type, target),
  fireMode: m => { if (!S.fire) return; setFireMode(m); playerChose('fire', FIRE_TEXT[m], { inc: 'fire' }); },
  generator: () => { if (!S.outage) return; startGenerator(); playerChose('power', 'Reservkraften startad', { inc: 'power' }); },
  // (på/av är läget man vill ha, så att två som trycker samtidigt inte tar ut varandra; utelämnat = växla)
  autoRescue: on => { if (!S.outage) return; const auto = on ?? !S.outage.auto; if (S.outage.auto !== auto) toggleAutoRescue(auto); playerChose('power', sv`Auto-räddning ${S.outage.auto ? 'på' : 'av'}`, { inc: 'power' }); },
  rescue: id => { if (!S.outage) return; startRescue(car(id), 'manual'); playerChose('power', sv`Nödsänk ${car(id).name}`, { inc: 'power', car: id }); },
  carOff: (id, off) => { const e = car(id), want = off ?? !e.off; if (e.off !== want) toggleOff(e, want); },
  strategy: k => { const was = S.strategy; changeStrategy(k); playerChose('strategy', STRAT_NAMES[k]); if (was !== k) playerSet('strategy', STRAT_NAMES[k], false); },
  setting: (key, v) => { if (!SETTINGS.includes(key) || S[key] === v || !SETTING_TEXT[key][v]) return; S[key] = v; playerSet(key, SETTING_TEXT[key][v]); },
  incLevel: v => { if (S.incLevel === v) return; setIncLevel(v); if (S.incLevel === v) playerSet('incLevel', sv`Slumpen: ${INC_LEVEL_NAMES[v]}`); },
  chief: on => { if (!S.chief || S.chief.on === !!on) return; setChief(on); playerSet('chief', on ? 'Driftchefen sköter huset' : 'Driftchefen på rast'); },
  chiefBack: key => chiefBack(key),
  stormMode: m => { if (!S.storm) return; setStormMode(m); playerChose('storm', m === 'sway' ? 'Svajläge' : 'Kör som vanligt', { inc: 'storm' }); },
  fan: id => { startFan(car(id)); if (car(id).hot) playerChose(`heat${id}`, sv`Extrafläkten i ${car(id).name}`, { inc: 'heat', car: id }); },
  service: id => orderService(car(id)),
  visitor: (f, x) => visitorNow(f, x),
  bus: () => busNow(),
  // Murphys lag: kaosknappen – allt som kan gå fel går fel, en gång per dygn (chaos.js)
  chaos: () => startChaos(),
  // kuppen: polisens val – strömmen (cut/wait), var insatsstyrkan går in (garage/tak), tåget (stop/go), gå in nu (storm)
  heist: what => { const H = S.heist; if (!heistChoice(what)) return false; if (what === 'stop') delayTrain();
    playerChose('heist', { cut: 'Klipp strömmen', wait: 'Vänta ut dem', garage: 'Storma via garaget', tak: 'Storma via taket', stop: 'Stoppa tunnelbanan', go: 'Låt tåget gå', storm: 'Gå in nu!' }[what], { inc: 'heist', floor: H ? null : null }); return true; },
  // rundvisningen (ingen incident – den beställs): beställ hos guiden (start), direkt – guiden avbryter rasten (now),
  // gå vidare till nästa stopp (next), avsluta (end)
  visning: what => (what === 'start' ? orderVisning() : what === 'now' ? orderVisning(true) : what === 'next' ? nextVisning() : what === 'end' ? endVisning() : undefined),
  moveRoute: r => { if (!S.move) return; setMoveRoute(r); playerChose('move', `Flytten: ${{ auto: 'låt styrningen planera', varu: 'allt i varuhissen', balk: 'tungt med hissbalken' }[r]}`); },
  moveBlankets: on => setMoveBlankets(on),
  // fönsterputsaren som sitter fast: vevas upp (crank), in genom lastluckan (hatch) eller räddningstjänstens rep (rope)
  gondola: how => { if (!setGondolaHow(how, 'player')) return false; playerChose('gondola', gondolaText(how), { inc: 'gondola' }); return true; },
  // den lösa hunden: spärra hissarna på hundens våning (lock) eller släpp dem (free)
  dog: what => { if (!setDogLock(what === 'lock', 'player')) return false; playerChose('dog', what === 'lock' ? 'Spärra hissarna där hunden är' : 'Låt hunden åka', { inc: 'dog' }); return true; },
  // vattenläckan: hissarna i de blöta schakten ur drift (stop) eller kör vidare (run)
  leak: m => { if (!setLeakMode(m, 'player')) return false; playerChose('leak', m === 'stop' ? 'Hissarna i de blöta schakten står still' : 'Hissarna i de blöta schakten kör vidare', { inc: 'leak' }); return true; },
  // Hiss-O-Matic har kraschat: nödläge (nod) eller omstart (boot)
  crash: m => { if (!setCrashMode(m, 'player')) return false; playerChose('crash', m === 'boot' ? 'Hiss-O-Matic startas om' : 'Hissarna går i nödläge', { inc: 'crash' }); return true; },
  // rulltrappan stannar: gå i den (walk) eller spärra av (close)
  rulltrappa: m => { if (!setRulltrappaMode(m, 'player')) return false; playerChose('rulltrappa', m === 'close' ? 'Rulltrappan spärras av' : 'Folk får gå i rulltrappan', { inc: 'rulltrappa' }); return true; },
  // tåget i tunneln: vänta (wait) eller ersättningsbussar (bus)
  tunnel: m => { if (!setTunnelMode(m, 'player')) return false; playerChose('tunnel', m === 'bus' ? 'Ersättningsbussar på gatan' : 'Vi väntar på tåget', { inc: 'tunnel' }); return true; },
  // panik i hissen: prata i nödtelefonen (talk) eller veva ner korgen (crank)
  panic: m => { if (!setPanicMode(m, 'player')) return false; playerChose('panic', m === 'crank' ? 'Teknikern vevar ner korgen' : 'Vi pratar med dem i nödtelefonen', { inc: 'panic' }); return true; },
  // firmafesten: ballongerna i varuhissen (varu) eller i vilken hiss som helst (alla)
  party: m => { if (!setPartyMode(m, 'player')) return false; playerChose('party', m === 'varu' ? 'Ballongerna tar varuhissen' : 'Gästerna åker vilken hiss som helst', { inc: 'party' }); return true; },
  panoRescue: how => { if (!S.pano || !setPanoHow(how, 'player')) return; playerChose('pano', panoText(how), { inc: 'pano', car: S.pano.car }); },
  moveWind: c => { if (!S.move) return; setMoveWind(c); playerChose('move', c === 'varu' ? 'Lasset vid luckan i varuhissen' : 'Lasset vid luckan väntar'); },
};

/** Utför en spelaråtgärd direkt (testerna; gränssnittet går via kön, queueAct). */
export function act(name, ...args) {
  return ACTIONS[name](...args);
}

// ---------- Kön: åtgärder som gäller i ett bestämt steg ----------
// En åtgärd gäller i steget `at` (S.step), före allt annat i steget. I enspelarläget lägger gränssnittet den i
// nuvarande steg (den körs i nästa steg som tas, eller direkt om spelet står pausat). I multiplayer bestämmer
// servern steget (nu + en fördröjning) och skickar åtgärden till alla, så att alla kör den i samma steg. Kön ligger
// i S (S.acts), så att den följer med när huset sparas. Svaret går till gränssnittet genom hooks.acted.

/** Lägg en åtgärd i kön. who = vem som gjorde den (spelaren; '' = det här fönstret). Samma steg: i den ordning de kom.
 * @param {number} at @param {string} who @param {string} name @param {...any} args */
export function queueAct(at, who, name, ...args) {
  if (!Object.hasOwn(ACTIONS, name)) throw new Error(`queueAct: okänd åtgärd ${name}`);
  let i = S.acts.length;
  while (i > 0 && S.acts[i - 1].at > at) i--;
  S.acts.splice(i, 0, { at, who, name, args });
}
// Vem som gör åtgärden som körs just nu (spelarens namn i det gemensamma huset, '' lokalt): playerChose i chief.js
// skriver det i beslutet. Gäller bara medan åtgärden körs och nollställs efteråt – inget tillstånd mellan stegen.
let actor = '';
export const actingPlayer = () => actor;
/** Kör de åtgärder i kön som gäller i det här steget (eller borde ha gällt tidigare). Anropas först i step (sim.js). */
export function runActs() {
  while (S.acts.length && S.acts[0].at <= S.step) {
    const a = /** @type {import('./state.js').QueuedAct} */ (S.acts.shift());
    actor = a.who;
    let r;
    try { r = ACTIONS[a.name](...a.args); } finally { actor = ''; }
    hooks.acted(a, r);
  }
}

/** Turistbussen: texten i hallen och loggen när den inte kan komma (då finns inget att se). */
function busNow() {
  const n = spawnBus();
  if (n < 0) return n; // (en buss står redan vid hållplatsen)
  const x = BX0 + 200, y = surf(LOBBY) - 90;
  if (n) { S.fx.push({ x, y, text: 'TURISTBUSS!', color: '#ff8c42', life: 2, size: 30 }); return n; }
  const h = busFrom();
  S.fx.push({ x, y, text: h === null ? 'STÄNGT – KOM IMORGON!' : sv`FÖRST KL ${clockStr(h)}!`, color: '#ff5d52', life: 2.5, size: 24 });
  log(h === null ? 'Bussen vände – takterrassen och Sky Café hinner inte ta emot en tur till i dag'
    : sv`Bussen vände – takterrassen och Sky Café är stängda, Stadsturen kan komma från ${clockStr(h)}`, 'sys');
  return n;
}
/** En besökare på våningen f vid x (inte vid brand): ”+1!” eller ”STÄNGT!” i hallen. @param {number} f @param {number} x */
function visitorNow(f, x) {
  if (S.fire) return null;
  const v = spawnVisitor(f, clamp(x, BX0 + 40, WAIT_X1 - 20));
  S.fx.push(v ? { x, y: surf(f) - 70, text: '+1!', color: '#7cf06b', life: 1.2 } : { x, y: surf(f) - 70, text: 'STÄNGT!', color: '#ff5d52', life: 1.2 });
  return v;
}

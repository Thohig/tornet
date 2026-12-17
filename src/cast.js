// Stamgästerna: återkommande karaktärer med samma namn, utseende och egenheter varje dag.
// Datan (namn, utseende, repliker) ligger i CAST i config.js; här finns deras beteenden.
// Allt slumpas med simuleringens rng, så stamgästerna gör samma sak varje gång med samma frö.
import { stream } from './rng.js';
import { sv } from './sv.js';
const { pick, rng } = stream('repliker');
import { CAST, CAFE, LOBBY, OFFICE_FLOORS, SPOTS, floorOpen, floorWith, idx, shaftCX } from './config.js';
import { S, log } from './state.js';
import { makePerson, pev, setTrip } from './people.js';
// vem stamgästen är (vikt, tålamod, trappbenägenhet …) dras ur en egen ankomstström per stamgäst, inte ur 'inkallade'
// som beror på styrlogiken: samma frö ger samma stamgäster oavsett styrlogik, och en stamgäst som är kvar sedan i går
// (mjukt dygnsskifte) flyttar inte de andras slumptal
const CASTG = Object.fromEntries(CAST.map(c => [c.id, stream(`stamgäst-${c.id}`)]));
/** @typedef {import('./elevators.js').Elevator} Elevator */
/** @typedef {import('./people.js').Person} Person */

/** @typedef {import('./config.js').CastDef} CastDef */
export const castDef = id => CAST.find(c => c.id === id);
/** våningsindex för en karaktärs hemvåning: en etikett ('3') eller en tagg ('law') */
const homeOf = c => { const t = floorWith(c.home); return t >= 0 ? t : idx(c.home); };

/**
 * Repliken visas i en pratbubbla en stund och hamnar i loggen och personens historik.
 * later = personen är inne i ett rum (syns inte) – repliken sägs när hen kommer ut i kön.
 * @param {Person} p
 */
export function say(p, key, vars = {}, later = false) {
  const c = castDef(p.cast);
  if (!c || !c.lines[key]) return;
  const text = pick(c.lines[key]).replace(/\{(\w+)\}/g, (_, k) => String(vars[k] ?? ''));
  if (later) { p.sayLater = text; return; }
  speak(p, text);
}
/** säg en sparad replik (anropas när personen ställer sig i kön) @param {Person} p */
export function flushSay(p) { if (p.sayLater) { speak(p, p.sayLater); p.sayLater = null; } }
/** chat = småprat som inte behöver synas: grafiken ritar det bara där det finns plats @param {Person} p */
export function speak(p, text, chat = false) {
  p.say = { text, until: S.t + 8, chat };
  pev(p, sv`Säger: "${text}"`);
  log(`💬 ${p.name}: "${text}"`, 'person', null, p.id);
}
/** @param {Person} p */
function castify(p, c) {
  p.name = c.name; p.cast = c.id; p.quirk = c.quirk; p.title = c.title;
  Object.assign(p.look, c.look);
  if (c.speed) p.speedMul = c.speed;
  return p;
}

// ---------- De anställda stamgästerna kommer på sina vanliga tider ----------
export function castSchedule() {
  return CAST.filter(c => c.kind === 'emp').map(c => ({ at: c.at, id: c.id }));
}
/** stamgästen kommer till jobbet (schemat i sim.js) @param {string} id */
export const spawnCast = id => spawnCastEmployee(castDef(id));
function spawnCastEmployee(c) {
  if (S.people.some(q => q.cast === c.id && !q.dead)) return null; // (kvar sedan i går efter ett mjukt dygnsskifte)
  const p = castify(makePerson('emp', LOBBY, -30, CASTG[c.id]), c);
  p.home = homeOf(c);
  if (!OFFICE_FLOORS.includes(p.home)) return null;
  const staff = SPOTS[p.home].map((s, i) => (s.staff ? i : -1)).filter(i => i >= 0);
  p.homeSpot = staff[0];
  p.leaveAt = c.leaveAt; p.lunchAt = c.lunchAt; p.lunched = false; p.cups = 0;
  if (p.look.acc === 1) p.cargo = { kind: 'portfölj', name: 'portfölj', kg: 3 };
  setTrip(p, p.home, sv`Till jobbet – ${p.title}`);
  S.people.push(p);
  pev(p, sv`Kliver in i entrén som vanligt · ${p.title}`);
  log(sv`★ ${p.name} kommer till jobbet (${p.title.split(' –')[0]})`, 'person', null, p.id);
  return p;
}
/** Boende som blir stamgäster (Majken, Lill-Olle) – anropas när de boende flyttar in på morgonen @param {Person} p */
export function castResident(p) {
  const c = CAST.find(x => x.resident === p.rtype && !S.people.some(q => q.cast === x.id));
  if (c) castify(p, c);
}
/** Pizzabudet är alltid Pizza-Pelle @param {Person} p */
export function castPizza(p) {
  const c = castDef('pelle');
  if (!p || !c) return;
  castify(p, c);
  say(p, 'arrive', {}, true);
}

// ---------- Egenheterna ----------
/** Gunnar gnäller högre ju längre han väntar */
const GRIPE_AT = [15, 35, 60];
/** @param {Person} p */
export function castWaitTick(p) {
  if (p.quirk !== 'gnäll') return;
  const n = p.gripes || 0;
  if (n < GRIPE_AT.length && p.waited > GRIPE_AT[n]) {
    p.gripes = n + 1; S.stats.gripes++;
    say(p, 'wait');
    if (n === GRIPE_AT.length - 1) p.mood = 2;
  }
}
/** Påstigning: Gunnar muttrar, Majken pratar med de andra, Lill-Olle jublar @param {Person} p @param {Elevator} e */
export function castBoard(p, e) {
  if (p.quirk === 'gnäll' && (p.gripes || 0) > 0) say(p, 'board');
  p.gripes = 0;
  if (p.quirk === 'pratig') {
    const others = e.passengers.filter(q => q !== p);
    if (!others.length || rng() > 0.7) return;
    const who = pick(others);
    S.stats.chats++;
    say(p, 'chat', { who: who.name });
    pev(who, `Majken pratar med mig i hissen`);
  }
  if (p.quirk === 'bus' && rng() < 0.4) say(p, 'ride');
}
/** Fia tar alltid trappan (så länge hissarna går – annars gör alla det ändå) @param {Person} p */
export const alwaysStairs = p => p.quirk === 'trappa';
/** Kurt hämtar kaffe så fort han sitter vid sin plats en stund @param {Person} p */
export function castNext(p, h) {
  if (p.quirk !== 'kaffe' || p.floor !== p.home || h >= 17.5 || !floorOpen(CAFE, h) || !floorOpen(CAFE, h + 1.2) || rng() > 0.55) return null;
  p.cups = (p.cups || 0) + 1; S.stats.cups++;
  say(p, 'coffee', { n: p.cups }, true);
  return [CAFE, sv`Kaffe nummer ${p.cups}`];
}
/** Doris håller upp dörren när någon är på väg till kön på våningen (en gång per stopp) @param {Elevator} e */
export function doorHold(e, f) {
  if (e.heldTrip === e.trips || !e.passengers.length && !e.reserved) return 0; // Doris är inte med
  const doris = S.people.find(p => p.quirk === 'dörr' && p.car === e && (p.state === 'ride' || p.state === 'boarding'));
  if (!doris) return 0;
  if (!S.people.some(q => q.state === 'toQueue' && q.floor === f && q !== doris)) return 0;
  e.heldTrip = e.trips; S.stats.holds++;
  say(doris, 'hold');
  return 2.5;
}
/** Andra artiga passagerare håller också upp dörren ibland (slås en gång per stopp, inte om Doris redan gör det) */
const HOLD_LINES = ['Vänta, jag håller dörren!', 'Spring, vi väntar!', 'Det finns plats!'];
/** @param {Elevator} e */
export function politeHold(e, f) {
  if (e.heldTrip === e.trips || e.politeTrip === e.trips || !e.passengers.length) return 0;
  const p = e.passengers.find(q => q.polite && q.state === 'ride' && !q.cast);
  // bara för den som kommer springande – nära hissen, inte för alla som är på väg genom entrén
  const cx = shaftCX(e.id);
  if (!p || !S.people.some(q => q.state === 'toQueue' && q.floor === f && Math.abs(q.x - cx) < 220)) return 0;
  e.politeTrip = e.trips;
  if (rng() > 0.5) return 0;
  e.heldTrip = e.trips; S.stats.holds++;
  speak(p, pick(HOLD_LINES));
  return 1.5;
}
// ---------- Efterspelet: folk pratar om incidenten efteråt ----------
/** hur länge efter en incident folk pratar om den (sekunder) */
export const TALK_S = 150;
const TALK = {
  fire: ['Såg du brandbilarna?', 'Jag luktar fortfarande rök.', 'Tur att larmet tog ner hissarna.', 'Vi stod ute i en evighet!'],
  power: ['Satt du också fast i mörkret?', 'Jag trodde aldrig att strömmen skulle komma tillbaka!', 'Hela huset blev svart!'],
  storm: ['Kände du hur huset svajade?', 'Panoramahissen är inget för mig i blåst.', 'Vilket oväder!'],
  heat: ['Det luktade bränt motor förut.', 'Hissen var varm som en bastu!'],
  cable: ['Hörde du om linbrottet?! Jag tar trappan i morgon.', 'De fick klättra ut genom taket!'],
  fault: ['Den där hissen krånglade förut – jag satt fast!', 'Teknikern fick bända upp dörrarna.'],
  pano: ['Såg du? De firade ner folk från panoramahissen!', 'Jag tar trappan i en vecka nu.', 'Hängde de verkligen i rep utanpå huset?'],
};
/** någon i korgen pratar om den senaste incidenten (en gång per person och incident) @param {Person} p @param {Elevator} e */
export function incidentTalk(p, e) {
  const L = S.lastInc;
  if (!L || S.t - L.t > TALK_S || p.talkedInc === L.id || e.passengers.length < 2 || p.medic || p.ff) return;
  if (e.passengers.some(q => q.say && q.say.until > S.t)) return;
  p.talkedInc = L.id;
  if (rng() > (p.cast ? 0.6 : 0.15)) return;
  const c = castDef(p.cast), own = c && c.lines[`after_${L.type}`];
  speak(p, pick(own || TALK[L.type] || TALK.fault), true);
}
const TRAPPED = ['Hallå?! Hör någon oss?', 'Vi sitter fast!', 'Andas lugnt, det ordnar sig.', 'Har någon täckning?', 'Knacka i väggen!'];
/** en av de instängda säger något (stamgästerna med egna repliker) @param {Elevator} e */
export function trappedTalk(e) {
  if (!e.passengers.length || e.passengers.some(q => q.say && q.say.until > S.t)) return;
  const p = pick(e.passengers), c = castDef(p.cast);
  speak(p, pick((c && c.lines.trapped) || TRAPPED));
}

/** Lill-Olle trycker på alla knappar mycket oftare än andra barn @param {Person} p */
export const kidRate = p => (p.quirk === 'bus' ? 0.6 : 0.15);
/** @param {Person} p */
export function kidPressed(p) { if (p.quirk === 'bus') say(p, 'buttons'); }

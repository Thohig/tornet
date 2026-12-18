// Kontrollen av en spelaråtgärd som kommer över nätet: namnet finns i ACTIONS och argumenten har rätt form
// (rätt antal, rätt typ, en hiss eller våning som finns, ett av de tillåtna värdena). Servern släpper bara igenom
// åtgärder som klarar kontrollen, så att en trasig eller elak klient aldrig kan få simuleringen att krascha – alla
// kör samma åtgärd i samma steg, och ett fel i den skulle stoppa huset för alla. Rör inte simuleringen.
//
// Översikt:
// `ARGS` = argumentens form per åtgärd (testet Åtgärdskontrollen kräver en post per åtgärd i `ACTIONS`),
// `checkAct(namn, args)` = '' om åtgärden får köras, annars varför inte; `SERVER_ONLY` = åtgärder som bara servern
// får lägga i kön
import { EL, LABELS, STRAT_NAMES } from './config.js';
import { INC_LEVELS } from './incidents.js';
import { ACTIONS, triggers } from './actions.js';

const isInt = (v, n) => Number.isInteger(v) && v >= 0 && v < n;
/** @typedef {(v: any) => boolean} Check */
/** @type {Record<string, Check>} */
const T = {
  car: v => isInt(v, EL.length),
  floor: v => isInt(v, LABELS.length),
  bool: v => typeof v === 'boolean',
  num: v => typeof v === 'number' && Number.isFinite(v) && Math.abs(v) < 1e6,
  // (en nyckel: chiefBack('heat3') …)
  key: v => typeof v === 'string' && /^[a-z][a-zA-Z0-9]{0,23}$/.test(v),
};
/** ett av värdena @param {readonly any[]} list @returns {Check} */
const one = list => v => list.includes(v);
/** valfritt argument: utelämnat eller null går också @param {Check} c @returns {Check & { opt: true }} */
const opt = c => Object.assign(v => v === undefined || v === null || c(v), { opt: /** @type {true} */ (true) });

/** Argumentens form för varje åtgärd i ACTIONS. @type {Record<string, Check[]>} */
export const ARGS = {
  trigger: [v => triggers().includes(v), opt(v => T.floor(v) || T.car(v))],
  fireMode: [one(['recall', 'zone', 'none'])],
  generator: [], autoRescue: [], bus: [], chaos: [],
  rescue: [T.car], carOff: [T.car], fan: [T.car], service: [T.car],
  strategy: [v => Object.hasOwn(STRAT_NAMES, v)],
  setting: [one(['mistakes', 'maint']), one(['av', 'lite', 'mycket', 'natt', 'fel'])],
  incLevel: [one(INC_LEVELS)],
  chief: [T.bool],
  chiefBack: [T.key],
  stormMode: [one(['sway', 'none'])],
  visitor: [T.floor, T.num],
  heist: [one(['cut', 'wait', 'garage', 'tak', 'stop', 'go', 'storm'])],
  visning: [one(['start', 'now', 'next', 'end'])],
  moveRoute: [one(['auto', 'varu', 'balk'])],
  moveBlankets: [T.bool],
  moveWind: [one(['wait', 'varu'])],
  gondola: [one(['crank', 'hatch', 'rope'])],
  dog: [one(['lock', 'free'])],
  leak: [one(['stop', 'run'])],
  crash: [one(['nod', 'boot'])],
  rulltrappa: [one(['walk', 'close'])],
  tunnel: [one(['wait', 'bus'])],
  panic: [one(['talk', 'crank'])],
  party: [one(['varu', 'alla'])],
  panoRescue: [one(['rope', 'ladder'])],
};
/** åtgärder som bara servern lägger i kön (driftchefen tillbaka när vakten larmar) – en spelare får inte */
export const SERVER_ONLY = new Set();

/** '' = åtgärden får köras; annars varför inte. @param {unknown} name @param {unknown} args */
export function checkAct(name, args) {
  if (typeof name !== 'string' || !Object.hasOwn(ACTIONS, name) || !Object.hasOwn(ARGS, name)) return 'okänd åtgärd';
  if (!Array.isArray(args)) return 'argumenten är ingen lista';
  const form = ARGS[name], need = form.filter(c => !(/** @type {any} */ (c).opt)).length;
  if (args.length < need || args.length > form.length) return `fel antal argument (${args.length})`;
  for (let i = 0; i < form.length; i++) if (!form[i](args[i])) return `argument ${i + 1} har fel form`;
  return '';
}

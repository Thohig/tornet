// Synkningen mellan webbläsare och server (multiplayer, UTREDNING-multiplayer.md): kontrollsumman över huset,
// och att spara och läsa in huset (saveState/loadState) så att det fortsätter exakt där det var.
//
// stateHash() räknar en kontrollsumma över allt simuleringen räknar med: S (utom loggen, texterna i bilden,
// driftradion, informationsrutorna och gränssnittets fält i UI_FIELDS) och slumpströmmarnas lägen. Två kopior av
// huset som har samma kontrollsumma i samma steg räknar lika; en som avviker har desynkat. Talen hashas bit för
// bit (Float64), så även en skillnad i sista biten syns. Objekt som förekommer flera gånger (en person i en hiss och
// i S.people) hashas första gången och sedan som en hänvisning till ordningsnumret, så att cykler går bra.
// Funktioner (S.sched) hoppas över. Läser bara, ändrar aldrig något och drar inga slumptal.
import { S, initialState } from './state.js';
import { streamStates, setStreamStates } from './rng.js';
import * as CONFIG from './config.js';

/** fält i S som hör till varje fönster för sig (gränssnittet): sparas inte, och läses aldrig in över det lokala */
// (det mesta som bara gäller fönstret ligger i LOC, local.js; de här står kvar i S eftersom simuleringen skriver dem:
// acc = tid som inte hunnit bli ett steg i advance, summaryShown = dygnet är slut i enspelarläget, logDirty = loggen
// har en ny rad, fx = texterna som flyter upp i bilden)
export const LOCAL_FIELDS = new Set(['acc', 'summaryShown', 'logDirty', 'fx']);
/** fält i S som inte ingår i kontrollsumman: de lokala, och texterna (loggen, driftradion, informationsrutorna) –
 * de sparas men är bara text som simuleringen aldrig läser (noticeId ingår: S.lastInc.id bygger på den) */
export const UI_FIELDS = new Set([...LOCAL_FIELDS, 'log', 'feed', 'notices']);

const f64 = new Float64Array(1), u32 = new Uint32Array(f64.buffer);

/** Kontrollsumman (16 hexsiffror: två FNV-1a på 32 bitar med olika start). @returns {string} */
export function stateHash() {
  let a = 0x811c9dc5, b = 0x01000193 ^ 0x9e3779b9;
  const word = w => { a = Math.imul(a ^ (w & 0xffff), 0x01000193); a = Math.imul(a ^ (w >>> 16), 0x01000193);
    b = Math.imul(b ^ (w >>> 16), 0x01000193); b = Math.imul(b ^ (w & 0xffff), 0x01000193); };
  const str = s => { word(s.length); for (let i = 0; i < s.length; i++) word(s.charCodeAt(i)); };
  const seen = new Map();
  /** @param {any} v */
  const val = v => {
    switch (typeof v) {
      case 'number': word(1); f64[0] = v; word(u32[0]); word(u32[1]); return;
      case 'string': word(2); str(v); return;
      case 'boolean': word(v ? 3 : 4); return;
      case 'undefined': word(5); return;
      case 'function': word(6); return;
      case 'bigint': word(7); str(String(v)); return;
      case 'symbol': word(8); return;
    }
    if (v === null) { word(9); return; }
    const ref = seen.get(v);
    if (ref !== undefined) { word(10); word(ref); return; }
    seen.set(v, seen.size);
    if (Array.isArray(v) || ArrayBuffer.isView(v)) {
      const list = /** @type {ArrayLike<any>} */ (v);
      word(11); word(list.length);
      for (let i = 0; i < list.length; i++) val(list[i]);
    } else if (v instanceof Map) {
      word(12); word(v.size);
      for (const [k, x] of v) { val(k); val(x); }
    } else if (v instanceof Set) {
      word(13); word(v.size);
      for (const x of v) val(x);
    } else {
      word(14);
      for (const k of Object.keys(v)) { str(k); val(v[k]); }
    }
  };
  for (const k of Object.keys(S)) if (!UI_FIELDS.has(k)) { str(k); val(S[k]); }
  const rs = streamStates();
  val(rs.seed0);
  for (const [n, s] of rs.states) { str(n); val(s); }
  return (a >>> 0).toString(16).padStart(8, '0') + (b >>> 0).toString(16).padStart(8, '0');
}

// ---------- Spara och läsa in ----------
// saveState() ger ett vanligt JSON-värde: varje objekt (person, hiss, incident, Map, Set …) står en gång i en
// tabell (objs) och hänvisas till med sitt nummer ({ $r: n }), så att delade objekt och cykler blir rätt igen.
// Data ur config.js (platserna i SPOTS, hissarnas legs) sparas som sin sökväg ({ $c: 'SPOTS.3.2' }) och blir
// samma objekt igen vid inläsningen. Tal som JSON inte klarar (NaN, ±Infinity, −0) och undefined får egna märken,
// så att kontrollsumman blir densamma. Slumpströmmarnas lägen och dygnets tempo följer med; LOCAL_FIELDS gör det
// inte. Bara S, rng.js och tempot (config.js) har tillstånd som ändras under dygnet – det andra på modulnivå är
// cacher som byggs om (systems.js, chaos.js), och testet Spara och läsa in vaktar det.

/** Ögonblicksbildens version. Huset ska kunna läsas in med ny kod (ett år utan att någon tittar, uppdateringar på
 * servern). Ett nytt fält på S behöver inget: det får sitt startvärde (initialState i state.js) om bilden saknar
 * det, och ett fält som har tagits bort hoppas över. Men ett nytt fält som koden räknar med på en person, en hiss
 * eller ett incidenttillstånd saknas i en äldre bild – höj då SAVE_VERSION och skriv en översättning i
 * MIGRATIONS. Testet Äldre ögonblicksbilder läser in bilderna i tests/snapshots/ och larmar för sådant. */
export const SAVE_VERSION = 2;
/** Översättningar: MIGRATIONS[v] gör en bild av version v till v + 1 (arbetar på JSON-formatet: root och objs).
 * @type {Record<number, (data: any) => any>} */
export const MIGRATIONS = {
  // 1 → 2: Stadsturens tid i fasen 'go' (tour.js) och tågets antal före brand/fullt hus (train.js);
  // S.trainOwed saknas i bilden och får startvärdet 0 i loadState
  1: data => {
    /** @param {string} k @returns {Record<string, any>|null} */
    const obj = k => { const r = data.root[k]; return r && typeof r === 'object' && '$r' in r ? data.objs[r.$r].o : null; };
    const tour = obj('tour'), train = obj('train');
    if (tour && !('goT' in tour)) tour.goT = 0;
    if (train) { train.empAll ??= typeof train.emp === 'number' ? train.emp : 0; train.all ??= train.n; }
    return data;
  },
};

/** @type {Map<object, string>|null} config-objekt → sökväg */
let cfgPath = null;
/** @type {Map<string, object>|null} sökväg → config-objekt */
let cfgObj = null;
function configIndex() {
  if (cfgPath) return;
  cfgPath = new Map(); cfgObj = new Map();
  /** @param {any} v @param {string} path */
  const walk = (v, path) => {
    if (!v || typeof v !== 'object' || cfgPath.has(v)) return;
    cfgPath.set(v, path); cfgObj.set(path, v);
    if (v instanceof Map || v instanceof Set) return;
    for (const k of Object.keys(v)) walk(v[k], `${path}.${k}`);
  };
  for (const k of Object.keys(CONFIG).sort()) walk(/** @type {any} */ (CONFIG)[k], k);
}

/** @param {number} v */
const special = v => (v !== v ? 'NaN' : v === Infinity ? 'Inf' : v === -Infinity ? '-Inf' : v === 0 && 1 / v < 0 ? '-0' : null);
const SPECIAL = /** @type {Record<string, number>} */ ({ NaN: NaN, Inf: Infinity, '-Inf': -Infinity, '-0': -0 });

/** Huset som ett JSON-värde (JSON.stringify ger ögonblicksbilden). Ändrar ingenting. */
export function saveState() {
  configIndex();
  /** @type {any[]} */
  const objs = [];
  const ids = new Map();
  /** @param {any} v @returns {any} */
  const enc = v => {
    switch (typeof v) {
      case 'number': { const sp = special(v); return sp ? { $n: sp } : v; }
      case 'string': case 'boolean': return v;
      case 'undefined': return { $u: 1 };
      case 'function': throw new Error('saveState: en funktion i tillståndet går inte att spara');
      case 'bigint': case 'symbol': throw new Error(`saveState: ${typeof v} går inte att spara`);
    }
    if (v === null) return null;
    const c = cfgPath.get(v);
    if (c !== undefined) return { $c: c };
    let id = ids.get(v);
    if (id !== undefined) return { $r: id };
    id = objs.length; ids.set(v, id); objs.push(null);
    if (Array.isArray(v)) objs[id] = { a: v.map(enc) };
    else if (v instanceof Map) objs[id] = { m: [...v].map(([k, x]) => [enc(k), enc(x)]) };
    else if (v instanceof Set) objs[id] = { s: [...v].map(enc) };
    else if (Object.getPrototypeOf(v) === Object.prototype) {
      /** @type {Record<string, any>} */
      const o = {};
      for (const k of Object.keys(v)) o[k] = enc(v[k]);
      objs[id] = { o };
    } else throw new Error(`saveState: ${v.constructor?.name ?? 'objektet'} går inte att spara`);
    return { $r: id };
  };
  /** @type {Record<string, any>} */
  const root = {};
  for (const k of Object.keys(S)) if (!LOCAL_FIELDS.has(k)) root[k] = enc(/** @type {any} */ (S)[k]);
  return { v: SAVE_VERSION, tempo: CONFIG.tempoName(), rng: streamStates(), root, objs };
}

/**
 * Läs in en ögonblicksbild från saveState(): huset fortsätter exakt där det var (samma kontrollsumma).
 * Fönstrets egna fält (LOCAL_FIELDS) behålls, utom de som pekar på personer i det gamla huset.
 * @param {ReturnType<typeof saveState>} data
 */
export function loadState(data) {
  if (data.v > SAVE_VERSION) throw new Error(`loadState: ögonblicksbilden har version ${data.v}, koden bara ${SAVE_VERSION}`);
  while (data.v < SAVE_VERSION) {
    const m = MIGRATIONS[data.v];
    if (!m) throw new Error(`loadState: ingen översättning från version ${data.v}`);
    data = { ...m(data), v: data.v + 1 };
  }
  configIndex();
  // först tomma behållare för varje objekt (så att hänvisningar framåt och cykler går bra), sedan innehållet
  /** @type {any[]} */
  const made = data.objs.map(x => (x.a ? [] : x.m ? new Map() : x.s ? new Set() : {}));
  /** @param {any} v @returns {any} */
  const dec = v => {
    if (v === null || typeof v !== 'object') return v;
    if ('$r' in v) return made[v.$r];
    if ('$c' in v) {
      const c = cfgObj.get(v.$c);
      if (!c) throw new Error(`loadState: ${v.$c} finns inte i config`);
      return c;
    }
    if ('$n' in v) return SPECIAL[v.$n];
    if ('$u' in v) return undefined;
    throw new Error('loadState: okänt värde');
  };
  data.objs.forEach((x, i) => {
    const t = made[i];
    if (x.a) for (const v of x.a) t.push(dec(v));
    else if (x.m) for (const [k, v] of x.m) t.set(dec(k), dec(v));
    else if (x.s) for (const v of x.s) t.add(dec(v));
    else for (const k of Object.keys(x.o)) t[k] = dec(x.o[k]);
  });
  CONFIG.setTempo(data.tempo);
  setStreamStates(data.rng);
  const s = /** @type {any} */ (S), fresh = /** @type {any} */ (initialState());
  for (const k of Object.keys(S)) {
    if (LOCAL_FIELDS.has(k)) continue;
    s[k] = k in data.root ? dec(data.root[k]) : fresh[k]; // (ett fält som bilden saknar: startvärdet)
  }
}

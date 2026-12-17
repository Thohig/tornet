// Synkningen mellan webbläsare och server (multiplayer, UTREDNING-multiplayer.md): kontrollsumman över huset.
//
// stateHash() räknar en kontrollsumma över allt simuleringen räknar med: S (utom loggen, texterna i bilden,
// driftradion, informationsrutorna och gränssnittets fält i UI_FIELDS) och slumpströmmarnas lägen. Två kopior av
// huset som har samma kontrollsumma i samma steg räknar lika; en som avviker har desynkat. Talen hashas bit för
// bit (Float64), så även en skillnad i sista biten syns. Objekt som förekommer flera gånger (en person i en hiss och
// i S.people) hashas första gången och sedan som en hänvisning till ordningsnumret, så att cykler går bra.
// Funktioner (S.sched) hoppas över. Läser bara, ändrar aldrig något och drar inga slumptal.
import { S } from './state.js';
import { streamStates } from './rng.js';

/** fält i S som bara gränssnittet använder eller som bara är text: ingår inte i kontrollsumman */
export const UI_FIELDS = new Set(['started', 'paused', 'speed', 'tags', 'anim', 'acc', 'summaryShown', 'logDirty',
  'sel', 'hover', 'hoverDoor', 'carCycle', 'rosterFilter', 'logFilter', 'camTarget', 'followHold', 'trackDirty',
  'log', 'fx', 'feed', 'notices', 'dismissed']); // (noticeId ingår: S.lastInc.id bygger på den)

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

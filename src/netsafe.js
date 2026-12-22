// Det som kommer utifrån till det gemensamma husets gränssnitt (online.js), gjort ofarligt innan det används: serverns
// meddelanden och adressen i ?server=. Rena funktioner utan DOM, så att testerna (tests/suite.js) kan köra dem i Node.
//
// `cleanMsg(t, m)` – serverns meddelande i den form gränssnittet räknar med: tal blir tal, text blir kort text och
// händelsernas sorter är bara de kända (`EVENT_NAMES`); `allowedServer(q, sida)` – om ?server= får gälla.

// ---------- Var huset finns ----------
/** den egna datorn */
export const LOCAL = /^(localhost|127\.0\.0\.1|\[::1\])$/;
/** ?server= gäller bara för utveckling: när sidan själv körs på den egna datorn, eller när adressen pekar dit. På den
 * utlagda sidan kan en länk alltså aldrig peka ut någon annans server (annars gäller meta-adressen).
 * @param {string} q @param {string} [page] sidans värdnamn */
export function allowedServer(q, page = globalThis.location?.hostname ?? '') {
  let u;
  try { u = new URL(q); } catch { return false; }
  return (u.protocol === 'ws:' || u.protocol === 'wss:') && (LOCAL.test(page) || LOCAL.test(u.hostname));
}

// ---------- Händelsernas sorter (krönikan och rutan Medan du var borta) ----------
export const EVENT_NAMES = { fire: '🔥 Brand', power: '⚡ Strömavbrott', storm: '🌬️ Storm', fault: '🔧 Hissfel', cable: '🪢 Linbrott', heat: '🌡️ Het motor',
  medical: '🚑 Ambulans', move: '📦 Flytt', pano: '🧗 Fast på fasaden', heist: '🦹 Kupp', gondola: '🪟 Gondolen', dog: '🐩 Hunden', leak: '💧 Vattenläcka',
  crash: '💻 Hiss-O-Matic kraschade', tunnel: '🚇 Tåget i tunneln', panic: '😱 Panik i hissen', party: '🎈 Firmafest', rulltrappa: '🛗 Rulltrappan',
  chaos: '🛡️ Murphys lag', bus: '🚌 Turistbuss', visning: '🛎️ Rundvisning' };

// ---------- Serverns värden ----------
// Det servern skickar hamnar i panelens html. Sidan litar inte på formen: tal blir tal och text blir (kort) text
// innan något sparas i ONL, så att ett värde aldrig kan vara html – vilken server sidan än har anslutit till.
/** @param {unknown} v */
const numOf = v => (typeof v === 'number' && Number.isFinite(v) ? v : 0);
/** @param {unknown} v @param {number} [max] */
const strOf = (v, max = 200) => (typeof v === 'string' ? v.slice(0, max) : '');
/** @param {unknown} v @returns {any[]} */
const listOf = v => (Array.isArray(v) ? v.slice(0, 100).filter(x => x && typeof x === 'object') : []);
/** antal per sorts händelse @param {unknown} v */
function typesOf(v) {
  const out = /** @type {Record<string, number>} */ ({});
  // (bara kända sorter: nyckeln hamnar i panelens html och slås upp i EVENT_NAMES – varken html eller 'constructor' kommer igenom)
  if (v && typeof v === 'object') for (const [k, n] of Object.entries(v).slice(0, 200)) if (Object.hasOwn(EVENT_NAMES, k)) out[k] = numOf(n);
  return out;
}
/** @param {unknown} v */
const alarmsOf = v => listOf(v).map(a => ({ dag: numOf(a.dag), text: strOf(a.text) }));
/** serverns meddelande i den form gränssnittet räknar med @param {string} t @param {any} m0 */
export function cleanMsg(t, m0) {
  const m = m0 && typeof m0 === 'object' ? m0 : {};
  const names = /** @param {unknown} v */ v => (Array.isArray(v) ? v.slice(0, 200).map(x => strOf(x, 40)) : []);
  const chron = /** @param {any} c */ c => (c && typeof c === 'object' ? { day: numOf(c.day), max: numOf(c.max), house: numOf(c.house),
    total: { days: numOf(c.total?.days), served: numOf(c.total?.served), incidents: numOf(c.total?.incidents) },
    last: listOf(c.last).map(d => ({ day: numOf(d.day), served: numOf(d.served), wait: numOf(d.wait), types: typesOf(d.types) })),
    alarms: alarmsOf(c.alarms) } : null);
  const away = /** @param {any} a */ a => (a && typeof a === 'object' ? { since: numOf(a.since), now: numOf(a.now), n: numOf(a.n), kept: numOf(a.kept),
    served: numOf(a.served), types: typesOf(a.types), best: a.best && typeof a.best === 'object' ? { day: numOf(a.best.day), wait: numOf(a.best.wait) } : null,
    choices: listOf(a.choices).map(c => ({ day: numOf(c.day), time: strOf(c.time, 8), who: strOf(c.who, 40), text: strOf(c.text) })),
    alarms: alarmsOf(a.alarms) } : null);
  if (t === 'welcome') return { name: strOf(m.name, 40), players: names(m.players), away: away(m.away), chron: chron(m.chron) };
  if (t === 'queue') return { pos: numOf(m.pos) };
  if (t === 'players') return { list: names(m.list) };
  if (t === 'chron') return chron(m);
  if (t === 'name') return { name: strOf(m.name, 40) };
  if (t === 'vote') {
    return { open: !!m.open, skipping: !!m.skipping, by: strOf(m.by, 40), yes: numOf(m.yes), no: numOf(m.no), need: numOf(m.need), left: numOf(m.left),
      stopped: m.stopped && typeof m.stopped === 'object' ? { code: strOf(m.stopped.code, 16), by: strOf(m.stopped.by, 40) } : null };
  }
  if (t === 'err') return { code: strOf(m.code, 16), by: strOf(m.by, 40), left: numOf(m.left) };
  if (t === 'reload') return { v: strOf(m.v, 64) };
  if (t === 'bye') return { why: strOf(m.why, 16) };
  return m;
}

// Klienten i det gemensamma huset (multiplayer, lockstep): ansluter till servern (server/index.mjs), läser in
// ögonblicksbilden och kör sedan samma simulering som servern – men aldrig längre än till det steg servern senast
// har skickat. Åtgärderna i en tur läggs i kön precis innan deras steg, så att kön ser likadan ut som på servern när
// kontrollsumman jämförs. Gränssnittet (fas 6) anropar `advance(dt)` i varje bildruta; testerna kör det i Node.
// Rör inte DOM. Ändrar simuleringen bara genom step och queueAct, som servern.
//
// Översikt:
// `connectHouse(url, { version, WS, onEvent })` → klienten: `state` ('ansluter', 'kö', 'laddar', 'inne', 'stängd'),
// `me` (namnet servern gav), `target` (steget man får köra till), `act(namn, …args)`, `skip(ja)`, `here()`, `rename()`,
// `advance(dt)` (stegar mot target, hämtar ikapp om den ligger efter) och `close()`. onEvent(typ, data) får
// 'welcome', 'queue', 'players', 'name', 'vote', 'idle', 'bye', 'reload', 'err', 'loaded', 'desync', 'hash' och 'closed'.
import { S } from './state.js';
import { DT, step } from './sim.js';
import { queueAct } from './actions.js';
import { loadState, saveState, stateHash } from './sync.js';

/** hur långt efter servern klienten får ligga innan den kör ikapp i full fart (steg) */
const BEHIND = 15;

/**
 * @typedef {{ at: number, who: string, name: string, args: any[] }} TurnAct
 * @param {string} url @param {{ version: string, WS?: typeof WebSocket, onEvent?: (type: string, data?: any) => void,
 *   headers?: Record<string, string>, onStep?: () => void,
 *   since?: number, name?: string }} o (since = det senaste dygnet spelaren såg: servern svarar med det som hänt sedan
 *   dess; name = namnet förra gången, som spelaren får tillbaka om det är ledigt) (headers: bara i Node – webbläsaren skickar Origin själv)
 */
export function connectHouse(url, o) {
  const W = o.WS || globalThis.WebSocket, emit = o.onEvent || (() => {});
  const ws = o.headers ? new W(url, /** @type {any} */ ({ headers: o.headers })) : new W(url);
  ws.binaryType = 'arraybuffer';
  const net = {
    state: 'ansluter', me: '', target: 0, loaded: false, desyncs: 0, hashesOk: 0,
    /** @type {TurnAct[]} åtgärder som väntar på sitt steg */
    acts: [],
    /** @type {Map<number, string>} serverns kontrollsummor som inte är jämförda än */
    hashes: new Map(),
    /** @type {any[]} turer som kom medan bilden lästes in */
    early: [],
    /** väntar på den binära ramen efter snap */
    snapNext: false,
    /** @param {string} name @param {...any} args */
    act(name, ...args) { if (net.state === 'inne') ws.send(JSON.stringify({ t: 'act', name, args })); },
    /** @param {boolean} yes */
    skip(yes) { if (net.state === 'inne') ws.send(JSON.stringify({ t: 'skip', yes })); },
    here() { if (net.state === 'inne') ws.send(JSON.stringify({ t: 'here' })); },
    rename() { if (net.state === 'inne') ws.send(JSON.stringify({ t: 'rename' })); },
    close() { ws.close(); },
    /** Kör simuleringen mot target. dt = verklig tid sedan förra bildrutan; ligger klienten efter kör den ikapp.
     * Returnerar antalet steg. @param {number} dt @param {number} [max] */
    advance(dt, max = 2000) {
      if (!net.loaded) return 0;
      const behind = net.target - S.step;
      const want = behind > BEHIND ? behind : Math.min(behind, Math.max(1, Math.round(dt / DT)));
      let n = 0;
      while (n < Math.min(want, max) && S.step < net.target) { oneStep(); n++; }
      return n;
    },
  };
  function oneStep() {
    while (net.acts.length && net.acts[0].at <= S.step) {
      const a = /** @type {TurnAct} */ (net.acts.shift());
      queueAct(a.at, a.who, a.name, ...a.args);
    }
    step(DT);
    o.onStep?.();
    const h = net.hashes.get(S.step);
    if (h === undefined) return;
    net.hashes.delete(S.step);
    const mine = stateHash();
    if (mine === h) { net.hashesOk++; emit('hash', { at: S.step, ok: true }); return; }
    // gled isär: skicka felrapporten (bilden och steget) och be om en ny bild
    net.desyncs++;
    emit('desync', { at: S.step, mine, server: h });
    ws.send(JSON.stringify({ t: 'report', at: S.step, h: mine, snap: saveState() }));
    ws.send(JSON.stringify({ t: 'desync', at: S.step, h: mine }));
    net.loaded = false; net.acts = []; net.hashes.clear();
  }
  /** @param {any} t */
  function onTurn(t) {
    for (const a of t.a) if (a.at >= S.step) net.acts.push(a);
    if (t.h && t.h.at > S.step) net.hashes.set(t.h.at, t.h.h);
    net.target = t.s;
  }
  /** @param {ArrayBuffer} buf @param {number} at */
  async function loadSnap(buf, at) {
    const text = await new Response(new Blob([buf]).stream().pipeThrough(new DecompressionStream('gzip'))).text();
    loadState(JSON.parse(text));
    if (S.step !== at) throw new Error(`ögonblicksbilden är från steg ${S.step}, inte ${at}`);
    net.target = S.step; net.acts = []; net.hashes.clear();
    for (const t of net.early) if (t.s > S.step) onTurn(t);
    net.early = [];
    net.loaded = true; net.state = 'inne';
    emit('loaded', { step: S.step });
  }
  let snapAt = 0;
  ws.onopen = () => ws.send(JSON.stringify({ t: 'hello', v: o.version, since: o.since || 0, name: o.name || '' }));
  ws.onmessage = ev => {
    if (typeof ev.data !== 'string') {
      if (!net.snapNext) return;
      net.snapNext = false;
      loadSnap(/** @type {ArrayBuffer} */ (ev.data), snapAt).catch(err => emit('err', { why: String(err) }));
      return;
    }
    const m = JSON.parse(ev.data);
    if (m.t === 'turn') { if (net.loaded) onTurn(m); else net.early.push(m); return; }
    if (m.t === 'snap') { net.snapNext = true; snapAt = m.step; net.loaded = false; net.early = []; net.state = 'laddar'; return; }
    if (m.t === 'welcome') { net.me = m.name; net.state = 'laddar'; }
    else if (m.t === 'queue') net.state = 'kö';
    else if (m.t === 'name') net.me = m.name;
    else if (m.t === 'idle') { /* (gränssnittet frågar spelaren; here() svarar) */ }
    emit(m.t, m);
  };
  ws.onclose = () => { net.state = 'stängd'; emit('closed'); };
  ws.onerror = () => {};
  return net;
}

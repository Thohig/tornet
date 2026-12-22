// Tornets server: ett enda hus för alla (house.mjs) som lever dygnet runt, och spelarna som går in i det över
// WebSocket. node server/index.mjs (lokalt: http://localhost:8803, spelet ansluter till ws://localhost:8803/tornet).
//
// Den gemensamma serverns regler (docs/gemensam-server.md i thohig-server-hetzner): lyssnar bara på 127.0.0.1
// (Caddy framför), tar bara emot Origin https://thohig.github.io (och localhost), gränser per IP-adress (IPv6 per
// /64), X-Forwarded-For bara från 127.0.0.1, IP-adresser bara i minnet. Hälsan /tornet/halsa ändrar ingenting.
//
// Protokollet (JSON i textramar; ögonblicksbilden gzippad i en binär ram):
//   klienten → hello {v, since, name}, act {name, args}, skip {yes}, rename, here, desync {at, h}, report {at, h, snap}
//   servern  → welcome {name, players, max, away, chron}, chron {…} (krönikan i vyn Huset), snap {step} + binär ram, turn {n, s, a, h?}, queue {pos},
//              players {list}, name {name}, vote {…}, idle, bye {why}, reload, err {code, …}
// Felen har en kod (gränssnittet skriver texten): many = för många åtgärder, bad = fel form, chosen = någon annan
// valde just (by), locked = någon annan ändrade samma inställning nyss (by, left = sekunder kvar), wait = vänta innan du föreslår igen. since = det senaste dygnet klienten såg (away = krönikan sedan dess).
// Högst MAX_PLAYERS är inne; fler väntar i kön och kommer in när någon går. Den som inte har gjort något på
// IDLE_MS får frågan idle och släpper sin plats om den inte svarar here inom IDLE_GRACE_MS.
//
// Miljövariabler: TORNET_PORT (8803), TORNET_HOST (127.0.0.1), TORNET_DATA (server/data), TORNET_ORIGINS (komma),
// och för testerna TORNET_SEED, TORNET_TEMPO, TORNET_START_H, TORNET_HASH_EVERY, TORNET_SNAP_S, TORNET_IDLE_MS,
// TORNET_IDLE_GRACE_MS, TORNET_MAX_PLAYERS, TORNET_MAX_PER_IP, TORNET_STUCK_WAIT (sekunder i kö före larm),
// TORNET_RENAME_MS.
import { createServer } from 'node:http';
import { randomInt } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import { accept, ipKey } from './ws.mjs';
import { House } from './house.mjs';
import { S } from '../src/state.js';
import { NAMES } from '../src/config.js';
import { CHOICE_MS, SETTING_MS as SETTING_MS0, checkAct, choiceKey, settingKey, settingSame, SERVER_ONLY } from '../src/actcheck.js';
import { codeVersion } from '../src/version.js';
import { nightOpen } from '../src/night.js';
import { SAVE_VERSION } from '../src/sync.js';

const env = process.env, here = dirname(fileURLToPath(import.meta.url));
const num = (k, d) => (env[k] !== undefined ? +env[k] : d);
const PORT = num('TORNET_PORT', 8803), HOST = env.TORNET_HOST || '127.0.0.1';
const DATA = env.TORNET_DATA || join(here, 'data');
const ORIGINS = (env.TORNET_ORIGINS || 'https://thohig.github.io').split(',').map(s => s.trim()).filter(Boolean);
const MAX_PLAYERS = num('TORNET_MAX_PLAYERS', 50), MAX_PER_IP = num('TORNET_MAX_PER_IP', 8), MAX_CONNS = 400;
const IDLE_MS = num('TORNET_IDLE_MS', 30 * 60_000), IDLE_GRACE_MS = num('TORNET_IDLE_GRACE_MS', 60_000);
const ACTS_PER_S = 4, ACTS_BURST = 10, VOTE_S = 30, VOTE_COOLDOWN_S = 120, REPORT_EVERY_S = 600, REPORTS_MAX = 20;
const SETTING_MS = num('TORNET_SETTING_MS', SETTING_MS0); // (spärren för husets gemensamma inställningar)
const SNAP_EVERY_MS = 5000; // (desync: högst en ny bild så här ofta per anslutning; en som ber tätare får den när tiden har gått)
const MAX_IN = 2 << 20, MAX_OUT = 8 << 20, TURN_MS = 100;
// gränsen för alla meddelanden från en anslutning (inte bara åtgärderna): så många i sekunden och i ett svep; det som
// går över släpps utan svar, och den som fortsätter (MSGS_FLOOD släppta i rad) kopplas bort. Ett nytt namn högst vart
// RENAME_MS. Bara felrapporten (med sin ögonblicksbild) får vara större än SMALL_IN – allt annat större tolkas aldrig.
const MSGS_PER_S = 20, MSGS_BURST = 60, MSGS_FLOOD = 200, RENAME_MS = num('TORNET_RENAME_MS', 2000), SMALL_IN = 16 << 10;

const VERSION = await codeVersion(n => readFile(join(here, '..', 'src', n), 'utf8'));
const house = new House({
  dir: DATA, hashEvery: num('TORNET_HASH_EVERY', 300), snapEveryS: num('TORNET_SNAP_S', 300),
  seed: env.TORNET_SEED ? +env.TORNET_SEED : undefined, stuck: env.TORNET_STUCK_WAIT ? { wait: +env.TORNET_STUCK_WAIT } : {}, tempo: env.TORNET_TEMPO, startH: env.TORNET_START_H ? +env.TORNET_START_H : undefined,
});

/**
 * @typedef {{ conn: import('./ws.mjs').Conn, ip: string, name: string, state: 'hello'|'queue'|'in',
 *   active: number, asked: number, tokens: number, tokenT: number, snapAt: number, snapWait: boolean, proposeAt: number, since: number,
 *   msgs: number, msgT: number, dropped: number, renameAt: number }} Player
 */
/** @type {Set<Player>} */
const conns = new Set();
/** @type {Player[]} */
const queue = [];
/** det senaste valet per nyckel (choiceKey): vem, argumenten och när @type {Map<string, { who: string, args: string, at: number }>} */
const chosen = new Map();
/** den senaste ändringen av en gemensam inställning (settingKey): vem och när @type {Map<string, { who: string, at: number }>} */
const settled = new Map();
/** när nästa felrapport får sparas, per IP-adress (bara i minnet) @type {Map<string, number>} */
const reportAt = new Map();
const inside = () => [...conns].filter(p => p.state === 'in');
/** @param {Player} p @param {object} msg */
const send = (p, msg) => p.conn.send(JSON.stringify(msg));
/** @param {object} msg */
const toAll = msg => { const s = JSON.stringify(msg); for (const p of inside()) p.conn.send(s); };

// ---------- IP-adresser (bara i minnet) ----------
/** @param {import('node:http').IncomingMessage} req */
function clientIp(req) {
  let ip = req.socket.remoteAddress || '';
  if (ip === '127.0.0.1' || ip === '::1' || ip === '::ffff:127.0.0.1') {
    const xff = String(req.headers['x-forwarded-for'] || '').split(',').map(s => s.trim()).filter(Boolean);
    if (xff.length) ip = xff[xff.length - 1]; // (Caddy lägger klientens adress sist)
  }
  return ipKey(ip.replace(/^::ffff:/, ''));
}
/** @param {string|undefined} o */
const originOk = o => !!o && (ORIGINS.includes(o) || /^https?:\/\/(localhost|127\.0\.0\.1|\[::1\])(:\d+)?$/.test(o));

// ---------- Spelarna ----------
function freshName() {
  const used = new Set([...conns].map(p => p.name));
  const free = NAMES.filter(n => !used.has(n));
  return free.length ? free[randomInt(free.length)] : `Gäst ${randomInt(1000, 9999)}`;
}
/** husets ögonblicksbild: snap och sedan den binära ramen. Går huset inte att spara just nu stängs bara den här
 * anslutningen (klienten försöker igen) – sendSnap anropas också ur klockan och kön, där ett fel fäller servern.
 * @param {Player} p */
function sendSnap(p) {
  let snap;
  try { snap = house.snapForJoin(); } catch (e) {
    house.o.log(`Ögonblicksbilden till ${p.name} gick inte att göra: ${/** @type {any} */ (e)?.message || e}`);
    p.conn.close(1011, 'ingen bild');
    return;
  }
  send(p, { t: 'snap', step: snap.step, bytes: snap.data.length });
  p.conn.sendBinary(snap.data);
}
/** @param {Player} p */
function admit(p) {
  p.state = 'in'; p.active = Date.now(); p.asked = 0;
  send(p, { t: 'welcome', name: p.name, max: MAX_PLAYERS, players: inside().map(q => q.name), v: VERSION, away: house.away(p.since), chron: house.chronicle() });
  sendSnap(p);
  sendVote(p);
  toAll({ t: 'players', list: inside().map(q => q.name) });
}
function fillFromQueue() {
  while (queue.length && inside().length < MAX_PLAYERS) admit(/** @type {Player} */ (queue.shift()));
  queue.forEach((p, i) => send(p, { t: 'queue', pos: i + 1 }));
}
/** @param {Player} p */
function leave(p) {
  if (!conns.delete(p)) return;
  const i = queue.indexOf(p);
  if (i >= 0) queue.splice(i, 1);
  if (p.state === 'in') {
    vote.yes.delete(p.name); vote.no.delete(p.name);
    toAll({ t: 'players', list: inside().map(q => q.name) });
    countVote();
    if (!inside().length) house.stopSkip({ code: 'empty' });
  }
  fillFromQueue();
}

// ---------- Omröstningen om natten ----------
const vote = { open: false, by: '', until: 0, yes: /** @type {Set<string>} */ (new Set()), no: /** @type {Set<string>} */ (new Set()) };
const voteMsg = () => ({ t: 'vote', open: vote.open, skipping: !!house.skip, by: vote.by, yes: vote.yes.size, no: vote.no.size,
  players: inside().length, need: Math.floor(inside().length / 2) + 1, left: vote.open ? Math.max(0, Math.ceil((vote.until - Date.now()) / 1000)) : 0 });
/** @param {Player} [p] */
const sendVote = p => (p ? send(p, voteMsg()) : toAll(voteMsg()));
function countVote() {
  if (!vote.open) return;
  const need = Math.floor(inside().length / 2) + 1;
  if (vote.yes.size >= need) {
    vote.open = false;
    if (nightOpen()) house.startSkip();
    sendVote();
  } else if (Date.now() > vote.until || vote.no.size > inside().length - need) { vote.open = false; sendVote(); }
}
/** @param {Player} p @param {boolean} yes */
function onSkip(p, yes) {
  if (house.skip) { if (!yes) { house.stopSkip({ code: 'player', by: p.name }); } return; }
  if (!vote.open) {
    if (!yes || !nightOpen()) return;
    if (Date.now() < p.proposeAt) { send(p, { t: 'err', code: 'wait' }); return; }
    p.proposeAt = Date.now() + VOTE_COOLDOWN_S * 1000;
    Object.assign(vote, { open: true, by: p.name, until: Date.now() + VOTE_S * 1000 });
    vote.yes.clear(); vote.no.clear();
  }
  // (samma röst en gång till ändrar ingenting och sänds inte till alla)
  if ((yes ? vote.yes : vote.no).has(p.name)) return;
  (yes ? vote.yes : vote.no).add(p.name);
  (yes ? vote.no : vote.yes).delete(p.name);
  countVote();
  if (vote.open) sendVote();
}
house.onSkipEnd = why => { toAll({ ...voteMsg(), stopped: why }); };

// ---------- Meddelanden ----------
/** @param {Player} p @param {string} text */
function onMessage(p, text) {
  // (alla meddelanden räknas, före tolkningen: en som öser på får inget svar och kopplas till slut bort)
  const now0 = Date.now();
  p.msgs = Math.min(MSGS_BURST, p.msgs + (now0 - p.msgT) / 1000 * MSGS_PER_S); p.msgT = now0;
  if (p.msgs < 1) { if (++p.dropped >= MSGS_FLOOD) p.conn.close(1008, 'för många meddelanden'); return; }
  p.msgs--; p.dropped = 0;
  // (ett stort meddelande är en felrapport – och den tolkas bara när adressen får lämna en)
  if (text.length > SMALL_IN && (p.state !== 'in' || now0 < (reportAt.get(p.ip) ?? 0))) return;
  let m;
  try { m = JSON.parse(text); } catch { p.conn.close(1007, 'inte JSON'); return; }
  if (!m || typeof m !== 'object') return;
  if (p.state === 'hello') {
    if (m.t !== 'hello') { p.conn.close(1008, 'hello först'); return; }
    if (m.v !== VERSION) { send(p, { t: 'reload', v: VERSION }); p.conn.close(1000, 'ny version'); return; }
    p.since = Number.isInteger(m.since) && m.since > 0 ? m.since : 0;
    // (samma namn som förra gången om det finns i listan och är ledigt – bara namn ur listan, aldrig fritext)
    if (typeof m.name === 'string' && NAMES.includes(m.name) && ![...conns].some(q => q !== p && q.name === m.name)) p.name = m.name;
    p.state = 'queue';
    queue.push(p);
    fillFromQueue();
    return;
  }
  if (p.state !== 'in') return;
  p.active = Date.now(); p.asked = 0;
  if (m.t === 'act') {
    const now = Date.now();
    p.tokens = Math.min(ACTS_BURST, p.tokens + (now - p.tokenT) / 1000 * ACTS_PER_S); p.tokenT = now;
    if (p.tokens < 1) { send(p, { t: 'err', code: 'many' }); return; }
    p.tokens--;
    const why = SERVER_ONLY.has(m.name) ? 'bara servern' : checkAct(m.name, m.args);
    if (why) { send(p, { t: 'err', code: 'bad', name: typeof m.name === 'string' ? m.name.slice(0, 24) : '', why }); return; }
    // två olika val för samma sak inom CHOICE_MS: den första gäller
    const ck = choiceKey(m.name, m.args), was = ck ? chosen.get(ck) : null, args = JSON.stringify(m.args);
    if (was && was.who !== p.name && was.args !== args && now - was.at < CHOICE_MS) { send(p, { t: 'err', code: 'chosen', by: was.who }); return; }
    // husets gemensamma inställningar: ändrade någon annan samma inställning för mindre än SETTING_MS sedan får man vänta
    const sk = settingKey(m.name, m.args);
    if (sk && !settingSame(m.name, m.args)) {
      const last = settled.get(sk);
      if (last && last.who !== p.name && now - last.at < SETTING_MS) { send(p, { t: 'err', code: 'locked', by: last.who, left: Math.ceil((SETTING_MS - (now - last.at)) / 1000) }); return; }
      settled.set(sk, { who: p.name, at: now });
    }
    if (ck) chosen.set(ck, { who: p.name, args, at: now });
    house.addAct(p.name, m.name, m.args);
  } else if (m.t === 'skip') onSkip(p, !!m.yes);
  else if (m.t === 'here') { /* (aktiv igen) */ }
  else if (m.t === 'rename') {
    // (ett nytt namn sänds till alla: högst ett vart RENAME_MS)
    if (Date.now() < p.renameAt) { send(p, { t: 'err', code: 'many' }); return; }
    p.renameAt = Date.now() + RENAME_MS;
    const old = p.name;
    p.name = freshName();
    vote.yes.delete(old) && vote.yes.add(p.name); vote.no.delete(old) && vote.no.add(p.name);
    send(p, { t: 'name', name: p.name });
    toAll({ t: 'players', list: inside().map(q => q.name) });
  }
  else if (m.t === 'desync') {
    // (en ny bild som redan är på väg räcker; annars kommer den när SNAP_EVERY_MS har gått sedan den förra)
    if (p.snapWait) return;
    p.snapWait = true;
    const at = step(m.at);
    setTimeout(() => {
      p.snapWait = false; p.snapAt = Date.now() + SNAP_EVERY_MS;
      if (p.state !== 'in' || !p.conn.open) return;
      // (bara ett heltal ur klienten hamnar i loggen, aldrig dess text)
      house.o.log(`Klienten ${p.name} gled isär i steg ${at} – får en ny ögonblicksbild`);
      sendSnap(p);
    }, Math.max(0, p.snapAt - Date.now())).unref();
  } else if (m.t === 'report' && Number.isSafeInteger(m.at)) saveReport(p, m).catch(e => house.o.log(`Felrapporten gick inte att spara: ${e?.code || e}`));
}
/** klientens steg som ett heltal (0 om det inte är ett) @param {unknown} v */
const step = v => (Number.isSafeInteger(v) ? /** @type {number} */ (v) : 0);
/** felrapporten från en klient som gled isär: dess ögonblicksbild och steg (utan IP-adress) @param {Player} p @param {any} m */
async function saveReport(p, m) {
  // (en rapport per IP-adress och REPORT_EVERY_S – nya anslutningar ger inga fler)
  const now = Date.now();
  if (now < (reportAt.get(p.ip) ?? 0)) return;
  for (const [ip, t] of reportAt) if (t <= now) reportAt.delete(ip);
  reportAt.set(p.ip, now + REPORT_EVERY_S * 1000);
  const { readdir, rm, writeFile } = await import('node:fs/promises');
  const dir = join(DATA, 'rapporter');
  const old = (await readdir(dir)).sort();
  while (old.length >= REPORTS_MAX) await rm(join(dir, /** @type {string} */ (old.shift())), { force: true });
  const { gzipSync } = await import('node:zlib');
  await writeFile(join(dir, `${new Date().toISOString().replace(/[:.]/g, '-')}-steg${step(m.at)}.json.gz`),
    gzipSync(JSON.stringify({ at: step(m.at), h: m.h, serverStep: S.step, version: VERSION, snap: m.snap })));
}

// ---------- HTTP och WebSocket ----------
const server = createServer((req, res) => {
  if (req.method === 'GET' && (req.url === '/tornet/halsa' || req.url === '/halsa')) {
    res.writeHead(200, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' });
    res.end(JSON.stringify({ spelare: inside().length, kö: queue.length, dag: S.day, steg: S.step, version: VERSION, bild: SAVE_VERSION, spolar: !!house.skip }));
    return;
  }
  res.writeHead(404, { 'content-type': 'text/plain; charset=utf-8' });
  res.end('Tornet – här finns bara huset (WebSocket /tornet) och hälsan (/tornet/halsa)\n');
});
server.on('upgrade', (req, socket, head) => {
  // (först av allt: kopplar klienten ner medan vi svarar är det ett fel på anslutningen, aldrig på servern)
  socket.on('error', () => socket.destroy());
  const deny = (/** @type {string} */ code) => socket.end(`HTTP/1.1 ${code}\r\nConnection: close\r\n\r\n`);
  if (req.url !== '/tornet' && req.url !== '/') return deny('404 Not Found');
  if (!originOk(req.headers.origin)) return deny('403 Forbidden');
  const ip = clientIp(req);
  if (conns.size >= MAX_CONNS || [...conns].filter(p => p.ip === ip).length >= MAX_PER_IP) return deny('429 Too Many Requests');
  const conn = accept(req, /** @type {import('node:net').Socket} */ (socket), head, { maxIn: MAX_IN, maxOut: MAX_OUT });
  // (stängd redan i handskakningen: ingen lyssnar på 'close' än, så den får aldrig hamna bland anslutningarna)
  if (!conn || !conn.open) return;
  /** @type {Player} */
  const p = { conn, ip, name: '', state: 'hello', active: Date.now(), asked: 0, tokens: ACTS_BURST, tokenT: Date.now(), snapAt: 0, snapWait: false, proposeAt: 0, since: 0,
    msgs: MSGS_BURST, msgT: Date.now(), dropped: 0, renameAt: 0 };
  p.name = freshName();
  conns.add(p);
  // (ett fel i ett enda meddelande stänger bara den anslutningen, aldrig hela huset)
  conn.on('message', t => {
    try { onMessage(p, t); } catch (e) { house.o.log(`Ett meddelande gav fel: ${/** @type {any} */ (e)?.message || e}`); p.conn.close(1011, 'fel'); }
  });
  conn.on('close', () => leave(p));
  // (den som aldrig säger hello släpps)
  setTimeout(() => { if (p.state === 'hello') conn.close(1008, 'inget hello'); if (!conn.open) leave(p); }, 10_000).unref();
});

// ---------- Klockan ----------
let lastTurn = performance.now(), chronSig = house.chronSig();
const tick = setInterval(() => {
  const now = performance.now(), sec = (now - lastTurn) / 1000;
  lastTurn = now;
  const t = house.turn(sec);
  // (ett nytt hus: alla som är inne får dess ögonblicksbild i stället för turen)
  if (t.fresh) for (const p of inside()) sendSnap(p);
  else if (inside().length) toAll({ t: 'turn', ...t });
  // (krönikan till alla när ett dygn är slut, ett nytt hus byggs eller vakten larmar)
  const cs = house.chronSig();
  if (cs !== chronSig) { chronSig = cs; if (inside().length) toAll({ t: 'chron', ...house.chronicle() }); }
  // (omröstningen som tar slut av sig själv; den som har varit borta länge)
  if (vote.open) countVote();
  const ms = Date.now();
  for (const p of inside()) {
    if (!p.asked && ms - p.active > IDLE_MS) { p.asked = ms; send(p, { t: 'idle' }); }
    else if (p.asked && ms - p.asked > IDLE_GRACE_MS) { send(p, { t: 'bye', why: 'idle' }); p.conn.close(1000, 'borta'); }
  }
}, TURN_MS);

server.listen(PORT, HOST, () => house.o.log(`Tornet på http://${HOST}:${PORT} (ws /tornet, hälsan /tornet/halsa) · version ${VERSION} · dag ${S.day} steg ${S.step}`));

/** spara och stäng: en ny version av koden startar sedan och läser in huset */
function shutdown() {
  clearInterval(tick);
  for (const p of conns) { send(p, { t: 'bye', why: 'omstart' }); p.conn.close(1012, 'omstart'); }
  house.close();
  server.close();
  setTimeout(() => process.exit(0), 200).unref();
}
process.on('SIGTERM', shutdown);
process.on('SIGINT', shutdown);

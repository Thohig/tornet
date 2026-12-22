// Servertestet (npm run server-test, ingår i check och quick): startar en riktig server (server/index.mjs) på en
// ledig port med ett eget datakatalog och kör det multiplayer-planen kräver av fas 5:
//   - hälsan, Origin som inte är tillåten, fel version (klienten laddar om),
//   - 50 inne och den 51:a i kön, som kommer in när någon går,
//   - hela klienter i egna processer (tests/netclient.mjs) som kör simuleringen och får samma kontrollsumma som
//     servern, också den som kommer in mitt i,
//   - åtgärderna: körs i samma steg hos alla, fel form och för många släpps inte igenom,
//   - omröstningen om natten (spolar i 12×), den som inte svarar på frågan om hen är kvar släpper sin plats,
//   - en klient som glider isär skickar en felrapport och får en ny bild (en rapport per adress, en bild var femte
//     sekund), och vakten larmar i larmloggen,
//   - servern dödas (SIGKILL) och startar om: ögonblicksbilden och loggen spelas upp till exakt samma hus,
//   - SIGTERM sparar och avslutar,
//   - ett hus som inte går att spara, en trasig rad i larmloggen, ett avbrutet anrop och tusentals tomma delramar
//     fäller inte servern.
// Avslutas med kod 1 om något fallerar.
import { spawn } from 'node:child_process';
import { mkdtempSync, cpSync, rmSync, existsSync, statSync, readdirSync, readFileSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { request } from 'node:http';
import { createInterface } from 'node:readline';
import { codeVersion } from '../src/version.js';
import { Conn, ipKey } from '../server/ws.mjs';
import { EventEmitter } from 'node:events';
import { connect } from 'node:net';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const PORT = 18800 + Math.floor(Math.random() * 1000), URL = `ws://127.0.0.1:${PORT}/tornet`;
const DATA = mkdtempSync(join(tmpdir(), 'tornet-server-'));
const VERSION = await codeVersion(n => readFile(join(ROOT, 'src', n), 'utf8'));
const ENV = { ...process.env, TORNET_PORT: String(PORT), TORNET_DATA: DATA, TORNET_SEED: '7', TORNET_TEMPO: 'kort',
  TORNET_START_H: '21.3', TORNET_HASH_EVERY: '30', TORNET_SNAP_S: '600', TORNET_IDLE_MS: '3000', TORNET_IDLE_GRACE_MS: '1500', TORNET_MAX_PER_IP: '100', TORNET_STUCK_WAIT: '20' };
const t0 = performance.now();
let fails = 0;
/** @param {boolean} ok @param {string} what */
function check(ok, what) { console.log(`${ok ? '\x1b[32m✓\x1b[0m' : '\x1b[31m✗\x1b[0m'} ${what}`); if (!ok) fails++; }
const sleep = ms => new Promise(r => setTimeout(r, ms));
/** vänta tills fn() är sann (eller tiden går ut) @param {() => any} fn @param {number} ms */
async function until(fn, ms = 15000) { const end = Date.now() + ms; while (Date.now() < end) { const v = await fn(); if (v) return v; await sleep(50); } return null; }

// ---------- Servern ----------
/** @type {import('node:child_process').ChildProcess|null} */
let server = null;
const serverLog = [];
async function startServer() {
  server = spawn(process.execPath, [join(ROOT, 'server', 'index.mjs')], { env: ENV, stdio: ['ignore', 'pipe', 'pipe'] });
  createInterface({ input: /** @type {any} */ (server.stdout) }).on('line', l => serverLog.push(l));
  createInterface({ input: /** @type {any} */ (server.stderr) }).on('line', l => serverLog.push(`(fel) ${l}`));
  const ok = await until(() => serverLog.some(l => l.startsWith('Tornet på')), 30000);
  if (!ok) { console.log(serverLog.join('\n')); throw new Error('servern startade inte'); }
}
/** @returns {Promise<any>} */
const health = () => new Promise((res, rej) => request({ host: '127.0.0.1', port: PORT, path: '/tornet/halsa' }, r => {
  let b = ''; r.on('data', d => { b += d; }); r.on('end', () => res(JSON.parse(b)));
}).on('error', rej).end());
/** en uppgradering med en viss Origin: statuskoden @param {string} origin */
const upgradeStatus = origin => new Promise(res => {
  const req = request({ host: '127.0.0.1', port: PORT, path: '/tornet', headers: { connection: 'Upgrade', upgrade: 'websocket',
    'sec-websocket-version': '13', 'sec-websocket-key': 'dGhlIHNhbXBsZSBub25jZQ==', origin } });
  req.on('upgrade', r => { r.socket.destroy(); res(101); });
  req.on('response', r => res(r.statusCode));
  req.on('error', () => res(0));
  req.end();
});

// ---------- Lätta klienter (räknar bara meddelandena) ----------
/** @param {{ answerIdle?: boolean, version?: string, name?: string }} [o] */
function light(o = {}) {
  const c = { msgs: /** @type {any[]} */ ([]), state: 'ansluter', name: '', pos: 0, closed: false, ws: /** @type {WebSocket} */ (/** @type {any} */ (null)) };
  const ws = new WebSocket(URL, /** @type {any} */ ({ headers: { origin: 'http://localhost' } }));
  c.ws = ws;
  ws.binaryType = 'arraybuffer';
  ws.onopen = () => ws.send(JSON.stringify({ t: 'hello', v: o.version ?? VERSION, name: o.name }));
  ws.onmessage = ev => {
    if (typeof ev.data !== 'string') return;
    const m = JSON.parse(ev.data);
    if (m.t === 'turn') return;
    c.msgs.push(m);
    if (m.t === 'welcome') { c.state = 'inne'; c.name = m.name; }
    if (m.t === 'queue') { c.state = 'kö'; c.pos = m.pos; }
    if (m.t === 'idle' && o.answerIdle !== false) ws.send(JSON.stringify({ t: 'here' }));
  };
  ws.onclose = () => { c.closed = true; };
  ws.onerror = () => {};
  return c;
}

// ---------- Hela klienter (egna processer) ----------
function full() {
  const p = spawn(process.execPath, [join(ROOT, 'tests', 'netclient.mjs'), URL, VERSION], { stdio: ['pipe', 'pipe', 'pipe'] });
  const c = { p, ev: /** @type {any[]} */ ([]), last: /** @type {any} */ ({}) };
  createInterface({ input: /** @type {any} */ (p.stdout) }).on('line', l => { const e = JSON.parse(l); c.ev.push(e); c.last[e.ev] = e; });
  createInterface({ input: /** @type {any} */ (p.stderr) }).on('line', l => c.ev.push({ ev: 'stderr', line: l }));
  return c;
}
/** @param {ReturnType<typeof full>} c @param {object} cmd */
const tell = (c, cmd) => /** @type {any} */ (c.p.stdin).write(`${JSON.stringify(cmd)}\n`);
/** @param {ReturnType<typeof full>} c */
async function status(c) { delete c.last.status; tell(c, { do: 'status' }); return until(() => c.last.status, 5000); }
/** @param {ReturnType<typeof full>} c */
const errors = c => c.ev.filter(e => e.ev === 'stderr' || e.ev === 'desync');

try {
  await startServer();
  const h0 = await health();
  check(h0.spelare === 0 && h0.steg > 0 && h0.version === VERSION, `hälsan svarar utan spelare (dag ${h0.dag}, steg ${h0.steg})`);
  check(await upgradeStatus('https://example.com') === 403, 'en annan Origin släpps inte in');
  check(await upgradeStatus('https://thohig.github.io') === 101, 'spelets Origin släpps in');
  // en begäran som nekas och kopplas ner innan svaret har gått fram fäller inte servern
  for (let i = 0; i < 40; i++) {
    await new Promise(res => {
      const s = connect(PORT, '127.0.0.1', () => {
        s.write(`GET /tornet HTTP/1.1\r\nHost: x\r\nConnection: Upgrade\r\nUpgrade: websocket\r\nOrigin: https://example.com\r\n\r\n`,
          () => { if (i % 2) s.resetAndDestroy(); else s.destroy(); res(0); });
      });
      s.on('error', () => {});
    });
  }
  await sleep(300);
  check(server?.exitCode === null && !!await health().catch(() => null), 'nekade anslutningar som bryts direkt fäller inte servern');
  // en ogiltig (omaskerad) ram i samma skrivning som huvudet stänger anslutningen redan i handskakningen: den får
  // inte ligga kvar och räknas mot gränsen per adress (TORNET_MAX_PER_IP = 100 här)
  for (let i = 0; i < 110; i++) {
    await new Promise(res => {
      const s = connect(PORT, '127.0.0.1', () => s.write(Buffer.concat([Buffer.from('GET /tornet HTTP/1.1\r\nHost: x\r\nConnection: Upgrade\r\n'
        + 'Upgrade: websocket\r\nSec-WebSocket-Version: 13\r\nSec-WebSocket-Key: dGhlIHNhbXBsZSBub25jZQ==\r\nOrigin: http://localhost\r\n\r\n'),
      Buffer.from([0x81, 0x01, 0x41])])));
      s.on('error', () => {}); s.on('data', () => {}); s.on('close', () => res(0));
      setTimeout(() => { s.destroy(); res(0); }, 3000);
    });
  }
  check(await upgradeStatus('http://localhost') === 101, 'anslutningar som stängs redan i handskakningen räknas inte mot gränsen per adress');
  // gränserna per IPv6-adress gäller en hel /64, hur adressen än är förkortad
  check(ipKey('2001:db8::1:2:3:4') === ipKey('2001:db8::5:6:7:8') && ipKey('2001:db8::1') === ipKey('2001:db8:0:0:9::')
    && ipKey('2001:db8:1:2:3::4') === '2001:db8:1:2' && ipKey('2001:db8:1:3::4') !== ipKey('2001:db8:1:2::4') && ipKey('192.0.2.7') === '192.0.2.7',
  'IPv6-adresser i samma /64 räknas som en, också förkortade');
  // delramar: tomma sparas inte, och ett meddelande får inte ha hur många delar som helst
  const wsTest = () => {
    const sock = Object.assign(new EventEmitter(), { writableLength: 0, setNoDelay() {}, write() {}, end() {}, destroy() {} });
    const c = new Conn(/** @type {any} */ (sock), { maxIn: 1 << 20, maxOut: 1 << 20 }), got = /** @type {string[]} */ ([]);
    c.on('message', m => got.push(m));
    /** en maskerad ram (masken 0) @param {number} b0 @param {string} text */
    const part = (b0, text) => sock.emit('data', Buffer.concat([Buffer.from([b0, 0x80 | text.length, 0, 0, 0, 0]), Buffer.from(text)]));
    return { c, got, part };
  };
  const w1 = wsTest(), w2 = wsTest();
  w1.part(0x01, 'he');
  for (let i = 0; i < 5000; i++) w1.part(0x00, '');
  const kept = w1.c.parts.length;
  w1.part(0x80, 'j');
  w2.part(0x01, 'a');
  for (let i = 0; i < 5000; i++) w2.part(0x00, 'a');
  check(kept === 1 && w1.got.join() === 'hej' && !w2.c.open && w2.c.parts.length < 1100, 'tomma delramar tar inget minne, och tusentals små stänger anslutningen');
  const old = light({ version: 'gammal' });
  check(!!await until(() => old.msgs.some(m => m.t === 'reload') && old.closed), 'en klient med fel version får ladda om');

  // en hel klient först, sedan fullt hus
  const c1 = full();
  check(!!await until(() => c1.last.loaded, 20000), 'en hel klient läser in ögonblicksbilden');
  const crowd = [];
  for (let i = 0; i < 49; i++) crowd.push(light());
  check(!!await until(() => crowd.every(c => c.state === 'inne'), 20000), '50 inne samtidigt');
  const extra = light();
  check(!!await until(() => extra.state === 'kö' && extra.pos === 1), 'den 51:a hamnar i kön (nummer 1)');
  const h1 = await health();
  check(h1.spelare === 50 && h1.kö === 1, `hälsan: ${h1.spelare} inne, ${h1.kö} i kön`);
  const names = new Set(crowd.map(c => c.name));
  check(names.size === 49, 'alla har olika namn');
  crowd[0].ws.close();
  check(!!await until(() => extra.state === 'inne'), 'den som köade kommer in när någon går');
  const s1 = await until(async () => { const s = await status(c1); return s.hashesOk >= 2 && s; });
  check(s1 && s1.hashesOk >= 2 && s1.desyncs === 0, `den hela klienten har samma kontrollsumma som servern (${s1?.hashesOk} gånger) med 50 inne`);
  for (const c of [...crowd, extra]) c.ws.close();
  await until(async () => (await health()).spelare === 1);

  // en till hel klient mitt i, och åtgärderna
  const c2 = full();
  check(!!await until(() => c2.last.loaded, 20000), 'en hel klient som kommer in mitt i läser in');
  tell(c1, { do: 'act', name: 'strategy', args: ['eco'] });
  tell(c1, { do: 'act', name: 'carOff', args: [99] });
  tell(c1, { do: 'act', name: 'nosuch', args: [] });
  const acted = await until(() => {
    const a = c1.ev.find(e => e.ev === 'acted' && e.name === 'strategy'), b = c2.ev.find(e => e.ev === 'acted' && e.name === 'strategy');
    return a && b && { a, b };
  });
  check(!!acted && acted.a.at === acted.b.at && acted.a.who === c1.last.welcome?.name, `åtgärden körs i samma steg hos båda (${acted?.a.at}), stämplad med ${acted?.a.who}`);
  check(c1.ev.filter(e => e.ev === 'err').length === 2 && !c2.ev.some(e => e.ev === 'acted' && e.name === 'carOff'), 'en hiss som inte finns och en okänd åtgärd släpps inte igenom');
  // två olika val inom 3 s: det första gäller, och beslutet bär spelarens namn
  tell(c1, { do: 'act', name: 'incLevel', args: ['lugn'] });
  await sleep(150);
  tell(c2, { do: 'act', name: 'incLevel', args: ['kaos'] });
  check(!!await until(() => c2.ev.some(e => e.ev === 'err' && e.code === 'chosen' && e.by === c1.last.welcome?.name))
    && !c1.ev.some(e => e.ev === 'acted' && e.name === 'incLevel' && e.who !== c1.last.welcome?.name), 'två olika val inom 3 s: den första gäller, den andra får veta vem som valde');
  // spärren: efter 3 s får ingen annan ändra samma gemensamma inställning förrän 30 s har gått – men den som ändrade får rätta sig
  await sleep(3200);
  tell(c2, { do: 'act', name: 'incLevel', args: ['kaos'] });
  const locked = await until(() => c2.ev.find(e => e.ev === 'err' && e.code === 'locked'));
  tell(c1, { do: 'act', name: 'incLevel', args: ['normal'] });
  const fixed = await until(() => c2.ev.filter(e => e.ev === 'acted' && e.name === 'incLevel' && e.who === c1.last.welcome?.name).length >= 2);
  check(!!locked && locked.by === c1.last.welcome?.name && locked.left > 20 && locked.left <= 30 && !!fixed,
    `spärren: ${c2.last.welcome?.name} får vänta ${locked?.left} s på slumpen, ${c1.last.welcome?.name} får rätta sitt val`);
  const chron = c1.last.welcome?.chron;
  check(!!chron && chron.day >= 1 && chron.max > 1 && chron.house >= 1 && Array.isArray(chron.last) && Array.isArray(chron.alarms),
    `krönikan följer med när man kommer in (dag ${chron?.day} av ${chron?.max}, hus nr ${chron?.house})`);
  tell(c2, { do: 'rename' });
  const renamed = await until(() => c2.last.name);
  check(!!renamed && renamed.name !== c2.last.welcome?.name && !!await until(() => c1.ev.some(e => e.ev === 'players' && e.list.includes(renamed.name))),
    `ett nytt namn syns hos de andra (${c2.last.welcome?.name} → ${renamed?.name})`);
  // namnet förra gången: tillbaka om det är ledigt, aldrig någon annans och aldrig fritext
  // (ett namn som ingen har just nu: namnbytet ovan drar ett slumpat namn och kan råka ta det första)
  const inUse = new Set(c1.ev.filter(e => e.ev === 'players').at(-1)?.list || []);
  const free = ['Zainab', 'Oskar', 'Gustav', 'Ingrid'].find(n => !inUse.has(n) && n !== renamed?.name) || 'Zainab';
  const back = light({ name: free }), taken = light({ name: renamed?.name }), made = light({ name: 'Admin<script>' });
  await until(() => back.name && taken.name && made.name);
  check(back.name === free && taken.name !== renamed?.name && made.name !== 'Admin<script>',
    `namnet förra gången kommer tillbaka om det är ledigt (${free}, ${taken.name}, ${made.name})`);
  for (const c of [back, taken, made]) c.ws.close();
  for (let i = 0; i < 20; i++) tell(c1, { do: 'act', name: 'chief', args: [true] });
  check(!!await until(() => c1.ev.some(e => e.ev === 'err' && e.code === 'many')), 'för många åtgärder i följd släpps inte igenom');
  // en som öser meddelanden: nya namn sänds inte till alla gång på gång, och den som fortsätter kopplas bort
  const flood = light(), seer = light();
  await until(() => flood.state === 'inne' && seer.state === 'inne');
  await sleep(300);
  const seen0 = seer.msgs.filter(m => m.t === 'players').length;
  for (let i = 0; i < 2000; i++) flood.ws.send('{"t":"rename"}');
  await until(() => flood.closed, 5000);
  await sleep(300);
  // (ett nytt namn och att den gick: två listor, inte tvåtusen)
  const seenN = seer.msgs.filter(m => m.t === 'players').length - seen0;
  check(flood.closed && seenN >= 1 && seenN <= 3 && flood.msgs.filter(m => m.t === 'name').length === 1,
    `en som öser meddelanden kopplas bort, och de andra får inte en namnlista per meddelande (${seenN} listor för 2000 namnbyten)`);
  seer.ws.close();
  await until(async () => (await health()).spelare === 2);
  // fält som inte går att göra om till text (ett objekt utan fungerande toString) får inte fälla servern
  const hostile = light();
  await until(() => hostile.state === 'inne');
  const bad = { toString: 0 };
  for (const m of [{ t: 'act', name: bad, args: [] }, { t: 'desync', at: bad }, { t: 'report', at: bad, h: bad, snap: bad }]) hostile.ws.send(JSON.stringify(m));
  await sleep(500);
  const hAfter = await health().catch(() => null);
  check(!!hAfter && server?.exitCode === null, 'meddelanden med fält som inte går att göra om till text fäller inte servern');
  hostile.ws.close();

  // omröstningen om natten: två inne, båda måste säga ja
  tell(c1, { do: 'skip', yes: true });
  check(!!await until(() => c2.ev.some(e => e.ev === 'vote' && e.open && e.yes === 1 && e.need === 2)), 'förslaget att spola fram natten syns hos den andra (1 ja, 2 behövs)');
  tell(c2, { do: 'skip', yes: true });
  check(!!await until(async () => (await health()).spolar), 'två ja av två: natten spolas fram');
  const a = await health(); await sleep(1000); const b = await health();
  check(b.steg - a.steg > 200, `servern kör fortare när natten spolas (${b.steg - a.steg} steg på en sekund)`);
  tell(c1, { do: 'skip', yes: false });
  check(!!await until(async () => !(await health()).spolar), 'ett nej när det spolar stoppar det');

  // den som inte svarar på frågan om hen är kvar
  const sleepy = light({ answerIdle: false });
  check(!!await until(() => sleepy.msgs.some(m => m.t === 'bye' && m.why === 'idle') && sleepy.closed, 10000), 'den som inte svarar på frågan om hen är kvar släpper sin plats');
  check(!c1.ev.some(e => e.ev === 'bye'), 'de hela klienterna (som svarar) är kvar');

  // en klient som glider isär: felrapporten sparas, och den får en ny ögonblicksbild och stämmer igen
  tell(c2, { do: 'corrupt' });
  check(!!await until(() => c2.ev.some(e => e.ev === 'desync')), 'en klient som har glidit isär märker det vid nästa kontrollsumma');
  const okBefore = (await status(c2)).hashesOk;
  check(!!await until(async () => (await status(c2)).hashesOk >= okBefore + 2) && existsSync(join(DATA, 'rapporter')) && readdirSync(join(DATA, 'rapporter')).length === 1,
    'den skickar en felrapport, får en ny ögonblicksbild och stämmer igen');
  c2.ev = c2.ev.filter(e => e.ev !== 'desync');
  // från samma adress: inga fler felrapporter på tio minuter, och desync ger högst en ny bild var femte sekund
  const spam = light();
  await until(() => spam.state === 'inne');
  const snaps = () => spam.msgs.filter(m => m.t === 'snap').length, snaps0 = snaps();
  for (let i = 0; i < 5; i++) spam.ws.send(JSON.stringify({ t: 'report', at: 1, h: 0, snap: {} }));
  for (let i = 0; i < 20; i++) spam.ws.send(JSON.stringify({ t: 'desync', at: 1 }));
  await sleep(1000);
  const snaps1 = snaps();
  check(readdirSync(join(DATA, 'rapporter')).length === 1 && snaps1 === snaps0 + 1,
    `en ny anslutning från samma adress sparar ingen ny felrapport, och 20 desync i rad ger en bild (${snaps1 - snaps0})`);
  spam.ws.send(JSON.stringify({ t: 'desync', at: 1 }));
  check(!!await until(() => snaps() === snaps1 + 1, 8000), 'desync tätare än var femte sekund får sin bild när tiden har gått');
  spam.ws.close();

  await sleep(1500);
  const s1b = await status(c1), s2 = await status(c2);
  check(s1b.hashesOk > s1.hashesOk && s2.hashesOk >= 3 && !errors(c1).length && !errors(c2).length,
    `båda klienterna har samma kontrollsumma som servern hela tiden (${s1b.hashesOk} och ${s2.hashesOk} jämförelser, ingen glidning)`);

  // vakten i drift (gränsen för hur länge någon får köa är 20 s i testet): en rad i larmloggen och en ögonblicksbild
  const larm = await until(() => existsSync(join(DATA, 'larm.jsonl')) && readFileSync(join(DATA, 'larm.jsonl'), 'utf8').trim().split('\n').map(l => JSON.parse(l)), 30000);
  check(!!larm && larm.some(x => x.regel === 'wait' && existsSync(join(DATA, 'larm', x.bild))) && !/127\.0\.0\.1|::1/.test(JSON.stringify(larm)),
    `vakten larmar med en rad i larmloggen och en ögonblicksbild, utan IP-adresser (${larm ? larm[0].text : 'inget larm'})`);

  // krönikan: ett hus i en egen process kör tre korta dygn med ett val, och svarar på vad som hänt sedan dygn 1
  const kdir = mkdtempSync(join(tmpdir(), 'tornet-kronika-'));
  const kron = spawn(process.execPath, ['--input-type=module', '-e', `
    const { House } = await import(${JSON.stringify(join(ROOT, 'server', 'house.mjs'))});
    const { S } = await import(${JSON.stringify(join(ROOT, 'src', 'state.js'))});
    let h = new House({ dir: ${JSON.stringify(kdir)}, seed: 3, tempo: 'kort', log: () => {} });
    h.addAct('Anna', 'strategy', ['eco']);
    while (S.day < 3) h.turn(2);
    h.close();
    h = new House({ dir: ${JSON.stringify(kdir)}, log: () => {} });
    console.log(JSON.stringify({ away: h.away(1), none: h.away(S.day), total: h.kronika.total }));`], { stdio: ['ignore', 'pipe', 'inherit'] });
  let kout = ''; kron.stdout.on('data', d => { kout += d; });
  await until(() => kron.exitCode !== null, 120000);
  const K = JSON.parse(kout || '{}');
  check(K.away && K.away.n === 2 && K.away.kept === 2 && K.away.served > 0 && K.away.choices.some(c => c.who === 'Anna') && K.none === null && K.total.days === 2,
    `krönikan: ${K.away?.n} dygn sedan dygn 1, ${K.away?.served} betjänade, Annas val med, och den följer med en omstart`);
  rmSync(kdir, { recursive: true, force: true });

  // ett nytt hus när det gamla har rullat maxDays dygn: dag 1 med ett nytt frö, turen säger fresh, krönikan börjar om
  const ndir = mkdtempSync(join(tmpdir(), 'tornet-nytt-'));
  const nytt = spawn(process.execPath, ['--input-type=module', '-e', `
    const { House } = await import(${JSON.stringify(join(ROOT, 'server', 'house.mjs'))});
    const { S } = await import(${JSON.stringify(join(ROOT, 'src', 'state.js'))});
    const h = new House({ dir: ${JSON.stringify(ndir)}, seed: 5, tempo: 'kort', maxDays: 2, log: () => {} });
    let t, top = 0;
    do { t = h.turn(2); top = Math.max(top, S.day); } while (!t.fresh && top < 5);
    const seed = S.seed, fresh = { day: S.day, step: S.step, notice: S.notices.some(n => /nytt Tornet/.test(String(n.title))) };
    while (S.day < 2) h.turn(2);
    h.close();
    console.log(JSON.stringify({ top, fresh, changed: seed !== 5, total: h.kronika.total, days: h.kronika.days.map(d => d.day) }));`], { stdio: ['ignore', 'pipe', 'inherit'] });
  let nout = ''; nytt.stdout.on('data', d => { nout += d; });
  await until(() => nytt.exitCode !== null, 120000);
  const N = JSON.parse(nout || '{}');
  check(N.top === 3 && N.fresh?.day === 1 && N.fresh.notice && N.changed && N.total?.houses === 1 && N.total.days === 3 && N.days.join() === '1',
    `ett nytt hus efter ${N.total?.days ? N.total.days - 1 : '?'} dygn: dag ${N.fresh?.day}, rutan ${N.fresh?.notice ? 'syns' : 'saknas'}, krönikan ${N.days?.join()}`);
  rmSync(ndir, { recursive: true, force: true });

  // ett hus som inte går att spara: loggas, den förra bilden och loggen gäller, och en omstart kommer tillbaka
  const fdir = mkdtempSync(join(tmpdir(), 'tornet-fel-'));
  const fel = spawn(process.execPath, ['--input-type=module', '-e', `
    const { House } = await import(${JSON.stringify(join(ROOT, 'server', 'house.mjs'))});
    const { S } = await import(${JSON.stringify(join(ROOT, 'src', 'state.js'))});
    const { stateHash } = await import(${JSON.stringify(join(ROOT, 'src', 'sync.js'))});
    const fs = await import('node:fs'), { join } = await import('node:path');
    const dir = ${JSON.stringify(fdir)}, logs = [], log = s => logs.push(s), out = {};
    const snap = () => fs.readFileSync(join(dir, 'hus.json.gz')).toString('base64');
    let h = new House({ dir, seed: 6, tempo: 'kort', startH: 9, snapEveryS: 5, log });
    const first = snap();
    // −0 blir 0 på väg till klienterna: huset på servern ska köra samma sak
    h.addAct('Anna', 'visitor', [-0, 300]);
    out.zero = Object.is(h.turn(1).a[0].args[0], 0);
    out.fx = S.fx.length;
    // en funktion i tillståndet går inte att spara
    S.stats.trasig = () => 1;
    for (let i = 0; i < 10; i++) h.turn(1);
    h.addAct('Bo', 'strategy', ['eco']);
    h.turn(1);
    h.alarm({ key: 'test', text: 'ett larm', follow: null });
    try { h.snapForJoin(); } catch { out.join = true; }
    delete S.stats.trasig;
    out.kept = snap() === first && logs.filter(l => /den förra och loggen gäller/.test(l)).length === 2;
    h.turn(1);
    const hash = stateHash(), at = S.step;
    // servern dör; vid omstarten går bilden inte att skriva (en katalog ligger i vägen) och loggen slutar med en halv rad
    fs.appendFileSync(join(dir, 'logg.jsonl'), '{"s":99');
    fs.mkdirSync(join(dir, 'hus.json.gz.ny'));
    h = new House({ dir, log });
    out.replay = S.step === at && stateHash() === hash;
    h.addAct('Cia', 'strategy', ['peak']);
    h.turn(1);
    const hash2 = stateHash(), at2 = S.step;
    h.close();
    fs.rmdirSync(join(dir, 'hus.json.gz.ny'));
    h = new House({ dir, log });
    out.again = S.step === at2 && stateHash() === hash2 && S.strategy === 'peak' && snap() !== first;
    // en halv rad i larmloggen hoppas över, och nästa larm hamnar på en egen rad
    fs.appendFileSync(join(dir, 'larm.jsonl'), '{"när":"2027');
    out.torn = h.chronicle().alarms.length === 1;
    h.alarm({ key: 'test', text: 'larm två', follow: null });
    out.next = h.chronicle().alarms.map(a => a.text).join() === 'ett larm,larm två' && h.away(0) === null;
    // det nya huset visar inte det gamlas larm
    h.newHouse();
    out.mine = h.chronicle().alarms.length === 0;
    h.alarm({ key: 'test', text: 'nytt larm', follow: null });
    out.fresh = h.chronicle().alarms.map(a => a.text).join() === 'nytt larm';
    h.close();
    console.log(JSON.stringify(out));`], { stdio: ['ignore', 'pipe', 'inherit'] });
  let fout = ''; fel.stdout.on('data', d => { fout += d; });
  await until(() => fel.exitCode !== null, 60000);
  const F = JSON.parse(fout || '{}');
  check(F.kept && F.join && F.replay && F.again, `ett hus som inte går att spara fäller inte servern, och omstarten spelar upp den förra bilden och loggen (${JSON.stringify(F)})`);
  check(F.zero && F.fx === 0, 'en åtgärd körs på servern precis som den skickas (−0 blir 0), och texterna i bilden samlas inte på servern');
  check(F.torn && F.next && F.mine && F.fresh, 'en halv rad i larmloggen hoppas över, och ett nytt hus visar bara sina egna larm');
  rmSync(fdir, { recursive: true, force: true });

  // arkivet: dygnets och månadens första bild med tak, en trasig bild ger arkivets, och inget läsbart = ingen server
  const adir = mkdtempSync(join(tmpdir(), 'tornet-arkiv-'));
  const ark = spawn(process.execPath, ['--input-type=module', '-e', `
    const { House } = await import(${JSON.stringify(join(ROOT, 'server', 'house.mjs'))});
    const { S } = await import(${JSON.stringify(join(ROOT, 'src', 'state.js'))});
    const fs = await import('node:fs'), { join } = await import('node:path');
    const dir = ${JSON.stringify(adir)};
    let t = Date.UTC(2027, 0, 1, 12);
    const h = new House({ dir, seed: 4, tempo: 'kort', log: () => {}, now: () => new Date(t) });
    for (let d = 0; d < 430; d++) { t += 86400000; h.turn(0.1); h.snapshot(); }
    const newest = S.step;
    h.close();
    const files = fs.readdirSync(join(dir, 'arkiv'));
    const step = S.step;
    fs.writeFileSync(join(dir, 'hus.json.gz'), 'trasig');
    const h2 = new House({ dir, log: () => {} });
    // (arkivets nyaste är dygnets första bild – inte månadens, som är månadens äldsta)
    const back = h2.restored && S.step <= step && S.step > 0 && S.step === newest;
    h2.close();
    fs.writeFileSync(join(dir, 'hus.json.gz'), 'trasig');
    for (const f of fs.readdirSync(join(dir, 'arkiv'))) fs.writeFileSync(join(dir, 'arkiv', f), 'trasig');
    let refused = false;
    try { new House({ dir, log: () => {} }); } catch { refused = true; }
    console.log(JSON.stringify({ days: files.filter(f => f.startsWith('dag-')).length, months: files.filter(f => f.startsWith('manad-')).length, back, refused }));`],
  { stdio: ['ignore', 'pipe', 'inherit'] });
  let aout = ''; ark.stdout.on('data', d => { aout += d; });
  await until(() => ark.exitCode !== null, 120000);
  const A = JSON.parse(aout || '{}');
  check(A.days === 7 && A.months === 12 && A.back && A.refused,
    `arkivet: ${A.days} dygn och ${A.months} månader, en trasig bild ger arkivets, och inget läsbart hus = ingen ny server`);
  rmSync(adir, { recursive: true, force: true });

  // servern dör: ögonblicksbilden och loggen ger exakt samma hus
  tell(c1, { do: 'act', name: 'strategy', args: ['peak'] });
  await until(() => c1.ev.some(e => e.ev === 'acted' && e.name === 'strategy' && e.at > (acted?.a.at ?? 0)));
  /** @type {any} */ (server).kill('SIGKILL');
  await until(() => c1.ev.some(e => e.ev === 'closed'), 5000);
  const copy = mkdtempSync(join(tmpdir(), 'tornet-kopia-'));
  cpSync(DATA, copy, { recursive: true });
  delete c1.last.hashes; tell(c1, { do: 'hashes' });
  const hist = new Map((await until(() => c1.last.hashes, 5000))?.list || []);
  const replay = spawn(process.execPath, ['--input-type=module', '-e', `
    const { House } = await import(${JSON.stringify(join(ROOT, 'server', 'house.mjs'))});
    const h = [];
    const house = new House({ dir: ${JSON.stringify(copy)}, log: () => {}, replayHash: (s, x) => { h.push([s, x]); if (h.length > 2000) h.shift(); } });
    console.log(JSON.stringify({ h, acts: house.replayed.acts, steps: house.replayed.steps }));`], { stdio: ['ignore', 'pipe', 'inherit'] });
  let rout = ''; replay.stdout.on('data', d => { rout += d; });
  await until(() => replay.exitCode !== null, 60000);
  const r = JSON.parse(rout || '{"h":[],"acts":0,"steps":0}'), common = /** @type {[number, string][]} */ (r.h).filter(([s]) => hist.has(s));
  check(common.length > 100 && r.acts >= 3 && common.every(([s, x]) => hist.get(s) === x),
    `omstarten spelar upp loggen till samma hus som klienten hade (${r.steps} steg och ${r.acts} åtgärder, de sista ${common.length} stegen jämförda)`);
  rmSync(copy, { recursive: true, force: true });
  const lastStep = Math.max(...hist.keys());
  tell(c1, { do: 'quit' }); tell(c2, { do: 'quit' });

  serverLog.length = 0;
  await startServer();
  const h2 = await health();
  check(h2.steg >= lastStep, `efter omstarten fortsätter huset där det var (steg ${h2.steg} ≥ ${lastStep})`);
  const c3 = full();
  check(!!await until(() => c3.last.loaded, 20000), 'en klient läser in huset efter omstarten');
  check(!!await until(async () => { const s = await status(c3); return s.hashesOk >= 2; }, 10000) && !errors(c3).length, 'och har samma kontrollsumma som servern');
  tell(c3, { do: 'quit' });

  const before = statSync(join(DATA, 'hus.json.gz')).mtimeMs;
  /** @type {any} */ (server).kill('SIGTERM');
  check(!!await until(() => /** @type {any} */ (server).exitCode !== null, 5000) && /** @type {any} */ (server).exitCode === 0
    && statSync(join(DATA, 'hus.json.gz')).mtimeMs >= before, 'SIGTERM sparar huset och avslutar');
  check(existsSync(join(DATA, 'logg.jsonl')), 'loggen efter ögonblicksbilden finns');
} catch (err) {
  console.log(err); fails++;
} finally {
  if (server && server.exitCode === null) server.kill('SIGKILL');
  if (fails) console.log(`\nServerns logg:\n${serverLog.slice(-30).join('\n')}`);
  rmSync(DATA, { recursive: true, force: true });
}
console.log(`\n${fails ? `\x1b[31m✗ ${fails} fel` : '\x1b[32m✓ servern klarar allt'}\x1b[0m på ${((performance.now() - t0) / 1000).toFixed(1)} s`);
process.exit(fails ? 1 : 0);

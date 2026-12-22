// Huset på servern: den enda simuleringen som räknas. Den går i realtid (30 steg/s) oavsett om någon är inne, och
// servern är klockan: var 100:e ms tar den de steg som tiden har hunnit till och skickar en tur till alla som är
// inne – stegnumret de får köra fram till, åtgärderna som gäller i turen och ibland kontrollsumman. Klienterna kör
// aldrig längre än så (src/net.js).
//
// Översikt:
// - **Åtgärderna** som kommit sedan förra turen läggs i kön (queueAct) i turens första steg, stämplade med vem som
//   gjorde dem; alla kör dem alltså i samma steg. Kontrollen av namnet och argumenten görs innan (actcheck.js).
// - **Natten** spolas fram i SKIP_SPEED× när en omröstning har gått igenom (index.mjs) och stannar på morgonen eller
//   när något händer (nightStop i night.js) – kontrollen görs efter varje steg, så alla stannar i samma steg.
// - **Disken:** en ögonblicksbild var 5:e minut (gzippad, skrivs till en ny fil som sedan byter namn) och efter den
//   en logg med åtgärderna och stegnumret efter varje tur. Vid start läses bilden in och loggen spelas upp. I arkiv/
//   ligger dygnets första bild de senaste ARCHIVE_DAYS dygnen och månadens första de senaste ARCHIVE_MONTHS
//   månaderna (efter väggklockan, UTC); går den senaste bilden inte att läsa börjar huset från den nyaste i arkivet.
//   Går huset inte att spara står det i serverns logg, den förra bilden och loggen efter den gäller vidare och ett
//   nytt försök görs efter SNAP_RETRY_S.
//   Allt har ett tak: larmen, rapporterna, larmloggen (två filer) och krönikan – några MB hur länge huset än lever.
// - **Vakten** (tests/watch.js) kontrollerar reglerna efter varje steg och det som kan fastna en gång i sekunden.
//   Bryts en regel (högst ett larm per regel och dygn) skrivs en rad i larmloggen och ögonblicksbilden sparas, och
//   är driftchefen på rast kallas hen in (en vanlig åtgärd i kön, så att alla klienter gör samma sak).
// - **Krönikan** (kronika.json): en rad per dygn – betjänade, väntan, dygnets händelser per sort och spelarnas val –
//   och summan över allt. De senaste KRONIKA_DAYS dygnen sparas; `away(since)` = det som hänt sedan dygnet since
//   (rutan ”medan du var borta” när man kommer in); `chronicle()` = krönikan i vyn Huset, som skickas till alla när
//   `chronSig()` ändras (ett dygn till, ett nytt hus eller ett larm).
// - **Ett nytt hus** när det gamla har rullat MAX_DAYS dygn (≈ en månad i realtid): kl 06 efter det sista dygnet
//   byggs ett nytt med ett nytt frö (newHouse), krönikan börjar om (summan och antalet hus följer med) och alla som
//   är inne får det nya husets ögonblicksbild (turen har `fresh`). Ingen kod behöver klara hur långt som helst.
import { existsSync, mkdirSync, readFileSync, writeFileSync, renameSync, appendFileSync, readdirSync, rmSync, statSync, openSync, closeSync } from 'node:fs';
import { join } from 'node:path';
import { gzipSync, gunzipSync } from 'node:zlib';
import { S, hooks, hour, clockStr } from '../src/state.js';
import { DT, step, newSim, newHouseNotice } from '../src/sim.js';
import { queueAct } from '../src/actions.js';
import { saveState, loadState, stateHash } from '../src/sync.js';
import { fastForward } from '../src/repro.js';
import { SKIP_FROM, SKIP_SPEED, nightMark, nightStop } from '../src/night.js';
import { STUCK, makeWatcher, stuckWatch } from '../tests/watch.js';

const STEPS_PER_S = 1 / DT;
/** dygn innan huset byggs om: 3 000 långa dygn à ≈15 min ≈ en månad i realtid */
export const MAX_DAYS = 3000;
/** sekunder till nästa försök när ögonblicksbilden inte gick att spara */
const SNAP_RETRY_S = 30;
const ALARM_SNAPS = 20, ALARM_LOG_MAX = 1 << 20, KRONIKA_DAYS = 400, ARCHIVE_DAYS = 7, ARCHIVE_MONTHS = 12;

/**
 * @typedef {{ at: number, who: string, name: string, args: any[] }} TurnAct
 * @typedef {{ n: number, s: number, a: TurnAct[], h?: { at: number, h: string }, fresh?: true }} Turn
 */

export class House {
  /**
   * @param {{ dir: string, hashEvery?: number, snapEveryS?: number, seed?: number, tempo?: string, startH?: number,
   *   log?: (s: string) => void, stuck?: Partial<typeof STUCK>, replayHash?: (step: number, hash: string) => void,
   *   now?: () => Date, maxDays?: number }} o (now = väggklockan för arkivet; testerna byter den; maxDays = MAX_DAYS)
   */
  constructor(o) {
    this.o = { hashEvery: 300, snapEveryS: 300, log: s => console.log(s), now: () => new Date(), maxDays: MAX_DAYS, ...o };
    this.dir = o.dir;
    /** vaktens larm sedan servern startade (krönikan skickas på nytt efter ett larm) */
    this.alarmN = 0;
    mkdirSync(join(this.dir, 'larm'), { recursive: true });
    mkdirSync(join(this.dir, 'rapporter'), { recursive: true });
    mkdirSync(join(this.dir, 'arkiv'), { recursive: true });
    /** @type {{ who: string, name: string, args: any[] }[]} åtgärder som väntar på nästa tur */
    this.pending = [];
    this.turnNo = 0;
    /** null = realtid; annars spolas natten: { mark } (nightMark när det började) */
    this.skip = /** @type {{ mark: number }|null} */ (null);
    this.onSkipEnd = /** @type {(why: { code: string, by?: string }) => void} */ (() => {});
    this.stepsOwed = 0;
    this.lastSnapAt = 0;
    this.logFd = -1;
    /** @type {{ step: number, data: Buffer }|null} ögonblicksbilden till nya spelare (gzippad JSON) */
    this.joinSnap = null;
    hooks.incident = () => {}; hooks.dayEnd = () => {}; hooks.pev = () => {}; hooks.acted = () => {};
    this.restored = this.restore();
    if (!this.restored) {
      this.build(o.seed ?? Math.floor(Math.random() * 1e6), o.tempo);
      if (o.startH) fastForward({ h: o.startH });
      this.snapshot();
    }
    this.newWatch();
    this.loadKronika();
  }

  /** ett helt nytt hus (dag 1) @param {number} seed @param {string} [tempo] */
  build(seed, tempo) {
    newSim(seed, { roll: 'mjuk', strategy: 'smart', incLevel: 'normal', chief: true, ...(tempo ? { tempo } : {}) });
  }
  /** det gamla huset har rullat sina dygn: ett nytt hus, krönikan börjar om och vakten likaså. Returnerar turen. */
  newHouse() {
    const days = S.day - 1, tempo = S.tempo;
    this.stopSkip({ code: 'morning' });
    this.build(Math.floor(Math.random() * 1e6), tempo);
    newHouseNotice(days);
    this.o.log(`Nytt hus efter ${days} dygn (frö ${S.seed})`);
    const K = this.kronika;
    K.days = []; K.today = { day: S.day, choices: [] };
    K.total.houses = (K.total.houses || 0) + 1;
    this.seenDec = new WeakSet();
    this.saveKronika();
    this.newWatch();
    this.stepsOwed = 0;
    // (gick det nya huset inte att spara får dess åtgärder inte hamna i det gamlas logg)
    if (!this.snapshot() && this.logFd >= 0) { closeSync(this.logFd); this.logFd = -1; }
    return { n: ++this.turnNo, s: S.step, a: [], fresh: /** @type {true} */ (true) };
  }

  // ---------- Krönikan ----------
  get kronikaFile() { return join(this.dir, 'kronika.json'); }
  loadKronika() {
    /** @type {{ days: any[], total: { days: number, served: number, incidents: number, houses?: number }, today: { day: number, choices: { who: string, text: string, time: string }[] } }} */
    this.kronika = existsSync(this.kronikaFile) ? JSON.parse(readFileSync(this.kronikaFile, 'utf8'))
      : { days: [], total: { days: 0, served: 0, incidents: 0 }, today: { day: S.day, choices: [] } };
    /** beslut i chefens logg som redan är räknade @type {WeakSet<object>} */
    this.seenDec = new WeakSet(S.chief ? S.chief.log : []);
  }
  saveKronika() {
    writeFileSync(`${this.kronikaFile}.ny`, JSON.stringify(this.kronika));
    renameSync(`${this.kronikaFile}.ny`, this.kronikaFile);
  }
  /** efter varje tur: spelarnas nya val, och dygnsskiftet */
  kronikaTick() {
    const K = this.kronika;
    for (const d of S.chief ? S.chief.log : []) {
      if (this.seenDec.has(d)) continue;
      this.seenDec.add(d);
      if (d.by === 'player' && d.who && K.today.choices.length < 30) K.today.choices.push({ who: d.who, text: String(d.text), time: d.time });
    }
    if (S.day === K.today.day || !S.yesterday || S.yesterday.day !== K.today.day) return;
    const st = S.yesterday.stats, types = /** @type {Record<string, number>} */ ({});
    for (const e of st.events) types[e.type] = (types[e.type] || 0) + 1;
    K.days.push({ day: K.today.day, served: st.served, wait: st.waitN ? +(st.waitSum / st.waitN).toFixed(1) : 0, waitMax: Math.round(st.waitMax),
      incidents: st.incidents, types, events: st.events.slice(0, 8).map(e => ({ type: e.type, title: String(e.title), time: e.time })),
      choices: K.today.choices });
    if (K.days.length > KRONIKA_DAYS) K.days.shift();
    K.total.days++; K.total.served += st.served; K.total.incidents += st.incidents;
    K.today = { day: S.day, choices: [] };
    this.saveKronika();
  }
  /** Det som hänt sedan dygnet since (0 = aldrig varit inne): null om inget. @param {number} since */
  away(since) {
    if (!since || since >= S.day) return null;
    const K = this.kronika, days = K.days.filter(d => d.day >= since), types = /** @type {Record<string, number>} */ ({});
    let served = 0, incidents = 0;
    for (const d of days) { served += d.served; incidents += d.incidents; for (const [k, n] of Object.entries(d.types)) types[k] = (types[k] || 0) + n; }
    const best = days.reduce((a, d) => (d.served && (!a || d.wait < a.wait) ? d : a), null);
    return { since, now: S.day, n: S.day - since, kept: days.length, served, incidents, types, best: best && { day: best.day, wait: best.wait },
      last: days.slice(-3).map(d => ({ day: d.day, served: d.served, wait: d.wait, events: d.events.slice(0, 4) })),
      choices: days.flatMap(d => d.choices.map(c => ({ ...c, day: d.day }))).slice(-8),
      alarms: this.alarms(50).filter(a => a.dag >= since).slice(-3).map(a => ({ dag: a.dag, text: a.text })) };
  }
  /** Krönikan i vyn Huset (skickas när man kommer in och när den ändras, chronSig): dygnet och huset, summan,
   * de senaste dygnen och vaktens senaste larm */
  chronicle() {
    const K = this.kronika;
    return { day: S.day, max: this.o.maxDays, house: this.houseNo, total: { days: K.total.days, served: K.total.served, incidents: K.total.incidents },
      last: K.days.slice(-4).reverse().map(d => ({ day: d.day, served: d.served, wait: d.wait, incidents: d.incidents, types: d.types })),
      alarms: this.alarms(3).map(a => ({ dag: a.dag, text: a.text })), alarmN: this.alarmN };
  }
  /** ändras när krönikan har något nytt: ett dygn till, ett nytt hus eller ett larm */
  chronSig() { const K = this.kronika; return `${K.total.days}|${K.total.houses || 0}|${this.alarmN}`; }
  newWatch() {
    this.w = makeWatcher();
    this.stuck = stuckWatch({ ...STUCK, ...this.o.stuck });
    /** brotten mot vaktens regler sedan förra sekunden (w.hit fångas), och vilket dygn varje regel larmade senast
     * (högst ett larm per regel och dygn) @type {{ key: string, text: string, follow: string|null }[]} */
    this.hits = [];
    /** @type {Record<string, number>} */
    this.lastDay = {};
    const hit = this.w.hit;
    this.w.hit = (k, e, p, text) => { hit(k, e, p, text); this.hits.push({ key: k, text: this.w.ex[k]?.text || k, follow: this.w.ex[k]?.follow || null }); delete this.w.ex[k]; };
  }

  // ---------- Disken ----------
  get snapFile() { return join(this.dir, 'hus.json.gz'); }
  get logFile() { return join(this.dir, 'logg.jsonl'); }
  /** Spara ögonblicksbilden och börja en ny logg efter den. Ett fel fäller aldrig huset: det loggas, och den förra
   * bilden och dess logg ligger kvar orörda. @returns {boolean} false = gick inte att spara */
  snapshot() {
    const oops = /** @param {string} what @param {unknown} err */ (what, err) => this.o.log(`${what}: ${/** @type {any} */ (err)?.message || err}`);
    let data;
    try {
      data = gzipSync(JSON.stringify(saveState()));
      writeFileSync(`${this.snapFile}.ny`, data);
      renameSync(`${this.snapFile}.ny`, this.snapFile);
      const fd = openSync(this.logFile, 'w');
      if (this.logFd >= 0) closeSync(this.logFd);
      this.logFd = fd;
    } catch (err) {
      oops(`Ögonblicksbilden i steg ${S.step} gick inte att spara – den förra och loggen gäller`, err);
      this.lastSnapAt = S.step - Math.max(0, this.o.snapEveryS - SNAP_RETRY_S) * STEPS_PER_S;
      return false;
    }
    this.lastSnapAt = S.step;
    this.joinSnap = { step: S.step, data };
    try { this.archive(data); } catch (err) { oops('Arkivet gick inte att skriva', err); }
    return true;
  }
  /** dygnets och månadens första bild i arkiv/, med tak @param {Buffer} data */
  archive(data) {
    const dir = join(this.dir, 'arkiv'), iso = this.o.now().toISOString();
    for (const [kind, name, keep] of [['dag', iso.slice(0, 10), ARCHIVE_DAYS], ['manad', iso.slice(0, 7), ARCHIVE_MONTHS]]) {
      const file = join(dir, `${kind}-${name}.json.gz`);
      if (existsSync(file)) continue;
      writeFileSync(`${file}.ny`, data);
      renameSync(`${file}.ny`, file);
      const old = readdirSync(dir).filter(f => f.startsWith(`${kind}-`) && f.endsWith('.json.gz')).sort();
      while (old.length > /** @type {number} */ (keep)) rmSync(join(dir, /** @type {string} */ (old.shift())));
    }
  }
  /** bilderna att läsa in, den senaste först: hus.json.gz och sedan arkivet (nyaste först) */
  snapCandidates() {
    const dir = join(this.dir, 'arkiv'), arch = readdirSync(dir).filter(f => f.endsWith('.json.gz'));
    // (månadens bild är månadens första: den räknas som den 1:a, efter dygnsbilden samma dag – annars hamnar den
    // före månadens alla dygn, och en trasig senaste bild kastar huset tillbaka till månadens början)
    const byDate = f => (f.startsWith('manad-') ? `${f.slice(6, 13)}-01 0` : `${f.slice(4, 14)} 1`);
    arch.sort((a, b) => (byDate(b) > byDate(a) ? 1 : byDate(b) < byDate(a) ? -1 : 0));
    return [this.snapFile, ...arch.map(f => join(dir, f))].filter(f => existsSync(f));
  }
  /** en rad i loggen efter ögonblicksbilden @param {object} o */
  logLine(o) { if (this.logFd >= 0) appendFileSync(this.logFd, `${JSON.stringify(o)}\n`); }
  /** läs in den senaste bilden och spela upp loggen; false = inget sparat hus */
  restore() {
    let used = '';
    const files = this.snapCandidates();
    for (const f of files) {
      try { loadState(JSON.parse(gunzipSync(readFileSync(f)).toString('utf8'))); used = f; break; } catch (err) {
        this.o.log(`Kunde inte läsa ${f}: ${/** @type {Error} */ (err).message}`);
      }
    }
    // (finns det sparade hus som inte går att läsa – en bild från en nyare version? – startar servern inte ett nytt hus
    // som skriver över dem: hellre ingen server än ett förlorat hus; tornet-byt lägger tillbaka den förra versionen)
    if (!used && files.length) throw new Error(`inget av de sparade husen gick att läsa (${files.length} bilder i ${this.dir})`);
    if (!used) return false;
    if (used !== this.snapFile) this.o.log(`Huset börjar från arkivet: ${used}`);
    let until = S.step;
    /** @type {TurnAct[]} */
    const log = [], kept = /** @type {string[]} */ ([]), logged = used === this.snapFile && existsSync(this.logFile);
    // (loggen hör till hus.json.gz – inte till en äldre bild ur arkivet)
    if (logged) {
      for (const line of readFileSync(this.logFile, 'utf8').split('\n')) {
        if (!line) continue;
        let x;
        try { x = JSON.parse(line); } catch { break; } // (en halv rad sist: servern dog mitt i skrivningen)
        kept.push(line);
        if (x.s !== undefined) until = Math.max(until, x.s);
        else if (x.at >= S.step) { log.push(x); until = Math.max(until, x.at + 1); }
      }
    }
    // (varje åtgärd läggs i kön först i sitt steg, som när den kom – kön ingår i kontrollsumman)
    const from = S.step, acts = log.length;
    while (S.step < until) {
      while (log.length && log[0].at <= S.step) { const x = /** @type {TurnAct} */ (log.shift()); queueAct(x.at, x.who, x.name, ...x.args); }
      step(DT);
      this.o.replayHash?.(S.step, stateHash());
    }
    this.o.log(`Huset inläst: dag ${S.day} kl ${clockStr()}, steg ${from} + ${S.step - from} ur loggen (${acts} åtgärder)`);
    this.replayed = { steps: S.step - from, acts };
    // (gick bilden inte att spara fortsätter den gamla loggen – utan en halv rad sist, för allt efter den hoppas över)
    if (!this.snapshot() && used === this.snapFile) {
      writeFileSync(`${this.logFile}.ny`, kept.map(l => `${l}\n`).join(''));
      renameSync(`${this.logFile}.ny`, this.logFile);
      this.logFd = openSync(this.logFile, 'a');
    }
    return true;
  }
  /** spara och stäng (SIGTERM: en ny version av koden startar och läser in) */
  close() { this.snapshot(); this.saveKronika(); if (this.logFd >= 0) closeSync(this.logFd); this.logFd = -1; }
  /** ögonblicksbilden till en ny spelare: den senaste om den är från det här steget, annars en ny */
  snapForJoin() {
    if (!this.joinSnap || this.joinSnap.step !== S.step) this.joinSnap = { step: S.step, data: gzipSync(JSON.stringify(saveState())) };
    return this.joinSnap;
  }

  // ---------- Turerna ----------
  /** @param {string} who @param {string} name @param {any[]} args */
  addAct(who, name, args) {
    // (som den blir hos klienterna och i loggen: JSON gör −0 till 0, och då skulle husen glida isär)
    this.pending.push({ who, name, args: JSON.parse(JSON.stringify(args)) });
  }
  /** starta spolningen av natten */
  startSkip() { this.skip = { mark: nightMark() }; }
  /** why = { code: morning/warn/event/empty/player, by } @param {{ code: string, by?: string }} why */
  stopSkip(why) { if (!this.skip) return; this.skip = null; this.onSkipEnd(why); }
  /**
   * En tur: stegen som tiden räcker till (realSec sedan förra turen). Returnerar turen.
   * @param {number} realSec @returns {Turn}
   */
  turn(realSec) {
    // (dygnsskiftet efter det sista dygnet: ett nytt hus i stället för fler steg i det gamla)
    if (S.day > /** @type {number} */ (this.o.maxDays)) return this.newHouse();
    this.stepsOwed += realSec * STEPS_PER_S * (this.skip ? SKIP_SPEED : 1);
    // (har servern hängt i mer än två sekunder tar den inte igen allt på en gång)
    this.stepsOwed = Math.min(this.stepsOwed, 2 * STEPS_PER_S * (this.skip ? SKIP_SPEED : 1));
    const n = Math.floor(this.stepsOwed);
    this.stepsOwed -= n;
    /** @type {Turn} */
    const t = { n: ++this.turnNo, s: S.step, a: [] };
    if (n === 0) return t;
    for (const p of this.pending) {
      const a = { at: S.step, who: p.who, name: p.name, args: p.args };
      queueAct(a.at, a.who, a.name, ...a.args);
      t.a.push(a);
      this.logLine(a);
    }
    this.pending = [];
    for (let i = 0; i < n; i++) {
      const before = this.w.before();
      step(DT);
      this.w.check(before);
      if (S.step % this.o.hashEvery === 0) t.h = { at: S.step, h: stateHash() };
      if (S.step % STEPS_PER_S === 0) this.everySecond();
      if (this.skip && nightStop(this.skip.mark)) { this.stopSkip({ code: S.warn ? 'warn' : S.stats.incidents !== this.skip.mark && hour() >= SKIP_FROM ? 'event' : 'morning' }); break; }
    }
    S.fx.length = 0; // (texterna i bilden: bara grafiken räknar ner dem, och servern ritar inget)
    t.s = S.step;
    this.logLine({ s: S.step });
    this.kronikaTick();
    if (S.step - this.lastSnapAt >= this.o.snapEveryS * STEPS_PER_S) this.snapshot();
    return t;
  }

  // ---------- Vakten ----------
  everySecond() {
    const out = [];
    for (const x of this.hits) if (this.lastDay[x.key] !== S.day) { this.lastDay[x.key] = S.day; out.push(x); }
    this.hits = [];
    out.push(...this.stuck.tick());
    for (const x of out) this.alarm(x);
  }
  /** en rad i larmloggen, ögonblicksbilden sparas, och driftchefen kallas in @param {{ key: string, text: string, follow: string|null }} x */
  alarm(x) {
    const file = `larm-${S.step}.json.gz`, dir = join(this.dir, 'larm');
    const old = readdirSync(dir).sort((a, b) => parseInt(a.slice(5)) - parseInt(b.slice(5)));
    while (old.length >= ALARM_SNAPS) rmSync(join(dir, /** @type {string} */ (old.shift())));
    let saved = true;
    try { writeFileSync(join(dir, file), gzipSync(JSON.stringify(saveState()))); } catch (err) { saved = false; this.o.log(`Larmets ögonblicksbild gick inte att spara: ${/** @type {any} */ (err)?.message || err}`); }
    // (hus: numret som i krönikan, så att ett nytt hus inte visar det gamlas larm)
    const line = { när: new Date().toISOString(), hus: this.houseNo, dag: S.day, klockan: clockStr(), steg: S.step, regel: x.key, text: x.text, följ: x.follow, bild: saved ? file : null };
    const log = join(this.dir, 'larm.jsonl');
    if (existsSync(log) && statSync(log).size > ALARM_LOG_MAX) renameSync(log, `${log}.1`);
    // (en halv rad sist – servern dog mitt i skrivningen – får inte dra med sig den nya)
    const torn = existsSync(log) && !/(^|\n)$/.test(readFileSync(log, 'utf8'));
    appendFileSync(log, `${torn ? '\n' : ''}${JSON.stringify(line)}\n`);
    this.o.log(`⚠️ larm: dag ${S.day} kl ${clockStr()} – ${x.text}`);
    this.alarmN++;
    if (S.chief && !S.chief.on) this.addAct('Servern', 'chief', [true]);
  }
  /** husets nummer i krönikan (1 = det första) */
  get houseNo() { return (this.kronika.total.houses || 0) + 1; }
  /** det här husets senaste rader i larmloggen (äldre rader utan nummer hör till det första huset, en rad som inte
   * går att läsa hoppas över) @param {number} n */
  alarms(n = 20) {
    const log = join(this.dir, 'larm.jsonl');
    if (!existsSync(log)) return [];
    const out = /** @type {any[]} */ ([]);
    for (const l of readFileSync(log, 'utf8').split('\n')) {
      let a = null;
      try { a = JSON.parse(l); } catch { continue; }
      if (a && (a.hus ?? 1) === this.houseNo) out.push(a);
    }
    return out.slice(-n);
  }
}

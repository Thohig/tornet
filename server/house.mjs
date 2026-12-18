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
//   en logg med åtgärderna och stegnumret varje sekund. Vid start läses bilden in och loggen spelas upp.
// - **Vakten** (tests/watch.js) kontrollerar reglerna efter varje steg och det som kan fastna en gång i sekunden.
//   Bryts en regel (högst ett larm per regel och dygn) skrivs en rad i larmloggen och ögonblicksbilden sparas, och är driftchefen på rast kallas hen in
//   (en vanlig åtgärd i kön, så att alla klienter gör samma sak).
import { existsSync, mkdirSync, readFileSync, writeFileSync, renameSync, appendFileSync, readdirSync, rmSync, statSync, openSync, closeSync } from 'node:fs';
import { join } from 'node:path';
import { gzipSync, gunzipSync } from 'node:zlib';
import { S, hooks, hour, clockStr } from '../src/state.js';
import { DT, step, newSim } from '../src/sim.js';
import { queueAct } from '../src/actions.js';
import { saveState, loadState, stateHash } from '../src/sync.js';
import { fastForward } from '../src/repro.js';
import { SKIP_FROM, SKIP_SPEED, nightMark, nightStop } from '../src/night.js';
import { STUCK, makeWatcher, stuckWatch } from '../tests/watch.js';

const STEPS_PER_S = 1 / DT;
const ALARM_SNAPS = 20, ALARM_LOG_MAX = 1 << 20;

/**
 * @typedef {{ at: number, who: string, name: string, args: any[] }} TurnAct
 * @typedef {{ n: number, s: number, a: TurnAct[], h?: { at: number, h: string } }} Turn
 */

export class House {
  /**
   * @param {{ dir: string, hashEvery?: number, snapEveryS?: number, seed?: number, tempo?: string, startH?: number,
   *   log?: (s: string) => void, stuck?: Partial<typeof STUCK>, replayHash?: (step: number, hash: string) => void }} o
   */
  constructor(o) {
    this.o = { hashEvery: 300, snapEveryS: 300, log: s => console.log(s), ...o };
    this.dir = o.dir;
    mkdirSync(join(this.dir, 'larm'), { recursive: true });
    mkdirSync(join(this.dir, 'rapporter'), { recursive: true });
    /** @type {{ who: string, name: string, args: any[] }[]} åtgärder som väntar på nästa tur */
    this.pending = [];
    this.turnNo = 0;
    /** null = realtid; annars spolas natten: { mark } (nightMark när det började) */
    this.skip = /** @type {{ mark: number }|null} */ (null);
    this.onSkipEnd = /** @type {(why: string) => void} */ (() => {});
    this.stepsOwed = 0;
    this.lastSnapAt = 0;
    this.logFd = -1;
    /** @type {{ step: number, data: Buffer }|null} ögonblicksbilden till nya spelare (gzippad JSON) */
    this.joinSnap = null;
    hooks.incident = () => {}; hooks.dayEnd = () => {}; hooks.pev = () => {}; hooks.acted = () => {};
    this.restored = this.restore();
    if (!this.restored) {
      newSim(o.seed ?? Math.floor(Math.random() * 1e6), { roll: 'mjuk', strategy: 'smart', incLevel: 'normal', chief: true, ...(o.tempo ? { tempo: o.tempo } : {}) });
      if (o.startH) fastForward({ h: o.startH });
      this.snapshot();
    }
    this.newWatch();
  }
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
  /** spara ögonblicksbilden och börja en ny logg efter den */
  snapshot() {
    const data = gzipSync(JSON.stringify(saveState()));
    writeFileSync(`${this.snapFile}.ny`, data);
    renameSync(`${this.snapFile}.ny`, this.snapFile);
    if (this.logFd >= 0) closeSync(this.logFd);
    this.logFd = openSync(this.logFile, 'w');
    this.lastSnapAt = S.step;
    this.joinSnap = { step: S.step, data };
  }
  /** en rad i loggen efter ögonblicksbilden @param {object} o */
  logLine(o) { if (this.logFd >= 0) appendFileSync(this.logFd, `${JSON.stringify(o)}\n`); }
  /** läs in den senaste bilden och spela upp loggen; false = inget sparat hus */
  restore() {
    if (!existsSync(this.snapFile)) return false;
    loadState(JSON.parse(gunzipSync(readFileSync(this.snapFile)).toString('utf8')));
    let until = S.step;
    /** @type {TurnAct[]} */
    const log = [];
    if (existsSync(this.logFile)) {
      for (const line of readFileSync(this.logFile, 'utf8').split('\n')) {
        if (!line) continue;
        let x;
        try { x = JSON.parse(line); } catch { break; } // (en halv rad sist: servern dog mitt i skrivningen)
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
    this.snapshot();
    return true;
  }
  /** spara och stäng (SIGTERM: en ny version av koden startar och läser in) */
  close() { this.snapshot(); if (this.logFd >= 0) closeSync(this.logFd); this.logFd = -1; }
  /** ögonblicksbilden till en ny spelare: den senaste om den är från det här steget, annars en ny */
  snapForJoin() {
    if (!this.joinSnap || this.joinSnap.step !== S.step) this.joinSnap = { step: S.step, data: gzipSync(JSON.stringify(saveState())) };
    return this.joinSnap;
  }

  // ---------- Turerna ----------
  /** @param {string} who @param {string} name @param {any[]} args */
  addAct(who, name, args) { this.pending.push({ who, name, args }); }
  /** starta spolningen av natten */
  startSkip() { this.skip = { mark: nightMark() }; }
  /** @param {string} why */
  stopSkip(why) { if (!this.skip) return; this.skip = null; this.onSkipEnd(why); }
  /**
   * En tur: stegen som tiden räcker till (realSec sedan förra turen). Returnerar turen.
   * @param {number} realSec @returns {Turn}
   */
  turn(realSec) {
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
      if (this.skip && nightStop(this.skip.mark)) { this.stopSkip(S.warn ? 'en förvarning' : S.stats.incidents !== this.skip.mark && hour() >= SKIP_FROM ? 'något hände' : 'morgon'); break; }
    }
    t.s = S.step;
    this.logLine({ s: S.step });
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
    writeFileSync(join(dir, file), gzipSync(JSON.stringify(saveState())));
    const line = { när: new Date().toISOString(), dag: S.day, klockan: clockStr(), steg: S.step, regel: x.key, text: x.text, följ: x.follow, bild: file };
    const log = join(this.dir, 'larm.jsonl');
    if (existsSync(log) && statSync(log).size > ALARM_LOG_MAX) renameSync(log, `${log}.1`);
    appendFileSync(log, `${JSON.stringify(line)}\n`);
    this.o.log(`⚠️ larm: dag ${S.day} kl ${clockStr()} – ${x.text}`);
    if (S.chief && !S.chief.on) this.addAct('Servern', 'chief', [true]);
  }
  /** de senaste raderna i larmloggen @param {number} n */
  alarms(n = 20) {
    const log = join(this.dir, 'larm.jsonl');
    if (!existsSync(log)) return [];
    return readFileSync(log, 'utf8').trim().split('\n').slice(-n).map(l => JSON.parse(l));
  }
}

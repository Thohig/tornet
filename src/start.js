// Starten: spelet har ingen startmeny – det finns ett enda Tornet och det går hela tiden. Första gången visas
// uppstarten i DOS-svart och välkomstrutan, och Berit erbjuder en rundvisning (intro.js) när hon kommer till disken.
// Spelarens val i panelen (styrlogik, slumpen, driftchefen, felknappar, underhåll, regissören) minns till nästa gång.
// Regissören är på från start om spelaren inte har stängt av den.
// Bara gränssnitt: dygnet startas med newSim, och allt spelaren gör sedan går via act().
//
// Översikt:
// `start.js` – starten: ingen startmeny – huset startar direkt med `newSim` och mjukt dygnsskifte; uppstarten i
// DOS-svart och välkomstrutan första gången, sedan erbjuder Berit en rundvisning; spelarens val i panelen –
// styrlogik, slumpen, driftchefen, felknappar, underhåll – minns i `localStorage` (`rememberPrefs`); `?seed=` ger
// ett bestämt frö
import { BUILDING, FL, LABELS, STRAT_NAMES } from './config.js';
import { S, log } from './state.js';
import { newSim } from './sim.js';
import { SETTING_VALUES, fastForward, isMoment } from './repro.js';
import { INC_LEVELS } from './incidents.js';
import { fl } from './util.js';
import { showIntro, showOverlay, hideOverlay } from './hud.js';
import { offerVisning } from './intro.js';
import { getLang, setLang, tr } from './lang.js';
import { extraActions, followCarOnly, followFloor, followPerson } from './input.js';
import { repaintAll } from './panels.js';
import { startAuto } from './director.js';
import { VIEW, screenMode } from './view.js';
import { sv } from './sv.js';
import { LOC } from './local.js';
import { awayHtml, isOnline, onAwayDone, startOnline } from './online.js';

const KEY = { boot: 'tornet.boot', seen: 'tornet.intro', offer: 'tornet.visning', prefs: 'tornet.val', lang: 'tornet.lang' };
const store = {
  get(k) { try { return JSON.parse(localStorage.getItem(k) || 'null'); } catch { return null; } },
  set(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); } catch { /* privat fönster m.m. */ } },
};

/** valen från förra gången (de som fortfarande finns) */
function prefs() {
  const o = store.get(KEY.prefs) || {};
  return {
    strategy: Object.hasOwn(STRAT_NAMES, o.strategy ?? '') ? o.strategy : 'smart',
    incLevel: INC_LEVELS.includes(o.incLevel) ? o.incLevel : 'normal',
    chief: o.chief ?? true,
    mistakes: SETTING_VALUES.mistakes.includes(o.mistakes) ? o.mistakes : undefined,
    maint: SETTING_VALUES.maint.includes(o.maint) ? o.maint : undefined,
    dir: o.dir ?? true,
  };
}
let saved = '';
// spelarens senaste egna styrlogik: driftchefen byter själv till Rusning en stund (S.chief.stratBy === 'chief') och det
// ska inte sparas som spelarens val – chefen byter bara från Smart, så Smart är spelarens val så länge chefens Rusning gäller
let ownStrat = 'smart';
// ett återskapat ögonblick (?seed=…&t=…): inställningarna kommer från adressen och ska inte sparas som spelarens val
let moment = /** @type {import('./repro.js').Repro|null} */ (null);
// en länk med inställningar men utan ögonblick (?seed=…&strategy=…): de sparas inte heller
let fromLink = false;
/** Spara spelarens val när de ändras (anropas med panelen, main.js). */
export function rememberPrefs() {
  if (moment || fromLink) return;
  if (!LOC.started || !S.chief) return;
  // (det gemensamma huset: styrlogiken, slumpen och driftchefen hör till huset – bara regissören är fönstrets)
  if (LOC.online) {
    const now = JSON.stringify({ ...(store.get(KEY.prefs) || {}), dir: VIEW.autoWant });
    if (now !== saved) { saved = now; store.set(KEY.prefs, JSON.parse(now)); }
    return;
  }
  if (!(S.chief.stratBy === 'chief' && S.strategy === 'peak')) ownStrat = S.strategy;
  const now = JSON.stringify({ strategy: ownStrat, incLevel: S.incLevel, chief: S.chief.on, mistakes: S.mistakes, maint: S.maint, dir: VIEW.autoWant });
  if (now === saved) return;
  saved = now;
  store.set(KEY.prefs, JSON.parse(now));
}

/**
 * Huset startar. Ett frö i adressen (?seed=, repro.js) ger ett bestämt dygn, för felsökning och för att dela ett dygn,
 * annars ett slumpat. Dygnet rullar vidare kl 06 (mjukt dygnsskifte) om inte adressen säger roll=ny.
 * Med t= (simuleringstid) eller h= (klockslag) är det ett återskapat ögonblick: inställningarna i adressen går före
 * spelarens val, dygnet spolas fram med fasta steg (som i testerna), spelet står pausat och kameran följer follow=
 * (en hiss, en våning, eller en person – namn eller id).
 * @param {import('./repro.js').Repro|null} repro
 */
export function startGame(repro) {
  // språket: ?lang= i adressen går före spelarens sparade val; utan något av dem svenska i en webbläsare som är
  // inställd på svenska (navigator.language), annars engelska
  const q = new URLSearchParams(location.search).get('lang'), saved = store.get(KEY.lang);
  const own = /^sv([-_]|$)/i.test(navigator.language || '') ? 'sv' : 'en';
  useLang(q === 'sv' || q === 'en' ? q : saved === 'sv' || saved === 'en' ? saved : own);
  // det gemensamma huset: huset kommer från servern (online.js); tills det är inläst står ett tomt hus bakom rutan
  if (isOnline(repro)) {
    newSim(1, { roll: 'mjuk' });
    const first = !store.get(KEY.seen);
    boot(() => {
      const enter = () => startOnline(goOnline);
      if (first) { store.set(KEY.seen, 1); showIntro('start', enter); } else enter();
    });
    return;
  }
  const o = prefs(), r = repro ? { ...repro.opts } : {};
  if (r.strategy && !Object.hasOwn(STRAT_NAMES, r.strategy)) delete r.strategy;
  fromLink = ['strategy', 'incLevel', 'chief', 'chiefStrat', 'mistakes', 'maint'].some(k => k in r);
  newSim(repro ? repro.seed : Math.floor(Math.random() * 1e6), { roll: 'mjuk', strategy: o.strategy, incLevel: o.incLevel, chief: o.chief,
    ...(o.mistakes ? { mistakes: o.mistakes } : {}), ...(o.maint ? { maint: o.maint } : {}), ...r });
  if (repro && isMoment(repro)) {
    moment = repro;
    const t0 = performance.now(), n = fastForward(repro);
    S.fx.length = 0; // (ljudeffekterna från de spolade timmarna – bara grafiken räknar ner dem, annars flyger de upp på en gång)
    console.info(`Tornet: frö ${repro.seed}, spolade ${n} steg på ${Math.round(performance.now() - t0)} ms → S.t = ${S.t.toFixed(4)}`);
  }
  if (moment) { go(); return; } // (ett återskapat ögonblick: ingen uppstart eller välkomstruta)
  const first = !store.get(KEY.seen);
  boot(() => {
    if (first) { store.set(KEY.seen, 1); showIntro('start', go); } else go();
  });
}
function go() {
  LOC.started = true;
  if (moment) { LOC.paused = true; VIEW.autoWant = false; followMoment(moment.follow); return; } // (ingen logg, ingen regissör: ögonblicket som det var)
  if (prefs().dir) startAuto();
  log('Dag 1 börjar – dörrarna öppnas!', 'sys');
  // första gången: Berit erbjuder en rundvisning (i panelen – hon börjar när hon har kommit till disken; inte på
  // telefonen, som inte har någon panel)
  if (!screenMode().mob && !store.get(KEY.offer)) { store.set(KEY.offer, 1); offerVisning(); }
}

/** huset från servern är inläst första gången: det som hänt sedan sist, regissören och Berits rundvisning */
function goOnline() {
  LOC.started = true;
  if (prefs().dir) startAuto();
  const away = awayHtml();
  if (away) { showOverlay(away); onAwayDone(hideOverlay); }
  if (!screenMode().mob && !store.get(KEY.offer)) { store.set(KEY.offer, 1); offerVisning(); }
}

/** kameran på det som adressen pekar ut: en hiss (namn), en person (namn eller id) eller en våning (etikett) @param {string|null} what */
function followMoment(what) {
  if (!what) return;
  const e = S.elevators.find(c => c.name === what);
  if (e) { followCarOnly(e.id); return; }
  if (LABELS.includes(what)) { followFloor(LABELS.indexOf(what)); return; } // (våningen går före ett id med samma siffror)
  const p = S.people.find(x => x.name === what) || S.people.find(x => String(x.id) === what);
  if (p) { followPerson(p); return; }
  console.warn(`Tornet: follow=${what} finns inte i huset just nu`);
}

// ---------- Språket ----------
/** byt språk i gränssnittet (bara det som visas – simuleringen påverkas inte) @param {'en'|'sv'} l */
function useLang(l) {
  setLang(l);
  document.documentElement.lang = l;
  document.title = l === 'sv' ? 'Tornet – Hiss-O-Matic 3000' : 'The Tower – Hiss-O-Matic 3000';
}
extraActions.lang = l => {
  if (l !== 'en' && l !== 'sv' || l === getLang()) return;
  useLang(l);
  store.set(KEY.lang, l);
  repaintAll();
};

// ---------- Uppstarten (en gång) ----------
function bootLines() {
  const cars = BUILDING.elevators.map(e => e.name);
  return ['HISS-O-MATIC 3000 BIOS v3.11  (C) Tornet Fastighets AB 1995', '',
    `Minnestest ......... 640K OK`, sv`Våningar ........... ${FL.length} (${fl(0)}–${fl(FL.length - 1)})`,
    ...cars.map(n => sv`Kontrollerar hiss ${n.padEnd(3)} ..... OK`),
    'Laddar KONTOR95.PAL ........ OK', 'Driftchefen ............ på plats', '', 'Startar Hiss-O-Matic 3000_'].map(l => tr(l));
}
function boot(done) {
  if (store.get(KEY.boot)) { done(); return; }
  store.set(KEY.boot, 1);
  const lines = bootLines();
  showOverlay(`<div class="mn-boot" id="mn-boot"><pre id="mn-bootx"></pre><div class="mn-skip">tryck på valfri tangent</div></div>`);
  const pre = /** @type {HTMLElement} */ (document.getElementById('mn-bootx'));
  let i = 0, over = false;
  // (spelets tangenter ska inte märka något medan uppstarten rullar: mellanslag pausar, H, S …)
  const finish = ev => {
    if (ev) { ev.preventDefault(); ev.stopImmediatePropagation(); }
    if (over) return; over = true;
    removeEventListener('keydown', finish, true); removeEventListener('pointerdown', finish, true);
    hideOverlay();
    done();
  };
  addEventListener('keydown', finish, true); addEventListener('pointerdown', finish, true);
  const next = () => {
    if (over) return;
    if (i >= lines.length) { setTimeout(() => finish(null), 700); return; }
    pre.textContent += `${lines[i++]}\n`;
    setTimeout(next, i < 3 ? 260 : 110);
  };
  next();
}

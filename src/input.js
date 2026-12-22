// Klick, tangentbord och alla knappar i kontrollpanelen (data-act).
// Vänsterklick i bilden följer det man klickar på: en person, en hiss, en korridor (nästa person därinne)
// eller en våning. Det finns ingen högerklicksmeny – det som går att göra med det man följer står i panelen.
//
// Översikt:
// `input.js` – klick, tangenter och alla knappar: `doAction` för `data-act`, nya gränssnittsåtgärder läggs i
// `extraActions`; vänsterklick i bilden följer person, hiss, korridor (nästa person därinne) eller våning – det
// finns ingen högerklicksmeny
import { onlineAct, onlineRename, onlineSkip, onlineVote } from './online.js';
import { SKIP_SPEED, nightMark, nightOpen, nightStop } from './night.js';
import { ACTIONS, queueAct, runActs } from './actions.js';
import { clamp } from './util.js';
import { BX0, CAR_H, CAR_W, DOOR_X, FLOOR_H, GROUND_Y, H, INNER_X1, LOBBY, ROOF_Y, TOP, TOWER_X1, floorY, shaftX } from './config.js';
import { S, hooks } from './state.js';
import { VIEW, camTarget, cv, detachCam, followCar, keepX, lookAt, scrollBy, scrollToFloor } from './view.js';
import { cleanerAt } from './hoist.js';
import { personHead, peopleBehindDoor } from './render.js';
import { foldInc, select } from './hud.js';
import { toggleSound, unlockSound } from './sound.js';
import { toggleMusic } from './music.js';
import { toggleAuto } from './director.js';
import { controlHit } from './pixhall.js';
import { LOC } from './local.js';
/** @typedef {import('./people.js').Person} Person */

// ---------- Uppspelning och inställningar ----------
export const SPEEDS = [0.25, 0.5, 1, 2];
export function setSpeed(v) { if (LOC.online) return; skip = null; LOC.speed = v; }
// ⏩ Spola fram natten (night.js): bara uppspelningen går fortare – simuleringen tar samma steg (advance i sim.js).
// Spolningen stannar av sig själv när natten är slut eller något händer (nightStop), eller när spelaren väljer en fart.
export { SKIP_SPEED, SKIP_FROM, SKIP_TO } from './night.js';
/** @type {{ prev: number, mark: number }|null} */
let skip = null;
export const skipping = () => !!skip;
export const canSkip = () => LOC.started && !S.summaryShown && nightOpen();
export function toggleSkip() {
  if (LOC.online) { onlineSkip(); return; } // (det gemensamma huset: föreslå, rösta eller sluta – online.js)
  if (skip) { const p = skip.prev; setSpeed(p); return; }
  if (!canSkip()) return;
  skip = { prev: LOC.speed, mark: nightMark() };
  LOC.speed = SKIP_SPEED; LOC.paused = false;
}
/** varje gång panelen uppdateras (main.js): spolningen stannar på morgonen eller när något händer */
export function skipTick() {
  if (!skip) return;
  if (nightStop(skip.mark) || S.summaryShown) setSpeed(skip.prev);
}
export function togglePause() { if (!S.summaryShown && !LOC.online) LOC.paused = !LOC.paused; }
const STRATS = ['smart', 'peak', 'eco', 'nearest', 'random', 'buttons'];
export function cycleStrategy() { act('strategy', STRATS[(STRATS.indexOf(S.strategy) + 1) % STRATS.length]); }
export function toggleTags() { LOC.tags = !LOC.tags; }

// ---------- Följa ----------
/** låt kameran följa en person (och följ hen i panelen) @param {Person} p */
export function followPerson(p) {
  if (LOC.sel !== p) select(p); else { VIEW.camSel = true; LOC.followHold = 0; }
  VIEW.follow = null; VIEW.camFloor = null; VIEW.auto = false;
  lookAt((personHead(p) || { y: GROUND_Y }).y, 0);
}
/** följ en hiss eller en våning (den som följdes släpps) */
export function followCarOnly(id) { select(null); followCar(id); }
export function followFloor(f) { select(null); scrollToFloor(f); }
/** visa fönsterputsarens gondol där den hänger på fasaden (förvarningens knapp): fri kamera dit, som regissörens klipp */
export function showCleaner() {
  const G = cleanerAt();
  if (!G) return;
  select(null); detachCam(); VIEW.freeAt = LOC.anim;
  lookAt(G.y - 30, 0);
  keepX(TOWER_X1[TOP] + 30);
}
/** sluta följa: kameran står kvar men minns vad den följde (F kopplar på igen); regissören tar över direkt om den är vald */
export function unfollow() { if (camTarget()) { detachCam(); VIEW.freeAt = -1e9; } select(null); }
/** koppla på kameran igen på det den senast följde (hiss, person eller våning) */
export function reattachCam() {
  const t = VIEW.lastCam;
  if (!t) return;
  if (t.kind === 'car') followCarOnly(t.id);
  else if (t.kind === 'floor') followFloor(t.id);
  else {
    const p = S.people.find(q => q.id === t.id && !q.dead);
    if (!p) { VIEW.lastCam = null; return; }
    followPerson(p);
  }
}
/** F: koppla loss kameran om den följer något, annars koppla på den igen */
export function toggleCam() { if (camTarget()) { detachCam(); VIEW.freeAt = LOC.anim; } else reattachCam(); }
/** följ nästa person som är inne på våningen f (klick på korridoren) */
export function followInside(f) {
  const inside = peopleBehindDoor(f);
  if (inside.length) followPerson(inside[(inside.indexOf(LOC.sel) + 1) % inside.length]);
}
// ---------- Spelarens åtgärder ----------
// Allt spelaren gör går genom kön (queueAct i actions.js) och gäller i ett bestämt steg – i enspelarläget nästa
// steg som tas, eller direkt när spelet står pausat. I multiplayer skickas åtgärden till servern i stället.
/** @param {string} name @param {...any} args */
export function act(name, ...args) {
  if (LOC.online) { onlineAct(name, ...args); return; }
  queueAct(S.step, '', name, ...args);
  if (LOC.paused || !LOC.started) runActs();
}
// svaret på en åtgärd ur kön: den som lade till en besökare följer hen
hooks.acted = (a, result) => {
  if (a.who === LOC.me && a.name === 'visitor' && result) followPerson(result);
};
function bus() {
  if (!LOC.started || S.fire) return;
  act('bus');
}
function visitor(f, x = BX0 + 60) {
  if (!LOC.started || S.fire) return;
  act('visitor', f, x);
}

// ---------- Knapparna (data-act) ----------
/** åtgärder som andra gränssnittsmoduler lägger till (panels.js, hud.js): namn → (b, c) => void */
export const extraActions = /** @type {Record<string, (b: string, c: string) => void>} */ ({});
/** panelen ritas om direkt efter en åtgärd (sätts av panels.js) */
export const uiHooks = { repaint: () => {}, /** visa verktygstipset för knappen vid (x, y) (panels.js) */ tip: (/** @type {number} */ _x, /** @type {number} */ _y) => {} };
export function doAction(cmd) {
  const [a, b, c] = cmd.split(':');
  if (extraActions[a]) extraActions[a](b, c);
  else if (a === 'pause') togglePause();
  else if (a === 'vote') onlineVote(b === 'yes');
  else if (a === 'rename') onlineRename();
  else if (a === 'spd') setSpeed(+b);
  else if (a === 'strat') act('strategy', b);
  else if (a === 'inclevel') act('incLevel', b);
  else if (a === 'chiefon') act('chief', b === 'on');
  else if (a === 'setting') act('setting', b, c);
  else if (a === 'tags') toggleTags();
  else if (a === 'sound') toggleSound();
  else if (a === 'music') toggleMusic();
  else if (a === 'bus') bus();
  else if (a === 'visit') visitor(+b);
  else if (a === 'trig') { if (LOC.started) act('trigger', b, c !== undefined && c !== '' ? +c : null); }
  else if (a === 'chief') act('chiefBack', b);
  else if (a === 'fire') act('fireMode', b);
  else if (a === 'storm') act('stormMode', b);
  else if (a === 'fan') act('fan', +b);
  else if (a === 'level') act('service', +b);
  else if (a === 'moveRoute') act('moveRoute', b);
  else if (a === 'moveBlankets') act('moveBlankets', b === '1');
  else if (a === 'moveWind') act('moveWind', b);
  else if (a === 'pano') act('panoRescue', b);
  else if (a === 'dismiss') LOC.dismissed.add(b); // (bara gränssnittet – simuleringen läser det aldrig)
  else if (a === 'incfold') foldInc(b);
  else if (a === 'show') followFloor(+b);
  else if (a === 'cleaner') showCleaner();
  else if (a === 'inside') followInside(+b);
  else if (a === 'follow') { if (VIEW.follow === +b) unfollow(); else followCarOnly(+b); }
  else if (a === 'person') {
    const p = S.people.find(q => q.id === +b && !q.dead);
    if (p && VIEW.camSel && LOC.sel === p) { detachCam(); VIEW.freeAt = -1e9; } else if (p) followPerson(p);
  }
  else if (a === 'unfollow') unfollow();
  else if (a === 'auto') toggleAuto();
  else if (a === 'cam') { if (b === 'off') { detachCam(); VIEW.freeAt = LOC.anim; } else reattachCam(); }
  else if (a === 'pow') {
    if (b === 'gen') act('generator');
    if (b === 'auto') act('autoRescue', !S.outage?.auto);
    if (b === 'rescue') act('rescue', +c);
  } else if (a === 'car') act('carOff', +c, !S.elevators[+c].off);
  // allt annat: knappen heter som spelaråtgärden och har ett argument i text (incidentkortens val: gondola:crank,
  // dog:lock, leak:stop, heist:cut …) – en ny incident med val behöver ingen egen rad här
  else if (Object.hasOwn(ACTIONS, a)) act(a, b);
  uiHooks.repaint();
}
// pointerdown i stället för click: panelen ritas om flera gånger i sekunden (nedräkningar, hissens läge)
// Med fingret: knappen trycks först när fingret släpps, och ett långt tryck visar förklaringen i stället
// (det finns ingen hovring på en pekskärm). Flyttas fingret (panelen scrollas) blir det inget tryck.
const LONG_MS = 450, SLOP_PX = 10;
/** @type {{ act: string, x: number, y: number, timer: number }|null} */
let press = null;
document.addEventListener('pointerdown', ev => {
  if (ev.button !== 0) return;
  const t = /** @type {HTMLElement} */ (ev.target);
  const a = /** @type {HTMLButtonElement} */ (t.closest('[data-act]'));
  if (a && ev.pointerType === 'touch' && a.dataset.hint) {
    clearTimeout(press?.timer);
    press = { act: a.disabled ? '' : a.dataset.act, x: ev.clientX, y: ev.clientY, timer: setTimeout(() => { const p = press; press = null; if (p) uiHooks.tip(p.x, p.y); }, LONG_MS) };
    return;
  }
  if (a && !a.disabled) { ev.preventDefault(); doAction(a.dataset.act); return; }
  const pe = /** @type {HTMLElement} */ (t.closest('[data-pid]'));
  if (pe) {
    const p = S.people.find(q => q.id === +pe.dataset.pid && !q.dead);
    if (p) { ev.preventDefault(); followPerson(p); uiHooks.repaint(); }
  }
});
document.addEventListener('pointerup', () => {
  if (!press) return;
  clearTimeout(press.timer);
  const a = press.act;
  press = null;
  if (a) doAction(a);
});
document.addEventListener('pointermove', ev => {
  if (press && Math.hypot(ev.clientX - press.x, ev.clientY - press.y) > SLOP_PX) { clearTimeout(press.timer); press = null; }
});
document.addEventListener('pointercancel', () => { if (press) { clearTimeout(press.timer); press = null; } });
// ljudet släpps fram först efter ett klick eller en tangent. Safari på iPhone räknar bara med fingret när
// det lyfts (pointerup/touchend), inte pointerdown – därför lyssnar vi på dem, vid varje tryck: knappen som
// slår på ljudet reagerar på pointerdown, och då väcks ljudet när fingret släpper.
for (const t of ['pointerup', 'touchend', 'keydown']) addEventListener(t, unlockSound, { passive: true });

// ---------- Tangentbordet ----------
/** tangenterna som slår om något (inte om och om igen när tangenten hålls nere) @param {string} code */
function toggleKey(code) {
  if (code === 'Space') togglePause();
  if (code === 'KeyT') toggleTags();
  if (code === 'KeyN') toggleSkip();
  if (code === 'KeyM') toggleSound();
  if (code === 'KeyF') toggleCam();
  if (code === 'KeyA') toggleAuto();
  if (code === 'KeyS') cycleStrategy(); // (bytet loggas av driftchefen, playerChose)
}
window.addEventListener('keydown', ev => {
  if (ev.target instanceof Element && ev.target.closest('select,input')) return;
  if (ev.ctrlKey || ev.metaKey || ev.altKey) return; // (webbläsarens egna kortkommandon: spara, zooma, sök …)
  if (ev.code === 'Space') ev.preventDefault();
  if (!ev.repeat) toggleKey(ev.code);
  if (['ArrowUp', 'ArrowDown', 'PageUp', 'PageDown', 'Home', 'End'].includes(ev.code)) {
    ev.preventDefault();
    const step = { ArrowUp: -FLOOR_H, ArrowDown: FLOOR_H, PageUp: -VIEW.viewH * 0.8, PageDown: VIEW.viewH * 0.8, Home: -H, End: H }[ev.code];
    scrollBy(step);
  }
  if (ev.code === 'Escape') unfollow();
  const m = { Digit1: 1, Digit2: 2 }[ev.code];
  if (m) setSpeed(m);
  // − och + stegar mellan farterna (¼× ½× 1× 2×): tecknet räknas, för tangenterna sitter olika på olika tangentbord
  // (= är + utan skift på ett engelskt). Spolas natten fram stegar man från farten innan.
  const d = { '-': -1, '−': -1, '+': 1, '=': 1 }[ev.key];
  if (d) setSpeed(SPEEDS[clamp(SPEEDS.indexOf(skip ? skip.prev : LOC.speed) + d, 0, SPEEDS.length - 1)]);
  uiHooks.repaint();
});

// ---------- Bilden ----------
export function toWorld(ev) {
  const r = cv.getBoundingClientRect();
  return { x: (ev.clientX - r.left) / VIEW.scale + VIEW.x0, y: (ev.clientY - r.top) / VIEW.scale + VIEW.camY };
}
/** vilken våningskorridor (dörr) ligger under muspekaren? */
export function hitDoor(x, y) {
  if (Math.abs(x - DOOR_X) > 26 || y < ROOF_Y || y > floorY(0)) return null;
  const f = Math.floor(LOBBY + (GROUND_Y - y) / FLOOR_H);
  const bot = floorY(f) - 4;
  return f >= 0 && f <= TOP && y > bot - 62 ? f : null;
}
export function hitPerson(x, y) {
  let best = null, bd = 1e9;
  for (const p of S.people) {
    if (p.state === 'ride') continue;
    const h = personHead(p);
    if (!h || h.hidden) continue;
    if (Math.abs(x - h.x) < 15 && y > h.y - 14 && y < h.y + 70) {
      const d = Math.abs(x - h.x) + Math.abs(y - (h.y + 30)) * 0.3;
      if (d < bd) { bd = d; best = p; }
    }
  }
  return best;
}
export function hitCar(x, y) {
  for (const e of S.elevators) {
    // (dubbeldäckarnas övre korg hänger en våning högre upp)
    const cx = shaftX(e.id) + 4, yb = floorY(e.pos) - 4, yt = yb - CAR_H - (e.deck2 ? FLOOR_H : 0);
    if (x >= cx && x <= cx + CAR_W && y >= yt && y <= yb) return e;
  }
  return null;
}
/** våningen under en punkt i hallen (null utanför huset) */
export function hitFloor(x, y) {
  if (x < BX0 || x > INNER_X1 || y < ROOF_Y || y > floorY(0)) return null;
  return clamp(LOBBY + Math.floor((GROUND_Y - y) / FLOOR_H), 0, TOP);
}
cv.addEventListener('mousemove', ev => {
  const { x, y } = toWorld(ev);
  LOC.hover = hitPerson(x, y);
  const car = hitCar(x, y), door = LOC.hover ? null : hitDoor(x, y);
  LOC.hoverDoor = door;
  cv.style.cursor = LOC.hover || car || door !== null || hitFloor(x, y) !== null ? 'pointer' : 'crosshair';
});
cv.addEventListener('mouseleave', () => { LOC.hover = null; LOC.hoverDoor = null; });
cv.addEventListener('contextmenu', ev => ev.preventDefault()); // ingen högerklicksmeny
cv.addEventListener('click', ev => {
  if (!LOC.started) return;
  const { x, y } = toWorld(ev);
  const p = hitPerson(x, y);
  if (p) followPerson(p);
  else if (controlHit(x, y)) doAction('view:house'); // (driftcentralens fönster: vyn Huset)
  else {
    const e = hitCar(x, y), door = e ? null : hitDoor(x, y), f = hitFloor(x, y);
    if (e) { if (VIEW.follow === e.id) unfollow(); else followCarOnly(e.id); }
    else if (door !== null) followInside(door);
    else if (f !== null) followFloor(f);
  }
  uiHooks.repaint();
});

// Det gemensamma huset i gränssnittet (multiplayer, fas 6): sidan ansluter till servern (net.js), läser in huset och
// visar det. Allt spelaren gör går till servern (onlineAct), som lägger det i kön åt alla. Här finns det som bara
// gäller fönstret: rutan medan sidan ansluter, köar eller när servern är nere (och försöker igen), frågan om man är
// kvar, panelblocket ”Tornet tillsammans” (hur många som är inne – öppnar vyn Huset – och omröstningen om natten) och rutan med det
// som hänt sedan man var här sist. Simuleringen påverkas bara av det servern skickar.
//
// Översikt:
// `serverUrl()` – adressen: ?server= i adressen, annars sidans <meta name="tornet-server"> (fas 7 skriver in den),
// annars ws://<datorn>:8803/tornet när sidan körs lokalt, annars ingen (= stängt); `isOnline(repro)` = det
// gemensamma huset (inte ?seed=, ?lokal, provspelningen eller testerna); `startOnline(loaded)`, `onlineTick(dt)`,
// `onlineAct(namn, …)`, `onlineSkip()`, `ONL` (läget, spelarna, omröstningen), `togetherHtml()`, `insideHtml()` (ditt
// namn och vilka som är inne, i vyn Huset), `awayHtml()`
import { S, hour } from './state.js';
import { connectHouse } from './net.js';
import { codeVersion } from './version.js';
import { nightOpen } from './night.js';
import { LOC } from './local.js';
import { esc } from './util.js';
import { sv } from './sv.js';
import { getLang, sh, trDom } from './lang.js';

/** @typedef {ReturnType<typeof connectHouse>} Net */
export const ONL = {
  /** ansluter, kö, laddar, inne, stängd (servern svarar inte), uppdateras (ny version), borta (var borta för länge) */
  status: /** @type {'ansluter'|'kö'|'laddar'|'inne'|'stängd'|'uppdateras'|'borta'} */ ('ansluter'),
  pos: 0,
  players: /** @type {string[]} */ ([]),
  /** omröstningen om natten (serverns vote-meddelande) och spelarens egen röst */
  vote: /** @type {any} */ (null), myVote: /** @type {boolean|null} */ (null),
  /** när omröstningen är slut (performance.now(), räknat ur serverns left när meddelandet kom) */
  voteEnd: 0,
  /** frågan om man är kvar */
  idle: false,
  /** ett fel från servern att visa en stund: text och till när (LOC.anim) */
  err: /** @type {{ text: string, until: number }|null} */ (null),
  /** det som hänt sedan man var här sist (serverns away) */
  away: /** @type {any} */ (null),
  /** krönikan i vyn Huset (serverns chron: dygnet, huset, de senaste dygnen, vaktens larm) */
  chron: /** @type {any} */ (null),
  net: /** @type {Net|null} */ (null),
  /** försöket att ansluta igen: om hur många sekunder, och hur många gånger i rad */
  retryIn: 0, tries: 0,
  /** kontrollsummor i rad som inte stämde */
  desyncs: 0,
};
const KEY = { since: 'tornet.dygn', reload: 'tornet.omladdning', name: 'tornet.namn' };
const store = {
  get(k) { try { return JSON.parse(localStorage.getItem(k) || 'null'); } catch { return null; } },
  set(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); } catch { /* privat fönster m.m. */ } },
};

// ---------- Var huset finns ----------
export function serverUrl() {
  const q = new URLSearchParams(location.search).get('server');
  if (q) return q;
  const meta = document.querySelector('meta[name="tornet-server"]')?.getAttribute('content');
  if (meta) return meta;
  if (/^(localhost|127\.0\.0\.1|\[::1\])$/.test(location.hostname)) return `ws://${location.hostname}:8803/tornet`;
  return null;
}
/** det gemensamma huset? Inte för ett frö eller ögonblick i adressen (felsökning, provspelningen) eller ?lokal
 * @param {any} repro */
export const isOnline = repro => !repro && !new URLSearchParams(location.search).has('lokal');

// ---------- Ansluta ----------
let version = /** @type {Promise<string>|null} */ (null);
let loadedOnce = /** @type {(() => void)|null} */ (null);
/** Gå in i huset. loaded() anropas första gången huset är inläst. @param {() => void} loaded */
export function startOnline(loaded) {
  LOC.online = true;
  loadedOnce = loaded;
  connect();
}
/** Källtexten till en modul ur webbläsarens cache – samma kopia som sidan kör, så att versionen är den kod som går
 * och inte den som ligger på webbservern. @param {string} n */
async function source(n) {
  const r = await fetch(new URL(n, import.meta.url), { cache: 'force-cache' });
  if (!r.ok) throw new Error(`${n}: ${r.status}`);
  return r.text();
}
async function connect() {
  const url = serverUrl();
  ONL.status = 'ansluter'; ONL.net = null;
  paintBox();
  if (!url) { closed(); return; }
  let v;
  try { v = await (version ??= codeVersion(source)); } catch { version = null; closed(); return; } // (nätet föll bort: försök igen)
  const net = connectHouse(url, { version: v, since: store.get(KEY.since) || 0, name: LOC.me || store.get(KEY.name) || '', onEvent: (t, m) => onEvent(net, t, m) });
  ONL.net = net;
}
/** omladdningarna de senaste fem minuterna: högst två, sedan hjälper det inte (räknas per flik i sessionStorage –
 * flera flikar delar localStorage) */
function reloads() {
  let r = { n: 0, t: 0 };
  try { r = JSON.parse(sessionStorage.getItem(KEY.reload) || 'null') || r; } catch { /* (ingen sessionStorage) */ }
  return Date.now() - r.t > 300_000 ? { n: 0, t: Date.now() } : r;
}
const mayReload = () => reloads().n < 2;
/** Ladda om sidan med ny kod. Modulerna hämtas först på nytt, annars tar omladdningen dem ur cachen (GitHub Pages:
 * 10 minuter). @param {string} [v] serverns version: ladda bara om när webbservern har den */
async function reloadPage(v) {
  const mods = new Set(performance.getEntriesByType('resource').map(e => e.name).filter(u => u.startsWith(location.origin) && /\.js(\?|$)/.test(u)));
  const fresh = Promise.allSettled([...mods].map(u => fetch(u, { cache: 'no-cache' }).then(x => x.arrayBuffer())));
  await Promise.race([fresh, new Promise(f => { setTimeout(f, 15_000); })]);
  if (v && await codeVersion(source).catch(() => '') !== v) return; // (sidan är inte utlagd än – nästa försök om en minut)
  const r = reloads();
  r.n++;
  try { sessionStorage.setItem(KEY.reload, JSON.stringify(r)); } catch { /* */ }
  location.reload();
}
/** @param {Net} net @param {string} t @param {any} m */
function onEvent(net, t, m) {
  if (net !== ONL.net) return;
  if (t === 'welcome') { LOC.me = m.name; store.set(KEY.name, m.name); ONL.players = m.players.concat(m.name); ONL.away = m.away; ONL.chron = m.chron || null; ONL.tries = 0; ONL.idle = false; ONL.status = 'laddar'; }
  else if (t === 'queue') { ONL.status = 'kö'; ONL.pos = m.pos; }
  else if (t === 'players') ONL.players = m.list;
  else if (t === 'chron') ONL.chron = m;
  else if (t === 'name') { LOC.me = m.name; store.set(KEY.name, m.name); }
  else if (t === 'vote') { ONL.vote = m; ONL.voteEnd = performance.now() + m.left * 1000; if (!m.open) ONL.myVote = null; }
  else if (t === 'idle') ONL.idle = true;
  else if (t === 'err') { ONL.err = { text: errText(m), until: LOC.anim + 5 }; if (m.code === 'wait') ONL.myVote = null; } // (förslaget gick inte fram)
  else if (t === 'loaded') {
    ONL.status = 'inne';
    // (huset är nytt: den man följde finns kvar med samma id)
    LOC.sel = LOC.sel && (S.people.find(p => p.id === /** @type {any} */ (LOC.sel).id) || null); LOC.hover = null;
    if (loadedOnce) { const f = loadedOnce; loadedOnce = null; f(); }
  } else if (t === 'reload') {
    // en ny version på servern
    if (mayReload()) reloadPage(m.v);
    ONL.status = 'uppdateras';
  } else if (t === 'hash') { ONL.desyncs = 0; return; }
  else if (t === 'desync') {
    // skyddsnätet: glider huset isär gång på gång kör sidan nog gammal kod – ladda om den (går det inte: spela vidare)
    if (++ONL.desyncs >= 3 && mayReload()) { reloadPage(); ONL.net = null; ONL.retryIn = 0; ONL.status = 'uppdateras'; }
  } else if (t === 'bye' && m.why === 'idle') ONL.status = 'borta';
  else if (t === 'closed') {
    if (ONL.status !== 'borta' && ONL.status !== 'uppdateras') closed();
    else if (ONL.status === 'uppdateras') retry(60);
  }
  paintBox();
}
function closed() { ONL.status = 'stängd'; ONL.tries++; retry(Math.min(30, 2 ** Math.min(ONL.tries, 5))); }
let timer = 0;
/** försök igen om s sekunder @param {number} s */
function retry(s) {
  clearInterval(timer);
  ONL.retryIn = s;
  timer = setInterval(() => {
    if (--ONL.retryIn > 0) { paintBox(); return; }
    clearInterval(timer);
    connect();
  }, 1000);
  paintBox();
}
/** gå in igen efter att ha varit borta för länge */
function comeBack() { ONL.tries = 0; connect(); }

// ---------- Varje bildruta ----------
let sinceT = 0;
/** kör huset fram mot serverns steg (main.js) @param {number} dt */
export function onlineTick(dt) {
  const net = ONL.net;
  if (!net || ONL.status !== 'inne') return;
  if (!LOC.paused) net.advance(dt);
  if (ONL.err && LOC.anim > ONL.err.until) ONL.err = null;
  if ((sinceT -= dt) <= 0) { sinceT = 5; store.set(KEY.since, S.day); }
}
/** en åtgärd till servern (input.js act) @param {string} name @param {...any} args */
export function onlineAct(name, ...args) { ONL.net?.act(name, ...args); }
/** ⏩: föreslå att spola fram natten, rösta ja, eller sluta spola */
export function onlineSkip() {
  const V = ONL.vote, net = ONL.net;
  if (!net) return;
  if (V && V.skipping) { net.skip(false); return; }
  if (V && V.open && ONL.myVote === null) { ONL.myVote = true; net.skip(true); return; }
  if ((!V || !V.open) && nightOpen()) { ONL.myVote = true; net.skip(true); }
}
/** rösta (knapparna i blocket) @param {boolean} yes */
export function onlineVote(yes) { ONL.myVote = yes; ONL.net?.skip(yes); }
export function onlineRename() { ONL.net?.rename(); }
export function onlineHere() { ONL.idle = false; ONL.net?.here(); paintBox(); }
/** kan ⏩ användas just nu, och vad gör den: 'stop', 'vote', 'propose' eller '' */
export function skipState() {
  const V = ONL.vote;
  if (ONL.status !== 'inne') return '';
  if (V && V.skipping) return 'stop';
  if (V && V.open) return ONL.myVote === null ? 'vote' : '';
  return nightOpen() ? 'propose' : '';
}

/** varför spolningen slutade (serverns kod) @param {{ code: string, by?: string }} s */
function stopText(s) {
  if (s.code === 'morning') return 'Spolningen slutade – det är morgon.';
  if (s.code === 'warn') return 'Spolningen slutade – en förvarning.';
  if (s.code === 'event') return 'Spolningen slutade – något hände.';
  if (s.code === 'empty') return 'Spolningen slutade – ingen var inne.';
  return sv`Spolningen slutade – ${s.by || ''} ville sluta.`;
}
/** @param {any} m */
function errText(m) {
  if (m.code === 'many') return 'Lugn – för många knapptryck på en gång.';
  if (m.code === 'chosen') return sv`${m.by} valde precis något annat – det gäller.`;
  if (m.code === 'locked') return sv`${m.by} ändrade det nyss – vänta ${m.left} s.`;
  if (m.code === 'wait') return 'Vänta en stund innan du föreslår igen.';
  return 'Servern tog inte emot det.';
}

// ---------- Rutan över sidan: ansluter, kö, stängt, borta, uppdateras, är du kvar? ----------
const box = document.createElement('div');
box.id = 'online'; box.className = 'overlay narrow';
document.body.appendChild(box);
let boxKey = '';
function boxHtml() {
  const s = ONL.status;
  if (s === 'inne') return ONL.idle ? `<div class="card narrow-card"><h1>ÄR DU KVAR?</h1><p>Du har inte gjort något på en halvtimme. Platsen i Tornet går till någon i kön om du inte svarar.</p>`
    + '<button class="btn" data-online="here">👋 JA, JAG ÄR KVAR</button></div>' : '';
  if (s === 'laddar' || (s === 'ansluter' && ONL.tries === 0)) return '<div class="card narrow-card"><h1>TORNET</h1><p>📡 Ansluter till huset …</p></div>';
  if (s === 'kö') return `<div class="card narrow-card"><h1>TORNET ÄR FULLT</h1><p>${sh`Alla platser är tagna. Du är nummer ${ONL.pos} i kön och kommer in när någon går.`}</p></div>`;
  if (s === 'borta') return '<div class="card narrow-card"><h1>DU HAR GÅTT</h1><p>Du var borta en stund, så platsen gick till någon annan. Huset har fortsatt utan dig.</p>'
    + '<button class="btn" data-online="back">🚪 GÅ IN IGEN</button></div>';
  if (s === 'uppdateras') return `<div class="card narrow-card"><h1>TORNET UPPDATERAS</h1><p>${ONL.retryIn ? sv`Huset har fått en ny version. Sidan försöker igen om ${ONL.retryIn} s.` : 'Huset har fått en ny version. Sidan försöker igen om en stund.'}</p></div>`;
  return `<div class="card narrow-card"><h1>TORNET ÄR STÄNGT</h1><p>Tornet är stängt för tillfället – servern svarar inte.</p>`
    + `<p class="dim">${serverUrl() ? sv`Försöker igen om ${ONL.retryIn} s.` : 'Den här sidan vet inte var huset finns.'}</p></div>`;
}
function paintBox() {
  const html = boxHtml(), key = `${html}|${getLang()}`;
  if (key === boxKey) return;
  boxKey = key;
  box.innerHTML = html;
  box.classList.toggle('show', !!html);
  box.classList.toggle('soft', ONL.status === 'inne');
  if (html) trDom(box);
}
/** knapparna i rutorna (också KÖR! i rutan med det som hänt, som visas i hud.js overlay) */
document.addEventListener('click', ev => {
  const b = /** @type {HTMLElement} */ (ev.target).closest('[data-online]');
  if (!b) return;
  const what = /** @type {HTMLElement} */ (b).dataset.online;
  if (what === 'here') onlineHere();
  else if (what === 'back') comeBack();
  else if (what === 'away') { ONL.away = null; awayDone(); }
});
/** stäng rutan med det som hänt (start.js sätter den) */
export let awayDone = () => {};
/** @param {() => void} f */
export function onAwayDone(f) { awayDone = f; }
/** rutan ritas om när språket byts */
export function repaintOnline() { boxKey = ''; paintBox(); }

// ---------- Panelblocket: Tornet tillsammans ----------
/** blocket i kontrollpanelen (panels.js) */
export function togetherHtml() {
  const n = ONL.players.filter(x => x !== LOC.me).length;
  const row = `<button class="tg-row" data-act="view:house" data-hint="<b>🏢 Huset</b><br>Vilka som är inne, husets inställningar och vem som valde vad">`
    + `👥 ${n ? sv`Du och ${n} till i huset` : 'Du är ensam i huset just nu'}<span class="dim">🏢 Huset ›</span></button>`;
  return row + voteHtml() + (ONL.err ? `<div class="tg-err">⚠️ ${esc(ONL.err.text)}</div>` : '');
}
/** omröstningen om natten: pågår, spolar eller avbruten ('' = ingen) */
function voteHtml() {
  const V = ONL.vote, left = Math.max(0, Math.ceil((ONL.voteEnd - performance.now()) / 1000));
  if (V && V.skipping) return `<div class="tg-vote">⏩ ${sh`Natten spolas fram – ${V.yes} röstade ja.`} <button class="btn xs" data-act="skip">Sluta spola</button></div>`;
  if (V && V.open) {
    return `<div class="tg-vote">⏩ ${sh`${esc(V.by)} vill spola fram natten · ${V.yes} av ${V.need} ja behövs (${left} s)`}`
      + (ONL.myVote === null ? ` <button class="btn xs" data-act="vote:yes">Ja</button><button class="btn xs" data-act="vote:no">Nej</button>` : ` <span class="dim">${ONL.myVote ? 'Du röstade ja.' : 'Du röstade nej.'}</span>`) + '</div>';
  }
  if (V && V.stopped) return `<div class="tg-vote dim">${stopText(V.stopped)}</div>`;
  return '';
}
/** vyn Huset (panels.js): ditt namn och vilka som är inne */
export function insideHtml() {
  const others = ONL.players.filter(n => n !== LOC.me);
  const list = others.length ? `${esc(others.slice(0, 30).join(', '))}${others.length > 30 ? sv` och ${others.length - 30} till` : ''}` : '';
  return `<div class="hs-h"><span>${sv`👥 Inne nu (${others.length + 1})`}</span></div>`
    + `<div class="tg-me">${sh`Du heter ${`<b>${esc(LOC.me)}</b>`} i huset.`} <button class="btn xs" data-act="rename" data-hint="Ett nytt namn ur listan – du kan inte skriva ett eget">🎲 Nytt namn</button></div>`
    + `<div class="tg-who">${others.length ? sh`Med dig: ${list}.` : 'Du är ensam i huset just nu.'}</div>`;
}

// ---------- Medan du var borta ----------
const EVENT_NAMES = { fire: '🔥 Brand', power: '⚡ Strömavbrott', storm: '🌬️ Storm', fault: '🔧 Hissfel', cable: '🪢 Linbrott', heat: '🌡️ Het motor',
  medical: '🚑 Ambulans', move: '📦 Flytt', pano: '🧗 Fast på fasaden', heist: '🦹 Kupp', gondola: '🪟 Gondolen', dog: '🐩 Hunden', leak: '💧 Vattenläcka',
  crash: '💻 Hiss-O-Matic kraschade', tunnel: '🚇 Tåget i tunneln', panic: '😱 Panik i hissen', party: '🎈 Firmafest', rulltrappa: '🛗 Rulltrappan',
  chaos: '🛡️ Murphys lag', bus: '🚌 Turistbuss', visning: '🛎️ Rundvisning' };
/** vyn Huset (panels.js): krönikan – vilket dygn och hus, summan, de senaste dygnen och vaktens larm ('' = ingen ännu) */
export function chronHtml() {
  const C = ONL.chron;
  if (!C) return '';
  const icons = types => Object.entries(types || {}).sort((a, b) => b[1] - a[1]).slice(0, 4)
    .map(([k, n]) => `<span data-hint="${esc(EVENT_NAMES[k] || k)}">${esc((EVENT_NAMES[k] || k).split(' ')[0])}${n > 1 ? `×${n}` : ''}</span>`).join(' ');
  const days = C.last.map(d => `<div class="hs-ch"><span class="lt">${sv`Dag ${d.day}`}</span> ${sv`${d.served} resor · snitt ${d.wait} s`} ${icons(d.types)}</div>`).join('');
  const alarms = C.alarms.length ? C.alarms.map(a => `<div class="hs-ch">⚠️ ${sh`Dag ${a.dag}: ${esc(a.text)}`}</div>`).join('')
    : '<div class="hs-ch dim">🛡️ Vakten har inte larmat.</div>';
  return `<div class="hs-h"><span>📜 Krönikan</span><span class="dim">${sv`Hus nr ${C.house}`}</span></div>`
    + `<div>${sh`Dag ${`<b>${C.day}</b>`} av ${C.max} – sedan blir det ett nytt Tornet.`}</div>`
    + `<div class="hint">${C.total.incidents === 1 ? sv`Hittills: ${C.total.days} dygn, ${C.total.served} resor och en incident.` : sv`Hittills: ${C.total.days} dygn, ${C.total.served} resor och ${C.total.incidents} incidenter.`}</div>`
    + (days || '<div class="hs-ch dim">Det första dygnet pågår.</div>') + alarms;
}
/** rutan som visas när man kommer in efter att ha varit borta ('' = inget att berätta) */
export function awayHtml() {
  const A = ONL.away;
  if (!A || A.n < 1) return '';
  const types = Object.entries(A.types).sort((a, b) => b[1] - a[1]).slice(0, 8)
    .map(([k, n]) => `<li>${esc(EVENT_NAMES[k] || k)} × ${n}</li>`).join('');
  const choices = A.choices.map(c => `<li>${sh`Dag ${c.day} kl ${c.time}: ${`<b>${esc(c.who)}</b>`} valde ${esc(c.text)}`}</li>`).join('');
  const alarms = A.alarms.map(a => `<li>${sh`Dag ${a.dag}: ${esc(a.text)}`}</li>`).join('');
  const wear = Math.max(...S.elevators.map(e => e.wear));
  return `<div class="card intro away"><h1>MEDAN DU VAR BORTA</h1>`
    + `<p>${A.n === 1 ? sh`Ett dygn har gått sedan du var här sist (dag ${A.since}). Nu är det dag ${A.now}.` : sh`${A.n} dygn har gått sedan du var här sist (dag ${A.since}). Nu är det dag ${A.now}.`}`
    + (A.kept ? ` ${sh`Hissarna körde ${A.served} personer.`}` : '')
    + (A.kept < A.n - 1 ? ` <span class="dim">${sh`(Krönikan minns de senaste ${A.kept} dygnen.)`}</span>` : '') + '</p>'
    + (types ? `<h3>Det som hände</h3><ul>${types}</ul>` : '')
    + (A.best ? `<p>${sh`Bästa dygnet: dag ${A.best.day}, med ${A.best.wait} s väntan i snitt.`}</p>` : '')
    + (choices ? `<h3>Spelarnas val</h3><ul>${choices}</ul>` : '')
    + (alarms ? `<h3>Larmloggen</h3><ul>${alarms}</ul>` : '')
    + `<p class="dim">${sh`Det mest slitna hissmaskineriet är på ${Math.round(wear * 100)} %.`} ${hour() >= 21 || hour() < 6 ? 'Det är natt i huset.' : 'Det är dag i huset.'}</p>`
    + '<button class="btn" data-online="away">KÖR!</button></div>';
}

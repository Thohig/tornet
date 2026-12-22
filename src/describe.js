// Korta beskrivningar av personer för gränssnittet (HUD och spårlappen i bilden).
// Läser bara tillståndet – ändrar ingenting.
import { fl } from './util.js';
import { FL } from './config.js';
import { S } from './state.js';
import { eta } from './dispatch.js';
import { sv } from './sv.js';
/** @typedef {import('./people.js').Person} Person */

/** personalens poster (crew.js): läget när de sitter där
 * @type {Record<string, [string, string]>} */
const POST_LABEL = { chief: ['VID KONTROLLBORDET', '#2a5db0'], producer: ['VID BEVAKNINGEN', '#2a5db0'], reception: ['I RECEPTIONEN', '#bd6d91'],
  gondola: ['I GONDOLEN', '#2a5db0'], terrace: ['PÅ TERRASSEN', '#ff8c42'] };
/** folket sitter fast i korgen: ett fel mellan två våningar eller ett linbrott (strömavbrottet för sig) @param {import('./elevators.js').Elevator} e */
export const trappedCar = e => e.mode === 'snapped' || (e.mode === 'broken' && !!e.fault && !!e.fault.trapped);
/** @returns {[string, string]} etikett och färg för personens läge @param {Person} p */
export function stateInfo(p) {
  if (p.dead) return ['HAR GÅTT', '#8d96c9'];
  switch (p.state) {
    case 'toQueue': return ['GÅR TILL HISSARNA', '#9fb3ff'];
    case 'wait': return [p.mood === 2 ? 'VÄNTAR – ARG!' : 'VÄNTAR', p.mood === 2 ? '#ff5d52' : '#ffe14d'];
    case 'boarding': return [sv`KLIVER PÅ ${p.car.name}`, p.car.color];
    case 'ride': return [(!S.power && p.car.mode === 'normal') || trappedCar(p.car) ? sv`INSTÄNGD I ${p.car.name}!` : sv`ÅKER I ${p.car.name}`, p.car.color];
    case 'exiting': return ['KLIVER AV', '#7cf06b'];
    case 'stairs': case 'instairs': return ['TAR TRAPPAN', '#22c55e'];
    case 'office':
      if (p.crewId && p.spot) {
        const post = POST_LABEL[p.spot.post];
        if (post) return post;
        if (p.onBreak) return [p.breakWhere === 'cafe' ? 'RAST I SKY CAFÉ' : p.breakWhere === 'kiosk' ? 'LUNCH I KIOSKEN' : p.breakWhere === 'platform' ? 'PÅ PERRONGEN' : p.breakWhere === 'vending' ? 'VID AUTOMATEN' : p.breakWhere === 'roof' ? 'RAST PÅ TAKET' : 'FIKAR', '#bd913b'];
        return p.spot.brk ? ['I PERSONALRUMMET', '#bd913b'] : ['STÅR OCH VÄNTAR', '#b388ff'];
      }
      return [p.sleeping ? 'SOVER' : 'INNE', '#b388ff'];
    case 'away': return ['BORTA', '#8d96c9'];
    case 'assembly': return ['UTE – ÅTERSAMLING', '#ff8c42'];
    case 'incar': return ['KÖR BIL', '#94a3b8'];
    case 'rope': return [S.pano && S.pano.setup === 'ladder' ? 'KLÄTTRAR NER' : 'FIRAS NER', '#ff8c42'];
    case 'platform': return ['PÅ PERRONGEN', '#7fd8f0'];
  }
  return ['?', '#ffffff'];
}

/** En rad om vad personen gör just nu – till spårlappen som följer personen i bilden @param {Person} p */
/** vad någon gör inne på en våning: platsens text – flyttgubbarna vid lastkajen har ingen plats @param {Person} p */
export function roomDesc(p) {
  if (p.spot) return p.spot.desc;
  if (p.mover) return p.loader ? 'Lastar flyttbilen' : 'Ställer av lasset vid flyttbilen';
  return 'Inne på våningen';
}
export function noteDetail(p) {
  if (p.dead) return 'Har lämnat huset';
  const via = p.goal !== p.dest && p.state !== 'office' ? sv` (byter på ${fl(p.dest)})` : '';
  switch (p.state) {
    case 'toQueue': return sv`Ska till ${fl(p.goal ?? p.dest)}${via}`;
    case 'wait': {
      let s = sv`→ ${fl(p.goal ?? p.dest)}${via} · väntat ${Math.round(S.t - p.waitStart)} s`;
      if (p.assigned !== null) { const e = S.elevators[p.assigned]; s += sv` · ${e.name} om ~${Math.round(eta(e, p.floor, p.dir))} s`; }
      return s;
    }
    case 'boarding': case 'ride': return sv`→ ${fl(p.dest)}${p.goal !== p.dest ? sv` (sedan ${fl(p.goal)})` : ''} · åkt ${Math.round(S.t - (p.rideStart || S.t))} s`;
    case 'exiting': return p.spot ? p.spot.desc : 'På väg ut';
    case 'stairs': case 'instairs': return sv`Trappan till ${fl(p.dest)}`;
    case 'office': return `${roomDesc(p)} (${FL[p.floor].short})`;
    case 'away': return 'Inte i huset just nu';
    case 'assembly': return 'Väntar på återsamlingsplatsen utanför entrén';
    case 'incar': return sv`Kör in i garaget på ${fl(p.floor)}`;
    case 'rope': return S.pano && S.pano.setup === 'ladder' ? 'På stegbilens stege, på väg ner till gatan' : 'Hänger i selen längs fasaden';
    case 'platform': return 'Väntar på tåget på perrongen';
  }
  return '';
}

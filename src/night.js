// Natten som spolas fram (⏩): från kl SKIP_FROM kan huset köras i SKIP_SPEED× till morgonen. Det stannar kl SKIP_TO
// eller när något händer (en förvarning eller en ny incident). Villkoren läser bara simuleringens tillstånd, så att
// servern och alla klienter stannar i samma steg; gränssnittet (input.js) och servern (server/house.mjs) använder
// samma kontroller. Ändrar ingenting.
import { S, hour } from './state.js';

export const SKIP_SPEED = 12, SKIP_FROM = 21, SKIP_TO = 29.9;
/** går natten att spola fram just nu (en stund före SKIP_TO är det inte värt det) */
export const nightOpen = () => hour() >= SKIP_FROM && hour() < SKIP_TO - 0.15;
/** läget när spolningen började: antalet incidenter (en ny = något händer) */
export const nightMark = () => S.stats.incidents;
/** ska spolningen sluta: morgon, en förvarning eller en ny incident sedan `mark` (nightMark) @param {number} mark */
export const nightStop = mark => hour() >= SKIP_TO || hour() < SKIP_FROM || !!S.warn || S.stats.incidents !== mark;

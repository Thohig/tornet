// Små hjälpfunktioner.
import { LABELS } from './config.js';

export const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
/** första bokstaven versal ("ett kassaskåp" → "Ett kassaskåp") */
export const cap = s => s.charAt(0).toUpperCase() + s.slice(1);
export const K = d => (d > 0 ? 'u' : 'd');
export const ARR = d => (d > 0 ? '▲' : d < 0 ? '▼' : '•');
/** våningens etikett (E, 1, 2 … eller P1, T) */
export const fl = f => LABELS[Math.round(f)] ?? String(f);
export const esc = s => String(s).replace(/[&<>]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;' }[c]));
/** text som värde i ett html-attribut: som esc, och citattecknen (ett värde ur simuleringen eller från servern får inte ta sig ur attributet) */
export const attr = s => esc(s).replace(/"/g, '&quot;').replace(/'/g, '&#39;');
/** text i verktygstipset (data-hint): tipset läses som html (panels.js showTip), så attributets värde avkodas två gånger –
 * texten skyddas därför två gånger och kan aldrig bli html. Fast html i tipset (<b>, <br>) skrivs som förut. */
export const hintText = s => attr(esc(s));
export function hex2rgb(h) { const n = parseInt(h.slice(1), 16); return [n >> 16, (n >> 8) & 255, n & 255]; }
export function mix(a, b, t) {
  const A = hex2rgb(a), B = hex2rgb(b);
  return `rgb(${Math.round(A[0] + (B[0] - A[0]) * t)},${Math.round(A[1] + (B[1] - A[1]) * t)},${Math.round(A[2] + (B[2] - A[2]) * t)})`;
}

// Matematik som ger samma bitar i alla webbläsare. JavaScript räknar + − × ÷, Math.sqrt, Math.floor och
// Math.round exakt lika överallt, men Math.sin, Math.exp, Math.log och ** (Math.pow) får skilja i sista biten
// mellan V8, JavaScriptCore och SpiderMonkey. Simuleringen måste ge samma hus i alla webbläsare (multiplayer:
// lockstep), så den använder de här i stället. tools/determinism.mjs larmar om simuleringen använder de andra.
const LN2 = 0.6931471805599453, PI = 3.141592653589793, TAU = 6.283185307179586;
/** naturliga logaritmen, bara med + − × ÷ */
export function dlog(x) {
  if (!(x > 0)) return x === 0 ? -Infinity : NaN;
  if (x === Infinity) return x;
  let e = 0;
  while (x >= 2) { x /= 2; e++; } // division och multiplikation med 2 är exakta
  while (x < 1) { x *= 2; e--; }
  // ln x = 2·artanh((x−1)/(x+1)), |z| ≤ 1/3
  const z = (x - 1) / (x + 1), z2 = z * z;
  let term = z, sum = 0;
  for (let k = 1; k < 48; k += 2) { sum += term / k; term *= z2; }
  return 2 * sum + e * LN2;
}
/** e upphöjt till y, bara med + − × ÷ */
export function dexp(y) {
  if (y !== y) return NaN;
  if (y > 709.8) return Infinity;
  if (y < -745.2) return 0;
  const n = Math.round(y / LN2), r = y - n * LN2; // |r| ≤ ln2/2
  let term = 1, sum = 1;
  for (let i = 1; i <= 22; i++) { term *= r / i; sum += term; }
  if (n > 0) for (let i = 0; i < n; i++) sum *= 2;
  else for (let i = 0; i > n; i--) sum /= 2;
  return sum;
}
/** x upphöjt till k för x ≥ 0 (i stället för x ** k) */
export const dpow = (x, k) => (x === 0 ? (k > 0 ? 0 : k === 0 ? 1 : Infinity) : dexp(k * dlog(x)));
/** sinus, bara med + − × ÷ (i stället för Math.sin) */
export function dsin(x) {
  if (!isFinite(x)) return NaN;
  let r = x - Math.floor(x / TAU) * TAU; // [0, 2π)
  if (r > PI) r -= TAU; // (−π, π]
  if (r > PI / 2) r = PI - r;
  else if (r < -PI / 2) r = -PI - r; // [−π/2, π/2]
  const r2 = r * r;
  let term = r, sum = r;
  for (let i = 1; i <= 13; i++) { term *= -r2 / ((2 * i) * (2 * i + 1)); sum += term; }
  return sum;
}

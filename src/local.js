// Fönstrets eget tillstånd: det som bara gäller den här spelaren och den här fliken (gränssnittet), inte huset.
// Det ligger utanför S, så att huset kan sparas, skickas och jämföras (sync.js) utan det, och så att det aldrig
// skiljer mellan spelarna i samma hus. Simuleringen läser det aldrig (den når gränssnittet bara genom hooks i
// state.js). Fart och paus gäller bara enspelarläget: i det gemensamma huset går tiden i realtid (multiplayer).
/** @typedef {import('./people.js').Person} Person */
export const LOC = {
  /** spelet har startat (efter välkomstrutan) */
  started: false,
  paused: false,
  /** simuleringens fart (1 = realtid) */
  speed: 1,
  /** namnbrickorna */
  tags: false,
  /** personen man följer / har musen över, och dörren musen är över */
  sel: /** @type {Person|null} */ (null), hover: /** @type {Person|null} */ (null), hoverDoor: /** @type {number|null} */ (null),
  /** filtren i listan över folket och i loggen */
  rosterFilter: 'all', logFilter: 'all',
  /** hur länge kameran håller kvar det man klickat på (LOC.anim) */
  followHold: 0,
  /** spårlappen för den man följer behöver ritas om */
  trackDirty: false,
  /** gränssnittets klocka i sekunder (animationer, kameran, regissören – går även när simuleringen står) */
  anim: 0,
  /** kamerans mål (världs-y) */
  camTarget: /** @type {number|null} */ (null),
  /** det gemensamma huset: spelarens namn ('' = det lokala läget, där åtgärderna är fönstrets egna) */
  me: '',
  /** det gemensamma huset (online.js): sant när huset kommer från servern – ingen fart, paus eller eget frö */
  online: false,
  /** informationsrutor som spelaren har stängt */
  dismissed: /** @type {Set<string>} */ (new Set()),
};

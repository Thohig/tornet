// Kodens version för multiplayer: servern och klienterna måste köra exakt samma simulering och tala samma protokoll.
// Versionen är en kontrollsumma över källtexten till simuleringens moduler och klienten (allt som sim.js, actions.js,
// sync.js, actcheck.js, night.js och net.js importerar, i bokstavsordning). Ändras protokollet på servern ändras
// net.js med det. Servern räknar den ur filerna och klienten ur samma filer från sin webbserver; skiljer de, laddar
// klienten om sidan. En ändring i en kommentar ger också en ny version (hellre en omladdning för mycket än ett hus som
// glider isär). Rör inte simuleringen.
//
// Översikt:
// `codeVersion(read)` – read(namn) ger källtexten till src/namn (fs i Node, fetch i webbläsaren); `simModules(read)`
// = modulerna som ingår
export const ENTRIES = ['sim.js', 'actions.js', 'sync.js', 'actcheck.js', 'night.js', 'net.js'];

/** modulerna som simuleringen består av (importgrafen från ENTRIES) @param {(name: string) => Promise<string>} read */
export async function simModules(read) {
  /** @type {Map<string, string>} */
  const seen = new Map(), todo = [...ENTRIES];
  while (todo.length) {
    const name = /** @type {string} */ (todo.pop());
    if (seen.has(name)) continue;
    const src = await read(name);
    seen.set(name, src);
    for (const m of src.matchAll(/^\s*(?:import|export)\s[^;]*?from\s+['"]\.\/([\w-]+\.js)['"]/gm)) todo.push(m[1]);
  }
  return new Map([...seen].sort((a, b) => (a[0] < b[0] ? -1 : 1)));
}
/** kontrollsumman (16 hextecken) över modulernas namn och text @param {(name: string) => Promise<string>} read */
export async function codeVersion(read) {
  let a = 0x811c9dc5, b = 0x01000193 ^ 0x5bd1e995;
  for (const [name, src] of await simModules(read)) {
    const s = `${name}\n${src}\n`;
    for (let i = 0; i < s.length; i++) {
      const c = s.charCodeAt(i);
      a = Math.imul(a ^ c, 0x01000193) >>> 0;
      b = Math.imul(b ^ c, 0x01000193 + 2) >>> 0;
    }
  }
  return a.toString(16).padStart(8, '0') + b.toString(16).padStart(8, '0');
}

// En hel klient i en egen process, för servertestet (tests/server.mjs): ansluter med src/net.js, kör simuleringen
// och berättar på stdout (en JSON-rad per händelse) vad som händer – inläst, kontrollsummor, åtgärder som kördes.
// Kommandon på stdin (en JSON-rad var): { do: 'act', name, args }, { do: 'skip', yes }, { do: 'status' }, { do: 'hashes' },
// { do: 'corrupt' } (ändrar huset hos klienten, som då ska glida isär och hämta en ny bild), { do: 'quit' }.
// node tests/netclient.mjs <url> <version>
import { createInterface } from 'node:readline';
import { S, hooks } from '../src/state.js';
import { connectHouse } from '../src/net.js';
import { stateHash } from '../src/sync.js';

const [url, version] = process.argv.slice(2);
const out = o => process.stdout.write(`${JSON.stringify(o)}\n`);
hooks.incident = () => {}; hooks.dayEnd = () => {}; hooks.pev = () => {};
hooks.acted = a => out({ ev: 'acted', name: a.name, who: a.who, at: a.at, step: S.step });
/** @type {Map<number, string>} kontrollsumman efter varje steg (de senaste), för att jämföra med serverns omspelning */
const hist = new Map();
const onStep = () => { hist.set(S.step, stateHash()); if (hist.size > 1200) hist.delete(/** @type {number} */ (hist.keys().next().value)); };
const net = connectHouse(url, { version, headers: { origin: 'http://localhost' }, onStep, onEvent: (type, d) => {
  if (type === 'hash' && d.ok) return; // (räknas i status)
  out({ ev: type, ...(d && typeof d === 'object' ? d : {}) });
  if (type === 'idle') net.here();
} });
setInterval(() => net.advance(1, 300), 5);
createInterface({ input: process.stdin }).on('line', line => {
  const c = JSON.parse(line);
  if (c.do === 'act') net.act(c.name, ...c.args);
  else if (c.do === 'skip') net.skip(c.yes);
  else if (c.do === 'rename') net.rename();
  else if (c.do === 'status') out({ ev: 'status', step: S.step, target: net.target, hashesOk: net.hashesOk, desyncs: net.desyncs, me: net.me, state: net.state, day: S.day, strategy: S.strategy });
  else if (c.do === 'corrupt') S.elevators[0].wear += 0.01; // (för testet: klienten glider isär med flit)
  else if (c.do === 'hashes') out({ ev: 'hashes', list: [...hist] });
  else if (c.do === 'quit') { net.close(); setTimeout(() => process.exit(0), 100); }
});

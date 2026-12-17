# Utredning: multiplayer i Tornet via en Hetzner-server

*16 december 2026. Underlag: koden på `main` (f58dc9c) och mätningar i Node.*

## Sammanfattning

Det går, och Tornet passar ovanligt bra för det. Simuleringen är **deterministisk**: samma frö plus samma
`act()`-anrop i samma steg ger samma hus. Därför behöver servern inte skicka huset till spelarna. Det räcker att
servern skickar **fröet och spelarnas knapptryck**, och varje webbläsare räknar fram samma hus själv
(*lockstep*). En liten Hetzner-maskin för några euro i månaden räcker gott, eftersom servern nästan bara
vidarebefordrar meddelanden.

Rekommendation, i tre steg som var för sig går att släppa:

1. **Samma dygn (asynkront, nästan gratis):** alla spelar samma frö var för sig, och servern sparar bara
   resultaten (topplista, ”dagens torn”). Ungefär en helg.
2. **Titta tillsammans (lockstep, en värd):** ett rum där alla ser samma hus i realtid. En spelare styr och de
   andra tittar och chattar. Några veckor.
3. **Styra tillsammans (lockstep, alla får styra):** alla spelare kan använda `act()`. Servern bestämmer i
   vilken ordning åtgärderna gäller, och en Node-kopia av simuleringen på servern kontrollerar att alla räknar
   lika. Det kräver att tillståndet `S` kan sparas och läsas in (se *Det som saknas*). **Valt**, i ett hus som
   lever dygnet runt (se nedan).

## Valt: styra tillsammans i ett hus som lever dygnet runt – plan

*Beslut 16 december 2026: målet är steg 3, att alla i rummet kan styra. Steg 1 och 2 byggs inte som egna
lägen men ingår i vägen dit.*

*Beslut 17 december 2026: **huset lever dygnet runt** på servern, även när ingen tittar, och Tornet utvecklas
**bara för webben på dator**. Mobilvyn avvecklas, och ingen går med i ett rum från mobilen. Det finns **ett enda
hus** för alla, och **alla som är inne får styra allt**. Tiden går i realtid, men **de som är inne kan rösta om
att spola fram natten**.*

Det ändrar planen på tre punkter:

- **Spara och läsa in `S` är grunden, inte ett tillägg.** I ett hus som har gått i veckor med mjukt dygnsskifte
  finns ingen dygnsstart att spola fram från. En ny spelare får i stället en **ögonblicksbild** (≈90 kB gzip) och
  åtgärderna efter den. Det tar bråkdelen av en sekund i stället för ≈2 s per spelat dygn. Det som var fas 7 blir
  fas 3.
- **Servern är huset.** Servern kör simuleringen i realtid hela tiden. Det är dess tillstånd som gäller, och
  klienterna är lockstep-kopior som kontrolleras mot det. Servern sparar ögonblicksbilder och kommandologgen på
  disk, så att huset överlever en omstart eller en ny version av koden.
- **Ingen mobil.** Mobilläget (`body.mob`, `renderMob`, `screenMode`) tas bort först, så att resten av arbetet
  bara har ett gränssnitt att ta hänsyn till.

### Kravet: ett år utan att någon tittar

*Beslut 17 december 2026.* Huset ska klara att gå **ett år utan att någon är inne**. Med ≈96 speldygn per
riktigt dygn står det då på dag ≈35 000. Lasten är inget problem (under 1 % av en vCPU, en ögonblicksbild som
skrivs över, inget nätverk). Det som kan gå fel är det som växer, räknare som slår runt, ett fel som fastnar utan
att någon ser det, och driften. Kravet bryts ner i faserna:

| Risk | Vad som görs | Fas |
|---|---|---|
| Något växer över dygnen (minne, ögonblicksbildens storlek) | test på **1 000 dygn** i följd i Node (≈35 min, långsamt test som inte körs i snabbläget) med tak på `saveState()` | 3 |
| Räknare som växer för evigt (`S.nextId` ≈ 10⁸ efter ett år, namn byggda på id) | id räknas med vanliga tal, aldrig `\|0`; namn byggs inte på id:t | 3 |
| `S.step` ≈ 10⁹ efter ett år, ≈2,1·10⁹ efter drygt två år | aldrig heltalsoperationer (`\|0`, `>>`) på steget; testet sätter steget nära 2³¹ och kör vidare | 4 |
| Ett tillstånd som fastnar (en hiss som aldrig lagas, en incident som aldrig tar slut, en evig kö) | **vakten i drift** (fas 5): servern kör reglerna ur `watcher()` | 5 |
| Omstarter, uppdateringar och full disk | äldre bilder går att läsa in (fas 3), säkerhetskopiorna roteras | 3, 7 |
| ”Medan du var borta” efter 35 000 dygn | en kort form: de största händelserna, rekorden och hur huset mår | 6 |

Faserna är ordnade så att allt som kan göras och testas **lokalt utan server** kommer först (fas 0–4). Varje fas
håller `npm run check` grönt och kan committas för sig.

### Fas 0 – avveckla mobilvyn (klar 17 december 2026)
- Ta bort `screenMode()`, `body.mob`/`body.land` och mobilens `padB` i `view.js`, `renderMob` och listen (`m-bar`,
  `m-tick` …) i `panels.js`, mobilens regler i `style.css` (höj `?v=`) och mobilgrenarna i välkomstrutan
  (`hud.js`) och i `start.js` (välkomstrutan vid varje start). I `pixfolk.js` står `tinyText()` kvar (för liten
  bild: inga bubblor och inget småprat); bara kommentarerna om mobilen är omskrivna.
- Engelska mallar som bara mobilen använde tas bort ur `lang-en.js` (för hand: `npm run lang` hittar bara mallar som saknas, inte oanvända).
- Provspelningen: skärmarna `mobil` och `tvären` tas bort ur `tools/playtest.mjs` och deras facit ur
  `tools/playtest-out/ögon/bas/`. I stället fotograferas ett för litet fönster (`litet`), och rutans text kontrolleras.
- `keepIn`/`visibleX` (text inom det som syns) och pekskärmens drag och nyp i `view.js` får stå kvar, eftersom ett
  smalt fönster eller en pekskärm på en dator har nytta av dem. Ett för smalt fönster får en ruta som säger att
  fönstret är för smalt, i stället för mobilvyn (byggt: under 700 × 420 px).
- CLAUDE.md: stycket **Mobilläget** och mobilens rader i tabellerna och i `npm run playtest` tas bort. CHANGELOG.

### Fas 1 – samma bitar i alla webbläsare
- Byt `Math.sin` i `weather.js` (stormens byar, `windAt`) och `pace(h) ** EMP_K` i `sim.js` (`arrivalRate`) mot
  egna funktioner i `util.js` som bara använder `+ − × ÷` (t.ex. ett polynom för sin och en tabell eller ett
  polynom för potensen). Det är de enda ställena i simuleringen. `rng.js`, `util.js` och `config.js` använder inga
  sådana funktioner.
- Ett nytt test, ungefär som Slumpströmmar, som letar efter `Math.sin/cos/tan/pow/exp/log/atan2/hypot` och `**` i
  simuleringsmodulerna och fallerar om något hittas. Lägg till en rad i reglerna i CLAUDE.md (*Determinism*).
- Dygnen ändras något, så `npm run golden` behövs efteråt.

### Fas 2 – kontrollsumma
- `stateHash()` (ny modul `sync.js`) räknar en kontrollsumma, t.ex. FNV-1a, över det simuleringen räknar med:
  klockan, slumpströmmarnas lägen, hissarna, folket och incidenterna. Den utesluter `log`, `feed`, `fx`,
  `notices` och UI-fälten.
- Ett test kör två `newSim` med samma frö och samma slumpade spelaråtgärder (`PLAYER_ACTIONS`). Kontrollsummorna
  ska vara lika i varje tur. Ett annat test kontrollerar att samma kod i webbläsaren (`/tests.html`) ger samma
  kontrollsumma som Node för ett fast frö. Kör det för hand i Safari och Firefox, eftersom provspelningen bara
  har Chromium.

### Fas 3 – spara och läsa in huset (tidigare fas 7)
- `saveState()` / `loadState(data)` i `sync.js`. Referenser mellan objekt (personer, hissar, tilldelningar,
  incidenternas personer) skrivs som id och knyts ihop igen vid inläsningen. Typerna i `state.js` och
  `INIT`/`newStats()` anger vilka fält som finns, så det går att göra systematiskt i stället för fält för fält.
- Det som ligger **utanför `S`** måste med: slumpströmmarnas lägen (`streams` och `seed0` i `rng.js`) och tempot
  (`TEMPO`/`PHASES` i `config.js`). Övriga variabler på modulnivå är cacher som byggs om (`systems.js`,
  `chaos.js`).
- **Testet som avgör:** *spara → läsa in → fortsätta* ger samma kontrollsumma i varje steg som att inte spara,
  över slumpade dygn med spelaråtgärder och mitt i varje incident (kaosdygn). En sparning ska fungera vid vilket
  steg som helst, inte bara vid dygnsskiftet.
- **Inget får växa utan tak.** Ett hus som går i veckor får inte samla minne: `S.log`, `S.wl` (≈100 kB redan kl
  17), statistiken, `S.yesterday` och dagböckerna begränsas eller töms vid dygnsskiftet. Ett test kör 30 dygn i
  följd med mjukt skifte och kontrollerar att storleken på `saveState()` håller sig under ett tak.
- **Ett år tomt hus (kravet ovan):** ett långsamt test kör **1 000 dygn** i följd (≈35 min) och kontrollerar att
  storleken på `saveState()`, antalet personer i huset och slitaget håller sig under sina tak. Räknare som växer
  för evigt (`S.nextId`) räknas med vanliga tal och används inte i namn som visas.
- **Äldre ögonblicksbilder.** När koden ändras måste huset kunna läsas in med den nya koden. Fält som saknas i en
  äldre bild får sitt värde ur `INIT`, och bilden bär ett versionsnummer. Ett test läser in en sparad bild (fil i
  `tests/`) med den aktuella koden.

### Fas 4 – åtgärder som gäller i ett bestämt steg
- `S.step` (heltal) räknas upp i `step()`. `queueAct(steg, namn, ...args)` lägger åtgärden i en kö, och `step`
  kör stegets åtgärder först. I enspelarläget gäller åtgärden i nästa steg, vilket inte märks.
- `S.step` når ≈10⁹ efter ett år och passerar 2³¹ efter drygt två. Steget går aldrig genom heltalsoperationer
  (`|0`, `>>`, `Int32Array`), varken i simuleringen, på servern eller i meddelandena. Ett test startar med steget
  nära 2³¹ och kör vidare.
- **Gränssnittet slutar skriva i `S`:** `S.speed`, `S.paused`, `S.started`, `S.sel`, `S.hover`, `S.hoverDoor`,
  `S.tags`, `S.rosterFilter`, `S.logFilter` och `S.followHold` flyttas till ett lokalt objekt (`UI` i
  panels.js eller `VIEW`). Det gäller också `log(…)` och `S.fx.push(…)` i input.js (bussen och besökaren). De
  flyttas in i åtgärden, så att texten och ”+1!” uppstår i steget där åtgärden gäller, hos alla spelare.
- `act('bus')` och `act('visitor', …)` är de enda vars returvärde gränssnittet använder (input.js:83, :98). Det
  returvärdet finns inte längre när åtgärden skickas över nätet, och feedbacken görs i stället i åtgärden enligt
  ovan.
- Ett test kontrollerar att en åtgärd via kön ger samma dygn som samma åtgärd direkt i samma steg.

### Fas 5 – servern (Node, ny mapp `server/`)
- WebSocket-server (`ws`) som importerar `src/` direkt. **Ett enda hus** för alla, utan rumskoder: man går in i
  Tornet. Servern kör huset i realtid (30 steg/s) **oavsett om någon är ansluten**.
- **Servern är klockan:** den skickar turer med 10 Hz (`{tur, steg, åtgärder[]}`) till dem som är anslutna.
  Klienten kör simuleringen fram till senast mottagna steg och aldrig längre.
- **Fart och paus:** i ett hus som lever dygnet runt går tiden i realtid. Fart och paus försvinner från knapparna
  i det gemensamma huset. Regissörens slowmo och hjälpens paus är lokala och påverkar inte huset: klienten visar
  bara huset en bit efter servern och hämtar ikapp.
- **Omröstning om natten:** när ⏩ går att använda (från kl 21, `canSkip` i input.js) kan vem som helst som är inne
  föreslå att spola fram natten. Förslaget går igenom när **mer än hälften av dem som är inne** har röstat ja inom
  30 s. Annars faller det, och samma spelare kan föreslå igen först efter en stund. Är man ensam räcker den egna
  rösten. Servern kör då `SKIP_SPEED` (12×) steg per tur tills det blir morgon **eller något händer**. Det som idag
  stoppar spolningen i gränssnittet (`skipTick` i input.js: en incident, en förvarning) måste flyttas till en
  kontroll som servern gör på simuleringens tillstånd, så att alla stannar i samma steg. Ingen är inne: realtid.
  Rösterna och resultatet syns i driftradion (”Bo vill spola fram natten · 2 av 3 ja”).
- En åtgärd från en spelare gäller tidigast i steget *nu + D* (≈150 ms). Servern kontrollerar namnet mot
  `ACTIONS` och argumenten (typ, hiss-id, våningsindex), begränsar antalet åtgärder per sekund och stämplar vem
  som gjorde den.
- **Ny spelare:** får senaste ögonblicksbilden och åtgärderna efter den, läser in med `loadState` och kör ikapp.
- **Kontroll:** var 300:e steg skickar servern sin `stateHash()`. En klient som avviker hämtar en ny
  ögonblicksbild (som en ny spelare) och skickar en felrapport med bilden och stegnumret, så att felet kan spelas
  upp lokalt.
- **Diskens logg:** servern sparar en ögonblicksbild var 5:e minut och kommandologgen efter den. Efter en
  omstart läser den in senaste bilden och spelar loggen, och huset fortsätter där det var (minus tiden servern
  var nere).
- **Ny version av koden:** klienten och servern måste köra samma simulering. Klienten skickar sin version när den
  ansluter, och en klient med fel version laddar om sidan. Vid en uppdatering sparar servern, startar om med den
  nya koden och läser in (fas 3:s äldre bilder).
- **Vakten i drift:** servern kontrollerar reglerna ur `watcher()` (tests/suite.js, flyttas till en modul som både
  testerna och servern använder), till exempel en gång per speltimme. Det gäller också regler för det som kan
  fastna: en hiss som har varit trasig i mer än ett speldygn, en incident som pågår för länge, en person som har
  köat i flera speltimmar. Bryts en regel sparar servern ögonblicksbilden och steget (samma format som
  `?seed=…&t=…`, så att felet kan spelas upp lokalt) och skriver en rad i en larmlogg. Sedan kallar den in
  driftchefen eller återställer det som fastnat (laga hissen, avsluta incidenten). Larmloggen syns för den som
  kommer in, och en daglig kontroll kan skicka den vidare.
- Lokalt: `node server/index.mjs` på localhost och en post i `.claude/launch.json`. `serve.py` behöver inte
  ändras, eftersom spelet ansluter till servern i stället för att servern lämnar ut filerna.

### Fas 6 – gränssnittet
- Ett nytt block i kontrollpanelen (`ORDER` i panels.js): gå in i huset, smeknamn, vilka som är där och
  omröstningen om natten (⏩ i uppspelningsraden blir ”föreslå” eller ”rösta ja/nej”). Valet sparas i
  `localStorage` som de andra inställningarna. Enspelarläget (eget hus i webbläsaren) finns kvar.
- **Alla får styra allt**, inga roller: allt i `ACTIONS` delas av huset – styrlogik, driftchefen, slumpens nivå,
  framkalla, kaosknappen (fortfarande en gång per dygn för hela huset) och incidentkortens val.
- **Vem valde:** `playerChose(key, text, o)` får spelarens namn (`o.who`), och kortet och loggen visar det
  (”Anna valde Brandzon”). Om två spelare väljer olika för samma incident inom 3 s gäller den första, och servern
  släpper inte igenom den andra. Efter det gäller den senaste, som idag.
- **Det som hände medan du var borta:** en kort sammanfattning när man kommer in (dygnen sedan sist, de största
  incidenterna och vem som valde vad), byggd på `S.yesterday` och sammanfattningen i `summary.js`. Efter lång
  frånvaro (upp till ett år, ≈35 000 dygn) räknas inte dygnen upp. Rutan visar i stället de största händelserna,
  rekorden, hur huset mår (slitage, larmloggen) och hur många dygn som har gått. Servern för en liten löpande
  krönika med tak, så att rutan inte behöver spela om något.
- Alla nya texter skrivs på svenska med engelska mallar i `lang-en.js`. Kör `npm run playtest` efter
  ändringarna.

### Fas 7 – Hetzner
Minsta molnservern i Helsingfors, Caddy för `wss://` på en underdomän, `systemd` (startar om tjänsten och huset
efter ett fel eller en omstart), molnbrandvägg (22/80/443) och Origin-kontroll som bara släpper in GitHub Pages
och localhost. Ögonblicksbilderna säkerhetskopieras (t.ex. en om dygnet till en annan plats) och roteras
(t.ex. 7 dagliga och 12 månatliga), så att disken aldrig fylls. Automatiska säkerhetsuppdateringar får starta om
maskinen: huset läses in från senaste bilden och fortsätter. Spelet ligger kvar
på GitHub Pages, och enspelarläget fungerar utan servern.

### Omfattning
Fas 0 är en halv dag. Fas 1–2 ungefär en halv dag. Fas 3 är **det största enskilda jobbet** och tröskeln för hela
planen, några dagar. Fas 4 är en halv dag. Fas 5–6 är den egentliga multiplayer-delen, några dagar. Fas 7 är en
kväll.

## Vad koden redan har

| Egenskap | Varför den hjälper | Var |
|---|---|---|
| Seedad slump i namngivna strömmar, inget `Math.random` eller väggklocka i simuleringen | Grunden för lockstep: alla klienter får samma dygn | `rng.js`, regeln *Determinism* |
| Fast tidssteg `DT = 1/30`, `advance` räknar hela steg | Åtgärder kan knytas till ett stegnummer i stället för en tidpunkt | `sim.js:216` |
| All påverkan på simuleringen går via `act(namn, ...args)` med rena data som argument | Åtgärderna kan skickas som JSON utan översättning: `{steg, namn, args}` | `actions.js` |
| Simuleringen kör headless i Node | Servern kan köra samma kod som facit (kontroll eller auktoritativ server) | `npm test`, `npm run bench` |
| `fastForward` och `?seed=…&t=…` | En spelare som kommer in sent kan spola fram från fröet och kommandologgen | `repro.js` |
| Determinism vaktas redan av tester (facit, determinismtestet, Slumpströmmar) | En desync i multiplayer är samma sorts fel som testerna redan letar efter | `tests/` |

## Mätningar (Node, MacBook, frö 7)

- **Fart:** ett helt kort dygn (25 726 steg) tog 1,7 s, alltså **≈ 15 000 steg/s**. Realtid kräver 30 steg/s, så en
  enda processorkärna kan köra **flera hundra hus samtidigt**. Ett långt dygn (~15 min, ~27 000 steg) spolas fram
  på ungefär 2 s.
- **Tillståndets storlek** (`JSON.stringify(S)`, långt dygn kl 17, 130 personer): **576 kB rått, 92 kB gzip**. Den
  största posten är `S.wl` (≈100 kB, väntelistor/historik) och sedan `S.log` (≈30 kB). Det mesta av resten är
  folket.
- Den största enskilda rutan har 130–135 personer i huset samtidigt.

Slutsatsen är att det är **billigt att köra simuleringen** och **dyrt att skicka hela tillståndet**. Det talar
för lockstep: då skickar servern bara några byte per åtgärd i stället för ≈90 kB per ögonblicksbild.

## Arkitekturerna

### A. Asynkront: samma dygn för alla (rekommenderas som första steg)
Servern delar ut dagens frö. Var och en spelar i sin egen webbläsare och skickar sitt resultat (siffrorna i
`STATS`, väntetider, kWh) när dygnet är slut. Eftersom spelet är deterministiskt kan servern **kontrollera
resultatet** genom att spela om dygnet i Node med spelarens åtgärdslogg. Fusk går då inte. Ligan
(`npm run league`) gör redan samma jämförelse mellan styrlogiker.
- Server: ett litet HTTP-API och SQLite.
- Ingen realtid, ingen desync-risk och ingen WebSocket.
- Passar dockhusprincipen: man jämför hur ens hus klarade samma kaos.

### B. Lockstep i realtid (rekommenderas för ”tillsammans”)
```
klient ──act {steg:n+D, namn, args}──▶ server (ordnar, stämplar)
klient ◀──tur {steg, [åtgärder]}────── server ──▶ alla klienter
```
- Servern är **klockan och ordningen**. Den skickar en tur med ett stegnummer, till exempel var 3:e steg
  (10 Hz), med de åtgärder som gäller i det steget. Klienterna kör simuleringen fram till senast bekräftade tur.
- En åtgärd får en fördröjning *D* (100–200 ms) så att den hinner fram till alla innan den gäller. Det märks inte
  i Tornet, eftersom ingenting kräver snabba reflexer.
- **Fart och paus** (`S.speed`, `S.paused`, ⏩ natten) blir rummets gemensamma inställningar och beslutas av
  servern. Kamera, följd person, språk, ljud och regissören förblir lokala för varje spelare.
- Bandbredd: några hundra byte per sekund och spelare.
- **Kontroll:** servern kör samma simulering i Node och skickar en kontrollsumma av tillståndet (t.ex. var 300:e
  steg). En klient som avviker märker det direkt.

### C. Auktoritativ server som strömmar tillståndet (avråds)
Servern kör huset, och klienterna ritar bara upp det. Det ger ingen risk för desync, och huset kan leva dygnet
runt även när ingen tittar. Men:
- hela tillståndet är ≈90 kB gzip, så det krävs deltakodning med mycket handarbete;
- ritkoden (`pixel*.js`, `render.js`, `hud.js`) läser `S` direkt, med referenser mellan personer och hissar. De
  objekten måste byggas upp igen på klienten varje gång;
- rörelser måste interpoleras mellan uppdateringarna.

Det är mycket arbete för något som lockstep redan ger. Det enda C tillför är ett **beständigt hus dygnet runt**,
och det går att få med B genom att servern kör huset och sparar en ögonblicksbild som nya spelare börjar från.

## Det som saknas (för B och särskilt steg 3)

1. **Spara och läsa in `S` (största jobbet).** `S` innehåller referenser mellan objekt (personer, hissar och
   tilldelningar), så det går inte att köra `JSON.parse(JSON.stringify(S))`. Det behövs ett format där referenser
   ersätts med id. Det behövs för spelare som kommer in sent i ett rum som har pågått i flera dygn (mjukt
   dygnsskifte betyder att det inte finns någon ren dygnsstart att spola från), för omstart efter desync och för
   beständiga rum. Typerna i `state.js` och `INIT`/`newStats()` gör att det går att göra systematiskt, och ett
   test kan kontrollera att *spara → läsa in → fortsätta* ger samma facit som att inte spara.
   *Genvägen* att spola fram med `fastForward` ur fröet och hela kommandologgen (≈2 s per spelat dygn) räcker
   inte för ett hus som lever dygnet runt – därför är det fas 3 i planen.
2. **Matematik som kan skilja mellan webbläsare.** JavaScript-tal räknas lika överallt för `+ − × ÷` och
   `Math.sqrt`, men **`Math.sin`, `Math.exp` och `**`/`Math.pow` är inte garanterade att ge exakt samma bitar** i
   V8 (Chrome, Node), JavaScriptCore (Safari) och SpiderMonkey (Firefox). I simuleringen finns `Math.sin` i
   `weather.js` och `**` i bland annat `sim.js` (`pace ** EMP_K`). De behöver bytas mot egna deterministiska
   varianter (polynom eller tabell), och en regel bör läggas till i determinismreglerna i CLAUDE.md. Ett test kan
   leta efter sådana anrop i simuleringsmodulerna, på samma sätt som `npm run lang` letar efter svenska ändelser.
3. **Gränssnittet ändrar några fält i `S` utanför `act()`:** `S.speed`, `S.paused`, `S.started` (input.js,
   hud.js, start.js) och UI-fält som `S.sel`, `S.hover`, `S.tags`, `S.rosterFilter` och `S.logFilter`. Det
   påverkar inte simuleringen idag (`S.sel` används bara för att markera `trackDirty` i people.js), men i
   multiplayer bör de flyttas ut ur `S` till ett lokalt UI-objekt. Fart och paus blir rummets inställningar via
   servern.
4. **`act()` behöver en kö per steg:** `queueAct(steg, namn, ...args)` och att `advance` kör de åtgärder som hör
   till ett steg innan steget. Allt annat i `actions.js` kan stå kvar.
5. **Vem bestämmer?** Med flera spelare kan två personer trycka på olika knappar på samma incidentkort. Det
   enklaste är att servern låter den första åtgärden gälla och att kortet visar vem som valde (”Anna valde
   Brandzon”). Driftchefens `playerChose` har redan stöd för att ett val gäller tills incidenten är över. En
   variant (inte vald: alla styr allt) är **roller**: en spelare har brand och el, en annan hissarna. Det passar dockhuset bättre än att alla
   trycker överallt.

## Hetzner

- **Maskin:** den minsta delade molnservern (2 vCPU, 4 GB RAM, i storleksordningen 4–5 €/mån; kontrollera aktuell
  prislista eftersom Hetzner har ändrat priserna flera gånger). Det räcker mer än väl för A och B: servern är ett
  relä med några hundra byte per sekund och spelare, och kontrollsimuleringen kostar ≈0,2 % av en kärna per rum.
  Trafik ingår i en mängd (terabyte) som Tornet aldrig kommer i närheten av.
- **Plats:** Helsingfors (`hel1`) ger lägst fördröjning från Sverige (~15–25 ms). Falkenstein och Nürnberg ger
  ~25–40 ms. Med lockstep och 100–200 ms inmatningsfördröjning spelar det ingen roll.
- **Programvara:**
  - **Node** (finns redan som beroende för testerna). Servern kan `import`a `src/sim.js` och `src/actions.js`
    direkt, så det blir **en och samma simuleringskod** på servern och i webbläsaren.
  - WebSocket via paketet `ws` (ett litet beroende) eller Nodes inbyggda klient/server, beroende på version.
  - **Caddy** framför Node, för automatiskt HTTPS-certifikat (Let's Encrypt). Det behövs eftersom sidan på
    GitHub Pages är HTTPS, och då måste WebSocket-anslutningen vara `wss://`.
  - `systemd`-tjänst, brandvägg (Hetzners molnbrandvägg: bara 22, 80 och 443), SSH med nyckel, automatiska
    säkerhetsuppdateringar (`unattended-upgrades`).
  - SQLite för resultaten (A) och rummens ögonblicksbilder.
- **Statiska filer:** spelet kan ligga kvar på **GitHub Pages**, så att servern bara sköter `wss://` och API:t.
  Då förblir enspelarläget oberoende av servern: går servern ner fungerar spelet ändå.
- **Domän:** behövs för HTTPS-certifikatet (en underdomän räcker), plus en CORS-/Origin-kontroll som bara
  släpper in sidan på GitHub Pages och localhost.

## Säkerhet och drift

- Servern tar bara emot åtgärder som finns i `ACTIONS`, med argument av rätt typ och inom rätt intervall (hiss-id,
  våningsindex). Det är samma lista som `PLAYER_ACTIONS` i testerna.
- Begränsa antalet åtgärder per sekund och spelare, antalet rum och antalet spelare per rum.
- Ingen inloggning i början: rumskod (”TORN-4821”) och smeknamn. Inga personuppgifter sparas, och därmed blir
  det inget GDPR-arbete utöver serverloggar.
- Rum som ingen har anslutit till på X timmar stängs (som `--auto-stop` i `serve.py`).
- Testerna kan utökas med en simulerad multiplayer: två `newSim` med samma frö och samma kommandoström, som
  kontrollerar att kontrollsummorna är lika i varje tur. Det är billigt i Node och fångar desync innan någon
  spelare märker den.

## Uppskattad arbetsmängd

| Del | Omfattning |
|---|---|
| A: frö för dagen, skicka och kontrollera resultat, topplista | liten (server ≈200 rader + panelblock) |
| Hetzner-maskin, Caddy, systemd, brandvägg | en kväll |
| Byta `Math.sin` och `**` mot deterministiska varianter, plus test | liten, men kräver `npm run golden` |
| Flytta UI-fält ur `S`, kö för `act()` per steg | liten–mellan |
| B: WebSocket-rum, turer, gemensam fart och paus, sena spelare via `fastForward` | mellan |
| Kontrollsumma från servern, test för desync | liten |
| Spara och läsa in `S` (beständiga rum, omstart efter desync) | **stor** – den egentliga tröskeln |
| Gränssnitt: huset i kontrollpanelen, vem som valde vad, omröstningen om natten | mellan |

## Besvarade frågor

*17 december 2026:*

1. **Vad är multiplayer?** Styra tillsammans.
2. **Hur länge lever huset?** Dygnet runt, även när ingen är inne.
3. **Mobilen?** Nej, bara dator. Mobilvyn är avvecklad (fas 0).
4. **Fart och paus?** Realtid, men de som är inne kan rösta om att spola fram natten (mer än hälften ja).
5. **Ett hus eller flera?** Ett enda hus för alla.
6. **Vem styr vad?** Alla får styra allt. Väljer två olika på samma kort inom 3 s gäller det första valet.
7. **Ett år utan att någon tittar?** Ska fungera: se *Kravet: ett år utan att någon tittar*.

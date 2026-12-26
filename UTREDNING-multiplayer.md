# Utredning: multiplayer i Tornet via en Hetzner-server

*16 december 2026. Underlag: koden på `main` (f58dc9c) och mätningar i Node.*

## Sammanfattning

Det går, och Tornet passar ovanligt bra för det. Simuleringen är **deterministisk**: samma frö plus samma
`act()`-anrop i samma steg ger samma hus. Därför behöver servern inte skicka huset till spelarna. Det räcker att
servern skickar **fröet och spelarnas knapptryck**, och varje webbläsare räknar fram samma hus själv
(*lockstep*). Den gemensamma Hetzner-servern (`thohig-server-hetzner`) räcker gott, eftersom servern nästan bara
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

*Beslut 17 december 2026: **enspelarläget tas bort.** Spelaren har inget eget hus i webbläsaren, utan Tornet är
det gemensamma huset på servern. Simuleringen körs fortfarande i webbläsaren (lockstep), men bara som en kopia av
serverns hus. Det tas bort när multiplayer släpps (fas 6–7). Fram till dess är spelet på GitHub Pages som idag.
Utvecklingen behåller ett lokalt läge utan server som spelarna inte ser: testerna, ligan, provspelningen och
länkarna `?seed=…&t=…&follow=…` som vakten och testerna skriver ut bygger på att ett hus kan köras för sig.*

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
| Något växer över dygnen (minne, ögonblicksbildens storlek) | **1 000 dygn** i följd i Node (`npm run year`, ≈12 min, eget kommando utanför check och CI) med tak på `saveState()` | 3 |
| Räknare som växer för evigt (`S.nextId` ≈ 10⁸ efter ett år, namn byggda på id) | id räknas med vanliga tal, aldrig `\|0`; namn byggs inte på id:t | 3 |
| `S.step` ≈ 10⁹ efter ett år, ≈2,1·10⁹ efter drygt två år | aldrig heltalsoperationer (`\|0`, `>>`) på steget; testet sätter steget nära 2³¹ och kör vidare | 4 |
| Ett tillstånd som fastnar (en hiss som aldrig lagas, en incident som aldrig tar slut, en evig kö) | **vakten i drift** (fas 5): servern kör reglerna ur `watcher()` | 5 |
| Omstarter, uppdateringar och full disk | äldre bilder går att läsa in (fas 3), säkerhetskopiorna roteras | 3, 7 |
| ”Medan du var borta” efter 35 000 dygn | en kort form: de största händelserna, rekorden och hur huset mår | 6 |

*Tillägg 18 december 2026:* huset byggs om efter **3 000 dygn** (`MAX_DAYS` i `server/house.mjs`, ≈ en månad i
realtid): kl 06 efter det sista dygnet börjar ett nytt hus med ett nytt frö på dag 1, och krönikan börjar om. Servern
går fortfarande ett år utan att någon tittar, men inget enskilt hus behöver klara mer än 3 000 dygn (prövat
med 5 000 dygn i följd, `npm run year -- --days=5000`).

Faserna är ordnade så att allt som kan göras och testas **lokalt utan server** kommer först (fas 0–4). Varje fas
håller `npm run check` grönt och kan committas för sig.

### Fas 0 – avveckla mobilvyn (klar 17 december 2026)
*Sedan 23 december 2026 finns `screenMode()`, `body.mob`/`body.land` och `renderMob` igen, som **Fönstret**: på telefonen
tittar man, men styr inte (se Besvarade frågor och `CHANGELOG.md`). Provspelningen fotograferar `mobil` och `tvären` igen,
och rutan om ett för litet fönster är borta.*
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

### Fas 1 – samma bitar i alla webbläsare (klar 17 december 2026)
- Byt `Math.sin` i `weather.js` (stormens byar, `windAt`) och `pace(h) ** EMP_K` i `sim.js` (`arrivalRate`) mot
  egna funktioner i `util.js` som bara använder `+ − × ÷` (t.ex. ett polynom för sin och en tabell eller ett
  polynom för potensen). Det är de enda ställena i simuleringen. `rng.js`, `util.js` och `config.js` använder inga
  sådana funktioner.
- Ett nytt test, ungefär som Slumpströmmar, som letar efter `Math.sin/cos/tan/pow/exp/log/atan2/hypot` och `**` i
  simuleringsmodulerna och fallerar om något hittas. Lägg till en rad i reglerna i CLAUDE.md (*Determinism*).
- Dygnen ändras något, så `npm run golden` behövs efteråt.
- *Byggt:* `dsin`, `dexp`, `dlog` och `dpow` i `util.js` (bara `+ − × ÷`, `Math.floor`/`Math.round`; avviker
  under 10⁻¹² från `Math`). Kontrollen är `tools/determinism.mjs` (`npm run determinism`, i quick och check): den
  följer importerna från `sim.js` och `actions.js` och larmar för `Math.sin/exp/log/pow …`, `**`, `Math.random`,
  `vrand`/`vpick` och väggklockan. Facits siffror ändrades inte.

### Fas 2 – kontrollsumma (klar 17 december 2026)
- `stateHash()` (ny modul `sync.js`) räknar en kontrollsumma, t.ex. FNV-1a, över det simuleringen räknar med:
  klockan, slumpströmmarnas lägen, hissarna, folket och incidenterna. Den utesluter `log`, `feed`, `fx`,
  `notices` och UI-fälten.
- Ett test kör två `newSim` med samma frö och samma slumpade spelaråtgärder (`PLAYER_ACTIONS`). Kontrollsummorna
  ska vara lika i varje tur. Ett annat test kontrollerar att samma kod i webbläsaren (`/tests.html`) ger samma
  kontrollsumma som Node för ett fast frö. Kör det för hand i Safari och Firefox, eftersom provspelningen bara
  har Chromium.
- *Byggt:* `stateHash()` i `sync.js` (två FNV-1a på 32 bitar, talen bit för bit, objekt som förekommer flera gånger
  som hänvisning; `UI_FIELDS` står utanför) och `streamStates()` i `rng.js`. Testet kontrollerar varje tur (3
  steg) över ett kort dygn och dygnsskiftet med slumpade spelaråtgärder, och ett annat att gränssnittets fält inte
  ändrar summan men sista biten på en person gör det. Kontrollsumman står i facit (`kontrollsumma` i
  `dayFingerprint`), så `/tests.html` jämför webbläsaren med Node. Testet hittade genast ett fel:
  `S.noticeId` nollställdes inte av `newSim` (och `S.lastInc.id` bygger på den).
- Kvar: köra `/tests.html` för hand i Safari och Firefox.

### Fas 3 – spara och läsa in huset (klar 18 december 2026)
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
- *Byggt:* `saveState()`/`loadState()` i `sync.js`. Varje objekt står en gång i en tabell och hänvisas till med
  nummer (delade objekt och cykler blir rätt), config-data sparas som sin sökväg (`SPOTS.3.2`, hissarnas `legs`),
  och NaN/±∞/−0/undefined har egna märken. Dygnets schema (`S.sched`) var closures och är nu data
  (`{ at, kind, arg }`, `SCHED_RUN` i sim.js). Bara `S`, slumpströmmarna och tempot ändras under dygnet; de andra
  variablerna på modulnivå är cacher. En bild kl 17 i det långa dygnet: ≈650 kB, ≈110 kB gzip; spara 5 ms,
  läsa in 11 ms.
- *Testerna:* spara → läsa in → fortsätta (18 sparningar mitt i brand, storm, flytt, linbrott, kaos …, med ett
  annat hus emellan) ger samma kontrollsumma varje sekund; 30 dygn i följd utan att bilden växer (tak 1 500 kB);
  äldre bilder i `tests/snapshots/` (`npm run snapshot`, en per `SAVE_VERSION`) läses in och går vidare, och testet
  larmar om en person eller hiss har fått ett fält som bilden saknar (höj `SAVE_VERSION`, skriv en översättning i
  `MIGRATIONS`). Fält som saknas i `S` får sitt värde ur `initialState()`.
- *Ett år:* `npm run year` (`tests/year.mjs`) kör 1 000 korta dygn med driftchefen och slumpen Normalt, sparar och
  läser in var 100:e dygn och larmar för en bild över taket, en hiss som inte är i drift, en incident som står kvar
  eller en person som är kvar i huset vid tre dygnsskiften i rad. Det tar ≈12 min och ligger därför utanför
  `npm run check` och CI.
  *Första körningen (18 december, frö 42):* 1 000 dygn på 11 min med 10 omstarter. Största bilden 519 kB, högst
  112 personer, slitage högst 0,94, `nextId` ≈110 000. Längst ur drift i ett sträck 0,97 dygn (X2), längst
  pågående incident en flytt på 3,4 korta dygn (≈20 min i verklig tid), och ingen person kvar över ett
  dygnsskifte. Inget växte och inget fastnade. Node-processens heap nådde ≈200 MB (med skräp som inte hunnit
  samlas in): mät minnet på servern innan `MemoryMax` sätts i fas 7.

### Fas 4 – åtgärder som gäller i ett bestämt steg (klar 18 december 2026)
- `S.step` (heltal) räknas upp i `step()`. `queueAct(steg, namn, ...args)` lägger åtgärden i en kö, och `step`
  kör stegets åtgärder först. Lokalt (utvecklingsläget, testerna) gäller åtgärden i nästa steg, vilket inte märks.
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
- *Byggt:* `S.step` och kön `S.acts` (sparas med huset), `queueAct(steg, vem, namn, …)` och `runActs()` först i
  `step` (actions.js). Gränssnittets `act()` (input.js) lägger åtgärden i nuvarande steg och kör den direkt när
  spelet står pausat. Fönstrets fält ligger i `LOC` (nya `local.js`): också `anim`, `camTarget`, `dismissed` och
  `trackDirty`, utöver listan ovan. Bussens och besökarens texter och loggrad görs i åtgärden; att följa besökaren
  sker genom `hooks.acted` hos den som lade till hen (`who`). Simuleringen når gränssnittet bara genom `hooks`
  (`pev` ersätter `S.sel` i people.js). Testerna: kön ger samma hus som direkta åtgärder, och åtgärderna körs i sitt
  steg och i den ordning de kom kring 2³¹.

### Fas 5 – servern (Node, ny mapp `server/`) (klar 18 december 2026)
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
- **Högst 50 samtidigt** (`MAX_PLAYERS` på servern). Alla som är inne både tittar och styr. Den 51:a får en ruta
  i stil med rutan för ett för litet fönster (”Tornet är fullt · du är nummer 3 i kön”) och kommer in när någon
  går. Den som inte har gjort något på 30 minuter får en fråga och släpper sin plats om ingen svarar, så att
  platserna inte tas av flikar som står öppna. Ett test ansluter 50 klienter mot en lokal server och
  kontrollerar att alla får samma kontrollsumma och att den 51:a hamnar i kön.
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
- **Den gemensamma serverns regler** (`docs/gemensam-server.md` i `thohig-server-hetzner`): tjänsten lyssnar bara
  på `127.0.0.1:8803` (nästa lediga port), tar bara emot `Origin` `https://thohig.github.io` (lokalt även
  localhost), har gränser per IP-adress (förbindelser, IPv6 per /64) och litar på `X-Forwarded-For` bara från
  127.0.0.1. IP-adresser hålls bara i minnet och sparas aldrig, inte heller i larmloggen eller felrapporterna.
  Hälsan `/tornet/halsa` svarar utan att ändra något: `{"spelare": n, "dag": d, "steg": s, "version": …}`.
  `caddy/installera.sh` väntar på `"spelare": 0` innan Caddy laddas om, men huset går vidare även då.
- Lokalt: `node server/index.mjs` på localhost och en post i `.claude/launch.json`. `serve.py` behöver inte
  ändras, eftersom spelet ansluter till servern i stället för att servern lämnar ut filerna.
- *Byggt:* `server/index.mjs` (spelarna), `server/house.mjs` (huset) och `server/ws.mjs` (WebSocket utan beroenden –
  inget `npm install` på servern), klienten `src/net.js`, kontrollen `src/actcheck.js`, nattens villkor
  `src/night.js` och kodens version `src/version.js`. Skillnader mot planen ovan:
  - En åtgärd gäller i **turens första steg**, inte i *nu + D*. Klienterna kör aldrig längre än serverns senaste
    steg, så alla har inte hunnit dit när turen kommer, och fördröjningen D behövs inte. Svarstiden blir högst en tur
    (100 ms) plus nätet.
  - En ny spelare får en **ny ögonblicksbild** från stegets början, gzippad i en binär ram (≈110 kB kl 17), inte den
    senast sparade plus loggen. Den sparas per steg, så att många som kommer in samtidigt delar samma bild.
  - Versionen är en kontrollsumma över simuleringsmodulernas källtext (`codeVersion`). Servern läser filerna, och
    klienten hämtar samma filer från sin webbserver. Fel version ger `reload`.
  - Vakten ligger i `tests/watch.js` (`makeWatcher`, och `stuckWatch` för det som fastnar, som också
    `npm run year` använder). Ett brott mot en regel larmar högst en gång per regel och dygn: en rad i
    `larm.jsonl`, en ögonblicksbild i `larm/` (högst 20) och driftchefen tillbaka från rasten om hen var på rast (en
    åtgärd i kön). **Inte byggt:** att servern lagar en hiss eller avslutar en incident själv. En tvingad lagning
    riskerar att bryta andra regler, och 1 000 dygn visade inget som fastnade. Larmloggen i gränssnittet hör till
    fas 6, och den dagliga kontrollen som skickar den vidare hör till fas 7.
  - Gränser: högst 8 förbindelser per IP-adress (IPv6 per /64) och 400 totalt, 4 åtgärder per sekund (10 i följd),
    meddelanden in högst 2 MB, och en klient som har mer än 8 MB i kö ut kopplas bort. En felrapport (klientens bild
    när den gled isär) sparas högst en gång per spelare och 10 minuter, och högst 20 ligger kvar. Varken IP-adresser
    eller namn sparas i rapporterna eller larmen.
  - Fart och paus i det gemensamma huset, och att klienten visar huset en bit efter servern, hör till gränssnittet i
    fas 6. `net.advance(dt)` kör ikapp när klienten ligger mer än 15 steg efter.
- *Testerna:* `npm run server-test` (quick, check och CI) startar en riktig server och prövar:
  - hälsan, Origin och fel version;
  - 50 inne, den 51:a i kön, och att den köande kommer in när någon går;
  - hela klienter i egna processer med samma kontrollsumma som servern, också den som kommer in mitt i;
  - åtgärderna i samma steg hos alla, och att fel form och för många stoppas;
  - omröstningen och att natten spolas i 12×, och den som inte svarar på frågan om hen är kvar;
  - en klient som glider isär med flit, och larmet;
  - `SIGKILL` och omstart: loggen spelas upp till exakt samma hus som klienten hade, steg för steg;
  - `SIGTERM`.
  Testet tar ≈15 s. Testet Åtgärdskontrollen i sviten kräver en form per åtgärd och att alla slumpade
  spelaråtgärder klarar kontrollen.
- Klienten prövades först bara i Node; webbläsaren kopplades in i fas 6 (`src/online.js`) och prövades där i Chromium
  mot en lokal server och sedan mot den riktiga. *Kvar:* `/tests.html` i Safari och Firefox (se fas 1).

### Fas 6 – gränssnittet (klar 18 december 2026)
- Ett nytt block i kontrollpanelen (`ORDER` i panels.js): gå in i huset, ditt namn, vilka som är där och
  omröstningen om natten (⏩ i uppspelningsraden blir ”föreslå” eller ”rösta ja/nej”). Valet sparas i
  `localStorage` som de andra inställningarna. Det finns inget eget hus: sidan ansluter till huset direkt.
- **Enspelarläget tas bort:** `start.js` startar inte längre ett eget `newSim` med frö och mjukt dygnsskifte, utan
  ansluter och läser in serverns ögonblicksbild. Spelarens val som rör simuleringen (styrlogik, slumpens nivå,
  driftchefen) sparas inte längre i `localStorage`, eftersom de hör till huset. Det lokala läget för utveckling
  (`?seed=`, provspelningen, `/tests.html`) står kvar men syns inte för spelare.
- **Servern nere:** sidan visar en ruta i stil med rutan för ett för litet fönster (”Tornet är stängt för
  tillfället”) och försöker ansluta igen. Huset fortsätter där det var när servern kommer tillbaka.
- **Slumpade namn, ingen fritext** (den gemensamma serverns regel): servern ger varje spelare ett namn ur en lista
  (”Anna”, ”Bo” …, som `NAMES` i config), och det står i kortet och driftradion. Spelaren kan slå om namnet men
  inte skriva ett eget, och det finns ingen chatt.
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

**Byggt** (18 december 2026, `src/online.js`):
- Sidan ansluter direkt. Adressen kommer från `?server=` (gäller bara när sidan själv körs lokalt eller adressen
  pekar på den egna datorn, `allowedServer` i `src/netsafe.js` – en länk till den utlagda sidan kan inte peka ut
  någon annans server), annars `<meta name="tornet-server">` (som fas 7 skriver in), annars `ws://<datorn>:8803/tornet` när sidan körs lokalt. **Utan adress visar sidan ”Tornet är stängt”**,
  så GitHub Pages ska inte få fas 6 före fas 7. `?seed=`, `?lokal`, provspelningen och testerna kör det lokala
  huset som förr (med paus, fart och frö).
- Rutorna (i stil med rutan för ett för litet fönster): ansluter, kön (”du är nummer N”), stängt (försöker igen
  efter 2, 4 … 30 s), uppdateras (en ny version laddar om sidan, högst två gånger på fem minuter per flik),
  ”Är du kvar?” och ”Du har gått” med en knapp för att gå in igen.
- Blocket ”Tornet tillsammans” efter uppspelningsraden: ditt namn och 🎲, vilka som är inne, omröstningen med
  ”Ja”/”Nej” och serverns svar (för många knapptryck, någon valde redan, vänta). Paus och fart finns inte, och ⏩
  föreslår, röstar ja eller slutar spola. Namnet sparas, och servern ger tillbaka det om det är ledigt.
- Vem valde: åtgärden körs med spelarens namn (`actingPlayer()` i actions.js), och beslutet får `who`. Kortet
  visar ”Anna bestämmer:”, driftradion ”👤 Anna valde: …”, och chefen svarar ”Okej – Anna bestämmer!”. Servern
  stoppar ett annat val av samma sak inom 3 s (`CHOICES`/`choiceKey` i actcheck.js, felkoden `chosen` med `by`).
- Medan du var borta: servern för krönikan (`kronika.json`, högst 400 dygn och totalsummor), och `welcome` har
  `away` för dygnen sedan det dygn klienten såg sist. Rutan visar dygnen, de betjänade, det som hände, det bästa
  dygnet, spelarnas val, larmloggen och slitaget.
- Styrlogiken, slumpen och driftchefen sparas inte i `localStorage` i det gemensamma huset, bara regissören.

### Fas 7 – på den gemensamma servern (klar 18 december 2026)
Tornet får ingen egen maskin. Det blir det sjätte spelet på den gemensamma servern i `thohig-server-hetzner`
(CX23 i Helsingfors, Ubuntu 26.04, Node 22, Caddy, `ufw`, trafikvakten), och följer mönstret där (*Att lägga
till fler spel*). **Allt i serverrepot ändras där och bara efter att du har sagt ja** – den här planen ändrar
inget i det repot.

**I serverrepot** (görs långt före resten, eftersom en omladdning av Caddy bryter alla spels WebSocket):
- porten `8803` i portlistan, vägen `/tornet*` i `caddy/Caddyfile` och kopian i `cloud-init.yaml`, utlagd med
  `caddy/installera.sh` när ingen spelar;
- `tornet` i `TJANSTER` i `trafik/servertrafik` och i `trafik/installera.sh`, och `/tornet/halsa` i `tyst()` i
  `caddy/installera.sh`;
- Tornet i tabellerna i `docs/gemensam-server.md`.

**I Tornets repo** (`deploy/`, som Ubåtssim och K-114):
- tjänsten `tornet` i systemd med `DynamicUser`, `Restart=always`, skydden, `MemoryMax=256M` (mät först: Node och
  ett hus med 50 anslutna), `CPUQuota=50%` (huset kostar under 1 % av en kärna), `IPAccounting=yes`, och
  `StateDirectory=tornet` för ögonblicksbilderna och kommandologgen i `/var/lib/tornet`;
- **tak på disken** (serverns regel): den senaste bilden, 7 dagliga och 12 månatliga, och kommandologgen bara
  efter senaste bilden – några MB, oavsett hur länge huset lever;
- `deploy/installera.sh` (går att köra igen, rör inte Caddy eller `ufw`) och utläggningsnyckeln `tornet-deploy`
  med ett tvingat kommando som bara godtar `src/`, `server/` och `package.json`, och lägger tillbaka förra
  versionen om den nya inte svarar på hälsan inom 15 sekunder;
- **bytet av version:** till skillnad från Ubåtssim och K-114 överlever huset ett byte (fas 3: spara, starta om,
  läsa in äldre bilder). `tornet-byt` byter när hälsan visar `"spelare": 0`, eller senast efter ett dygn (som
  reläet i Midsommarnattens tjuv). Klienterna tappar förbindelsen, ansluter igen och laddar om sidan om
  versionen skiljer.

**GitHub Pages med adress:** serverns adress (`<ip-med-bindestreck>.sslip.io`) får aldrig stå i ett repo. Tornet
byggs idag direkt från `main` utan byggsteg, så Pages måste gå över till en workflow i Actions som skriver in
variabeln `TORNET_SERVER` i sidan (som `K114_SERVER`) och, i samma körning, skickar servern med `TORNET_SSH_*`.
Servern och sidan kommer från samma commit, och servern läggs ut före sidan. En sida vars version inte är
serverns visar ”Tornet uppdateras” och försöker igen (Pages cachas 10 minuter).

**Det som serverrepot har kvar att göra blir viktigare** (*Kvar att göra* där): Tornet är det första spelet som
inte fungerar alls utan servern och som sparar något som inte går att göra om. Därför behövs **extern
övervakning** av `/tornet/halsa` med larm till telefonen, **säkerhetskopior** av `/var/lib/tornet` (t.ex.
Hetzners säkerhetskopior av hela servern) och **automatiska säkerhetsuppdateringar** med omstarter nattetid –
huset läses in från senaste bilden och fortsätter.

**Byggt i Tornets repo** (18 december 2026):
- `deploy/`: `tornet.service` (som ovan; uppmätt 70 MB utan spelare och 81 MB med 50 inne, 0,3 % av en processor,
  så `MemoryMax=256M` och `CPUQuota=50%`), `tornet-deploy` (det tvingade kommandot: ett paket med bara
  `package.json`, `src/`, `server/` och `tests/watch.js`, inga länkar, kontrollerat med `node --check` och en
  import), `tornet-byt` (som K-114:s, med pekarna `aktuell`/`forra` i `/opt/tornet`), `installera.sh`,
  `packa.sh` och `testa.sh` (`npm run deploy-test`, i CI: hela utläggningen på den egna datorn med en låtsad
  `systemctl`).
- **Bytet sker direkt, inte när ingen spelar** (ändrat mot planen ovan): huset sparas när tjänsten stoppas och
  läses in av den nya versionen, så ett byte kostar de inne ett par sekunders avbrott och en omladdning av sidan.
  Att vänta på `"spelare": 0` i upp till ett dygn skulle i stället låsa ute alla som laddar den nya sidan under
  tiden (fel version). Före bytet läggs en kopia av huset i `/opt/tornet/fore-byte`; svarar den nya versionen inte
  inom 15 s kommer den förra tillbaka **med kopian**, eftersom en ny version kan ha sparat huset i ett format som
  den förra inte läser.
- **Disken:** `arkiv/` har dygnets första bild de 7 senaste dygnen och månadens första de 12 senaste månaderna.
  Går `hus.json.gz` inte att läsa börjar huset från den nyaste i arkivet, och går inget att läsa startar servern
  inte alls (i stället för att börja ett nytt hus som skriver över det gamla).
- `.github/workflows/pages.yml`: efter Kontroll på `main` – servern (`TORNET_SSH_*`) före sidan, och sidan med
  `<meta name="tornet-server" content="wss://<namn>/tornet">` ur variabeln `TORNET_SERVER`. Ingenting körs
  förrän variabeln finns.
- Spelet pingar `/ping` bara på den egna datorn (GitHub Pages har ingen).

**Ordningen för att sätta i gång** (gjord 18 december 2026; samma ordning om servern byggs upp igen):
1. Serverrepot: porten, vägen, trafikvakten och `tyst()` (ovan); Caddyfile ut med `caddy/installera.sh` när
   ingen spelar, och trafikvakten med `trafik/installera.sh`.
2. En nyckel för utläggningen (`ssh-keygen -t ed25519 -f tornet-deploy -N ''`), och på servern som root
   `sh deploy/installera.sh "<publik nyckel>"` med filerna i `deploy/` bredvid.
3. I Tornets repo på GitHub: hemligheterna `TORNET_SSH_HOST`, `TORNET_SSH_KEY` (den privata nyckeln) och
   `TORNET_SSH_KNOWN_HOSTS` (`ssh-keyscan <ip>`), variabeln `TORNET_SERVER` (`<ip-med-bindestreck>.sslip.io`),
   och Settings › Pages › Source: **GitHub Actions**.
4. Pusha `main` (eller kör `pages` för hand): Kontroll, sedan servern och sidan. Kontrollera
   `https://<namn>/tornet/halsa` och spelet på https://thohig.github.io/tornet/.

**I gång sedan 18 december 2026:** Caddyfile med `/tornet*` lades ut 09:33 UTC, trafikvakten räknar `tornet`, och
första versionen kom genom `pages` 10:01 UTC (”utlagd: 1aac144aa75c”). Sidan på GitHub Pages går in i huset med
samma version och kontrollsummor som servern, och tjänsten använde 42 MB. Den första körningen fastnade i CI:
servern som `testa.sh` startar ärvde låset i `tornet-deploy` (`flock` finns på Linux men inte på macOS), så nästa
utläggning väntade i 600 s; låset stängs nu innan bytet startar. Kvar i serverrepot (*Kvar att göra* där):
säkerhetskopior av `/var/lib/tornet` och extern övervakning av `/tornet/halsa`.

### Omfattning
Fas 0 är en halv dag. Fas 1–2 ungefär en halv dag. Fas 3 är **det största enskilda jobbet** och tröskeln för hela
planen, några dagar. Fas 4 är en halv dag. Fas 5–6 är den egentliga multiplayer-delen, några dagar. Fas 7 är en–två
kvällar i Tornets repo, plus ändringarna i serverrepot.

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

*Anpassat 17 december 2026 efter `thohig-server-hetzner`.* Det finns redan en gemensam server, så Tornet behöver
ingen egen:

- **Maskin:** Hetzner Cloud **CX23** i Helsingfors (`hel1`): 2 delade vCPU, 4 GB minne, 40 GB disk, 20 TB
  utgående trafik i månaden. Den delas med Midsommarnattens tjuv, Kille, Ormtornet, Ubåtssim och K-114, som
  tillsammans får högst cirka 2 GB. Tornets hus kostar under 1 % av en kärna och några hundra byte per sekund och
  spelare, så det märks inte för de andra.
- **Programvara:** Node 22 och Caddy 2.6 finns redan (`cloud-init.yaml`). Servern `import`erar `src/` direkt, så
  det blir **en och samma simuleringskod** på servern och i webbläsaren. Node 22 har ingen inbyggd
  WebSocket-server, så servern behöver paketet `ws` (eller ett eget litet handskakningslager).
- **Namn och certifikat:** ingen egen domän. Servern heter `<ip-med-bindestreck>.sslip.io`, och Caddy hämtar
  certifikatet. Sidan ansluter till `wss://<namn>/tornet`. Byts serverns IP-adress måste alla spelens
  adressvariabler ändras, också `TORNET_SERVER`.
- **Statiska filer:** spelet ligger kvar på GitHub Pages, och servern sköter bara `wss://` och hälsan. Utan
  enspelarläge är servern huset: går den ner visar sidan att Tornet är stängt tills den är uppe igen.
- **Det som saknas för Tornet** står i fas 7: porten, vägen, trafikvakten, tjänsten, utläggningen och Pages med
  adress.

## Säkerhet och drift

- Servern tar bara emot åtgärder som finns i `ACTIONS`, med argument av rätt typ och inom rätt intervall (hiss-id,
  våningsindex). Det är samma lista som `PLAYER_ACTIONS` i testerna.
- Begränsa antalet åtgärder per sekund och spelare, och antalet spelare i huset (50, se fas 5).
- Inga konton och inga rumskoder: ett slumpat namn per spelare och ingen fritext (den gemensamma serverns regler).
  IP-adresser hålls bara i minnet. Inga personuppgifter sparas, och därmed blir det inget GDPR-arbete utöver
  serverloggar.
- Huset stängs aldrig. Det som skyddar ägaren är gränserna per IP-adress, taket på 50 spelare och trafikvakten
  (över 15 TB i månaden stoppas spelet som skickar mest).
- Sidan har en Content-Security-Policy (`<meta>` i `index.html`): bara sidans egna skript, inga inline-skript, och
  anslutningar bara till sidan själv och över WebSocket (`connect-src 'self' ws: wss:` i repot; vid bygget snävar
  `pages.yml` in den till serverns namn och den egna datorn). Det servern skickar görs dessutom ofarligt i `src/netsafe.js` innan det hamnar i panelen.
- Testerna kan utökas med en simulerad multiplayer: två `newSim` med samma frö och samma kommandoström, som
  kontrollerar att kontrollsummorna är lika i varje tur. Det är billigt i Node och fångar desync innan någon
  spelare märker den.

## Uppskattad arbetsmängd

| Del | Omfattning |
|---|---|
| A: frö för dagen, skicka och kontrollera resultat, topplista | liten (server ≈200 rader + panelblock) |
| Tornet på den gemensamma servern: port, väg i Caddy, trafikvakten, tjänst, utläggning, Pages med adress | en–två kvällar |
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
3. **Mobilen?** Man tittar men styr inte: sedan 23 december 2026 har telefonen Fönstret (bilden, en textrad och tre
   knappar). Den gamla mobilvyn avvecklades i fas 0. En telefon tar en av de 50 platserna.
4. **Fart och paus?** Realtid, men de som är inne kan rösta om att spola fram natten (mer än hälften ja).
5. **Ett hus eller flera?** Ett enda hus för alla.
6. **Vem styr vad?** Alla får styra allt. Väljer två olika på samma kort inom 3 s gäller det första valet.
7. **Ett år utan att någon tittar?** Ska fungera: se *Kravet: ett år utan att någon tittar*.
8. **Enspelarläget?** Tas bort när multiplayer släpps. Bara utvecklingen kör ett hus lokalt.
9. **Hur många samtidigt?** Högst 50, som alla tittar och styr. Fler hamnar i en kö. Med 50 inne krävs 26 ja för
   att spola fram natten.

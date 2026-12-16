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
   lika. Det kräver att tillståndet `S` kan sparas och läsas in (se *Det som saknas*).

## Valt: styra tillsammans – plan

*Beslut 16 december 2026: målet är steg 3, att alla i rummet kan styra. Steg 1 och 2 byggs inte som egna
lägen men ingår i vägen dit.*

Utgångspunkten är **kvällsrum**: ett rum lever så länge någon är ansluten. En spelare som kommer in sent spolar
fram från fröet och rummets kommandologg (≈2 s per spelat dygn). Beständiga rum som lever dygnet runt kräver att
`S` kan sparas och läsas in. Det är fas 7 och kan vänta.

Faserna är ordnade så att allt som kan göras och testas **lokalt utan server** kommer först (fas 1–3). Varje fas
håller `npm run check` grönt och kan committas för sig.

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

### Fas 3 – åtgärder som gäller i ett bestämt steg
- `S.step` (heltal) räknas upp i `step()`. `queueAct(steg, namn, ...args)` lägger åtgärden i en kö, och `step`
  kör stegets åtgärder först. I enspelarläget gäller åtgärden i nästa steg, vilket inte märks.
- **Gränssnittet slutar skriva i `S`:** `S.speed`, `S.paused`, `S.started`, `S.sel`, `S.hover`, `S.hoverDoor`,
  `S.tags`, `S.rosterFilter`, `S.logFilter` och `S.followHold` flyttas till ett lokalt objekt (`UI` i
  panels.js eller `VIEW`). Det gäller också `log(…)` och `S.fx.push(…)` i input.js (bussen och besökaren). De
  flyttas in i åtgärden, så att texten och ”+1!” uppstår i steget där åtgärden gäller, hos alla spelare.
- `act('bus')` och `act('visitor', …)` är de enda vars returvärde gränssnittet använder (input.js:83, :98). Det
  returvärdet finns inte längre när åtgärden skickas över nätet, och feedbacken görs i stället i åtgärden enligt
  ovan.
- Ett test kontrollerar att en åtgärd via kön ger samma dygn som samma åtgärd direkt i samma steg.

### Fas 4 – servern (Node, ny mapp `server/`)
- WebSocket-server (`ws`) som importerar `src/` direkt. Rum med kod (”TORN-4821”), frö, kommandologg och en egen
  kopia av simuleringen.
- **Servern är klockan:** den skickar turer med 10 Hz (`{tur, steg, åtgärder[]}`). Klienten kör simuleringen
  fram till senast mottagna steg och aldrig längre. Det betyder att **fart och paus bestäms av servern**: ”snabbare”
  är fler steg per tur, och ”paus” är att servern slutar skicka turer. Knapparna för fart, paus och ⏩ natten
  skickas till servern i stället för att ändra lokalt. Regissörens slowmo och hjälpens paus blir lokala och
  påverkar inte rummet.
- En åtgärd från en spelare gäller tidigast i steget *nu + D* (≈150 ms). Servern kontrollerar namnet mot
  `ACTIONS` och argumenten (typ, hiss-id, våningsindex), begränsar antalet åtgärder per sekund och stämplar vem
  som gjorde den.
- Var 300:e steg skickar servern sin `stateHash()`. En klient som avviker laddar om rummet (spolar fram igen) och
  skickar en felrapport med frö och steg, i samma format som `?seed=…&t=…`, så att felet kan spelas upp igen
  lokalt.
- Ny spelare: får frö, tempo, kommandologg och aktuellt steg och spolar fram med `fastForward`.
- Lokalt: `node server/index.mjs` på localhost och en post i `.claude/launch.json`. `serve.py` behöver inte
  ändras, eftersom spelet ansluter till servern i stället för att servern lämnar ut filerna.

### Fas 5 – gränssnittet
- Ett nytt block i kontrollpanelen (`ORDER` i panels.js): skapa rum, gå med via kod, smeknamn och vilka som är
  med. Valet sparas i `localStorage` som de andra inställningarna.
- Allt i `ACTIONS` delas av rummet: styrlogik, driftchefen, slumpens nivå, framkalla, kaosknappen (fortfarande en
  gång per dygn för hela rummet) och incidentkortens val.
- **Vem valde:** `playerChose(key, text, o)` får spelarens namn (`o.who`), och kortet och loggen visar det
  (”Anna valde Brandzon”). Om två spelare väljer olika för samma incident inom 3 s gäller den första, och servern
  släpper inte igenom den andra. Efter det gäller den senaste, som idag.
- Mobilen går med som åskådare (den styr ändå inte).
- Alla nya texter skrivs på svenska med engelska mallar i `lang-en.js`. Kör `npm run playtest` efter
  ändringarna.

### Fas 6 – Hetzner
Minsta molnservern i Helsingfors, Caddy för `wss://` på en underdomän, `systemd`, molnbrandvägg (22/80/443) och
Origin-kontroll som bara släpper in GitHub Pages och localhost. Spelet ligger kvar på GitHub Pages.
Enspelarläget fungerar utan servern.

### Fas 7 – senare: beständiga rum
Spara och läsa in `S` med id i stället för referenser, plus ett test som kontrollerar att *spara → läsa in →
fortsätta* ger samma kontrollsumma som att inte spara. Då kan servern köra huset dygnet runt, och nya spelare
behöver inte spola fram.

### Omfattning
Fas 1–3 är ungefär en dag och ändrar inget i spelupplevelsen. Fas 4–5 är den egentliga multiplayer-delen, några
dagar. Fas 6 är en kväll. Fas 7 är det största enskilda jobbet och behövs först när rummen ska leva längre än en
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
   *Kortsiktig genväg:* en spelare som kommer in sent spolar fram med `fastForward` ur fröet och hela
   kommandologgen. Det tar ≈2 s per spelat dygn, vilket fungerar för kvällsrum men inte för rum som pågår i en
   vecka.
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
   variant är **roller**: en spelare har brand och el, en annan hissarna. Det passar dockhuset bättre än att alla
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
| Gränssnitt: rummet i kontrollpanelen, vem som valde vad, roller | mellan |

## Öppna frågor till dig

1. Vad är multiplayer för Tornet: **jämföra** (samma dygn), **titta tillsammans** eller **styra tillsammans**?
   Svaret avgör om det räcker med A eller om B behövs.
2. Ska ett rum vara ett **kvällspass** (spolning från fröet räcker) eller ett **hus som lever dygnet runt** (då
   behövs spara och läsa in `S`)?
3. Ska mobilen, som idag bara tittar, kunna gå med i ett rum som åskådare? Med B blir det gratis.

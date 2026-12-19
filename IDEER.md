# Idéer till spelet

Idéer som vi har pratat om men inte byggt. Stryk det som blir gjort eller som du inte vill ha. De tekniska förbättringarna står i `TODO.md`.

Pannrummet, fönsterputsaren som fastnar, hunden som rymmer, vattenläckan, Hiss-O-Matic som kraschar, tåget i tunneln, panik i hissen, firmafesten och rulltrappan som stannar är byggda (se `CHANGELOG.md`). En ny olycka byggs som de: `act('trigger', …)`, en plats i dygnets tidtabell (`chooseIncident` i incidents.js) med förvarning, ett steg i Murphys lag (`STEPS` i chaos.js), en egen slumpström, ett beslut i `chief.js` med skäl och `chiefLine(nyckel, …)` på kortet, `incidentOver()` när den är över och poäng hos regissören. Behövs vaktmästaren: `callJanitor` i crew.js.

## Byggt och tillbakarullat

Byggdes 27–28/11 men rullades tillbaka (se `CHANGELOG.md`, 2026-11-28). Koden finns i git om något ska tillbaka:

- **Kalendern** – datorns datum, årstid, veckodag (färre i huset på helgen) och solen i Stockholm (`f10c4c4`).
- **Skywalken till granntornet Kronan** – grannar över bron, lunch i Kronan, utrymning över bron, Kronans hissar som kraschar och höjdskräck mitt på bron (`add8848`, `dd47cc9`).
- **Två vyer** – Våningarna (rummen, inga hissar) och Hissarna (schakten) (`879c826`, `1ce30ff`).

## Multiplayer

- **Styra tillsammans** – rum där alla spelare kan styra samma hus, med lockstep via en Node-server på Hetzner. Huset lever dygnet runt på servern, och spelet görs bara för dator (mobilvyn avvecklas). Utredning och plan i åtta faser (0–7): `UTREDNING-multiplayer.md` (16–17/12). Fas 0–4 går att bygga lokalt utan server; fas 3 (spara och läsa in `S`) är det stora jobbet.
- **Vyn 🏢 Huset – en samlad kontrollpanel** (19/12) – en vy i `VIEWS` som ersätter blocket 🎛️ Styrning och vyn ⚙️ Inställningar; Tornet tillsammans krymper till en rad som öppnar den. Avdelningarna:
  - **Inne nu** – du (🎲 Nytt namn), de andra, omröstningen om natten.
  - **Huset – gäller alla** – driftchefen (sköter huset / rast), styrlogiken, slumpen, felknappar, underhåll. Under varje val: vem som ändrade senast och när. (Byggt med `S.setBy` och `playerSet` i chief.js, eftersom `S.chief.log` börjar om varje dygn.)
  - **Ditt fönster – bara du** (`LOC`, `localStorage`) – regissören (klipper åt mig / jag har kameran, ev. slowmo), ljudet delat i effekter, husmusiken och kassetten i hissen, namnbrickor, språket. Genvägarna (A, M, T, S) och 🎬 i uppspelningsraden finns kvar.
  - **Vem gjorde vad** – spelarnas val och det de framkallat, med hur det gick (`outcome`).
  - **Krönikan och hälsan** – dag n av `MAX_DAYS`, dygnets incidenter, slitaget per hiss, vaktens larm; servern skickar krönikan löpande (som `away`), inte bara när man kommer in.
  - Ingen omröstning om inställningarna, inte heller om driftchefens rast: **bara en spärr på servern** – samma gemensamma inställning kan ändras högst en gång per ~30 s (”Grå Ugglan bytte just – vänta lite”).
  - I det lokala huset (`?lokal`, `?seed=`) samma vy utan Inne nu, Vem gjorde vad och märket ”gäller alla”.
  - Byggordning: ~~1) vyn, flytten och `who` på alla gemensamma val, 2) spärren, 3) krönikan löpande, 4) driftcentralen på P1 i bilden visar spelarnas namn och öppnar vyn~~ (byggt 19/12, se `CHANGELOG.md`).
  - Kvar från steg 1: det spelarna framkallar (brand, storm …) står inte i Vem valde vad – bara besluten och inställningarna.

## Fler olyckor att fundera på

Inga just nu.

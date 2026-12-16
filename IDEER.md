# Idéer till spelet

Idéer som vi har pratat om men inte byggt. Stryk det som blir gjort eller som du inte vill ha. De tekniska förbättringarna står i `TODO.md`.

Pannrummet, fönsterputsaren som fastnar, hunden som rymmer, vattenläckan, Hiss-O-Matic som kraschar, tåget i tunneln, panik i hissen, firmafesten och rulltrappan som stannar är byggda (se `CHANGELOG.md`). En ny olycka byggs som de: `act('trigger', …)`, en plats i dygnets tidtabell (`chooseIncident` i incidents.js) med förvarning, ett steg i Murphys lag (`STEPS` i chaos.js), en egen slumpström, ett beslut i `chief.js` med skäl och `chiefLine(nyckel, …)` på kortet, `incidentOver()` när den är över och poäng hos regissören. Behövs vaktmästaren: `callJanitor` i crew.js.

## Byggt och tillbakarullat

Byggdes 27–28/11 men rullades tillbaka (se `CHANGELOG.md`, 2026-11-28). Koden finns i git om något ska tillbaka:

- **Kalendern** – datorns datum, årstid, veckodag (färre i huset på helgen) och solen i Stockholm (`f10c4c4`).
- **Skywalken till granntornet Kronan** – grannar över bron, lunch i Kronan, utrymning över bron, Kronans hissar som kraschar och höjdskräck mitt på bron (`add8848`, `dd47cc9`).
- **Två vyer** – Våningarna (rummen, inga hissar) och Hissarna (schakten) (`879c826`, `1ce30ff`).

## Multiplayer

- **Styra tillsammans** – rum där alla spelare kan styra samma hus, med lockstep via en Node-server på Hetzner. Utredning och plan i sju faser: `UTREDNING-multiplayer.md` (16/12). Fas 1–3 går att bygga lokalt utan server.

## Fler olyckor att fundera på

Inga just nu.

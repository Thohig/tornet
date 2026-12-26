# Ändringar

## 2026-12-26 – dokumentationen genomgången mot koden
- **CLAUDE.md:** en tabell över testerna och verktygen (`tests/`, `tools/`), raderna `lang-en.js`, `prof.js` och `scoreData.js`, regeln om importer utan `scenery` (som inte finns), `sweepDir`/`sweepStop` på rätt plats (crash.js), att Kontroll också kör `npm run deploy-test`, och git-krokens `SKIP_UI=1`.
- **README:** det gemensamma huset (ett hus för alla, 50 inne, omröstningen om natten), `npm run server` och `?lokal`, kommandona som saknades (`server`, `server-test`, `year`, `snapshot`, `lang`, `determinism`), telefonens ⏩ och att provspelningen fotograferar telefonen i stället för ett för litet fönster.
- **IDEER.md och UTREDNING-multiplayer.md:** multiplayer och vyn Huset står som byggda, och fas 0 säger att telefonen har Fönstret sedan 23/12.
- **Modulhuvuden:** `lang.js` (språket följer webbläsaren) och `pixel.js` (ingen ”tecknad grafik” längre).

## 2026-12-23 – Fönstret: titta på Tornet i telefonen
- **Fönstret** (`body.mob`, `screenMode()` i view.js) ersätter rutan som bad om ett större fönster: bilden fyller skärmen, och under den finns en textrad (vad regissören visar, driftchefens beslut, den du följer eller radion) och knapparna paus, 🎬 och ljudet, och ⏩ på natten (`renderMob` i panels.js). Raden har fast höjd, så bilden ändrar aldrig storlek. På tvären är knapparna en kolumn till höger. Styra gör man på datorn. I det gemensamma huset finns ingen paus.
- **Kameran:** en hiss som följs läggs till höger i bilden i stället för i mitten (`keepCar`), så att hallen och de som väntar syns. Gäller alla fönster som är smalare än bilden.
- 🎬 tar regissören tillbaka direkt när du följer någon eller har dragit i bilden. Skärmen hålls tänd medan spelet går, i webbläsare som kan det. Hjälpen (?) är kort på telefonen och har språkbytet.
- **Rättat:** ett språkbyte i det lokala huset (`?seed=`, `?lokal`) visade rutan ”Ansluter till huset …” över spelet (`repaintOnline`).
- Provspelningen fotograferar telefonen stående och på tvären.

## 2026-12-22 – efter utläggningen: prövat på riktigt, och fyra småsaker
Utläggningen av de två omgångarna ovan är bekräftad: huset på servern gick vidare på dag 412 genom båda bytena (migreringen till `SAVE_VERSION` 2 höll mot det riktiga huset), och sidans CSP är prövad i WebKit (Safaris motor) och Chromium utan brott – typsnittet, panelens stilattribut, ljudet och WebSocket-anslutningen. Firefox är inte prövad. Provspelningens bilder har nytt facit (dygnen har flyttats av buggjakterna), och `npm run year` gick igenom 1 000 dygn.
- **Säkerheten:** den utlagda sidans CSP tillåter bara WebSocket mot husets server och den egna datorn – `pages.yml` snävar in `connect-src` vid bygget (i repot står `ws: wss:` kvar, för huset på `ws://<datorn>:8803`).
- **Gårdagens sammanfattning:** fönstrets sparade dygn är märkta med huset (husets frö): ett fönster som hamnar i ett nytt hus med samma dagnummer visar husets sammanfattning, inte sin gamla.
- **Förvarningen för gondolen:** knappen ”visa” går till gondolen där den hänger på fasaden, inte till taket (`showCleaner` i input.js).
- **Städat:** `hAfter` ligger i `config.js` bredvid `timeScale` i stället för i `tour.js`.
- **Testerna:** servertestet om namnet förra gången föll när det slumpade namnbytet strax före råkade ta just det namnet; det väljer nu ett namn som är ledigt.
- **Nödläget:** en hiss som vänds tillbaka till våningen den nyss lämnade utan stopp emellan (expressen efter en brandåterkallning som blir zonläge) stannar där – förut släpptes stoppet 0,001 våning före målet och den gled förbi med passagerarna (`sweepStop` i crash.js). Hittat av vakten över 1 000 dygn med en turistbuss per dygn; `orphanHold` och turen i `stuckWatch` larmade aldrig där.

## 2026-12-22 – efter buggjakten: det som blev kvar, och en CSP
- **Säkerheten:** sidan har en Content-Security-Policy (`index.html`, `tests.html`): bara sidans egna skript, inga inline-skript, och provspelningen räknar brott mot den som fel. `mistakes`, `maint` och `roll` ur en länk släpps bara igenom med giltiga värden (`SETTING_VALUES` i repro.js).
- **Stadsturen:** turen står i vaktens lista över det som kan fastna över dygnen, och avgångstiden flyttas vid det mjuka dygnsskiftet (`tourRoll`).
- **Firmafesten:** driftchefen låter varuhissen vara också när en bokad flytt börjar innan festen är slut och gästerna har hunnit hem (`PARTY_HOME_S`).
- **Gårdagens sammanfattning:** `S.yesterday` bär styrlogiken, temperaturen, den mest slitna hissen, chefens beslut och siffrorna från dagen innan, så sammanfattningen är hel också för den som inte var med vid dygnsskiftet.
- **Dokumentationen:** `?server=` gäller bara när sidan körs lokalt (CLAUDE.md, UTREDNING-multiplayer.md).

## 2026-12-22 – en buggjakt till: 28 fynd
Koden granskades en gång till i sex delar, varje fynd prövades av en oberoende granskare och rättades sedan. Facit är nytt (ankomsterna, tågets klump och omfördelningen flyttar dygnen), och `SAVE_VERSION` är 2.
- **Säkerheten:**
  - `?server=` gäller bara när sidan själv körs lokalt – en delad länk kan inte längre peka den utlagda sidan mot en främmande server.
  - Det som kommer från servern görs ofarligt innan det visas (`cleanMsg` i nya `netsafe.js`: tal, kort text och bara kända sorter), informationsrutornas knappar och verktygstipsen escapas (`attr`, `hintText` i util.js), och `?tempo=constructor` och liknande släpps inte igenom.
- **Servern:**
  - Arkivets bilder sorteras rätt: månadens första bild räknas som månadens äldsta, inte den nyaste.
  - En anslutning som stängs redan under uppkopplingen ligger inte kvar bland anslutningarna.
  - Alla meddelanden har en gräns per anslutning, och namnbyten en egen spärr.
  - En länk med ett klockslag eller en tid som inte går att spola till hänger inte fönstret: `h` gäller 6–30 och spolningen stannar vid dygnsskiftet.
- **Folket och hissarna:**
  - Ankomsterna dras varje steg också under en brand och i ett fullt hus, så att alla styrlogiker ser samma dygn även efter en brand.
  - Tåget som stått i tunneln kommer med dem som samlats längs linjen (`S.trainOwed`), i stället för att räkna med takten när det väl kommer.
  - En besökare vars mål har stängt får inte behålla ärendet dit (”Kvällspass på Svettis” på väg till radion).
  - Varuhissen blir inte brandhiss med folk ombord utan att de släpps av först.
  - En hiss som väntade på nattservice står inte kvar ur trafik när teknikern utrymdes under en brand; vakten har en regel för det (`orphanHold`).
  - Ingen hiss parkerar på en spärrad våning i brandzon, och den som avstod en trång hiss omfördelas inte tillbaka till den.
  - Arbetsledarens skäl skriver hissens namn rätt (”H1”, inte ”h1”).
- **Incidenterna:**
  - Stadsturen tar alltid slut: den som hamnat på fel våning efter en kupp eller brand skickas efter gruppen, och vägen till nästa stopp har en tidsgräns.
  - Räddningen av fönsterputsaren väntar när Hasse utrymts ur gondolen, i stället för att flytta honom dit han inte är.
  - Driftchefen räknar bara en pågående flytt som att varuhissen är upptagen när festens ballonger ska upp.
  - Väljer spelaren själv Rusning är styrlogiken spelarens och sparas.
- **Gränssnittet och bilden:**
  - Spårlappen visar rollen för brandmän, räddare, pudeln och hundfrisören (inte ”undefined”).
  - Förvarningens rad har en egen text och plats för alla incidenter, ur registret i incui.js.
  - Gårdagens sammanfattning går att öppna också när fönstret inte själv var med vid dygnsskiftet (ur `S.yesterday`).
  - ”Spårar …”, nedfirningen från panoramahissen och ambulansknappens tips översätts.
  - Våningsdisplayen visar ”TB” (typsnittet saknade B), släckningens förlopp börjar på noll, och den som tar rulltrappan går till rulltrappan i bilden.

## 2026-12-22 – en buggjakt genom hela koden
Hela koden granskades del för del, och varje fynd prövades innan det rättades. Simuleringen och servern har fått tester för rättningarna. Facit är nytt: framför allt de fyra första punkterna under Folket och hissarna flyttar dygnen.
- **Servern och det gemensamma huset:**
  - Servern faller inte längre när en nekad WebSocket-anslutning kopplas ner innan svaret har gått fram.
  - Efter en utläggning anger sidan versionen på den kod den faktiskt kör, hämtar den nya koden förbi webbläsarens cache och laddar om först när webbplatsen har den; tre felaktiga kontrollsummor i rad ger också en omladdning.
  - Ett nätavbrott medan sidan räknar ut sin version lämnar den inte längre på ”Ansluter till huset” – den försöker igen.
  - Rutan ”ÄR DU KVAR?” visas inte längre direkt när man går in igen efter att ha varit borta.
  - Två spelare som samtidigt slår på auto-räddningen eller tar samma hiss ur drift tar inte längre ut varandra, och två motstridiga val om en hiss räknas som ett val där det första gäller.
  - Omröstningen om natten räknar ner sekunderna i panelen.
  - En åtgärd körs på servern precis som den skickas till klienterna (−0 blir 0), så att en egenbyggd klient inte kan få alla att glida isär.
  - Tomma delramar sparas inte på servern, och ett meddelande i över tusen delar stänger anslutningen.
  - Ett nytt hus visar bara sina egna larm i krönikan och i ”Medan du var borta”.
  - En halvskriven rad i larmloggen hoppas över i stället för att stänga ute alla spelare.
  - Texterna som flyter upp i bilden samlas inte längre på hög på servern.
  - Gränsen per adress gäller en hel /64 också när IPv6-adressen är förkortad.
  - Går huset inte att spara fäller det inte servern: felet loggas, den förra ögonblicksbilden och loggen gäller vidare och ett nytt försök görs efter en halv minut.
- **Folket och hissarna:**
  - Den som måste kliva av en trasig hiss fortsätter samma resa: receptionisten och flyttgubbarna går inte längre hem bara för att målet råkar vara deras utgång.
  - När en hiss tas ur drift (avstängd, överhettad, vind, vatten) tar den som väntar på den eller är på väg till kön en annan väg när tålamodet är slut, i stället för att gå i trappan genom hela huset – ett avbrott på några sekunder skickar inte iväg någon som nyss ställt sig i kön.
  - Personalen åker runt varuhissen när den går i oberoende drift på flyttdagen, i stället för att vänta på den och sedan gå.
  - Städaren och vaktmästaren som ställt undan lasten planerar om resan och byter mellan de vanliga hissarna, i stället för att gå i trappan.
  - Den som kommer med bil räknas inte längre som åkande i rulltrappan, varken i statistiken, dagboken eller valet av däck på expressen.
  - Den som fått resan avkortad av brandzonen och sedan måste ut ur en trasig hiss skickas inte ner i trappan vid nästa vanliga hissbyte.
  - Med styrlogiken Knappar räknas fel knapp i korgen i korgens lägen: i dubbeldäckarna trycker ingen längre 'fel' på samma stopp som målet, och en knapp som redan lyser räknas inte.
- **Incidenterna: turen, branden, stormen och räddningarna:**
  - En turist på Stadsturen som svimmar ligger kvar tills ambulansen kommer, och guiden går vidare med resten av gruppen (tidigare reste sig patienten och åkte med, så att ambulansen åkte tom).
  - En varuhiss som är avstängd, blöt av vattenläckan, kapad eller på väg till service blir inte längre brandhiss – brandmännen springer direkt upp och hinner släcka.
  - Driftchefen berättar planen för varje flytt, inte bara för husets första.
  - När två motorer är överhettade samtidigt skrivs utfallet bara in på beslutet om den hiss som har svalnat.
  - Ett vajerlarm från stormen följer inte längre med till hissens nästa fel när korgen fastnar på fasaden, tvärstannar eller går sönder av något annat.
  - När fönsterputsarens gondol har vevats bort från en lastlucka kliver Hasse in genom luckan den hänger vid nu, inte genom den gamla.
  - Har räddningstjänsten börjat fira ner Hasse görs det klart innan metoden kan bytas, och de andra knapparna på kortet är avstängda så länge.
  - Ingen firas ner från panoramahissen när räddarna har fått lämna taket vid brand – repet riggas om när de är tillbaka.
  - Står det ett tåg inne vid stängningsdags tar det med sig folket innan sista tåget räknas som gått.
  - Stormens sammanfattning säger inte längre att blixten slog ut strömmen när den redan var borta.
- **Incidenterna: festen, kuppen och rundvisningen:**
  - Firmafesten: gästerna lämnar sin plats på kontoret när de går till festen, och varje dygnsskifte gör platser utan innehavare lediga igen – kontoren fylls inte längre av spökplatser.
  - Den som har svimmat ligger kvar tills ambulansen kommer: varken firmafesten eller kuppen tar med sig patienten.
  - Kuppen: den som kommer till huset när polisen har spärrat av vänds i dörren i stället för att bli gisslan.
  - Rundvisningen fastnar inte längre om vikarien Kicki hinner gå hem under ett brandlarm: den börjar när nästa receptionist är i huset, annars rings Kicki in igen.
  - Vaktmästaren får inte både ett uppdrag och nycklarna till rundvisningen: någon annan låser upp eller tar uppdraget.
  - Brand under kuppen: rånarna väntar vid skåpbilen tills det är släckt och går sedan tillbaka, i stället för att gå hem och ändå räknas som gripna.
  - Kuppen på kvällen: gisslan går till Sky Café och stannar där även när det har stängt.
  - Huset går att spara mitt i rundvisningens omvägar: S.visning.detour innehåller bara data, så servern kraschar inte längre på ögonblicksbilden.
  - Ljudorden VOFF!, PLASK!, OJ!, FATAL ERROR och BLÅ SKÄRM ritas på våningen där det händer i stället för ovanför taket.
- **Gränssnittet, bilden och ljudet:**
  - + och − ändrar farten åt rätt håll även på ett svenskt tangentbord (tecknet räknas, inte tangentens plats).
  - Webbläsarens kortkommandon (Ctrl/Cmd+S, zoom, sök …) påverkar inte längre spelet, och en nedhållen tangent slår inte om något flera gånger.
  - I det gemensamma huset flyttas bara kameran för den som beställde rundvisningen.
  - Länken till ett block, som Framkalla, stänger den öppna vyn och fäller ut blocket i samma klick även när man följer något.
  - Bilden scrollar inte längre av sig själv när musknappen har släppts utanför bilden.
  - Övre korgen på dubbeldäckarna X1 och X2 går att klicka på.
  - Sammanfattningen skiljer dina beslut från de andra spelarnas i det gemensamma huset och visar vem som valde.
  - + och − medan natten spolas fram stegar från farten man hade innan.
  - Den som firas ner från panoramahissen har text på raderna LÄGE och LOGIK.
  - Folk i en hiss med linbrott, eller som fastnat mellan två våningar, står som instängda i panelen.
  - Hisspanelen säger när hissen är stoppad av vattenläckan, kapad av rånarna eller står still under en omstart, i stället för VILAR.
  - Registret och stamgästernas rad i sammanfattningen är helt på engelska i den engelska versionen.
  - En öppen vy (loggen, registret, Huset) stängs inte längre vid varje replik i rundvisningen.
  - En länk med ?seed= och inställningar skriver inte över spelarens sparade val.
  - Spelets tangenter gör inget bakom den öppna hjälprutan.
  - Snön är lika tät i hela bilden även när kameran flyttar sig upp eller ner.
  - Linorna och motvikten syns i schaktet även när korgen är utanför bilden.
  - Larmet ringer inte längre för gamla incidenter när ljudet slås på.
  - Hissar som stoppats av vattenläckan är grå och har skylten STOPPAD – VATTEN.
  - Ramen runt hissen man väntar på markerar rätt däck på dubbeldäckarna.
  - Den man följer markeras i rulltrappan i stället för vid korridoren.
  - Under utrymningen efter ett linbrott pekar markören på rätt person, även på den som klättrar på stegen.

## 2026-12-19 – engelska som standard utanför Sverige
- Spelet startar på svenska i en webbläsare som är inställd på svenska (`navigator.language`) och annars på engelska. Den som själv har valt språk med flaggorna behåller sitt val, och `?lang=sv`/`?lang=en` går före allt (start.js).

## 2026-12-19 – lättare att hitta
- README:n är nu på engelska och börjar med länken till spelet, en skärmbild (`bilder/taket.png`) och en GIF av kvällsrusningen (`bilder/rusning.gif`). Koden, CLAUDE.md och ändringsloggen är kvar på svenska.
- Sidan har en beskrivning och förhandsvisning när länken delas (`description`, `og:…` i index.html). Bilden är `ikon/tornet-social.png` (1280×640), tänkt även som repots förhandsbild på GitHub.
- Repot på GitHub har engelsk beskrivning och ämnesord.

## 2026-12-19 – MIT-licens
- Tornet är fri programvara under MIT-licensen (`LICENSE`, `license` i package.json). Typsnittet VT323 behåller sin egen licens (`fonts/OFL.txt`).

## 2026-12-19 – spärren, krönikan och driftcentralen i det gemensamma huset
- **Spärren:** har någon ändrat en av husets gemensamma inställningar (driftchefen, styrlogiken, slumpen, felknappar, underhåll) får ingen annan ändra samma inställning förrän 30 s har gått. Den som försöker får svaret ”Anna ändrade det nyss – vänta 24 s.” Den som ändrade får rätta sitt eget val, och ett val som inte ändrar något stoppas aldrig. Servern håller räkningen (`settingKey`/`settingSame`/`SETTING_MS` i actcheck.js). Krocken mellan två val inom 3 s gäller som förut.
- **Krönikan i vyn Huset:** dag n av 3 000, vilket hus i ordningen, summan sedan huset byggdes, de fyra senaste dygnen med resor, snittväntan och händelser, och vaktens senaste larm. Servern skickar den när man kommer in och till alla när ett dygn är slut, ett nytt hus byggs eller vakten larmar (`chronicle()`/`chronSig()` i house.mjs, meddelandet `chron`).
- **Driftcentralen på P1:** i det gemensamma huset växlar fönstrets textremsa var femte sekund mellan DRIFTCENTRAL och ”INNE: GUSTAV, ANNA …”. Ett klick på fönstret öppnar vyn Huset, men ett klick på driftchefen eller bildproducenten följer dem som förut.
- Servertestet prövar spärren och att krönikan följer med när man kommer in.

## 2026-12-19 – vyn 🏢 Huset: alla inställningar samlade
- **Vyn Huset** ersätter blocket 🎛️ Styrning och vyn ⚙️ Inställningar. Den har två avdelningar. Husets inställningar (driftchefen, styrlogiken, slumpen, felknappar och underhåll) gäller alla som är inne. Ditt fönsters inställningar (regissören, ljudet, namnbrickorna och språket) gäller bara dig. Under dem finns vem som valde vad i dag och hissarnas skick, alltså slitaget och de som är ur drift. I det gemensamma huset står också vilka som är inne överst.
- **Vem ändrade senast:** under varje gemensam inställning står vem som ändrade den och när, till exempel ”👤 Anna valde Felknappar: mycket kl 12:58” (`S.setBy`, `playerSet` i chief.js). Det följer med över dygnsskiftet som inställningarna själva. Driftradion säger ”👤 Anna ändrade: …”, och ändringen står bland dagens beslut. Ett val som inte ändrar något räknas inte.
- **Tornet tillsammans** är nu en rad, ”👥 Du och 3 till i huset”, som öppnar vyn. Omröstningen om natten finns kvar där.
- **Ljudet** har tre val under ljudet (M): effekter, husmusiken och kassetten i hissen. Förut slog ”Musik” på båda musikerna samtidigt. Följer du en hiss med kassetten avstängd fortsätter husmusiken.
- Rundvisningen pekar på 🏢 Huset i stället för Styrning. Provspelningen har ett nytt ögonblick med vyn öppen (`frö21-huset`). Facit har ny kontrollsumma, men alla andra nyckeltal är oförändrade.

## 2026-12-18 – ett nytt hus varje månad, och personalen som fastnade vid varuhissen
- **Ett nytt Tornet efter 3 000 dygn** (`MAX_DAYS` i `server/house.mjs`, ≈ en månad i realtid): kl 06 efter det sista dygnet bygger servern ett nytt hus med ett nytt frö. Rutan ”🏗️ Ett nytt Tornet” berättar hur länge det förra rullade, krönikan börjar om (summan och antalet hus följer med) och alla som är inne får det nya huset direkt.
- **Rättat:** städaren och vaktmästaren (last ≥ 22 kg, bara varuhissen) kunde köa i över 10 minuter när varuhissen var trasig, upptagen av ambulansen eller flytten, eller stod still i ett strömavbrott – tre gånger på 5 000 dygn. Efter 4 minuter ställer de nu lasten i förrådet, tar en vanlig hiss (eller trappan) och hämtar en ny där de ska.
- 5 000 dygn i följd: minnet efter städning ligger på 15–54 MB hela vägen och ögonblicksbilden på ≈ 530 kB – inget växer.

## 2026-12-18 – Tornet är i gång på den gemensamma servern (multiplayer, fas 7 klar)
- Huset lever på servern sedan 10:01 UTC, och sidan på GitHub Pages går in i det. Varje push till `main` som går igenom Kontroll lägger ut servern och sidan.
- **Rättat:** utläggningstestet fastnade i CI. Servern som testet startar ärvde låset i `tornet-deploy` (`flock` finns på Linux men inte på macOS), så nästa utläggning väntade i 600 s.

## 2026-12-18 – utläggningen till den gemensamma servern (multiplayer, fas 7, Tornets del)
- **`deploy/`:** tjänsten `tornet` (127.0.0.1:8803, huset i `/var/lib/tornet`, 256 MB och en halv processor – uppmätt 81 MB och 0,3 % med 50 inne), det tvingade kommandot `tornet-deploy`, bytet `tornet-byt`, `installera.sh`, `packa.sh` och `testa.sh` (`npm run deploy-test`, i CI).
- **Bytet av version sker direkt:** huset sparas och läses in av den nya versionen. Svarar den inte inom 15 s kommer den förra tillbaka med huset som det var före bytet.
- **Arkivet:** servern sparar dygnets första bild de 7 senaste dygnen och månadens första de 12 senaste månaderna. En trasig bild ger arkivets, och ett hus som inte går att läsa skrivs aldrig över av ett nytt.
- **`pages.yml`:** servern först och sedan sidan med serverns adress (`TORNET_SERVER`), från samma commit. Inget körs förrän variabeln finns.
- Spelet pingar `/ping` bara på den egna datorn.

## 2026-12-18 – ett hus för alla i gränssnittet (multiplayer, fas 6)
- **Sidan går in i det gemensamma huset** (nya `src/online.js`): den ansluter, läser in serverns hus och kör fram till serverns steg. Det finns ingen paus eller fart, och ⏩ föreslår att spola fram natten, röstar ja eller slutar. `?seed=`, `?lokal`, provspelningen och testerna kör det lokala huset som förr.
- **Rutorna:** ansluter, Tornet är fullt (platsen i kön), Tornet är stängt (försöker igen), Tornet uppdateras (laddar om sidan), Är du kvar? och Du har gått.
- **Tornet tillsammans:** ett block i panelen med ditt namn (🎲 slår om det), vilka som är inne, omröstningen och serverns svar. Namnet sparas och kommer tillbaka om det är ledigt.
- **Vem valde:** kortet visar ”Anna bestämmer:”, driftradion ”👤 Anna valde: …” och chefen svarar ”Okej – Anna bestämmer!”. Två olika val av samma sak inom 3 s: det första gäller, och den andra spelaren får veta vem som valde.
- **Medan du var borta:** servern för en krönika över dygnen (högst 400), och den som kommer tillbaka får en ruta med dygnen som gått, det som hände, det bästa dygnet, spelarnas val, larmloggen och slitaget.
- Kodens version omfattar också `net.js`, så att en ändring i protokollet laddar om klienterna. Servertestet prövar felkoderna, krocken mellan två val, nytt namn, namnet tillbaka och krönikan över en omstart.

## 2026-12-18 – servern: ett hus för alla som lever dygnet runt (multiplayer, fas 5)
- **Servern** (`npm run server`, `server/`): huset går i realtid oavsett om någon är inne, och servern är klockan. Var 100:e ms skickar den en tur med stegnumret, åtgärderna och ibland kontrollsumman. Högst 50 är inne, och fler väntar i en kö. Den som inte har gjort något på 30 minuter får frågan om hen är kvar. Omröstningen om att spola fram natten avgörs med mer än hälften ja. Huset sparas på disken var 5:e minut med en logg efter bilden, och efter en omstart fortsätter det exakt där det var. Servern följer den gemensamma serverns regler: 127.0.0.1:8803, Origin, gränser per IP-adress och hälsan `/tornet/halsa`.
- **Klienten** (`src/net.js`) läser in serverns ögonblicksbild och kör simuleringen fram till serverns steg. Den jämför kontrollsummorna och hämtar en ny bild, med en felrapport, om den glider isär. Gränssnittet kopplas in i fas 6.
- **Åtgärdskontrollen** (`src/actcheck.js`): servern släpper bara igenom åtgärder med rätt namn och argument.
- **Nattens spolning** stannar på samma villkor i spelet och på servern (`src/night.js`).
- **Kodens version** (`src/version.js`): en kontrollsumma över simuleringens källtext, och en klient med en annan version laddar om.
- **Vakten** ligger i `tests/watch.js`, som testsviten, `npm run year` och servern använder. Servern larmar i en larmlogg med en ögonblicksbild.
- `npm run server-test` prövar allt mot en riktig server och ingår i quick, check och CI. CI kör nu också determinismkontrollen.

## 2026-12-18 – huset går att spara, och åtgärderna gäller i ett bestämt steg (multiplayer, fas 3–4)
- **Spara och läsa in:** `saveState()`/`loadState()` i sync.js gör huset till JSON och tillbaka, och det fortsätter exakt där det var (samma kontrollsumma), också mitt i en incident och över dygnsskiftet. Slumpströmmarnas lägen och tempot följer med. Dygnets schema är data i stället för funktioner.
- **Äldre ögonblicksbilder:** bilden har en version (`SAVE_VERSION`) och översättningar (`MIGRATIONS`); fält som saknas får sina startvärden (`initialState()` i state.js). `tests/snapshots/v1.json` (`npm run snapshot`) läses in av testerna.
- **Ett år utan att någon tittar:** `npm run year` kör 1 000 dygn i följd och larmar om något växer eller fastnar (eget kommando, ≈12 min; första körningen: inget växte och inget fastnade). Ett test i sviten kör 30 dygn och kräver att bilden inte växer.
- **Kön:** `S.step` och `queueAct()` – spelarens åtgärder gäller i ett bestämt steg och körs först i det. Hela gränssnittet går genom kön. ”TURISTBUSS!”, ”+1!” och bussens loggrad görs av åtgärden, och gränssnittet följer besökaren genom `hooks.acted`.
- **Fönstrets eget tillstånd** (start, paus, fart, namnbrickor, den man följer, musen, filtren, kameran, animationsklockan, stängda rutor) ligger i `LOC` i nya local.js i stället för i `S`.

## 2026-12-17 – samma hus i alla webbläsare (multiplayer, fas 1–2)
- **Deterministisk matematik:** `dsin`, `dexp`, `dlog` och `dpow` i util.js räknar bara med `+ − × ÷`, så att simuleringen ger samma bitar i Chrome, Safari och Firefox. Stormens byar (`windAt`) och de anställdas ankomster (`arrivalRate`) använder dem i stället för `Math.sin` och `**`. Facits siffror ändrades inte.
- **`npm run determinism`** (tools/determinism.mjs, i quick och check) följer importerna från sim.js och actions.js och larmar för `Math.sin/exp/log/pow …`, `**`, `Math.random`, `vrand`/`vpick` och väggklockan.
- **Kontrollsumman:** `stateHash()` i nya sync.js räknar en kontrollsumma över hela huset och slumpströmmarnas lägen, utom loggen, texterna i bilden och gränssnittets fält. Två körningar med samma frö och spelaråtgärder jämförs i varje tur, och kontrollsumman står i facit så att `/tests.html` jämför webbläsaren med Node.
- **Rättat:** `S.noticeId` nollställdes inte av `newSim`, så en andra simulering i samma flik fick andra id på incidenterna (`S.lastInc`).
- **Planen** (UTREDNING-multiplayer.md) är anpassad efter den gemensamma servern i `thohig-server-hetzner`: Tornet blir dess sjätte spel (port 8803, `/tornet*`), med slumpade namn i stället för smeknamn, och enspelarläget och taket på 50 spelare är beslutade.

## 2026-12-17 – bara dator: mobilvyn är borta (multiplayer, fas 0)
Tornet görs nu bara för webben på en dator, som första steget mot ett hus som lever dygnet runt och styrs tillsammans (`UTREDNING-multiplayer.md`).
- **Mobilvyn är borttagen:** listen nertill (`renderMob`), `body.mob`/`body.land`, `screenMode()` och mobilens regler i style.css. Välkomstrutan visas bara första gången, och Berit erbjuder rundvisningen på alla skärmar.
- **För litet fönster:** en ruta över hela sidan ber om ett större fönster (`body.narrow`, `tooNarrow()` i view.js, `narrowHtml` i panels.js), under 700 × 420 px.
- Pekskärmens drag och nyp, och `keepIn`/`visibleX` för text i ett smalt fönster, finns kvar. Varningen för pekskärm i välkomstrutan gäller nu surfplattor och datorer med pekskärm.
- Provspelningen fotograferar ett för litet fönster i stället för mobilen och mobilen på tvären. Engelska mallar som bara mobilen använde är borttagna.

## 2026-12-16 – buggjakt: 24 fel rättade
En genomgång av hela kodbasen hittade 24 fel som gick att återskapa. Alla är rättade och har regressionstester (sist i tests/suite.js, ”Rättade fel”). Facit är omskrivet eftersom stamgästerna och hundägarnas ärenden nu dras ur egna slumptalsströmmar och nattpersonalen stannar i huset.
- **Nattpersonalen gick hem mitt i passet.** Natteknikerns kaffe i entrén och väktarens runda räknades som hemgång (`roleNext` i people.js).
- **Ambulansen kom bara första dygnet** med mjukt dygnsskifte: `visitsRoll` behöll en ambulans som var klar. Patientens bil står inte längre kvar i garaget.
- **Under en brand lagade teknikern ingenting.** En instängd hiss i brandzonen drog bort hen från jobbet i en evig loop (`techTick` i service.js).
- **Brandzonen och dubbeldäckarna:** omfördelningen, ”står redan öppen” och KNAPPAR:s hallanrop skickade folk till X1/X2 fast övre däcket stod i zonen (`fireOk` i dispatch.js, `assignCalls` i buttons.js).
- **Kraschen tog ambulansens och VIP:s förtur:** tilldelningen släpptes och förturen fick ingen hiss under nödläget. Nu behåller förturen sin VIP-låsta hiss (crash.js, dispatch.js).
- **`chiefBack('heist')`** lämnar tillbaka beslutet till insatsledaren, och skåpbilen kör ut innan kuppen är över.
- **Chefens Rusning sparades som spelarens val**, så nästa start fastnade i Rusning (`rememberPrefs` i start.js).
- **Determinism:** stamgästerna (en ström per stamgäst) och hundägarnas ärende (`hundärende`) dras inte längre ur strömmar som beror på styrlogiken. View.js använder `vrand`.
- **Småfel:** negativt antal trappresor när en brand eller ett avbrott pågick över dygnsskiftet. Strömmen tillbaka nollställde de instängdas tid. Förvarningens hissfel kunde drabba en annan hiss. Den som gick mot en avspärrad rulltrappa klev in ändå. EXPRESS-texten i expresschakten låg i en kommentar och ritades inte. Perrongen visades som ”?”. Mobilens förvarningsrad visade bara ”Förvarning:”. Vattenläckans ”kortslutning!” loggades fast inget hände.
- **Text över text (provspelningen):** småpratet om den senaste incidenten ritas bara där det finns plats (`p.say.chat`), och den man följer får sin bubbla först. En replik som inte får plats rakt ovanför glider i sidled. Gondolens PUTS-skylt släcks hellre än den täcker en replik, och sovande hissars Z ritas inte under korgens skylt (→ SERVICE).
- **Verktygen:** CI kör samma steg som `npm run check`. Provspelningen tar en ledig port och märker om servern inte startar. `serve.py` svarar 400 på trasiga förfrågningar. `new-incident` vägrar ett strömnamn som redan används.

## 2026-11-28 – tillbaka till läget den 27/11 kl 13
- **Spelet är tillbakarullat till `2172273`** (”hunden i hisskön och efter branden”). Alla filer är som då, även README, CLAUDE.md och den här filen. Historiken finns kvar, så det som togs bort kan hämtas ur git:
  - kalendern: Tornet följer datorns datum, årstid, veckodag och sol (`f10c4c4`)
  - skywalken till granntornet Kronan, Kronans hisskrasch och höjdskräcken på bron (`add8848`, `5de98df`, `dd47cc9`)
  - djupet: pendeltåget, skyddsrummet, pumparna och kulverten (`e8d9204`, `a45f566`; redan återställt i `00d3770`)
  - de två vyerna Våningarna och Hissarna (`7089747`, `879c826`, `1ce30ff`, `f80b296`)
  - CI vid varje push på alla grenar (`7d0ac55`): nu körs kontrollen åter bara vid push till `main` och i pull requests.
- Hela `npm run check` och `npm run playtest` går igenom på den tillbakarullade versionen.

## 2026-11-27 – hunden fångas i hisskön, och springer vidare efter branden
- **Den lösa hunden kunde inte fångas medan den stod i hisskön.** Fångsten och driftchefens spärr krävde att pudeln nosade i hallen (läget `office`), men tålamodet är 999, så en hund som väntade på en hiss som inte kom stod i timmar med hundfrisören och vaktmästaren bredvid sig (frö 3 med Murphys lag: kl 11.8–18). Nu räknas kön också (`dogStill` i dog.js, i fångsten och i `dogChiefTick`). En trött hund som står i kön ger upp och lägger sig i hallen. Testet *Hunden i hisskön* och en regel i vakten (`dogNearMax`: stillastående hund bredvid någon som jagar den) vaktar detta.
- **Efter en brand gick hunden ut ur huset i stället för att springa vidare.** Den utrymdes som alla andra, men `endFire` lät roller vara kvar på väg ut, så hunden gick lugnt ner till entrén med ”BRANDLARM – utrymning!” långt efter att det var släckt. Nu springer den som förut när faran är över (testet *Hunden och branden*). Facitdygnet smart-108 har en lös hund och är omskrivet.
- **Turistbussens verktygstips säger när den kan komma** (`busBtn` i panels.js): ”Kommer först kl 07:30” före öppning och ”Stängt för i dag” på kvällen, i stället för ”ungefär 07:30–16”.
- **Turistbussens skylt bokar sin plats** (`drawBusPx` i pixbuilding.js), som brandbilens: repliker och bubblor ritas inte längre över ”STADSTUREN”. Provspelningen hittade det på kaosdygnet med frö 77.
- Gun-Britts nattvakt säger ”Three hours until Gun-Britt” på engelska; ”till” på egen rad såg ut som svenska för provspelningen.

## 2026-11-27 – det som bara fanns i simuleringen syns: perrongen, rånarnas luvor, lasten och korgarna
- **Det som bara fanns i simuleringen syns nu i bilden.** Rånarna drar på sig svarta luvor när de har tagit huset (`masked` i pixpeople.js), och innan dess är de fönsterputsare i overall. Guldtackorna ur valvet, turisternas ryggsäckar och portföljer som inte hör till utseendet har fått bilder (`CARGO_ROWS`). Korgarna visar KAPAD under kuppen och RESERVERAD när VIP-låset håller hissen åt VIP-gruppen, ambulansen eller räddningstjänsten (`carSigns` i pixcars.js). Golvet i korgen får repor och fläckar ju mer sliten hissen är (`e.wear`), och nattservicen tar bort dem. Ett blinkande rött kors i korridoren visar var någon har svimmat och väntar på ambulansen. Entréns glas får frost när det är kallt.
- **Perrongen på Tornplan T-bana har kiosk, tidtabell och bänk** (`stationHall` i pixhall.js). Platserna fanns bara som data: de låg i ”rummen” bakom korridoren som på kontorsvåningarna, så ingenting ritades och den som köpte tidning eller satt på bänken syntes inte. Nu ligger de ute på perrongen (`win: 'hall'` i `THEME_INFO.station`), och kiosken har randig markis, lucka med tidningar och skylt. Den som sitter på bänken ritas framifrån med sitsen framför benen (`seated` i pixfolk.js). Personalens kiosklunch står också vid kiosken. Dygnen ändras lite eftersom folk går kortare väg på perrongen, och facit är omskrivet.

## 2026-11-27 – rulltrappan stannar
- **🪜 Rulltrappan stannar** (rulltrappa.js): nödstoppet löser ut och rulltrappan mellan entrén och mellanplanet, där expressens övre däck stannar, tvärstannar. Den som står i den snubblar till. Vaktmästaren går dit, letar efter det som löste ut nödstoppet (en paraplyspets i kammen, ett barn som tryckte på den röda knappen …) och startar den igen. Valen är att folk **går i den**: det går långsamt, uppför flåsar man, och ju fler som går samtidigt desto trängre (`escalatorTime` i people.js). Den som bär något tungt eller ogärna går tar då hellre nedre däcket. Det andra valet är att **spärra av** den: ingen tar vägen via mellanplanet, alla från entrén tar expressens nedre däck och de som kommer från övre däcket tar den låga zonen ner. Driftchefen låter folk gå i den i rusningen, när båda däcken behövs, och spärrar av den när det är lugnt eller när det blir för trångt i trappan. Avspärrningsband sitter i båda ändarna.
- **Folket i rulltrappan syns** (`drawEscalatorPx` i pixhall.js): de som åker eller går ritas i trappan efter hur långt de har kommit (`p.escT`). Förut försvann de från entrén och dök upp på mellanplanet. Skyltarna om övre däcket ritas nu efter rulltrappan, så att varken räcket eller folket skymmer dem.
- **I KNAPPAR och i nödläget gäller spärrarna när man kliver på** (`load` i elevators.js): där kliver man på vilken hiss som helst som öppnar, och förut kunde man då kliva på där hissarna var spärrade för den lösa hunden. Provspelningen med slumpade åtgärder hittade det.

## 2026-11-27 – regissören scrollar i sidled dit det händer
- **Fönsterputsaren och hissbalken** hänger utanför tornets fasad, till höger i bilden. Regissören gav dem ingen plats i sidled (`shotX` i director.js), så på mobilen stod bilden kvar vid hallen och man såg bara ”🧽 Fönsterputsaren” på raden. Nu glider bilden dit.
- **Ett klipp kan säga var i sidled det händer** (`x` på tagningen, `add(…, urgent, x)` i director.js och incui.js). Ett klipp till en våning visar annars hallen längst till vänster. Med `x` glider bilden till leveransbilen och kuppens skåpbil vid lastkajen (`dockTruckX` i pixbuilding.js, samma väg som bilen ritas), till insatsstyrkan som går in via garaget och till maskinrummet ovanför schaktet när en motor brummar. Övriga klipp är genomgångna: brand, kö, fest, läcka, driftcentralen, valvet, tåget, helikoptern, blixten och återsamlingsplatsen händer i hallen eller syns därifrån, och hissar, personer, bussen och brandbilen hade redan sin plats.

## 2026-11-26 – mobilen: regissörsknappen i stället för farten
- **🎬 i mobilens list** växlar mellan regissören (intryckt, ● LIVE) och fri kamera, där man drar i bilden och trycker på det man vill följa. Valet sparas som på datorn, och regissören är inte längre tvingad på vid varje start på mobilen.
- **Fartknappen (¼×–2×) är borta på mobilen**, så spelet går alltid i 1× där. ⏩ till morgonen finns kvar på kvällen och natten.

## 2026-11-26 – på mobilen tittar man: ingen kontrollpanel, och en varning vid varje start
- **Mobilvyn är bara bilden och en list** (`renderMob` i panels.js). Listen har raden med det som händer, paus, fart, ⏩ till morgonen, hjälpen och språket. Flikarna (händelser, nu, framkalla, styrning, följer, mer) och arket ovanför listen är borta, liksom helbredden (🔍, dubbeltryck i bilden, `VIEW.wide`). Rundvisningen erbjuds inte på mobilen, och regissören klipper alltid. Det man vill styra gör man på datorn.
- **Välkomstrutan varnar** att Tornet gör sig bäst på en dator: på mobilen vid varje start (inte bara första gången) och i hjälpen (?), och på en surfplatta med bred skärm i rutan första gången.
- Provspelningen fotograferar mobilen i två ögonblick i stället för åtta.

## 2026-11-26 – fyra nya incidenter: Hiss-O-Matic kraschar, tåget i tunneln, panik i hissen och firmafesten
- **🖥️ Hiss-O-Matic 3000 kraschar** (crash.js): styrsystemet går ner och ingen får en hiss tilldelad. Varje korg pendlar i sitt schakt och stannar på varje våning den passerar (`crashRun`, `sweepDir`, `sweepStop` i elevators.js), och folk kliver på den första som öppnar åt rätt håll. En full korg kör förbi, eftersom vågen sitter i korgen. Supporten svarar i telefonen (”Har ni testat att starta om?”). Valen är **nödläge** tills supporten har hittat felet, eller **omstart**: alla hissar står still i 22 s, och omstarten lyckas inte alltid (blå skärm). Driftchefen startar om i rusningen och kör nödläge när det är lugnt. Korgarna visar NÖDLÄGE.
- **🚇 Tåget står i tunneln** (tunnel.js): signalfel. Inga tåg kommer på en lång stund (train.js väntar), perrongen fylls och avgångsskylten visar SIGNALFEL. Valen är att **vänta**, då den som tröttnar går upp till gatan själv, eller **ersättningsbussar**, då alla som ska med tåget går upp genom huset till entrén (`toStreet` i train.js, som sista tåget också använder). När tåget kommer kliver alla av som har samlats längs linjen.
- **😱 Panik i hissen** (panic.js): en fullsatt korg tvärstannar mellan två våningar (`trapNext`), och den som står ut minst med trängsel får cellskräck. Hen trycker på alla knappar, larmet ringer och de andra blir oroliga. Valen är att **prata med dem** i nödtelefonen, så att paniken lägger sig men hissen efteråt stannar på alla våningar hen tryckte på, eller att **veva ner korgen** så fort teknikern är framme. Vevningen vid brandlarm är nu allmän (`crankDown` i service.js).
- **🎈 Firmafesten** (party.js), en gång per dygn på eftermiddagen: upp till tio kollegor går till festvåningen med ballonger, och Konditoriets bud kommer med tårtan (25 kg, så den åker varuhissen). Ballongerna fastnar i hissdörrarna (BOING!) och ibland smäller en (POFF!). Valen är att gästerna med ballonger tar **varuhissen** (`balloonFreight` i people.js) eller **vilken hiss som helst**. När festen är slut går alla tillbaka med ballongerna och binder fast dem vid skrivbordet.
- **Provspelningen hittade:** Murphys lags sammanfattning blev halvsvensk på engelska. Den sattes ihop av två sv-strängar, och listan med namn var för lång för uppdelningen i lang.js. Nu är den en mall, och `split` tar upp till 49 bitar. Brandbilens skylt bokar sin plats. Korgarnas repliker ritas efter folket i hallarna (`drawCarTalkPx`), och den man följer får sin tankebubbla placerad före replikerna. Ballongerna svävar i långa snören ovanför huvudet.
- **Nattservicetestet** räknar bara nattservice. Beställd service (efter vattenläckan, ett nivåfel) räknas för sig i `S.stats.serviceOrdered`.
- Alla fyra finns i dygnets tidtabell, i Murphys lag och i Framkalla, och har kort med val, driftchefens beslut med skäl, regissörens klipp och engelska texter. Facit är omskrivet. Vaktens regel om en ledig hiss gäller inte medan Hiss-O-Matic ligger nere. Idéerna är strukna ur IDEER.md.

## 2026-11-26 – ingen text över text, hela meningar i panelen och kortare rader
- **Korgarnas skyltar bokar sin plats** innan folket ritas (`reserveCarSigns`). Det gäller överkanten med namnet och vågen, ÖVRE/NEDRE DÄCK och skyltarna ovanför och mitt på korgen. Skyltarna väljs i `carSigns` (pixcars.js), och samma val används när platsen bokas (`slot.book`) och när skyltarna ritas. Repliker från folk i korgarna hamnar därför inte längre över vågen eller LINBYTE. De instängdas HJÄLP! och KNACK KNACK vid strömavbrott håller sin plats i korgens skyltplatser och ritas efter mörkret (`drawTrappedPx`), även på dubbeldäckarnas övre korg. Tända våningsdisplayer bokar också sin plats. Den som spåras får sin tankebubbla placerad först och letar högre upp.
- **`KNOWN` i provspelningen är tom.** Fem kaosdygn och alla ögonblick ger ingen text över text. Facit för fem bilder är ändrat, eftersom bubblorna ligger på andra ställen och flyttkortet är översatt som hela meningar.
- **sh`…` (lang.js) bygger panelens html** när värdena står i taggar (`num()`, `cd()` och `bold()` i hud.js). Mallen skrivs utan taggar och slås upp exakt i `lang-en.js`, och varje värde översätts innanför sina taggar. Korten för brand, strömavbrott, storm, panoramahissen, kuppen, gondolen, vattenläckan och flytten använder den, liksom hissens rad (kW, kWh) och kostnadsraden i personrutan. `npm run lang -- --check` vaktar även sh-mallarna. De härledda bitmallarna i lang.js (början och slutet runt ett värde i en egen tagg) är borttagna, och de gamla fragmenten i `lang-en.js` är ersatta med hela meningar.
- **Långa kodrader:** de 20 raderna med mer än 120 tecken kod i hud.js, panels.js, incui.js och visning.js är brutna.

## 2026-11-26 – provspelning: skyltar som krockade, ”hen” på engelska och hissteknikern före kön
- **Hissteknikern på väg till ett jobb går före kön** och kliver på även när hissen ”känns trång” (`onCall` i elevators.js). I ett kaosdygn (frö 8010) stod teknikern som skulle byta linor i varuhissen drygt fyra speltimmar i sky lobbyn bakom 29 väntande för att åka en våning. Nu tar det 9 s, och linbytet är klart kl 18 i stället för 23. Facit ändras lite (eco-501).
- **Korgens skyltar** delar två platser, en ovanför korgen och en mitt på (`slot` i pixcars.js). Den viktigaste tar platsen, och en blinkande skylt håller sin plats även när den är släckt. Förut kunde OMSTART, STÄNGD – STORM, ÖVERHETTAD!, SPÄRRAD och FEL! ritas ovanpå varandra.
- **Blåljusskyltarna i entrén** (brandkåren, ambulansen, polisen) ligger en rad var och bokar sin plats innan folket ritas (`reserveLobbySigns`), så att namnbrickor och bubblor flyttar sig. Dubbeldäckarnas ÖVRE/NEDRE DÄCK bokar också sin plats (`reserveCarSigns`).
- **Repliker** som inte får plats letar högre upp, och en för bred replik provar två rader (`bubble2`). Driftchefens replik och samtalet till hissjouren står i Driftradion och hoppas över när de inte får plats alls. Hundens VOV! ritas bara där det är ledigt. Brandbilen får stå framför bilen vid lastkajen (`FRONT`).
- **Stormkortet** skrev ”Full fart så länge – 0 m/s”: driftchefens första beslut tas när stormen börjar och vindstyrkan just då frös i texten. Nu står bara gränsen för svajläget där (vinden syns i kortets rubrik).
- **Mobilen:** bubblorna hölls inom hela bilden, som på mobilen är bredare än skärmen, och klipptes vid skärmkanten. Nu hålls de inom det som syns (`keepIn`/`visibleX` i pixcore.js, samma uträkning som takskylten). Spårlappen bokar sin plats, så repliker från rummen hamnar inte över den. Flyttgubbarnas ”Skruvar isär kassaskåp” blev kvar på svenska i engelskan – nu används möbelns hela namn.
- **Översättningen:** panoramahissens sammanfattning skrev ”lowered hen by rope”, eftersom pronomenet var ett eget värde. Nu är båda grenarna hela fraser. ”Counting notes at till 1” heter ”register 1” (provspelningen läste ”till” som svenska).

## 2026-11-26 – sv`…`: texterna vet sin mall
- **`src/sv.js`:** sv`Flyttbilen väntar – ${vad} står vid lastkajen` ger samma svenska sträng som en vanlig mallsträng, men sparar mallen och värdena. `tr()` i lang.js slår upp strängen och översätter mallen ur `lang-en.js` med värdena översatta för sig, i stället för att gissa var värdena börjar och slutar. Texter som inte är gjorda av sv, eller vars mall saknas, översätts som förut. Taggen heter `sv` och inte `t`, eftersom `t` redan är namnet på en tid i 41 moduler och skulle skugga taggen.
- **815 mallsträngar** med värden och svensk text som visas fick taggen i en omvandling med acorn (inte html, nycklar, färger eller konsolen). 981 av 1 168 loggade texter under fyra kaosdygn går nu via sv. Jämfört med förut översätts 12 av 1 431 texter annorlunda, och alla blir bättre (”Auto rescue :” → ”Auto rescue:”, ”⚡ POWER CUT” mitt i en mening, ”Back to work on posten”). Dygnen är identiska och simuleringen är lika snabb.
- **`npm run lang -- --check`** (i `quick` och `check`) kräver att varje sv`…` har sin mall i `lang-en.js` exakt så som den står i koden – utan att spela ett dygn. 44 mallar saknades och är tillagda.
- `npm run new-incident` skriver sitt skelett med sv. Html i panelen (korten med `<b>${…}</b>`) delas i textnoder och översätts fortfarande genom att matcha mallarna.

## 2026-11-26 – provspelning med ögon, git-kroken, kortare rader och CLAUDE.md
- **`npm run playtest` tittar på bilden** (`npm run check:ui`). Delen `ögon` tar skärmdumpar av fasta ögonblick (`?seed=…&h=…&follow=…`) på datorn, mobilen och mobilen på tvären. Playwrights klocka och ett fast frö för grafikens slump gör att samma ögonblick ger samma bild. Varje bild jämförs pixel för pixel med facit i `tools/playtest-out/ögon/bas/`, skillnaderna ritas i rött och samlas i `…/ögon/index.html`, och `--godta` gör de nya bilderna till facit. Delarna väljs med `--del=kaos,ögon`.
- **Text över text:** `TEXTLOG` i pixart.js sparar var varje text i bilden hamnade och vilken ritfunktion som ritade den. Provspelningen grupperar krockarna efter ritfunktionerna. Det som får täcka (korgen framför våningsdisplayen, ljudeffekterna, det spelaren följer) står i `FRONT`, och kända krockar som inte är rättade står i `KNOWN` (TODO.md). Svenska som blivit kvar i bilden letas nu också upp, inte bara i panelen.
- **Det provspelningen hittade:** flytten började medan kuppens skåpbil stod vid lastkajen, och leveransbilen kunde backa in bredvid den. Nu väntar båda på gatan tills skåpbilen har kört (test). Polisens och brandkårens skyltar i entrén låg på varandra. Takskylten SKYSKRAPAN gick ner över maskinrummet och texten satt i underkanten. Den väntande flyttbilen syns inte medan turistbussen eller en annan bil är på gatan. Spårlappens ”H1 om 1 s” översattes inte, eftersom `plain()` tog bort `~` före översättningen (nu översätts texten först). Flyttkortets ”En möbel har fått vändas …, 1 fastnade helt” blev halvsvensk.
- **`npm run hooks`** kopplar in `.githooks/pre-commit`: `npm run quick` före varje commit och `npm run check:ui` när gränssnittet, grafiken eller texterna ändrats (`git commit --no-verify` hoppar över, `SKIP_UI=1` hoppar över provspelningen).
- **`npm run lines`** (tools/lines.mjs) listar kodrader över 200 tecken där själva koden, utan text och kommentarer, är över 200 tecken. `quick` och `check` stoppar nya sådana rader. De 21 som fanns är brutna.
- **Incidentkorten** byggs av `line`, `acts`, `hint`, `choice` och `followCar` (hud.js) i stället för html med egna knappfunktioner i varje kort.
- **Ljudet i registret:** varje incident säger i `incUi()` vilket ljud förvarningen gör, vilka ljud som spelas när något händer (brandlarmet, sirenen, blixten) och om husmusiken byter stycke (kuppens ragtime). `sound.js` och `score.js` känner inte längre till enskilda incidenter.
- **`npm run new-incident -- <nyckel> "<Namn>" "<English>" [emoji]`** skapar skelettet till en ny incident: modulen med egen slumpström, `S.<nyckel>`, posterna i `systems()` och `incUi()`, engelska mallar och ett test. Skelettet går att framkalla och tar slut av sig självt; resten står som TODO.
- **CLAUDE.md** har en mening per fil i tabellerna. Detaljerna står i en översikt överst i varje modul, där de ändras tillsammans med koden. Rubrikerna i CHANGELOG har datum.

## 2026-11-26 – förslagen från provspelningen: fel syns, kuppen väntar, helbilden på mobilen, npm run playtest
- **Fel i en bildruta** fångas steg för steg (uppspelningen, simuleringen, kameran, bilden, ljudet, panelen – `guard` i main.js). Ett fel i ritningen stoppar inte längre panelen eller simuleringen. Felet visas en gång i en röd ruta nere till vänster (`#err`, klick stänger), eftersom det inte finns någon konsol på mobilen.
- **Kuppen när lastkajen är upptagen:** förut hände ingenting när man framkallade kuppen medan flyttbilen eller leveransbilen stod vid lastkajen. Nu kör skåpbilen runt kvarteret (`orderHeist`, `S.heistWait`), ett informationskort säger vad gänget väntar på, och de backar in när kajen är ledig. Knappen är grå så länge.
- **Flyttgubbarna** har en text i personrutan och spårlappen (”Lastar flyttbilen”, ”Ställer av lasset vid flyttbilen”) i stället för bara våningens namn (`roomDesc` i describe.js).
- **Mobilens helbild (🔍):** texten är för liten för att läsas, så pratbubblorna, tankebubblorna, namnbrickorna, småpratet och ljudeffekterna ritas inte (`tinyText()` i view.js). Den man följer behåller sin bubbla.
- **`npm run playtest`** (tools/playtest.mjs): provspelar i Chromium med Playwright (inget beroende i package.json). Tre kaosdygn på engelska medan kameran följer personer och hissar. Skriptet letar efter fel i sidan och svenska som blivit kvar i panelen, textskylten och verktygstipsen. Det hittade direkt hissens ”ska av + hämtar”.
- **Översättningen:** ett värde först i en mall (`{0} stopp …`) sväljer inte längre en avskiljare som mallen saknar (` · `, ` – `, ` → `) – raden delas först. ` + ` är en avskiljare (hissens nästa stopp: ”Isak ska av + hämtar Zainab”).
- `cap()` finns i util.js i stället för i fyra moduler.

## 2026-11-26 – provspelning: spelet fryser inte, flyttgubbarna, nedräkningarna på engelska
- **Spelloopen** beställer nästa bildruta först. Förut stoppade ett enda fel i ritningen eller panelen hela spelet (bilden frös), eftersom `requestAnimationFrame` kom sist i `frame()`.
- **Följer du en flyttgubbe** vid lastkajen kraschade personrutan: de är ”inne” utan en plats (`p.spot`). Nu står våningen där, som i spårlappen.
- **En tom text** i pixelgrafiken (spårlappen över en person) kastade ett fel i `drawImage` – `text()` ritar inget i stället.
- **Engelska:** nedräkningarna i korten (”arriving nu”, ”om en halv minut”) uppdateras på plats och översattes inte – nu gör de det. Kuppkortet saknade en punkt efter borren (”21 % Polisen spärrar gatan …”) och ”via taket”, sammanfattningen ”signalerade till polisen från taket”, flyttkortet ”Skyddsfiltar: ja”, regissörens skylt ”kassaskåp i hissbalken” och personrutans ”1 stopp före målet” blev kvar på svenska. Bitar som börjar med ” och ” passar nu mallen utan ”och” när en text delas.
- **Skylten för expressens övre däck** på mellanplanet var bredare än sin platta och krockade med företagsskylten (”GLADA TANDEN DENTAL”). Plattan får bredden av texten och flyttar ner en rad när de skulle krocka.
- **Uppspelningsraden** i en smal panel (skärmar runt 1280 px): när ⏩ kom på kvällen hamnade ? på en egen rad. Knapparna krymper i stället.

## 2026-11-25 – provspelning: läckkortet, kortens ordning, ”The lobby”, mobilen på tvären, nedräkningar i ord
- **Vattenläckans kort** bad spelaren ”ta över beslutet” med gråa knappar och driftchefens rad ”hissarna i de blöta schakten står still” även efter att huvudkranen stängts – då kör hissarna igen. Nu säger kortet att hissarna kör som vanligt, slutar blinka och fälls ihop som en informationsruta.
- **Incidentkorten** står med de som går att åtgärda först och de farligaste överst (brand, strömavbrott, kuppen, fasaden). Under Murphys lag hamnade branden förut längst ner under hunden och läckan.
- **Engelska:** en översättning med samma ord men andra versaler (”entrén”/”Entrén”) tog den som kom först i lang-en.js, så textskylten visade ”the lobby”. Mallar med exakt samma skiftläge går nu före, och en text som börjar med versal gör det även på engelska.
- **Nedräkningarna i korten** är ord i stället för sekunder (”framme om en halv minut”, ”alldeles strax”) – spelet visar ingen klocka (`cd` i hud.js).
- **Berits erbjudande** om en rundvisning drar sig tillbaka efter en och en halv minut, eller när något händer i huset. Det går att be om en rundvisning sedan (? i panelen). Före kl 07 säger hon att passet inte har börjat än, i stället för att bara vänta tyst.
- **Informationsrutorna** ligger kvar som ihopfällda rader en stund (90 s, ”Dag n börjar” 4 min) i stället för att försvinna efter 30 s – på 2× hann man knappt se dem.
- **Panoramahissen som hackar:** när den framkallats (eller förvarnats) och väntar på att fastna kommer ett informationskort som säger att den fastnar nästa gång den kör med folk. Knappen är grå så länge.
- **Gråa knappar i Framkalla** säger varför i verktygstipset (”Går inte just nu: det brinner i huset”) – `why` i `incUi()`.
- **Mobilen på tvären:** Berits fråga om en rundvisning tog en kolumn på 340 px i hela höjden. Nu är kolumnen smal (knapparna under varandra) så att bilden får platsen.

## 2026-11-25 – förslagen från provspelningen
- **⏩ Spola fram natten** (knappen bredvid farterna, på mobilen i listen, eller N): på kvällen och natten (från kl 21) spelas huset upp i 12× till morgonen. Det stannar av sig självt kl 05:54, när en förvarning eller en ny incident kommer, eller när spelaren väljer en fart. Bara uppspelningen går fortare – simuleringen tar samma steg (`toggleSkip`/`skipTick` i input.js).
- **Panelen under Murphys lag:** informationsrutorna (ambulansen, tågstörningen, värmeböljan …) fälls ihop till en rad direkt medan en incident som går att åtgärda pågår, så att den får platsen. Spelaren kan fortfarande fälla ut dem.
- **Under stationen** syns husets grund: berget, bottenplattan med pålar och schaktgroparna med buffertar under hissarna som går ner till stationen. Förut var det bara jord.
- **Skylten ”ÖVRE DÄCK: VÅN 1”** i entrén och på mellanplanet sitter över huvudhöjd, så folk på väg till rulltrappan skymmer den inte.
- **Engelska plural:** de sista texterna som byggde plural av svenska ändelser (hämtningar, hissar, våningar, incidenter) skriver hela meningar i båda grenarna.
- **Testet Språket** letar efter engelska ord med en svensk ändelse (”on their owna”, ”3 incidenter”). `npm run lang` listar ändelser som eget värde (`hiss${n > 1 ? 'ar' : ''}`), och räknar inte längre slumpströmmarnas namn och konsolens meddelanden som texter. Förklaringar som själva innehåller `<b>` (Murphys lag-knappen) läses rätt.

## 2026-11-25 – provspelning: skyltar, banderoller och engelska plural
- Incidentbanderollerna överst i bilden (BRAND, STRÖMAVBROTT, STORM) centrerades på hela bilden. På mobilen i närbild, där bilden är bredare än skärmen och flyttad i sidled, hamnade de halvvägs utanför. Nu sitter de mitt i det som syns, och texten blir mindre om den inte får plats.
- Avgångsskylten på perrongen bokar sin plats, så tankebubblorna lägger sig inte längre över ”STIG PÅ!”. Småpratet från personalen i fönstren (driftcentralen, personalrummet) hoppas över när platsen är tagen, i stället för att ritas över DRIFTCENTRAL-skylten.
- Ljudeffekterna från de spolade timmarna i en `?h=`/`?t=`-länk (”STÄNG! STÄNG!” ×50) flög upp på en gång när spelet startade. Nu töms listan efter spolningen.
- Engelska: dygnets rubrikmening slutade på ”3 incidenter.” och guiden sa ”find the bus on their owna”. Båda bygger nu hela meningar i varje gren. Driftchefens skäl för svajläget säger ”vinden passerade 16 m/s” (vinden när beslutet togs), eftersom kortet bredvid visar vinden just nu.

## 2026-11-23 – rundvisningen är ingen incident
- Rundvisningen är en hjälp för nya spelare och kommer bara när någon ber om den. Den finns inte längre i *Framkalla* (`act('trigger', 'visning')` finns inte), och Murphys lag skickar bara turistbussen i steget med besökarna.
- Man beställer den genom Berits erbjudande första gången, knappen *🛎️ Be Berit visa runt* som nu står överst i hjälpen (?), och knappen hos guiden eller i entrén. Knapparna använder `act('visning', 'now')`: guiden avbryter rasten, och finns ingen guide i huset tar väktaren eller driftchefen den.
- Räddningstjänsten vid panoramahissen på fasaden har förtur till hissen (`prio`, VIP-låset) som ambulansen. Förut kunde räddarna stå i kö till varuhissen bakom flyttgubbar och städare medan folk satt fast i korgen.

## 2026-11-23 – buggletning: var det hände, och länken dit
- Vakten i testerna (`watcher()` i `tests/suite.js`) sparar första gången varje regel bröts, och rekordet för längsta väntan, åktur, instängning med flera: dygn, klockslag, hissen (läge och tillstånd) och personen. Fallerar ett test skrivs fynden ut under felet med en länk som öppnar just det steget i spelet. Förut stod det bara hur många gånger något hände.
- Länken kontrolleras innan den skrivs ut: dygnet spelas om från fröet till samma steg. Har testet gjort något annat än att köra dygnet (spelaråtgärder, framkallade incidenter) står det vid länken att den bara visar samma frö och klockslag.
- Ögonblicket i adressen (`src/repro.js`): `?seed=…&t=…` (simuleringstid) eller `&h=17.5` (klockslag) spolar fram dygnet med fasta steg, som i testerna, och spelet står pausat. `follow=` sätter kameran på en hiss (`H2`), en våning (`12`) eller en person (namn eller id). `strategy`, `inc`, `chief`, `chiefStrat`, `mistakes`, `maint`, `roll` och `tempo` går före spelarens val, och de sparas inte. Ingen uppstart, välkomstruta eller regissör i det läget. Bara `?seed=` utan tid är som förut ett vanligt dygn.
- `newSim` sparar hur simuleringen startades i `S.origin`.
- Första bildrutan kunde få negativ `dt`, och då fick rökpuffen ur en het motor storleken 0 och ritningen kastade ett fel. `dt` är nu aldrig negativ.

## 2026-11-21 – ikonen i Safari
- Ikonlänkarna i `index.html` har `?v=2`, så att Safari hämtar ikonen på nytt i stället för att hålla fast vid en gammal (eller tom) favicon i sin cache. `tornet-180.png` finns nu också som `rel="icon"` för webbläsare som vill ha en större ikon.

## 2026-11-21 – startappen borttagen
- Startappen `Tornet.app` behövs inte längre: spelet öppnas på GitHub Pages eller med `serve.py`. Ikonen finns kvar i `ikon/Tornet.icns` (samma bild som `ikon/tornet-1024.png`).
- Kommentarerna i `serve.py` och `main.js` och CLAUDE.md nämner inte appen längre. README och CLAUDE.md berättar vad som ligger i `ikon/`.

## 2026-11-20 – småfel från ett provspel
- Pannrumsdörren på P1 ligger till höger om trappskylten, som förut täckte ”P” i ”PANNA”. Skylten är lika bred som texten, så att ”BOILER” får plats på engelska. Driftcentralens fönster flyttar sig så att det inte krockar med dörren.
- Driftchefens pratbubbla vid kontrollbordet ritas inte ovanpå våningsskylten och driftcentralens rubrik när det saknas plats. Repliken rullar redan i fönstrets textremsa.
- Panoramahissen på fasaden: när alla är nere säger kortet att korgen hänger tom och att räddarna packar ihop, och knapparna rep/stegbil är borta. Räddningen avslutas när den sista är nere, även om det har blåst upp. Förut väntade den på att vinden skulle mojna, fast det inte fanns någon kvar att fira ner.

## 2026-11-20 – regissören är på från start
- Regissören 🎬 klipper bilden från första sekunden. Stänger du av den (🎬 eller A) minns spelet det till nästa gång.
- Den kommer tillbaka av sig själv när du släpper kameran: direkt när du slutar följa någon (Esc, ✕ eller klick på samma person eller hiss igen), och efter 25 sekunder när du har scrollat fritt eller tittar på en våning. Bryter något nytt ut (förvarning, blixten, brand) medan du har scrollat bort dig klipper den in direkt. Följer du en person eller hiss rör den inte kameran.
- När rundvisningen är slut går kameran tillbaka till regissören i stället för att stanna kvar på guiden.
- Verktygstipset på 🎬 och hjälpen berättar det.

## 2026-11-20 – vattenläckan: risken följer schaktet
- Kortslutningsrisken för en blöt hiss som kör vidare räknas på de blöta våningarna i hissens eget schakt (`wetIn` i leak.js), inte på alla blöta våningar i huset. Uppehissarna och varuhissen, som går förbi mest vatten, är nu mest utsatta; låga zonen klarar sig med en droppe på 5:an.

## 2026-11-20 – ny mobilvy
- På mobilen fyller bilden skärmen (ungefär tre fjärdedelar i stället för knappt hälften) och sidan scrollar aldrig – bara bilden.
- Kontrollpanelens staplade fönster är borta på mobilen. I stället: en list nertill med paus, fart (en knapp som byter), 🔍 och flikarna 🚨 händelser, 📻 nu (dygnet, stapeln, radion, dagens siffror), ⚡ framkalla, 🎛️ styrning, 👤 det du följer och ☰ mer (kameran, ljudet, flaggorna, hjälpen, register, logg, inställningar, resultat). En flik öppnas som ett ark ovanför listen och bilden krymper medan den är öppen – inget ligger över bilden.
- Textskylten, driftradion och dagens rad är en enda rad ovanför listen. Den visar vad regissören visar och driftchefens beslut, annars det senaste på radion eller det du följer. Tryck på raden för att öppna fliken som hör till.
- En incident eller förvarning öppnar 🚨 av sig själv och stänger den när det är över. Rundvisningen öppnar fliken med det Berit pratar om.
- Berits fråga om rundvisning är en liten bubbla (”Ska jag visa dig runt i huset?”) i stället för ett helt fönster.
- 🔍 eller dubbeltryck i bilden växlar mellan närbild (som förut, scrollar i sidled) och hela husets bredd. Valet minns.
- På tvären (telefon i liggande läge) ligger listen som en smal kolumn till höger och arket bredvid. Textskylten är kvar i bilden.
- Hjälpen beskriver listen på mobilen. Skrivbordet är oförändrat.

## 2026-11-20 – spela på GitHub Pages
- Spelet ligger på GitHub Pages: <https://thohig.github.io/tornet/> (byggs från `main`, cachas 10 min). Ingen lokal server behövs för att spela; `serve.py` behövs bara när man utvecklar.
- Startappen `Tornet.app` öppnar Pages-adressen i Safari i stället för att starta `serve.py --auto-stop`.
- README och CLAUDE.md beskriver det.

## 2026-11-20 – incidentregistret
- Nytt: `src/systems.js`, ett register med en post per delsystem i tickordning. Varje post säger hur delsystemet tickar, nollställs och rullar över dygnsskiftet, och för incidenterna hur de framkallas, hur troliga de är i dygnets tidtabell, deras förvarning och driftchefens del.
- `sim.js` (tick, `resetDay`, `rollDay`), `incidents.js` (framkallning, tidtabell, förvarningar), `chief.js` (när besluten upphör, olyckornas beslut), `chaos.js` (när det har lugnat sig) och `actions.js` (`triggers()`) går igenom registret i stället för att räkna upp incidenterna. Incidentkortens knappar (`gondola:crank`, `dog:lock` …) når `act()` utan egen rad i input.js.
- Folket och hissarna frågar också registret: rollerna (tekniker, räddare, hund, flyttgubbe, brandman, rånare …) står i posterna (`roles`), liksom var de står (`spot`), timern när de är framme (`arrive`), vart delsystemet skickar någon (`next` – kuppens hjälte och gisslan, den som jagar hunden), spärrade våningar (`blocks` – hunden) och varför en hiss inte tar nya (`out` – kapad, blött schakt). `people.js` och `dispatch.js` känner inte längre till kuppen, hunden eller läckan.
- Kaosknappens steg för hissarna och besökarna och rundvisningens omläggning till panoramahissen kommer ur registret (`chaos`, `detour`).
- Gränssnittet har ett eget register, `src/incui.js`: knapparna i *Framkalla*, incidentkorten och regissörens klipp (förvarningen och det sevärda) är en post per incident. hud.js, director.js och panels.js går igenom listan.
- Inget beteende är ändrat: facit är identiskt. Vinsten: en ny incident berör ungefär 5–6 filer i stället för omkring 20, och sju filer behöver inte röras alls (`sim.js`, `people.js`, `dispatch.js`, `input.js`, `actions.js`, `chaos.js`, `director.js`). Registret kostar under 1 % av simuleringens körtid.

## 2026-11-20 – snabbare tester i vardagen
- `npm run quick` (och `/tests.html?quick`): typkontrollen och testsviten i snabbläget – två dygn i stället för tio i varje block av invarianttesterna, två i stället för sex med slumpade spelaråtgärder, färre frön i dockhuset, kaosknappen och flyttvalen, facit för första dygnet per styrlogik, och utan de statistiska jämförelserna mellan styrlogikerna. Ungefär halva tiden (2,3 min mot 4,5 min på fyra kärnor). `npm run check` kör allt som förut, och CI kör hela sviten.
- I sviten: `test(namn, fn, { slow: true })` körs bara i hela sviten, `some(lista, n)` ger de n första i snabbläget.

## 2026-11-19 – färre CI-körningar
- GitHub Actions (`.github/workflows/check.yml`) körs vid push bara på `main` (samma commit testades annars två gånger, på arbetsgrenen och på main) och vid pull request. Ändringar som bara rör `.md`-filer startar ingen körning (`paths-ignore`).
- CLAUDE.md: `npm run check` körs lokalt före varje commit – CI ska inte vara det som hittar felen.

## 2026-11-19 – skyltarna på engelska
- Våningsskyltarna har engelska namn när spelet visas på engelska: namnet står kvar och verksamheten översätts (Glada Tanden Dental, Pixel & Planka Game Studio, Rymdkakan Advertising, Kvarnström Attorneys, Quasar Laboratory, Tornplan Metro). Gunnars och Doris titlar använder samma namn.
- Språket byts med två pixelflaggor (svensk och brittisk) längst upp till höger i panelen, ovanför ?-knappen; den valda är intryckt med marinblå ram. Valet under Inställningar ⚙️ finns kvar.
- Språkknappen heter Svenska på båda språken, och brandvåningens ”slumpad” under Framkalla heter ”random” på engelska.

## 2026-11-19 – vaktmästaren och vardagsolyckorna
- **Pannrummet och dagvaktmästaren Bosse** (07–16): pannrummets dörr syns i hallen på P1 (driftcentralens fönster flyttade en bit åt höger). Bosse står vid pannan, gör småjobb på våningarna, fikar och äter lunch på stationen. Kvällsvaktmästaren börjar sin runda vid pannan. Vid en olycka får husets vaktmästare ett uppdrag (`callJanitor` i crew.js) – finns ingen i huset rings en jourvaktmästare in.
- **🪟 Fönsterputsaren fastnar** (`src/gondola.js`): vinschen kärvar mitt på fasaden. Vaktmästaren vevar upp gondolen för hand, öppnar lastluckan på 12–14 eller så firar räddningstjänsten ner Hasse till takterrassen. Hissbalken står så länge, och Hasse går av passet efteråt.
- **🐕 Hunden som rymmer** (`src/dog.js`): en pudel sliter sig ur kopplet (eller smiter ut ur kenneln på Vovve Spa), springer och åker hiss. Ägaren eller hundfrisören och vaktmästaren jagar den. Driftchefen kan spärra hissarna på hundens våning – då får de som väntar där ta trappan.
- **🚿 Vattenläckan** (`src/leak.js`): ett rör spricker och vattnet rinner nedåt våning för våning och in i schakten tills vaktmästaren stänger huvudkranen i pannrummet. De blöta hissarna står still eller kör vidare med risk för kortslutning. Pölar, dropp och VÅTT GOLV i hallarna, folk halkar, och från labbet är vattnet grönt.
- Alla tre kommer i dygnets slumpade tidtabell med förvarning, kan framkallas i panelen (vattenläckan även på en vald våning) och ingår i Murphys lag. Var och en har ett incidentkort med driftchefens beslut, regissören klipper dit och sammanfattningen berättar hur det gick.
- Dokumenterat i README, hjälprutan (?) i spelet, CLAUDE.md (arkitekturtabellen: `gondola.js`, `dog.js`, `leak.js`, vaktmästaren i `crew.js`) och IDEER.md (det som är byggt är struket).
- Rättat: en ny simulering nollställer `S.heistDay`, så att en kupp i en tidigare simulering i samma process (testerna, ligan) inte stänger av kuppen i nästa.
- Den som är på uppdrag tar trappan när ingen hiss går. Två nya regler i testvakten: ingen kliver på en hiss som står still för vattnet, och ingen utom de som jagar kliver på där hissarna är spärrade för hunden.

## 2026-11-19 – Murphys lag (kaosknappen)
- En röd knapp under ett gul-svart plastlock i *Framkalla*: första klicket fäller upp locket (knappen blinkar), ett andra klick inom tre sekunder utlöser kaoset. Går att trycka **en gång per dygn**; locket plomberas om kl 06.
- Allt går inte att ha igång samtidigt (kuppen kräver ström, ingen brand och en ledig lastkaj), så knappen startar en kedjereaktion (`src/chaos.js`, `S.chaos`): värmebölja, ambulans, tågstörning och VIP → storm med blixt som slår ut strömmen → het motor när strömmen är tillbaka → hissfel, linbrott och panoramahissen fast på fasaden → turistbuss och rundvisning → brand → kuppen som final → flyttbilen. Ett steg som inte kan börja inom sin väntetid hoppas över.
- Driftchefen tar besluten som vanligt. När allt har lugnat sig sammanfattar en informationsruta (och dagens sammanfattning) vad som gick fel och vad som aldrig hann hända. En egen siren i husmusiken när kedjan startar.
- `triggerFault`, `triggerHeat`, `triggerCable` och `triggerPano` returnerar nu om något hände.

## 2026-11-19 – svenska som standard
- Spelet visas på svenska igen om inget annat är valt; engelska väljs under Inställningar ⚙️ (eller `?lang=en`). Ett sparat val gäller som förut.

## 2026-11-19 – huset bara går, rundvisningen, kuppen och engelska

### Ingen startmeny – ett enda Tornet
- Startmenyn är borttagen. Huset startar direkt (`src/start.js`); första gången visas uppstarten i DOS-svart och välkomstrutan, och sedan erbjuder Berit en rundvisning.
- Borta: scenarierna, Ny dag (Egenskaper), Dagens Torn, Spela om, det korta 6-minutersdygnet och dygnsskiftet ”Börjar om”. Dygnet rullar alltid vidare kl 06.
- Allt som går att ställa in görs i kontrollpanelen: styrlogik, slumpen, driftchefen, felknappar, underhåll och språk. Valen sparas i `localStorage`.
- Kvar för utvecklaren: `?seed=` (ett bestämt frö) och, internt, det korta tempot och `'ny'`-skiftet för testerna, ligan och `npm run bench`.

### Rundvisningen i husets vanliga gång (`src/visning.js`, `src/intro.js`)
- Berit visar en gäst (spelaren) runt i det dygn som pågår: entrén, driftcentralen, perrongen, Sky Café, takterrassen och tillbaka.
- Hon ringer bemanningen, och vikarien **Kicki** sköter receptionen under tiden – även larmen.
- Stoppen är platser, inte klockslag, och Berit berättar om det som händer där just då (tåget, chefens senaste beslut, trasiga hissar, dagens händelser).
- Händer något lägger hon om rutten dit – brand, storm, strömavbrott, hissfel, linbrott, panoramahissen på fasaden, flytten – aldrig in i brandzonen, och fortsätter sedan.
- Beställs från ?-rutan, entrén eller Berits ruta.
- Berit pratar högt med webbläsarens talsyntes (svensk eller engelsk röst efter språket); musiken sänks medan hon pratar.

### Rundvisningen dygnet runt
- Kvällsvärden **Yvonne** (19–07) sitter i receptionen när Berit har gått hem och tar rundvisningarna då. Hon sitter kvar på morgonen tills Berit är i huset, och Kicki lämnar över till nästa skift om guiden fortfarande är ute.
- Rundvisningen går att framkalla (🛎️ under Framkalla): den börjar direkt, och guiden avbryter rasten. Finns ingen receptionist i huset tar väktaren eller driftchefen den – chefen säger varför.
- Stängda stopp – takterrassen, Sky Café, perrongen när tågen inte går – låses upp av den som har nycklarna: vaktmästaren, väktaren eller en inringd jourvaktmästare. Gallret är uppe bara för gruppen, och nyckelbäraren låser efter dem.
- Knappar, repliker och loggen visar guidens namn. Yvonne har också en kvinnlig röst.
- Nästa rundvisning börjar först när förra gästen har lämnat huset, så att två gäster aldrig är ute samtidigt.

### Kuppen på 5:an (`src/heist.js`)
- En sällsynt incident i slumpen (högst en per dygn, kräver ledig lastkaj) och en knapp under Framkalla.
- Ett gäng från ”Fasad & Fönster AB” tar driftcentralen och kapar alla hissar utom varuhissen (`e.hijack`). Gisslan samlas i Sky Café; de som kommer under tiden vänds i dörren.
- Den som blev över – Berit på rundvisning, en boende, en tekniker eller den högst upp i huset – smyger i trapporna, slår av borren och signalerar till polisen från taket.
- Polisens insatsledare bestämmer (eller spelaren): vänta eller klippa strömmen (då släpper valvets lås), gå in via garaget eller taket, stoppa tåget, gå in nu. Gänget flyr den väg som inte är spärrad – skåpbilen, en helikopter eller tunnelbanan – eller grips. Ingen skjuter, ingen dör.
- Grafik: skåpbilen på rampen, gänget i overall, polisens blåljus, BRRRRR i valvet; ragtime och siren; utfallet i dagens sammanfattning.

### Engelska som standard (`src/lang.js`, `src/lang-en.js`)
- Spelet visas på engelska; svenska väljs under Inställningar ⚙️ och byts sömlöst mitt i ett dygn (`?lang=sv/en` i adressen).
- Koden och simuleringen skriver svenska; gränssnittet översätter allt när det visas (panelen, textskylten, verktygstips, overlayer, pixelgrafikens text, rundvisningen). Även gamla loggrader byter språk, och simuleringen påverkas inte.
- Omkring 2 500 mallar (svensk → engelsk, med värden `{0}` …). Texter utan egen mall delas vid avskiljarna och sätts ihop av bitarna.
- `npm run lang` (`tools/lang.mjs`) listar svenska texter i koden som saknar engelsk mall.

### Rättade fel
- Ett byte av brandläge från brandzon lade inte tillbaka passagerarnas stopp – hissen kunde åka förbi deras våningar.
- En väntande som var tilldelad en hiss hen inte längre fick åka (brandmännen och brandhissen) släpps nu direkt.

### Tester
Nya tester för rundvisningen (stoppen, vikarien, larmen, beställning över dygnsskiftet, avbeställning), kuppen (av sig själv, polisens val och flyktvägarna, under rundvisningen) och språket. Nya vaktregler: ingen kliver på en kapad hiss, gisslan lämnar inte Sky Café mitt i kuppen. 131 tester.

# Tornet

**▶ Play now: <https://thohig.github.io/tornet/>**

A skyscraper in 16-bit pixel art where eight elevators, a few hundred people and a duty manager live their own lives – a dollhouse to watch rather than a game to win. The building's control system is called **Hiss-O-Matic 3000**, and everything is drawn in the 90s palette *Kontor 95* ("Office 95").

The building runs itself: the duty manager in the control room makes every decision and explains why, and a director cuts the camera to wherever something is happening. At any time you can take over a decision, follow a person or an elevator, or trigger almost anything – a fire, a power cut, a storm or a moving day.

![The roof terrace at dusk: the hoist beam lowers a safe while the evening rush fills the elevators](bilder/taket.png)

Tornet ("The Tower") is Swedish, and so is its code. The game starts in English unless your browser is set to Swedish, and the other language is one click away.

![The evening rush: the elevators, the escalator and the metro under the building](bilder/rusning.gif)

## Getting started

Play straight in the browser at **<https://thohig.github.io/tornet/>** (GitHub Pages, built from `main`). The page is cached for 10 minutes, so a new push can take a while to show.

**One building for everyone.** There is a single Tornet, and it lives around the clock on a server, whether anyone is watching or not. The page walks into that building: everyone who is in sees the same day, anyone can take over a decision or trigger something, and the panel shows who did what. Up to 50 can be in at once (the rest queue), there is no pause, and the night is only skipped when those who are in vote for it. When you come back you are told what happened while you were away.

To run the code locally: there is no build step. The browser loads the source as ES modules directly.

```bash
python3 serve.py     # the game
npm run server       # the building (optional): one house for everyone on http://localhost:8803
```

Then open <http://localhost:8123>. With the building's server running the page walks into it; without it, add `?lokal` (or a `?seed=`) for a building of your own in the browser. The server sends no cache headers, so changes in the code show on reload. It only listens on your own computer and only serves the game's files. The game fetches nothing from outside, and the font is in `fonts/`; a Content-Security-Policy in `index.html` only lets the page run its own scripts. The icons are in `ikon/`: the tab icon, the home-screen icon and `Tornet.icns`, the same image in macOS format.

- `python3 serve.py --lan` lets others on the network in, for example another computer on the same wifi.
- `python3 serve.py --auto-stop` shuts the server down by itself a while after the game has been closed.

There is no start menu – there is a single Tornet, and it is always running. The first time you see the boot sequence in DOS black and a short welcome box, and then the receptionist **Berit** offers a **guided tour**. It takes place in the day that is already going on: Berit calls the stand-in Kicki to the desk and shows a guest (you) around the building, and if something happens – a fire, an elevator fault, a storm – you go there and watch. Berit speaks aloud with the browser's speech synthesis when the sound is on. You can ask her for another tour from the help (?), the lobby or her box when you follow her.

Everything that can be set is set in the control panel while the building runs: control logic, randomness (how often incidents come), the duty manager, wrong buttons and maintenance. Your choices are remembered until next time. The day always rolls over at 06:00.

The game starts in **Swedish** if your browser is set to Swedish and in **English** otherwise; with the flags at the top right of the panel (or under The building 🏢) you switch language (and back) in the middle of a day, and your choice is remembered – everything in the panel and the picture, even what has already happened, changes language at once. The code and the simulation are written in Swedish; the translation happens when the text is shown (`src/lang.js`, `src/lang-en.js`). Texts with values are written sv`…` (`src/sv.js`) and then know their template, so the translation never has to guess where the values begin and end. The panel's sentences with values in bold or countdowns are written sh`…` and are translated as whole sentences.

URL parameters:

- `?seed=123` gives the same day every time (good for debugging and for sharing a day). With `&h=17.5` (time of day) or `&t=` (simulation time) the day is fast-forwarded and the game is paused there; `&follow=H2` follows an elevator, a floor or a person. When a rule fails in the tests they print such a link.
- `?lokal` gives a local building of your own instead of the shared one (so does `?seed=`), with pause.
- `?lang=sv` or `?lang=en` picks the language.
- `?prof=1` shows how long each part of the frame takes to draw.

## The building

- **19 floors**, from the metro station **TB** under the garage, via the lobby **E** and the sky lobby on **6**, up to the roof terrace **T** with a helipad.
- **Low zone** L1–L2 (TB–5) and **high zone** H1–H2 (6–T) are stacked in the same shafts.
- **The express elevators** X1–X2 are double-deckers between the lobby and the sky lobby. X1 goes all the way down to the metro.
- **The freight elevator V** takes cleaning carts, parcels, removals and the fire brigade.
- **The panorama elevator P** runs in a glass tube on the outside of the facade, all the way from the platform up to the roof.
- **The metro station** Tornplan Metro lies under the building: the platform has a kiosk, a timetable and a bench, and the train brings people in a bunch.
- **The people:** employees, visitors, residents, night staff and regulars with quirks of their own. Among the regulars are Gunnar who hates waiting, Doris who holds the door and Majken, 87, who talks to everyone in the elevator.
- **The staff:** duty managers, vision mixers, a receptionist (with the stand-in Kicki when she gives a tour), a caretaker and a window cleaner. They have shifts, breaks and posts.
- **Events:** fire with the fire brigade and an assembly point, power cuts with backup power, storms and lightning, elevator faults and snapped cables, overheated motors, the panorama elevator stuck on the facade (the rescue service lowers people on ropes or takes them with the ladder truck), an ambulance, a moving day with a hoist beam, a VIP helicopter, metro trains arriving in a bunch – and sometimes **the Heist on 5** (if you trigger it while the loading dock is busy, the van drives around the block until it is free): a gang of robbers from "Fasad & Fönster AB" hijacks the elevators to empty the vault in Guldbanken, the hostages are gathered in Sky Café, the one who was left over sneaks around in the stairs, and the police incident commander decides (nobody shoots and nobody dies). You can also send a tourist bus: a guide leads a group on a city tour up to the roof terrace and Sky Café. The caretaker Bosse turns out when everyday things go wrong: when the window cleaner's gondola gets stuck on the facade, when a poodle from the dog salon escapes and rides the elevators around the building, and when a water pipe bursts and the water runs down through the floors and the shafts until he has shut the main valve in the boiler room. Sometimes **Hiss-O-Matic 3000** itself crashes: the elevators go into emergency mode and stop on every floor while support asks whether you have tried restarting. The train can get stuck in the tunnel so the platform fills up, someone can panic in a packed elevator that stopped dead, and in the afternoon a company can throw an office party with balloons that get caught in the elevator doors and a cake that has to take the freight elevator. The escalator to the express's upper deck can stop dead, and then people either walk on it or take the lower deck while the caretaker looks for whatever tripped the emergency stop. And once a day you can flip up the plastic cover and press the red button **Murphy's law**: then everything that can go wrong does, one thing after another – storm, lightning and power cut, elevator faults, a snapped cable, fire and finally the heist – and the building has to cope as best it can.
- **Music:** house music that follows the day (ragtime in the rush, waltz, lunch jazz, lounge, music box) with short stingers when something happens, and elevator music of its own inside the elevator you follow. The doors and the dings land on the beat, so the whole building plays along. The music is off until you turn it on in the panel.

The control logic can be changed while the building runs:

| Control logic | How it picks an elevator |
|---|---|
| **Smart** | Destination dispatch with a cost function (pickup, trip, stops and load), reassignment and learning parking |
| **Rush** | Like Smart, but senses the traffic pattern and the train timetable |
| **Eco** | Weighs kWh against waiting time |
| **Nearest** | The elevator that is closest |
| **Chaos** | A random elevator |
| **Buttons** | Old-fashioned hall buttons ▲/▼ – the controller does not know where people are going |

## Controls

| | |
|---|---|
| Click in the picture | Follow a person, elevator or floor |
| Space | Pause |
| 1 / 2, − / + | Speed (¼× ½× 1× 2×) |
| N | ⏩ Skip the night (the evening and the night, stops in the morning or when something happens) |
| F | Detach or attach the camera |
| A | The director (automatic camera) – on from the start, takes the camera back when you let go of it; A turns it off |
| H | Cinema mode |
| T | Name tags |
| S | Change control logic |
| M | Sound |
| ↑ ↓ PgUp PgDn Home End | Scroll |
| Esc | Stop following or close the view |

Everything else is in the control panel on the left. Every icon is explained when you hover over it. If something goes wrong in the game it does not freeze: the error is shown in a red box at the bottom left (click to close) – please send the text if you see it.

**On a phone you watch.** The picture fills the screen, with a line that says what the director is showing and the buttons pause, the director and sound (and ⏩ at night). Tap a person, an elevator or a floor to follow it, and drag the picture to see the rest of the building. Running the building – incidents, control logic, the duty manager's decisions – takes the control panel, which needs a computer.

## Development

Node is only needed for tests and type checking.

```bash
npm test            # the whole test suite in Node, in parallel (--jobs=N)
npm run typecheck   # tsc on the JSDoc types
npm run check       # type check, the source checks, the whole suite and the server test
npm run quick       # quick mode: fewer random days, about half the time
npm run server      # the multiplayer server: one building for everyone on http://localhost:8803
npm run server-test # the server for real: 50 players and the queue, whole clients with the same checksum, a restart
npm run year        # 1,000 days in a row with nobody watching (≈12 min) – nothing may grow or get stuck
npm run golden      # rewrite the reference after intentional behaviour changes
npm run snapshot    # the saved building for a new SAVE_VERSION
npm run bench       # the speed of the simulation
npm run league      # the control logics against each other: waiting time, kWh, stairs …
npm run playtest    # playtest in Chromium (= npm run check:ui): chaos days and fixed moments, see below
npm run lines       # code lines that are too long (the text does not count)
npm run lang        # Swedish texts in the code without an English template
npm run determinism # the simulation without Math.sin/exp/log/pow, Math.random or the wall clock
npm run new-incident -- duva "Duvan i hallen" "Pigeon in the hall" 🐦   # the skeleton of a new incident
npm run hooks       # the git hook: npm run quick before every commit
```

The same test suite runs in the browser at `/tests.html`. The panel and the pixel art are not tested in Node – `npm run playtest` does that in a real browser. It plays chaos days and looks for errors, Swedish left behind in the English interface and text drawn on top of other text in the picture. It also takes screenshots of fixed moments on a computer and on a phone (portrait and landscape) and compares them with the previous reference: open `tools/playtest-out/ögon/index.html` to see what has changed, and run `npm run playtest -- --del=ögon --godta` when the change is intentional. It needs Playwright, which is not a dependency of the project: `npm i --no-save playwright && npx playwright install chromium`. Run it after changes to the interface or the texts (`--seeds=21,5`, `--lang=en`, `--keep` saves screenshots in `tools/playtest-out/`). On GitHub, `npm run check` runs on push to `main` and on pull requests (not when only `.md` files have changed). Run `npm run quick` locally before every commit and the whole `npm run check` before anything lands on `main`. `npm run hooks` installs a git hook that does it for you, and that runs the playtest when the interface has changed (`git commit --no-verify` skips it).

**Design.** The simulation in `src/` never touches the DOM or canvas and runs headless in Node with a fixed time step and seeded randomness in named streams. The same seed always gives exactly the same day, bit for bit in every browser – that is what multiplayer rests on: the server (`server/`, Node without dependencies) runs the one simulation that counts, and every browser runs the same simulation in lockstep and compares checksums. The whole building can be saved and loaded as JSON (`src/sync.js`). The graphics only read the simulation's state, and everything the player does goes through `act()` and a queue, so it takes effect in the same step for everyone. The building is described as data in `BUILDING` in `config.js`, and the rest is derived from there. The building's subsystems and incidents are listed in two registries: `src/systems.js` (the simulation – how they tick, start and warn, what the duty manager does and what the people and the elevators need to know) and `src/incui.js` (the interface – the button under *Trigger*, the incident card and the director's cuts). A new incident is a module of its own and an entry in each of the registries. More about the architecture and the rules is in [CLAUDE.md](CLAUDE.md) (in Swedish).

All text in the game and in the code is written in Swedish, and so are the comments, the changelog and the other documents in the repository.

What has changed is in [CHANGELOG.md](CHANGELOG.md).

**License.** Tornet is free software under the [MIT license](LICENSE). The font VT323 in `fonts/` has its own license, the SIL Open Font License ([fonts/OFL.txt](fonts/OFL.txt)).

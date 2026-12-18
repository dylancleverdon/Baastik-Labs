# Baastik Labs repo: Concrete (game)

This repository holds more than one program. **Concrete** (a greyscale silhouette chase
roguelike platformer on skyscraper rooftops) lives only on the long-lived `game` branch, which has its own history.

## Branch policy (important)
- Concrete's code lives on `game`. **Never merge it into `main` or `norg`**, and never touch other
  programs' branches from a game session.
- Work on a `claude/*` session branch, then merge into `game` to ship. Only push to `game` when
  `npm test` and `npm run typecheck` pass.
- **Every push to `game` is a release** (`.github/workflows/concrete.yml`): tests, web build, signed
  APK, Mac app + installer, then `concrete-v<VERSION>.<run>` (prerelease, never "Latest") and the
  rolling `concrete-channel` release with `manifest.json`. Installed copies pick it up within an
  hour. Releases never touch other programs' releases.

## Build and test
```
npm install
npm test            # vitest: physics feel, validator, generator, full-run determinism, boss flow
npm run typecheck
npm run build       # dist/index.html + dist/game.js, and dist/concrete.html (single file)
npm run dev         # local server with rebuild on change (http://localhost:8000)
```

## Architecture (keep it portable)
- `src/core/` is the whole game with **no DOM, Node or OS APIs**: fixed 60 Hz timestep, seeded
  `Rng` only (never `Math.random`), so seed + inputs reproduce a run exactly. Ports (Mac app,
  Android, ...) only add a shell and `src/platform/<name>/` adapters.
- `core/body.ts` is the single movement model (jump cancel, full air control, coyote time, jump
  buffer, fast-fall, 8-way dash). **The validator runs this same code**, so tuning changes keep
  generated levels honest. All feel numbers live in `core/tuning.ts`.
- Levels: `generator.ts` lays out a chunk from a seed (per-stage `Theme.style`: standard; stage 3 `skyway`
  = floating platforms only, no ground; stage 4 `swarm` = ground-heavy, crawling with enemies); `validator.ts` proves it clearable (search
  bot using real physics, base kit only: run + jump, no dash/items, against the chasing ninja's pace with a
  margin, inputs only every few ticks). `track.ts` builds a whole zone up front
  (`ZONE_LAYOUT`, 10 chunks then the boss; chunk 0 of every level is flat). Level 2+ has slopes (`Tile.SlopeUp/SlopeDown`, handled in `body.ts`; standing still slides you downhill). Runs open with a 3-2-1-GO countdown (`Run.countdown`). Two modes (title MODE row, `RunConfig.mode`): **fight** = `FIGHT_LAYOUT` (2 chunks then the boss, item pick, next boss) and **flight** = `FLIGHT_LAYOUT` (platforming only; near each level end the next is built seamlessly, you get a free power-up and +10 run speed from 150, ninja pace scales). Power-ups are a dev panel setting (`App.powerUps`, off by default for now): off = no item picks after bosses and no free pick-ups in flight. Bosses 2+ have tall arenas (`chunk.sky` rows above the screen, `camY` follows you up), more/stronger weak points (2,3,4,4,5 hits), moving ones from boss 3, own bullet patterns; the last boss is a full tower. Difficulty: Easy run speed 150, Hard 190 (ninja pace scales, capped at 80% of run speed). Current scope: one zone, dawn ("First Light", the sun rises with your
  progress), chunks straight into the boss; `Run.zoneLimit` = 1, so beating the boss clears the
  run (item picks will go there). Mini-boss arenas and doors to further zones are built but unused.
- Look: **greyscale only**; the one colour is the red of boss weak points. Pure black is reserved
  for things you collide with or get hit by; scenery stays in lighter greys.
- The chaser: `Run.chaserX` is a ninja advancing at the zone pace (`scrollSpeed`, the old auto-scroll);
  touching him ends the run; he stays at most ~2.5 screens behind (off screen, a circle on the left edge tracks his height and
  distance) and pauses in arenas and while you
  wait to respawn after a fall (a grey stand-in marks the spot). The camera follows the player.
- Bosses (`boss.ts`) are background scenery; their attacks are bullets in the play space; red
  weak points open in rounds. After a boss, doors pick the next zone (risky/safe). A run is
  reproduced by **seed + route** (the doors taken).
- `run.ts` is one run; `app.ts` is the screen flow. Platform: `platform/web/` (canvas renderer,
  keyboard+gamepad input, audio, dev panel).

## Apps and updates (no secrets, nothing manual for the player)
- `desktop/`: Electron shell for Mac (`main.cjs`). Serves the game from `concrete://game/`,
  preferring a downloaded update in userData over the bundled copy. Hourly it reads
  `concrete-channel/manifest.json`, downloads a newer game over HTTPS, verifies SHA-256, swaps it
  in and reloads between runs. Bump `desktop/shell-version` only when `main.cjs`/packaging changes:
  that makes installed apps offer the new installer. Local test: `CONCRETE_MANIFEST_URL=http://127.0.0.1:...`.
- `android/`: native Java WebView shell (`MainActivity`, `Updater`), same update scheme, served via
  `WebViewAssetLoader`. Bump `android/shell-version` when the native code changes. **Never commit
  a signing key** (public repo): CI signs with the `CONCRETE_KEYSTORE_B64` / `CONCRETE_KEYSTORE_PASSWORD`
  repo secrets (alias `concrete`) when set, else a throwaway debug key. Game updates don't depend
  on the key; only installing a new shell over an old one does.
- `npm run build` also writes `dist/app-game/` (the single-file game + music + `version.json`
  with `CONCRETE_BUILD_NUMBER`), which both shells bundle.
- Icons: `node scripts/make-icons.cjs` (needs Playwright) regenerates `desktop/icon.png` and the
  Android mipmaps.

## Items, save points, chunk library
- `core/items.ts`: offered 3-at-a-time after each boss (`Run.offers` / `pickItem`). Abilities live
  on the body (`maxAirJumps`, `maxDashes`, `glide`); the validator always uses the base kit.
- Save points: beating zone N's boss emits `unlock:N+1`; `App.save` persists it (platform stores it).
- `chunks/library.json` (format in `core/library.ts`) is mixed into zones (`libraryShare`), each
  library chunk re-validated at the live speed. Add chunks from the map builder ("Copy library JSON").

## Beta tools
Backquote opens the dev panel: time scale, pause/frame-step, practice any section of any seed
(+route), loop section, replay last attempt, god mode, scroll override, validator route ghost,
hitboxes, chunk info, chunk rating (`]` good / `[` bad, exported as JSON for the future curated
chunk library), live tuning, and **chunk review** (every chunk played is kept, latest 300, with a picture,
good/bad and a 1-10 difficulty rating, reviewable from the title screen). F2 (or the dev panel) opens the **map builder**: paint a chunk, validate it (route
ghost), playtest it on a loop, save it to your library, load rated chunks, copy library JSON.

## Music
The user supplies music: `music/` + `music/tracks.json` (see `music/README.md`; optional `"names"` map gives
display names). Settings > SONGS lets the player pick the song for each level, bosses, title and game over
(`SaveData.songs`, `MUSIC_SLOTS`); defaults live in `DEFAULT_SONGS` in `platform/web/main.ts`.
Every launch opens on the intro (`Screen "intro"`, ~64 s, any key skips): BAASTIK LABS card, the title scene
builds layer by layer (`drawBackground(..., reveal)`), then the menu; it plays the `intro` track.

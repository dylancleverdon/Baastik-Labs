# Baastik Labs repo: Concrete (game)

This repository holds more than one program. **Concrete** (a greyscale silhouette auto-scrolling
roguelike platformer on skyscraper rooftops) lives only on the long-lived `game` branch, which has its own history.

## Branch policy (important)
- Concrete's code lives on `game`. **Never merge it into `main` or `norg`**, and never touch other
  programs' branches from a game session.
- Work on a `claude/*` session branch, then merge into `game` to ship. Only push to `game` when
  `npm test` and `npm run typecheck` pass.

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
- Levels: `generator.ts` lays out a chunk from a seed; `validator.ts` proves it clearable (search
  bot using real physics, base kit only: run + jump, no dash/items, against the auto-scroll with a
  margin, inputs only every few ticks). `track.ts` builds a whole zone up front
  (`ZONE_LAYOUT`). Current scope: one zone, dawn ("First Light", the sun rises with your
  progress), chunks straight into the boss; `Run.zoneLimit` = 1, so beating the boss clears the
  run (item picks will go there). Mini-boss arenas and doors to further zones are built but unused.
- Look: **greyscale only**; the one colour is the red of boss weak points. Pure black is reserved
  for things you collide with or get hit by; scenery stays in lighter greys.
- Bosses (`boss.ts`) are background scenery; their attacks are bullets in the play space; red
  weak points open in rounds. After a boss, doors pick the next zone (risky/safe). A run is
  reproduced by **seed + route** (the doors taken).
- `run.ts` is one run; `app.ts` is the screen flow. Platform: `platform/web/` (canvas renderer,
  keyboard+gamepad input, audio, dev panel).

## Beta tools
Backquote opens the dev panel: time scale, pause/frame-step, practice any section of any seed
(+route), loop section, replay last attempt, god mode, scroll override, validator route ghost,
hitboxes, chunk info, chunk rating (`]` good / `[` bad, exported as JSON for the future curated
chunk library), live tuning.

## Music
The user supplies music: `music/` + `music/tracks.json` (see `music/README.md`).

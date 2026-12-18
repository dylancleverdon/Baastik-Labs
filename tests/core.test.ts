import { describe, expect, it } from "vitest";
import { App } from "../src/core/app";
import { makeBody, stepBody, type Controls } from "../src/core/body";
import { ROWS, TILE } from "../src/core/constants";
import { buildChunk, generateChunk } from "../src/core/generator";
import { emptyInput } from "../src/core/input";
import { hashString, normalizeSeed, Rng } from "../src/core/rng";
import { Run } from "../src/core/run";
import { chunkHash, chunkTile, makeChunk, setGround, Tile } from "../src/core/tiles";
import { createTuning } from "../src/core/tuning";
import { ZONE_LAYOUT } from "../src/core/track";
import { chunkFromLibrary, chunkToLibrary } from "../src/core/library";

const BOSS_INDEX = ZONE_LAYOUT.indexOf("boss");
import { validateChunk } from "../src/core/validator";

const tuning = createTuning();
const flatWorld = { tileAt: (_c: number, r: number) => (r >= ROWS - 3 ? Tile.Solid : Tile.Empty) };
const ctl = (o: Partial<Controls> = {}): Controls => ({ moveX: 0, moveY: 0, jumpHeld: false, jumpPressed: false, dashPressed: false, ...o });

function standing() {
  const b = makeBody(100, (ROWS - 3) * TILE - 14);
  stepBody(b, ctl(), tuning, flatWorld);
  return b;
}

describe("rng and seeds", () => {
  it("is deterministic", () => {
    const a = new Rng(42), b = new Rng(42);
    for (let i = 0; i < 100; i++) expect(a.next()).toBe(b.next());
  });
  it("normalizes typed seeds", () => {
    expect(normalizeSeed(" neon-42! ")).toBe("NEON42");
    expect(hashString("NEON42")).toBe(hashString(normalizeSeed("neon 42")));
  });
});

describe("movement feel", () => {
  function apex(holdTicks: number): number {
    const b = standing();
    const y0 = b.y;
    let minY = b.y;
    for (let i = 0; i < 90; i++) {
      const held = i < holdTicks;
      stepBody(b, ctl({ jumpHeld: held, jumpPressed: i === 0 }), tuning, flatWorld);
      minY = Math.min(minY, b.y);
    }
    return y0 - minY;
  }
  it("releasing jump cuts the jump short", () => {
    const tap = apex(2), full = apex(60);
    expect(full).toBeGreaterThan(55);
    expect(tap).toBeLessThan(full * 0.4);
  });
  it("can reverse direction quickly mid-air", () => {
    const b = standing();
    for (let i = 0; i < 30; i++) stepBody(b, ctl({ moveX: 1 }), tuning, flatWorld);
    stepBody(b, ctl({ moveX: 1, jumpHeld: true, jumpPressed: true }), tuning, flatWorld);
    expect(b.onGround).toBe(false);
    let ticks = 0;
    while (b.vx > 0 && ticks < 60) { stepBody(b, ctl({ moveX: -1, jumpHeld: true }), tuning, flatWorld); ticks++; }
    expect(b.onGround).toBe(false);
    expect(ticks).toBeLessThanOrEqual(4);
  });
  it("buffers a jump pressed just before landing and allows coyote time", () => {
    const b = makeBody(100, (ROWS - 3) * TILE - 14 - 4);
    stepBody(b, ctl({ jumpHeld: true, jumpPressed: true }), tuning, flatWorld);
    let jumped = false;
    for (let i = 0; i < 6 && !jumped; i++) jumped = stepBody(b, ctl({ jumpHeld: true }), tuning, flatWorld).jumped;
    expect(jumped).toBe(true);
  });
});

function flatChunk(width: number, heightAt: (c: number) => number) {
  const c = makeChunk(width, heightAt(0));
  for (let i = 0; i < width; i++) setGround(c, i, heightAt(i));
  c.endHeight = heightAt(width - 1);
  return c;
}

describe("items", () => {
  it("spring heels give an extra mid-air jump", () => {
    const b = standing();
    stepBody(b, ctl({ jumpHeld: true, jumpPressed: true }), tuning, flatWorld);
    for (let i = 0; i < 20; i++) stepBody(b, ctl({ jumpHeld: false }), tuning, flatWorld);
    expect(stepBody(b, ctl({ jumpHeld: true, jumpPressed: true }), tuning, flatWorld).airJumped).toBe(false);
    b.maxAirJumps = 1;
    b.airJumpsLeft = 1;
    const ev = stepBody(b, ctl({ jumpHeld: true, jumpPressed: true }), tuning, flatWorld);
    expect(ev.airJumped).toBe(true);
    expect(b.vy).toBeLessThan(0);
  });
  it("glide coat slows your fall while jump is held", () => {
    const fall = (glide: boolean) => {
      const b = makeBody(100, 20);
      b.glide = glide;
      const sky = { tileAt: () => Tile.Empty };
      for (let i = 0; i < 40; i++) stepBody(b, ctl({ jumpHeld: true }), tuning, sky);
      return b.vy;
    };
    expect(fall(true)).toBeLessThan(fall(false) * 0.5);
  });
  it("armor plate raises max health", () => {
    const run = new Run({ seed: "PLATE", cls: "blade" }, tuning);
    run.addItem("plate");
    expect(run.player.maxHp).toBe(4);
  });
});

describe("chunk library", () => {
  it("round-trips chunks and zones use library chunks that still validate", () => {
    const flat = flatChunk(56, (i) => (i > 20 && i < 23 ? 0 : 3));
    const entry = chunkToLibrary(flat, "test-1", "editor", 0.1);
    const back = chunkFromLibrary(entry)!;
    expect(chunkHash(back)).toBe(chunkHash(flat));
    const run = new Run({ seed: "LIB", cls: "blade", library: { version: 1, chunks: [entry] }, libraryShare: 1 }, tuning);
    expect(run.track.pieces.some((p) => p.libraryId === "test-1")).toBe(true);
  });
});

describe("validator", () => {
  it("passes flat ground and rejects impossible gaps and walls", () => {
    expect(validateChunk(flatChunk(40, () => 3), tuning).ok).toBe(true);
    expect(validateChunk(flatChunk(40, (i) => (i >= 15 && i < 25 ? 0 : 3)), tuning).ok).toBe(false);
    expect(validateChunk(flatChunk(40, (i) => (i >= 15 ? 8 : 3)), tuning).ok).toBe(false);
  });
  it("fails a chunk the auto-scroll is too fast for", () => {
    expect(validateChunk(flatChunk(40, () => 3), tuning, { scrollSpeed: 170 }).ok).toBe(false);
  });
  it("fails a chunk whose only route crosses spikes", () => {
    const c = flatChunk(40, () => 3);
    for (let i = 15; i < 25; i++) c.tiles[i * ROWS + (ROWS - 4)] = Tile.Spike;
    expect(validateChunk(c, tuning).ok).toBe(false);
  });
});

describe("generator", () => {
  it("is deterministic per seed", () => {
    const p = { width: 56, difficulty: 0.6, scrollSpeed: 90, startHeight: 3 };
    expect(chunkHash(generateChunk(123, p))).toBe(chunkHash(generateChunk(123, p)));
    expect(chunkHash(generateChunk(123, p))).not.toBe(chunkHash(generateChunk(124, p)));
  });
  it("only ships chunks the validator proved clearable", () => {
    for (let s = 0; s < 30; s++) {
      for (const d of [0.1, 0.6, 1]) {
        const b = buildChunk(s * 7919 + 3, { width: 56, difficulty: d, scrollSpeed: 60 + d * 70, startHeight: 3 }, tuning);
        expect(b.validation.ok).toBe(true);
        expect(chunkTile(b.chunk, 0, ROWS - 1)).toBe(Tile.Solid);
      }
    }
  });
});

describe("run", () => {
  function play(run: Run, ticks: number, f: (i: number) => Partial<ReturnType<typeof emptyInput>> = () => ({})) {
    for (let i = 0; i < ticks; i++) run.update({ ...emptyInput(), ...f(i) });
  }
  const bot = (i: number) => ({ right: true, jump: i % 40 < 20, jumpPressed: i % 40 === 0, attackPressed: i % 25 === 0 });

  it("same seed + same inputs = same game", () => {
    const a = new Run({ seed: "SAME1", cls: "blade" }, tuning);
    const b = new Run({ seed: "SAME1", cls: "blade" }, tuning);
    play(a, 900, bot);
    play(b, 900, bot);
    expect(a.stateHash()).toBe(b.stateHash());
    const c = new Run({ seed: "OTHER", cls: "blade" }, tuning);
    expect(chunkHash(c.track.pieces[1].chunk)).not.toBe(chunkHash(a.track.pieces[1].chunk));
  });

  function beatBoss(run: Run) {
    run.dev.god = true;
    run.skipToSection(0, BOSS_INDEX);
    play(run, 3000, bot);
    expect(run.mode).toBe("arena");
    expect(run.boss).not.toBeNull();
    play(run, 120);
    // Hit weak points directly as they open (aiming isn't what's under test here).
    for (let i = 0; i < 20000 && run.boss && !run.boss.defeated; i++) {
      for (const w of run.boss.weakPoints) if (w.open) run.boss.hit(w);
      play(run, 1);
    }
    play(run, 200);
  }

  it("runs dawn into the boss; beating it offers 3 items and unlocks the next section", () => {
    for (const cls of ["blade", "ranger"] as const) {
      const run = new Run({ seed: "BOSSTEST", cls }, tuning);
      expect(run.theme.id).toBe("dawn");
      beatBoss(run);
      expect(run.mode).toBe("items");
      expect(run.offers.length).toBe(3);
      expect(new Set(run.offers).size).toBe(3);
      expect(run.unlocked).toBe(1);
      const picked = run.offers[1];
      run.pickItem(1);
      expect(run.items).toEqual([picked]);
      expect(run.mode).toBe("run");
      expect(run.zone).toBe(1);
      expect(run.theme.id).not.toBe("dawn");
      play(run, 600, bot);
    }
  });

  it("a limited run ends with Section Clear", () => {
    const run = new Run({ seed: "BOSSTEST", cls: "blade" }, tuning);
    run.zoneLimit = 1;
    beatBoss(run);
    expect(run.mode).toBe("cleared");
  });

  it("can start from an unlocked section", () => {
    const run = new Run({ seed: "SAVEPT", cls: "blade", startZone: 1 }, tuning);
    expect(run.zone).toBe(1);
    expect(run.track.pieces[0].zone).toBe(1);
    expect(run.theme.id).toBe("rooftops");
  });

  it("with more zones enabled, a door leads into the next zone", () => {
    const run = new Run({ seed: "BOSSTEST", cls: "blade" }, tuning);
    run.useDoors = true;
    beatBoss(run);
    expect(run.mode).toBe("choice");
    const door = run.doors[0];
    run.player.body.x = door.x + 12 - 5;
    play(run, 30);
    play(run, 1, () => ({ up: true }));
    expect(run.zone).toBe(1);
    expect(run.mode).toBe("run");
    expect(run.choices).toEqual([{ themeIndex: door.themeIndex, risky: door.risky }]);
  });

  it("replaying a seed with a recorded route reaches the same zone", () => {
    const a = new Run({ seed: "ROUTE", cls: "blade", choices: [{ themeIndex: 3, risky: true }] }, tuning);
    a.useDoors = true;
    a.skipToSection(1, 0);
    expect(a.theme.id).toBe("datacore");
    expect(a.zone).toBe(1);
  });

  it("dies without god mode and reports it", () => {
    const run = new Run({ seed: "DIE", cls: "ranger" }, tuning);
    play(run, 4000);
    expect(run.mode).toBe("dead");
  });
});

describe("game modes", () => {
  it("flight: levels flow into each other, each one faster with a free power-up", () => {
    const t = createTuning();
    const run = new Run({ seed: "FLY", cls: "blade", mode: "flight" }, t);
    run.dev.god = true;
    run.countdown = 0;
    expect(run.track.pieces.some((p) => p.kind === "arena")).toBe(false);
    for (let lvl = 1; lvl <= 2; lvl++) {
      const b = run.player.body;
      b.x = run.zoneEndX - 300;
      b.y = 0;
      for (let i = 0; i < 30; i++) run.update(emptyInput());
      expect(run.zone).toBe(lvl);
      expect(t.runSpeed).toBe(150 + 10 * lvl);
      expect(run.items.length).toBe(lvl);
      expect(run.player.maxHp).toBeGreaterThanOrEqual(3 + lvl);
    }
    expect(run.mode).toBe("run");
  });

  it("flight: speed ramps up +10 across a level", () => {
    const t = createTuning();
    const run = new Run({ seed: "RAMP", cls: "blade", mode: "flight" }, t);
    run.dev.god = true;
    run.countdown = 0;
    run.update(emptyInput());
    expect(t.runSpeed).toBeLessThan(151);
    run.camX = (run.zoneStartX + run.zoneEndX) / 2;
    run.update(emptyInput());
    expect(t.runSpeed).toBeGreaterThan(154);
    expect(t.runSpeed).toBeLessThan(156);
  });

  it("fight: a short stretch of platforming, then the boss", () => {
    const run = new Run({ seed: "FIGHT", cls: "blade", mode: "fight" }, createTuning());
    expect(run.track.pieces.map((p) => p.kind)).toEqual(["chunk", "chunk", "arena"]);
  });
});

describe("power-ups setting", () => {
  it("off: flight still speeds up but hands out nothing", () => {
    const t = createTuning();
    const run = new Run({ seed: "FLY", cls: "blade", mode: "flight", powerUps: false }, t);
    run.dev.god = true;
    run.countdown = 0;
    run.player.body.x = run.zoneEndX - 300;
    run.player.body.y = 0;
    for (let i = 0; i < 30; i++) run.update(emptyInput());
    expect(run.zone).toBe(1);
    expect(run.player.maxHp).toBe(4);
    expect(t.runSpeed).toBe(160);
    expect(run.items.length).toBe(0);
  });
});

describe("respawn", () => {
  it("after a fall on the platforms-only stage, you come back standing on a platform", () => {
    for (const seed of ["ACID1", "ACID2", "ACID3", "ACID4"]) {
      const run = new Run({ seed, cls: "blade", mode: "flight", startZone: 2 }, createTuning());
      run.countdown = 0;
      run.chaserX = -99999;
      run.player.hp = run.player.maxHp = 99;
      const b = run.player.body;
      for (let k = 0; k < 4; k++) {
        b.x += 600; b.y = 13 * 16; b.vy = 400;
        let ok = false;
        for (let i = 0; i < 400 && run.mode === "run"; i++) {
          run.update(emptyInput());
          if (b.x > 0 && b.onGround && !run.pendingSpawn) { ok = true; break; }
        }
        expect(run.mode).toBe("run");
        expect(ok).toBe(true);
      }
    }
  });
});

describe("flight start stage", () => {
  it("starts on the chosen stage, 10 faster per level", () => {
    const app = new App();
    app.save = { ...app.save, mode: "flight", unlocked: 8 };
    app.startZone = 2;
    app.startRun("STAGE3");
    expect(app.run!.zone).toBe(2);
    expect(app.run!.gameMode).toBe("flight");
    expect(app.tuning.runSpeed).toBe(170);
  });
});

describe("songs page", () => {
  it("settings > songs picks a song per level and saves it", () => {
    const app = new App();
    let saved: unknown = null;
    app.onSave = (s) => { saved = s; };
    app.songOptions = ["run", "late", "datacore"];
    app.screen = "controls";
    app.menuIndex = 2; // SONGS
    app.update({ ...emptyInput(), confirm: true });
    expect(app.screen).toBe("music");
    app.update({ ...emptyInput(), menuDown: true }); // level 2
    app.update({ ...emptyInput(), menuRight: true });
    app.update({ ...emptyInput(), menuRight: true });
    expect(app.save.songs).toEqual({ level2: "late" });
    expect(saved).toBeTruthy();
    app.update({ ...emptyInput(), menuLeft: true });
    app.update({ ...emptyInput(), menuLeft: true });
    expect(app.save.songs).toEqual({});
    app.update({ ...emptyInput(), back: true });
    expect(app.screen).toBe("controls");
  });
});

describe("high speed generation", () => {
  it("flight levels 6-8 (speed 200-220) still get real sections, not flat fallbacks", () => {
    for (const zone of [5, 6, 7]) {
      const t = createTuning();
      t.runSpeed = 150 + 10 * zone;
      const run = new Run({ seed: "FAST" + zone, cls: "blade", mode: "flight", startZone: zone }, t);
      const built = run.track.pieces.filter((p) => p.kind === "chunk" && p.built).map((p) => p.built!);
      expect(built.filter((b) => b.attempt < 0).length).toBe(0);
    }
  });
});

describe("flight speed step", () => {
  it("uses the dev setting for how much faster each level gets", () => {
    const t = createTuning();
    t.flightSpeedStep = 25;
    const run = new Run({ seed: "STEP", cls: "blade", mode: "flight", powerUps: false }, t);
    run.dev.god = true;
    run.countdown = 0;
    run.player.body.x = run.zoneEndX - 300;
    run.player.body.y = 0;
    for (let i = 0; i < 30; i++) run.update(emptyInput());
    expect(run.zone).toBe(1);
    expect(t.runSpeed).toBe(175);
  });
});

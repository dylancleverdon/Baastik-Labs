import { describe, expect, it } from "vitest";
import { makeBody, stepBody, type Controls } from "../src/core/body";
import { ROWS, TILE } from "../src/core/constants";
import { buildChunk, generateChunk } from "../src/core/generator";
import { emptyInput } from "../src/core/input";
import { hashString, normalizeSeed, Rng } from "../src/core/rng";
import { Run } from "../src/core/run";
import { chunkHash, chunkTile, makeChunk, setGround, Tile } from "../src/core/tiles";
import { createTuning } from "../src/core/tuning";
import { ZONE_LAYOUT } from "../src/core/track";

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
    expect(chunkHash(c.track.pieces[0].chunk)).not.toBe(chunkHash(a.track.pieces[0].chunk));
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

  it("runs dawn into the boss; beating it clears the run", () => {
    for (const cls of ["blade", "ranger"] as const) {
      const run = new Run({ seed: "BOSSTEST", cls }, tuning);
      expect(run.theme.id).toBe("dawn");
      beatBoss(run);
      expect(run.mode).toBe("cleared");
    }
  });

  it("with more zones enabled, a door leads into the next zone", () => {
    const run = new Run({ seed: "BOSSTEST", cls: "blade" }, tuning);
    run.zoneLimit = 2;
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
    a.zoneLimit = 2;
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

import { ROWS } from "./constants";
import { Rng, mix } from "./rng";
import { makeChunk, setChunkTile, setGround, Tile, groundHeight, type Chunk } from "./tiles";
import type { Tuning } from "./tuning";
import { validateChunk, type ValidateResult } from "./validator";

export interface GenParams {
  width: number;
  /** 0 (gentle) .. 1 (brutal). */
  difficulty: number;
  scrollSpeed: number;
  startHeight: number;
  /** standard rooftops, "skyway" (floating platforms only, no ground), "swarm" (ground-heavy, crawling with enemies). */
  style?: GenStyle;
  /** Level 2 on: diagonal ramps (you slip down them if you stand still). */
  slopes?: boolean;
}

export type GenStyle = "standard" | "skyway" | "swarm";

const MIN_H = 2;
const MAX_H = 8;
const EDGE = 5;

type Feature = "run" | "gap" | "step" | "spikes" | "floaters" | "pillar" | "ramp";

/** Lay out one chunk from the seed. Pure: same seed and params give the same chunk. */
export function generateChunk(seed: number, p: GenParams): Chunk {
  if (p.style === "skyway") return skywayChunk(seed, p);
  const swarm = p.style === "swarm";
  const rng = new Rng(seed);
  const d = Math.max(0, Math.min(1, p.difficulty));
  const c = makeChunk(p.width, p.startHeight);
  let h = p.startHeight;
  let col = 0;
  const clampH = (v: number) => Math.max(MIN_H, Math.min(MAX_H, v));
  const flat = (n: number) => {
    for (let i = 0; i < n && col < p.width; i++) setGround(c, col++, h);
  };
  const room = () => p.width - EDGE - col;

  flat(EDGE);
  let last: Feature = "run";
  while (room() > 0) {
    const f: Feature = swarm
      ? rng.weighted<Feature>([
          ["run", last === "run" ? 1.2 : 2.6],
          ["gap", 0.35],
          ["step", 1.2],
          ["spikes", 0.25],
          ["floaters", 0.1],
          ["pillar", 0.4],
          ["ramp", p.slopes ? 1.6 : 0],
        ])
      : rng.weighted<Feature>([
          ["run", last === "run" ? 0.4 : 1.2],
          ["gap", 1.3 + d],
          ["step", 1],
          ["spikes", 0.4 + d],
          ["floaters", 0.3 + d * 0.9],
          ["pillar", 0.3 + d * 0.5],
          ["ramp", p.slopes ? 1.8 : 0],
        ]);
    last = f;
    switch (f) {
      case "run": {
        const n = Math.min(room(), swarm ? rng.int(4, 8) : rng.int(2, 6));
        const from = col;
        flat(n);
        if (swarm) {
          // Crawling with enemies: walkers every few tiles, drones overhead.
          for (let k = from + 1; k < from + n - 1; k += rng.int(3, 4)) c.enemies.push({ kind: "walker", col: k, row: ROWS - h - 1 });
          if (rng.chance(0.35 + d * 0.3)) c.enemies.push({ kind: "drone", col: from + rng.int(0, n - 1), row: Math.max(2, ROWS - h - rng.int(5, 7)) });
          break;
        }
        if (n >= 4 && rng.chance(0.25 + d * 0.45)) c.enemies.push({ kind: "walker", col: from + (n >> 1), row: ROWS - h - 1 });
        if (rng.chance(0.08 + d * 0.25)) c.enemies.push({ kind: "drone", col: from + rng.int(0, n - 1), row: Math.max(2, ROWS - h - rng.int(5, 7)) });
        break;
      }
      case "gap": {
        const w = Math.min(room(), swarm ? rng.int(2, 3) : rng.int(2, 3 + Math.round(d * 3)));
        for (let i = 0; i < w; i++) setGround(c, col++, 0);
        const dh = w >= 4 ? rng.int(-2, 0) : rng.int(-2, d > 0.5 ? 2 : 1);
        h = clampH(h + dh);
        flat(Math.min(room(), 2));
        break;
      }
      case "ramp": {
        // A diagonal run of 2-4 rows up or down, one row per column.
        const n = Math.min(room() - 1, rng.int(2, 4));
        if (n < 2) { flat(room()); break; }
        const up = h + n <= MAX_H && (h - n < MIN_H || rng.chance(0.5));
        for (let k = 0; k < n; k++) {
          if (up) { setGround(c, col, h + k); setChunkTile(c, col, ROWS - (h + k) - 1, Tile.SlopeUp); }
          else { setGround(c, col, h - k - 1); setChunkTile(c, col, ROWS - (h - k), Tile.SlopeDown); }
          col++;
        }
        h = up ? h + n : h - n;
        flat(Math.min(room(), 2));
        break;
      }
      case "step": {
        const up = rng.chance(0.5);
        const dh = up ? rng.int(1, d > 0.4 ? 3 : 2) : -rng.int(1, 3);
        h = clampH(h + dh);
        flat(Math.min(room(), rng.int(2, 4)));
        break;
      }
      case "spikes": {
        flat(Math.min(room(), 2));
        const n = Math.min(room(), rng.int(1, 1 + Math.round(d * 2)));
        for (let i = 0; i < n; i++) {
          setGround(c, col, h);
          setChunkTile(c, col, ROWS - h - 1, Tile.Spike);
          col++;
        }
        flat(Math.min(room(), 2));
        break;
      }
      case "floaters": {
        const w = Math.min(room(), rng.int(6, 8 + Math.round(d * 2)));
        const from = col;
        for (let i = 0; i < w; i++) setGround(c, col++, 0);
        const count = w >= 8 ? 2 : 1;
        for (let k = 0; k < count; k++) {
          const len = rng.int(2, 3);
          const px = from + Math.floor(((k + 0.5) * w) / count) - (len >> 1);
          const py = ROWS - h - rng.int(2, 3);
          const oneWay = rng.chance(0.6);
          for (let i = 0; i < len; i++) setChunkTile(c, px + i, py, oneWay ? Tile.OneWay : Tile.Solid);
        }
        h = clampH(h + rng.int(-1, 1));
        flat(Math.min(room(), 2));
        break;
      }
      case "pillar": {
        flat(Math.min(room(), 2));
        const ph = clampH(h + rng.int(2, d > 0.5 ? 3 : 2));
        const n = Math.min(room(), rng.int(1, 2));
        for (let i = 0; i < n; i++) setGround(c, col++, ph);
        flat(Math.min(room(), 2));
        break;
      }
    }
  }
  flat(p.width - col);
  c.endHeight = groundHeight(c, p.width - 1) || h;
  return c;
}

/**
 * Skyway: no ground at all. Floating rooftop slabs and girders over open air; fall and you drop
 * out of the world. The entry and exit pads sit at the stitch heights so chunks still join.
 */
function skywayChunk(seed: number, p: GenParams): Chunk {
  const rng = new Rng(seed);
  const d = Math.max(0, Math.min(1, p.difficulty));
  const c = makeChunk(p.width, p.startHeight);
  const clampH = (v: number) => Math.max(3, Math.min(MAX_H + 1, v));
  // Every sky platform is a thin girder, like the boss arena platforms.
  const slab = (col: number, h: number, _girder: boolean) => setChunkTile(c, col, ROWS - h, Tile.OneWay);
  let h = p.startHeight;
  let col = 0;
  for (; col < EDGE; col++) slab(col, h, false);
  while (col < p.width - EDGE) {
    // Air gap, then the next platform at a new height.
    const gap = Math.min(p.width - EDGE - col, rng.int(1, 2 + Math.round(d * 2)));
    col += gap;
    if (col >= p.width - EDGE) break;
    h = clampH(h + rng.int(-2, 2));
    const len = Math.min(p.width - EDGE - col, rng.int(2, 5 - Math.round(d)));
    const girder = rng.chance(0.3);
    for (let i = 0; i < len; i++) slab(col + i, h, girder);
    if (len >= 3 && rng.chance(0.15 + d * 0.3)) c.enemies.push({ kind: "drone", col: col + 1, row: Math.max(2, ROWS - h - rng.int(4, 6)) });
    col += len;
  }
  // Exit pad at a height the next chunk can start from.
  const endH = Math.max(MIN_H, Math.min(MAX_H, h));
  for (let x = p.width - EDGE; x < p.width; x++) slab(x, endH, false);
  c.endHeight = endH;
  return c;
}

/** Fallback that is always clearable: gentle steps only. */
function easyChunk(p: GenParams): Chunk {
  const c = makeChunk(p.width, p.startHeight);
  for (let col = 0; col < p.width; col++) {
    if (p.style === "skyway") setChunkTile(c, col, ROWS - p.startHeight, Tile.OneWay);
    else setGround(c, col, p.startHeight);
  }
  c.endHeight = p.startHeight;
  return c;
}

export interface BuiltChunk {
  chunk: Chunk;
  seed: number;
  attempt: number;
  validation: ValidateResult;
  rejected: number;
}

/** Generate, validate, and retry until the chunk is provably clearable. */
export function buildChunk(baseSeed: number, p: GenParams, tuning: Tuning, maxAttempts = 24): BuiltChunk {
  let rejected = 0;
  for (let attempt = 0; attempt < maxAttempts; attempt++) {
    const seed = mix(baseSeed, attempt);
    const chunk = generateChunk(seed, p);
    const v = validateChunk(chunk, tuning, { scrollSpeed: p.scrollSpeed, marginPx: marginFor(p.difficulty) });
    if (v.ok) return { chunk, seed, attempt, validation: v, rejected };
    rejected++;
  }
  const chunk = easyChunk(p);
  return { chunk, seed: 0, attempt: -1, validation: validateChunk(chunk, tuning, { scrollSpeed: p.scrollSpeed }), rejected };
}

/** Slack the route must keep from the screen edge: generous early, tighter (but fair) later. */
export function marginFor(difficulty: number): number {
  return Math.round(40 - 22 * Math.max(0, Math.min(1, difficulty)));
}

import { DT, ROWS, TILE, VIEW_H, VIEW_W } from "./constants";
import { cloneBody, makeBody, stepBody, touchesSpikes, type Body, type Controls } from "./body";
import { chunkTile, type Chunk, type TileQuery } from "./tiles";
import type { Tuning } from "./tuning";

/**
 * Proves a chunk is clearable before it is ever played: a search bot plays it with the real
 * movement code (run + jump only, no dash, no items, no attacks), against the auto-scroll,
 * with a safety margin from the screen edge, choosing inputs only every few ticks (so no
 * frame-perfect tricks are needed).
 */
export interface ValidateOptions {
  /** Auto-scroll speed while this chunk is on screen (px/s). */
  scrollSpeed: number;
  /** How far ahead of the left screen edge the route must stay (px). */
  marginPx: number;
  /** Inputs can only change every this many ticks. */
  decisionTicks: number;
  maxNodes: number;
}

export const DEFAULT_VALIDATE: ValidateOptions = {
  scrollSpeed: 60,
  marginPx: 20,
  decisionTicks: 5,
  maxNodes: 40000,
};

export interface ValidateResult {
  ok: boolean;
  nodes: number;
  reason: string;
  /** Ticks the found route took. */
  ticks: number;
  /** Player positions along the found route, sampled every decision (for the ghost overlay). */
  route: { x: number; y: number }[];
}

interface Node {
  body: Body;
  prevJump: boolean;
  tick: number;
  parent: Node | null;
}

/** Max-heap on x. */
class Heap {
  private a: Node[] = [];
  get size() { return this.a.length; }
  push(n: Node) {
    const a = this.a;
    a.push(n);
    let i = a.length - 1;
    while (i > 0) {
      const p = (i - 1) >> 1;
      if (a[p].body.x >= a[i].body.x) break;
      [a[p], a[i]] = [a[i], a[p]];
      i = p;
    }
  }
  pop(): Node {
    const a = this.a;
    const top = a[0];
    const last = a.pop()!;
    if (a.length) {
      a[0] = last;
      let i = 0;
      for (;;) {
        const l = 2 * i + 1, r = l + 1;
        let m = i;
        if (l < a.length && a[l].body.x > a[m].body.x) m = l;
        if (r < a.length && a[r].body.x > a[m].body.x) m = r;
        if (m === i) break;
        [a[m], a[i]] = [a[i], a[m]];
        i = m;
      }
    }
    return top;
  }
}

const ACTIONS: { moveX: -1 | 0 | 1; jump: boolean }[] = [
  { moveX: 1, jump: true }, { moveX: 1, jump: false },
  { moveX: 0, jump: true }, { moveX: 0, jump: false },
  { moveX: -1, jump: true }, { moveX: -1, jump: false },
];

export function validateChunk(chunk: Chunk, tuning: Tuning, opts: Partial<ValidateOptions> = {}): ValidateResult {
  const o = { ...DEFAULT_VALIDATE, ...opts };
  const world: TileQuery = { tileAt: (c, r) => chunkTile(chunk, c, r) };
  const start = makeBody(o.marginPx + 6, (ROWS - chunk.startHeight) * TILE - 14);
  start.onGround = true;
  // Sections join end to end, so you arrive already at full run speed (starting from a standstill
  // let the chaser catch the bot in the first steps at high speeds, and every section "failed").
  start.vx = tuning.runSpeed;
  const goalX = (chunk.width - 3) * TILE;
  const seen = new Set<string>();
  const heap = new Heap();
  heap.push({ body: start, prevJump: false, tick: 0, parent: null });
  let nodes = 0;
  let deepest = 0;

  while (heap.size && nodes < o.maxNodes) {
    const node = heap.pop();
    nodes++;
    for (const act of ACTIONS) {
      const b = cloneBody(node.body);
      let prevJump = node.prevJump;
      let tick = node.tick;
      let dead = false;
      for (let i = 0; i < o.decisionTicks; i++) {
        const c: Controls = {
          moveX: act.moveX, moveY: 0, jumpHeld: act.jump,
          jumpPressed: act.jump && !prevJump, dashPressed: false,
        };
        prevJump = act.jump;
        stepBody(b, c, tuning, world);
        tick++;
        const camX = o.scrollSpeed * tick * DT;
        const maxX = camX + VIEW_W - b.w - TILE;
        if (b.x > maxX) b.x = maxX;
        if (b.x < camX + o.marginPx || b.y > VIEW_H || touchesSpikes(b, world)) {
          dead = true;
          break;
        }
        if (b.x >= goalX) {
          const route = [{ x: b.x, y: b.y }];
          for (let n: Node | null = node; n; n = n.parent) route.push({ x: n.body.x, y: n.body.y });
          route.reverse();
          return { ok: true, nodes, reason: "", ticks: tick, route };
        }
      }
      if (dead) continue;
      deepest = Math.max(deepest, b.x);
      const key = `${Math.round(b.x / 3)},${Math.round(b.y / 3)},${Math.round(b.vy / 50)},${b.onGround ? 1 : 0},${prevJump ? 1 : 0},${Math.floor(tick / 15)}`;
      if (seen.has(key)) continue;
      seen.add(key);
      heap.push({ body: b, prevJump, tick, parent: node });
    }
  }
  return {
    ok: false, nodes, ticks: 0, route: [],
    reason: `no route found past x=${deepest.toFixed(0)} (column ${Math.floor(deepest / TILE)})${nodes >= o.maxNodes ? ", search budget used up" : ""}`,
  };
}

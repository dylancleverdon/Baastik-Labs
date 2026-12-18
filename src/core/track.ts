import { ROWS, TILE, VIEW_COLS } from "./constants";
import { buildChunk, type BuiltChunk } from "./generator";
import { chunkFromLibrary, type ChunkLibrary, type LibraryChunk } from "./library";
import { mix, Rng } from "./rng";
import { makeChunk, setChunkTile, setGround, Tile, type Chunk, type TileQuery } from "./tiles";
import type { Theme } from "./themes";
import type { Tuning } from "./tuning";
import { validateChunk } from "./validator";
import { marginFor } from "./generator";

export const CHUNK_WIDTH = 56;
export const ARENA_LEAD = 4;
export const ARENA_FLOOR = 2;

export interface ZoneMods {
  difficulty: number;
  speed: number;
  scoreMult: number;
}

export interface Piece {
  kind: "chunk" | "arena";
  startCol: number;
  chunk: Chunk;
  zone: number;
  /** Position within its zone (0-based). */
  index: number;
  scrollSpeed: number;
  /** tuning.ninjaPace when this piece was built (scrollSpeed includes it). */
  ninjaPace?: number;
  difficulty: number;
  /** Present for generated chunks: seed, attempts, validator route. */
  built?: BuiltChunk;
  /** Present when the chunk came from the curated library. */
  libraryId?: string;
  boss?: "mini" | "boss";
  /** Arena only: world x where the camera locks. */
  lockX?: number;
}

/**
 * The zone's running order. For now: dawn chunks straight into the boss. Mini-boss arenas
 * ("mini") are supported and can be put back in here.
 */
export type Layout = readonly ("chunk" | "mini" | "boss")[];
export const ZONE_LAYOUT: Layout = ["chunk", "chunk", "chunk", "chunk", "chunk", "chunk", "chunk", "chunk", "chunk", "chunk", "boss"];
/** Flight mode: platforming only, levels flow straight into each other. */
export const FLIGHT_LAYOUT: Layout = ["chunk", "chunk", "chunk", "chunk", "chunk", "chunk", "chunk", "chunk", "chunk", "chunk"];
/** Fight mode: a short stretch of platforming, then the boss. */
export const FIGHT_LAYOUT: Layout = ["chunk", "chunk", "boss"];

/** The ninja's pace. `pace` scales it with your run speed (difficulty), relative to 150. */
export function zoneSpeed(zone: number, index: number, mods: ZoneMods, pace = 1): number {
  // Capped at ~87% of your run speed so a clean run still gains ground on him.
  return Math.min(130, 110 + zone * 6 + index * 1.2 + mods.speed) * pace;
}

export function zoneDifficulty(zone: number, index: number, mods: ZoneMods): number {
  return Math.max(0, Math.min(1, 0.1 + zone * 0.18 + index * 0.03 + mods.difficulty));
}

function arenaChunk(startHeight: number, zone = 0): Chunk {
  const w = ARENA_LEAD + VIEW_COLS;
  const c = makeChunk(w, startHeight);
  for (let col = 0; col < w; col++) setGround(c, col, col < ARENA_LEAD - 1 ? startHeight : ARENA_FLOOR);
  const floorRow = ROWS - ARENA_FLOOR;
  const plat = (from: number, to: number, row: number) => {
    for (let col = from; col <= to; col++) setChunkTile(c, ARENA_LEAD + col, row, Tile.OneWay);
  };
  const floorY = floorRow * TILE;
  if (zone === 0) {
    plat(4, 8, floorRow - 3);
    plat(21, 25, floorRow - 3);
    plat(12, 17, floorRow - 6);
    c.bossSpots = [[90, floorY - 55, 0], [390, floorY - 55, 0], [170, floorY - 100, 0], [310, floorY - 100, 0], [240, floorY - 135, 0]];
    c.endHeight = ARENA_FLOOR;
    return c;
  }
  // Bosses 2+: a climb that rises above the screen (the camera follows you up). Each boss
  // gets its own architecture and climbs higher than the last; the final one is a full tower.
  const sky: Record<string, number> = (c.sky = {});
  const put = (from: number, to: number, row: number) => {
    for (let col = Math.max(0, from); col <= Math.min(VIEW_COLS - 1, to); col++) {
      if (row >= 0) setChunkTile(c, ARENA_LEAD + col, row, Tile.OneWay);
      else sky[`${ARENA_LEAD + col},${row}`] = Tile.OneWay;
    }
  };
  const levels = [0, 6, 8, 10, 16][Math.min(zone, 4)];
  const spots: [number, number, number][] = [[90, floorY - 50, 0], [390, floorY - 50, 0]];
  const above = (col: number, row: number, sway = 0) => spots.push([col * TILE + 8, row * TILE - 38, sway]);
  for (let i = 0; i < levels; i++) {
    const row = floorRow - 3 * (i + 1);
    if (zone === 1) {
      // Zig-zag: paired side girders, then a wide centre span.
      if (i % 2 === 0) { put(2, 6, row); put(23, 27, row); if (i % 4 === 2) { above(4, row); above(25, row); } }
      else { put(10, 19, row); if (i === levels - 1) above(14, row); }
    } else if (zone === 2) {
      // Switchback: one long girder sliding across, mirrored by a short one.
      const x = [2, 9, 16, 22, 15, 8][i % 6];
      put(x, x + 6, row);
      put(26 - x, 28 - x, row);
      if (i % 2 === 1) above(x + 3, row, 30);
    } else if (zone === 3) {
      // Scaffold: three columns of short ledges, staggered.
      const off = i % 2 === 0 ? 0 : 5;
      for (const base of [1, 11, 21]) put(base + off, base + off + 3, row);
      if (i % 2 === 0) above(i % 4 === 0 ? 3 : 23, row, i % 4 === 0 ? 0 : 20);
      else above(14, row, 24);
    } else {
      // The final tower: a narrowing spine you climb all the way to the top.
      const side = i % 2 === 0 ? -1 : 1;
      const cx = 15 + side * Math.max(3, 8 - Math.floor(i / 3));
      put(cx - 3, cx + 2, row);
      put(13, 16, row);
      if (i % 2 === 1 || i === levels - 1) above(cx, row, i > levels / 2 ? 26 : 0);
    }
  }
  c.bossSpots = spots;
  c.skyTop = floorRow - 3 * levels;
  c.endHeight = ARENA_FLOOR;
  return c;
}

export class Track implements TileQuery {
  pieces: Piece[] = [];
  /** What each zone is made of (set per game mode). */
  layout: Layout = ZONE_LAYOUT;
  private cache = 0;

  get endCol(): number {
    const last = this.pieces[this.pieces.length - 1];
    return last ? last.startCol + last.chunk.width : 0;
  }

  get endHeight(): number {
    const last = this.pieces[this.pieces.length - 1];
    return last ? last.chunk.endHeight : 3;
  }

  pieceAtCol(col: number): Piece | undefined {
    const p = this.pieces;
    if (!p.length) return undefined;
    let i = Math.min(this.cache, p.length - 1);
    while (i > 0 && col < p[i].startCol) i--;
    while (i < p.length - 1 && col >= p[i].startCol + p[i].chunk.width) i++;
    this.cache = i;
    const pc = p[i];
    return col >= pc.startCol && col < pc.startCol + pc.chunk.width ? pc : undefined;
  }

  tileAt(col: number, row: number): Tile {
    if (row < 0) {
      const sp = this.pieceAtCol(col);
      return (sp?.chunk.sky?.[`${col - sp.startCol},${row}`] as Tile | undefined) ?? Tile.Empty;
    }
    if (row >= ROWS) return Tile.Empty;
    const first = this.pieces[0];
    if (!first || col < first.startCol) return Tile.Solid; // the world's back wall
    const pc = this.pieceAtCol(col);
    if (!pc) return Tile.Empty;
    return pc.chunk.tiles[(col - pc.startCol) * ROWS + row] as Tile;
  }

  /** Build a whole zone up front (generated + validated) and append it. */
  buildZone(runSeed: number, zone: number, theme: Theme, themeIndex: number, mods: ZoneMods, tuning: Tuning, library?: ChunkLibrary, libraryShare = 0.5): void {
    const zoneSeed = mix(runSeed, zone, themeIndex, Math.round(mods.difficulty * 100));
    const pickRng = new Rng(mix(zoneSeed, 404));
    const used = new Set<string>();
    const firstNew = this.pieces.length;
    this.layout.forEach((kind, index) => {
      const startCol = this.endCol;
      const startHeight = this.endHeight;
      const scrollSpeed = zoneSpeed(zone, index, mods, tuning.runSpeed / 150) * tuning.ninjaPace;
      const difficulty = zoneDifficulty(zone, index, mods);
      if (kind === "chunk" && index === 0) {
        // Every level opens on a flat run: room to get going before anything is asked of you.
        const w = Math.round(CHUNK_WIDTH / 2);
        const chunk = makeChunk(w, startHeight);
        for (let col = 0; col < w; col++) setGround(chunk, col, startHeight);
        chunk.endHeight = startHeight;
        const validation = validateChunk(chunk, tuning, { scrollSpeed, marginPx: marginFor(difficulty) });
        this.pieces.push({ kind: "chunk", startCol, chunk, zone, index, scrollSpeed, difficulty, built: { chunk, seed: 0, attempt: 0, validation, rejected: 0 } });
        return;
      }
      if (kind === "chunk") {
        const lib = library && !theme.style && pickRng.chance(libraryShare) ? this.pickLibrary(library, startHeight, difficulty, scrollSpeed, tuning, pickRng, used) : null;
        if (lib) {
          const validation = validateChunk(lib.chunk, tuning, { scrollSpeed, marginPx: marginFor(difficulty) });
          this.pieces.push({
            kind: "chunk", startCol, chunk: lib.chunk, zone, index, scrollSpeed, difficulty, libraryId: lib.entry.id,
            built: { chunk: lib.chunk, seed: 0, attempt: 0, validation, rejected: 0 },
          });
          return;
        }
        const built = buildChunk(mix(zoneSeed, index), { width: CHUNK_WIDTH, difficulty, scrollSpeed, startHeight, style: theme.style, slopes: zone >= 1 }, tuning);
        this.pieces.push({ kind: "chunk", startCol, chunk: built.chunk, zone, index, scrollSpeed, difficulty, built });
      } else {
        const chunk = arenaChunk(startHeight, zone);
        this.pieces.push({
          kind: "arena", startCol, chunk, zone, index, scrollSpeed, difficulty, boss: kind,
          lockX: (startCol + ARENA_LEAD) * 16,
        });
      }
    });
    for (let i = firstNew; i < this.pieces.length; i++) this.pieces[i].ninjaPace = tuning.ninjaPace;
  }

  /** A library chunk that fits here (height + difficulty) and is still clearable at this speed. */
  private pickLibrary(lib: ChunkLibrary, startHeight: number, difficulty: number, scrollSpeed: number, tuning: Tuning, rng: Rng, used: Set<string>): { entry: LibraryChunk; chunk: Chunk } | null {
    const fits = lib.chunks.filter((c) => c.startHeight === startHeight && Math.abs(c.difficulty - difficulty) <= 0.3 && !used.has(c.id));
    while (fits.length) {
      const entry = fits.splice(rng.int(0, fits.length - 1), 1)[0];
      const chunk = chunkFromLibrary(entry);
      if (!chunk) continue;
      if (!validateChunk(chunk, tuning, { scrollSpeed, marginPx: marginFor(difficulty) }).ok) continue;
      used.add(entry.id);
      return { entry, chunk };
    }
    return null;
  }

  /** Replace everything (map builder playtests). */
  replace(pieces: Piece[]): void {
    this.pieces = pieces;
    this.cache = 0;
  }

  /** Forget pieces far behind the camera (keeps memory flat on long runs). */
  prune(beforeCol: number): void {
    while (this.pieces.length > 2 && this.pieces[1].startCol + this.pieces[1].chunk.width < beforeCol) {
      this.pieces.shift();
      this.cache = 0;
    }
  }
}

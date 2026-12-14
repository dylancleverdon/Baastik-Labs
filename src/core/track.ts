import { ROWS, VIEW_COLS } from "./constants";
import { buildChunk, type BuiltChunk } from "./generator";
import { mix } from "./rng";
import { makeChunk, setChunkTile, setGround, Tile, type Chunk, type TileQuery } from "./tiles";
import type { Theme } from "./themes";
import type { Tuning } from "./tuning";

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
  difficulty: number;
  /** Present for generated chunks: seed, attempts, validator route. */
  built?: BuiltChunk;
  boss?: "mini" | "boss";
  /** Arena only: world x where the camera locks. */
  lockX?: number;
}

/**
 * The zone's running order. For now: dawn chunks straight into the boss. Mini-boss arenas
 * ("mini") are supported and can be put back in here.
 */
export const ZONE_LAYOUT: readonly ("chunk" | "mini" | "boss")[] = ["chunk", "chunk", "chunk", "chunk", "chunk", "boss"];

export function zoneSpeed(zone: number, index: number, mods: ZoneMods): number {
  return Math.min(150, 58 + zone * 14 + index * 3 + mods.speed);
}

export function zoneDifficulty(zone: number, index: number, mods: ZoneMods): number {
  return Math.max(0, Math.min(1, 0.1 + zone * 0.18 + index * 0.03 + mods.difficulty));
}

function arenaChunk(startHeight: number): Chunk {
  const w = ARENA_LEAD + VIEW_COLS;
  const c = makeChunk(w, startHeight);
  for (let col = 0; col < w; col++) setGround(c, col, col < ARENA_LEAD - 1 ? startHeight : ARENA_FLOOR);
  const floorRow = ROWS - ARENA_FLOOR;
  const plat = (from: number, to: number, row: number) => {
    for (let col = from; col <= to; col++) setChunkTile(c, ARENA_LEAD + col, row, Tile.OneWay);
  };
  plat(4, 8, floorRow - 4);
  plat(21, 25, floorRow - 4);
  plat(12, 17, floorRow - 8);
  c.endHeight = ARENA_FLOOR;
  return c;
}

export class Track implements TileQuery {
  pieces: Piece[] = [];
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
    if (row < 0 || row >= ROWS) return Tile.Empty;
    const first = this.pieces[0];
    if (!first || col < first.startCol) return Tile.Solid; // the world's back wall
    const pc = this.pieceAtCol(col);
    if (!pc) return Tile.Empty;
    return pc.chunk.tiles[(col - pc.startCol) * ROWS + row] as Tile;
  }

  /** Build a whole zone up front (generated + validated) and append it. */
  buildZone(runSeed: number, zone: number, theme: Theme, themeIndex: number, mods: ZoneMods, tuning: Tuning): void {
    const zoneSeed = mix(runSeed, zone, themeIndex, Math.round(mods.difficulty * 100));
    ZONE_LAYOUT.forEach((kind, index) => {
      const startCol = this.endCol;
      const startHeight = this.endHeight;
      const scrollSpeed = zoneSpeed(zone, index, mods);
      const difficulty = zoneDifficulty(zone, index, mods);
      if (kind === "chunk") {
        const built = buildChunk(mix(zoneSeed, index), { width: CHUNK_WIDTH, difficulty, scrollSpeed, startHeight }, tuning);
        this.pieces.push({ kind: "chunk", startCol, chunk: built.chunk, zone, index, scrollSpeed, difficulty, built });
      } else {
        const chunk = arenaChunk(startHeight);
        this.pieces.push({
          kind: "arena", startCol, chunk, zone, index, scrollSpeed, difficulty, boss: kind,
          lockX: (startCol + ARENA_LEAD) * 16,
        });
      }
    });
    void theme;
  }

  /** Forget pieces far behind the camera (keeps memory flat on long runs). */
  prune(beforeCol: number): void {
    while (this.pieces.length > 2 && this.pieces[1].startCol + this.pieces[1].chunk.width < beforeCol) {
      this.pieces.shift();
      this.cache = 0;
    }
  }
}

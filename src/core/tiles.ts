import { ROWS } from "./constants";

export const enum Tile {
  Empty = 0,
  Solid = 1,
  Spike = 2,
  /** Jump-through platform: solid only from above. */
  OneWay = 3,
  /** Diagonal ground rising to the right (surface from bottom-left to top-right). */
  SlopeUp = 4,
  /** Diagonal ground falling to the right (surface from top-left to bottom-right). */
  SlopeDown = 5,
}

export function isSlope(t: Tile): boolean {
  return t === Tile.SlopeUp || t === Tile.SlopeDown;
}

export type EnemyKind = "walker" | "drone";

export interface EnemySpawn {
  kind: EnemyKind;
  /** Column and row within the chunk. */
  col: number;
  row: number;
}

/** A rectangular piece of level: `width` columns by ROWS rows, column-major. */
export interface Chunk {
  width: number;
  startHeight: number;
  endHeight: number;
  tiles: Uint8Array;
  enemies: EnemySpawn[];
  /** Tiles above the top of the screen (negative rows), keyed "col,row". Tall boss arenas only. */
  sky?: Record<string, number>;
  /** Tall arenas: the highest platform row (negative = above the screen). */
  skyTop?: number;
  /** Boss arenas: weak point spots in arena screen x / world y, with sway (moving) in px. */
  bossSpots?: [number, number, number][];
}

/** Anything the physics can collide with. Coordinates are world tile columns/rows. */
export interface TileQuery {
  tileAt(col: number, row: number): Tile;
}

export function makeChunk(width: number, startHeight: number): Chunk {
  return { width, startHeight, endHeight: startHeight, tiles: new Uint8Array(width * ROWS), enemies: [] };
}

export function chunkTile(c: Chunk, col: number, row: number): Tile {
  if (row < 0 || row >= ROWS) return Tile.Empty;
  if (col < 0) return row >= ROWS - c.startHeight ? Tile.Solid : Tile.Empty;
  if (col >= c.width) return row >= ROWS - c.endHeight ? Tile.Solid : Tile.Empty;
  return c.tiles[col * ROWS + row] as Tile;
}

export function setChunkTile(c: Chunk, col: number, row: number, t: Tile): void {
  if (col < 0 || col >= c.width || row < 0 || row >= ROWS) return;
  c.tiles[col * ROWS + row] = t;
}

/** Fill a column with ground of the given height (0 = pit). */
export function setGround(c: Chunk, col: number, height: number): void {
  for (let r = 0; r < ROWS; r++) setChunkTile(c, col, r, r >= ROWS - height ? Tile.Solid : Tile.Empty);
}

/** Height of the topmost solid run touching the floor in a column (0 if it's a pit). */
export function groundHeight(c: Chunk, col: number): number {
  let h = 0;
  for (let r = ROWS - 1; r >= 0; r--) {
    if (chunkTile(c, col, r) === Tile.Solid) h++;
    else break;
  }
  return h;
}

/** A stable fingerprint of a chunk's layout, for the chunk library. */
export function chunkHash(c: Chunk): string {
  let h = 0x811c9dc5;
  const feed = (v: number) => {
    h ^= v;
    h = Math.imul(h, 0x01000193);
  };
  feed(c.width);
  for (let i = 0; i < c.tiles.length; i++) feed(c.tiles[i]);
  for (const e of c.enemies) {
    feed(e.kind === "walker" ? 1 : 2);
    feed(e.col);
    feed(e.row);
  }
  return (h >>> 0).toString(16).padStart(8, "0");
}

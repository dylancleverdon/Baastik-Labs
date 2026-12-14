import { ROWS } from "./constants";
import type { Chunk, EnemyKind } from "./tiles";

/**
 * The curated chunk library: hand-built (map builder) and beta-rated chunks, stored as JSON in
 * chunks/library.json. Zones draw from it (validated again at the live scroll speed) and fall
 * back to freshly generated chunks.
 */
export interface LibraryChunk {
  id: string;
  name?: string;
  source: "editor" | "rated";
  /** 0..1, roughly where in the run it belongs. */
  difficulty: number;
  width: number;
  startHeight: number;
  endHeight: number;
  /** Base64 of the column-major tile bytes (width * ROWS). */
  tiles: string;
  enemies: { kind: EnemyKind; col: number; row: number }[];
}

export interface ChunkLibrary {
  version: 1;
  chunks: LibraryChunk[];
}

const B64 = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";

/** Portable base64 (no browser or Node APIs in core). */
export function encodeB64(bytes: Uint8Array): string {
  let out = "";
  for (let i = 0; i < bytes.length; i += 3) {
    const n = (bytes[i] << 16) | ((bytes[i + 1] ?? 0) << 8) | (bytes[i + 2] ?? 0);
    out += B64[(n >> 18) & 63] + B64[(n >> 12) & 63];
    out += i + 1 < bytes.length ? B64[(n >> 6) & 63] : "=";
    out += i + 2 < bytes.length ? B64[n & 63] : "=";
  }
  return out;
}

export function decodeB64(s: string): Uint8Array {
  const clean = s.replace(/[^A-Za-z0-9+/]/g, "");
  const out = new Uint8Array(Math.floor((clean.length * 3) / 4));
  let o = 0;
  for (let i = 0; i < clean.length; i += 4) {
    const n = (B64.indexOf(clean[i]) << 18) | (B64.indexOf(clean[i + 1]) << 12) | ((B64.indexOf(clean[i + 2]) & 63) << 6) | (B64.indexOf(clean[i + 3]) & 63);
    if (o < out.length) out[o++] = (n >> 16) & 255;
    if (o < out.length) out[o++] = (n >> 8) & 255;
    if (o < out.length) out[o++] = n & 255;
  }
  return out;
}

export function chunkFromLibrary(l: LibraryChunk): Chunk | null {
  const tiles = decodeB64(l.tiles);
  if (tiles.length !== l.width * ROWS) return null;
  return { width: l.width, startHeight: l.startHeight, endHeight: l.endHeight, tiles, enemies: l.enemies.map((e) => ({ ...e })) };
}

export function chunkToLibrary(c: Chunk, id: string, source: LibraryChunk["source"], difficulty: number, name?: string): LibraryChunk {
  return {
    id, name, source, difficulty: Math.round(difficulty * 100) / 100, width: c.width, startHeight: c.startHeight,
    endHeight: c.endHeight, tiles: encodeB64(c.tiles), enemies: c.enemies.map((e) => ({ ...e })),
  };
}

export const EMPTY_LIBRARY: ChunkLibrary = { version: 1, chunks: [] };

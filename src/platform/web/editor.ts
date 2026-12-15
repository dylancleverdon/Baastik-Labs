import type { App } from "../../core/app";
import { ROWS, TILE } from "../../core/constants";
import { marginFor } from "../../core/generator";
import { chunkFromLibrary, chunkToLibrary, decodeB64, type ChunkLibrary, type LibraryChunk } from "../../core/library";
import { Run } from "../../core/run";
import { chunkTile, groundHeight, makeChunk, setChunkTile, setGround, Tile, type Chunk, type EnemyKind } from "../../core/tiles";
import { validateChunk, type ValidateResult } from "../../core/validator";
import type { RatingEvent } from "../../core/run";

type Tool = "ground" | "solid" | "oneway" | "spike" | "erase" | "walker" | "drone";

const TOOLS: { id: Tool; label: string; key: string }[] = [
  { id: "ground", label: "Ground (set column height)", key: "1" },
  { id: "solid", label: "Solid block", key: "2" },
  { id: "oneway", label: "Jump-through platform", key: "3" },
  { id: "spike", label: "Spikes", key: "4" },
  { id: "erase", label: "Erase", key: "5" },
  { id: "walker", label: "Walker enemy", key: "6" },
  { id: "drone", label: "Drone enemy", key: "7" },
];

const STORE = "concrete.mychunks";

/**
 * Map builder: paint a chunk, prove it with the same validator the generator uses, playtest it
 * on a loop, and save it to your chunk library (copy the JSON into chunks/library.json to ship
 * it in the game for everyone).
 */
export class Editor {
  open = false;
  useMine = false;
  private chunk: Chunk = Editor.blank(56, 3);
  private tool: Tool = "ground";
  private speed = 70;
  private difficulty = 0.3;
  private name = "";
  private id = "";
  private result: ValidateResult | null = null;
  private mine: LibraryChunk[] = [];
  private undo: Uint8Array[] = [];
  private root: HTMLDivElement;
  private canvas!: HTMLCanvasElement;
  private status!: HTMLDivElement;
  private list!: HTMLDivElement;
  private painting = false;

  constructor(private app: App, private getRatings: () => RatingEvent[], private onLibraryChange: () => void, private onFocusText: (t: boolean) => void) {
    try {
      this.mine = JSON.parse(localStorage.getItem(STORE) ?? "[]");
      this.useMine = localStorage.getItem(STORE + ".use") === "1";
    } catch { /* fresh */ }
    this.root = document.createElement("div");
    this.root.id = "editor";
    this.root.style.display = "none";
    document.body.appendChild(this.root);
    this.build();
    window.addEventListener("keydown", (e) => {
      if (!this.open || (e.target as HTMLElement)?.tagName === "INPUT") return;
      const t = TOOLS.find((x) => x.key === e.key);
      if (t) { this.tool = t.id; this.build(); }
      if ((e.metaKey || e.ctrlKey) && e.key === "z") this.popUndo();
      if (e.key === "Escape") this.close();
      e.stopPropagation();
    }, true);
  }

  static blank(width: number, h: number): Chunk {
    const c = makeChunk(width, h);
    for (let col = 0; col < width; col++) setGround(c, col, h);
    return c;
  }

  /** My chunks as a library (merged into runs when "use my chunks" is on). */
  library(): ChunkLibrary {
    return { version: 1, chunks: this.mine };
  }

  show(): void {
    this.open = true;
    this.root.style.display = "flex";
    this.draw();
  }

  close(): void {
    this.open = false;
    this.root.style.display = "none";
  }

  private persist(): void {
    try {
      localStorage.setItem(STORE, JSON.stringify(this.mine));
      localStorage.setItem(STORE + ".use", this.useMine ? "1" : "0");
    } catch { /* not persisted */ }
    this.onLibraryChange();
  }

  /** Open the builder on a chunk from the dev panel's chunk review. */
  loadRecord(g: { width: number; startHeight: number; endHeight: number; tiles: string; enemies: Chunk["enemies"]; difficulty: number; scrollSpeed: number; seed: string; zone: number; index: number }): void {
    const c = makeChunk(g.width, g.startHeight);
    c.tiles = decodeB64(g.tiles);
    c.endHeight = g.endHeight;
    c.enemies = g.enemies.map((e) => ({ ...e }));
    this.difficulty = g.difficulty;
    this.speed = Math.round(g.scrollSpeed);
    if (!this.open) this.show();
    this.load(c, `review ${g.seed} Z${g.zone}.${g.index}`);
  }

  private load(c: Chunk, name = "", id = ""): void {
    this.chunk = { ...c, tiles: new Uint8Array(c.tiles), enemies: c.enemies.map((e) => ({ ...e })) };
    this.name = name;
    this.id = id;
    this.result = null;
    this.undo = [];
    this.build();
  }

  private pushUndo(): void {
    this.undo.push(new Uint8Array(this.chunk.tiles));
    if (this.undo.length > 100) this.undo.shift();
  }

  private popUndo(): void {
    const t = this.undo.pop();
    if (t) { this.chunk.tiles = t; this.refreshHeights(); this.draw(); }
  }

  private refreshHeights(): void {
    this.chunk.startHeight = groundHeight(this.chunk, 0) || 1;
    this.chunk.endHeight = groundHeight(this.chunk, this.chunk.width - 1) || 1;
    this.result = null;
  }

  private paint(col: number, row: number): void {
    const c = this.chunk;
    if (col < 0 || col >= c.width || row < 0 || row >= ROWS) return;
    const enemyAt = c.enemies.findIndex((e) => e.col === col && e.row === row);
    switch (this.tool) {
      case "ground": setGround(c, col, ROWS - row); break;
      case "solid": setChunkTile(c, col, row, Tile.Solid); break;
      case "oneway": setChunkTile(c, col, row, Tile.OneWay); break;
      case "spike": setChunkTile(c, col, row, Tile.Spike); break;
      case "erase":
        if (enemyAt >= 0) c.enemies.splice(enemyAt, 1);
        else setChunkTile(c, col, row, Tile.Empty);
        break;
      case "walker": case "drone":
        if (enemyAt < 0) c.enemies.push({ kind: this.tool as EnemyKind, col, row });
        break;
    }
    this.refreshHeights();
    if (this.status) this.status.textContent = "";
    this.draw();
  }

  private validate(): void {
    if (this.status) this.status.textContent = "";
    this.result = validateChunk(this.chunk, this.app.tuning, { scrollSpeed: this.speed, marginPx: marginFor(this.difficulty) });
    this.draw();
  }

  private playtest(): void {
    this.app.run = Run.practice({ ...this.chunk, tiles: new Uint8Array(this.chunk.tiles), enemies: this.chunk.enemies.map((e) => ({ ...e })) }, this.speed, this.difficulty, this.app.cls, this.app.tuning);
    this.app.screen = "run";
    this.close();
  }

  private save(asNew: boolean): void {
    this.validate();
    if (!this.result?.ok && !confirmish(this.status, "The validator found no route. Save anyway? Click Save again.")) return;
    const id = !asNew && this.id ? this.id : `ed-${Date.now().toString(36)}`;
    const entry = chunkToLibrary(this.chunk, id, "editor", this.difficulty, this.name || undefined);
    const i = this.mine.findIndex((m) => m.id === id);
    if (i >= 0) this.mine[i] = entry; else this.mine.push(entry);
    this.id = id;
    this.persist();
    this.build();
    this.status.textContent = `Saved ${this.name || id}. ${this.mine.length} chunk(s) in your library.`;
  }

  // ---------------------------------------------------------------- UI

  private build(): void {
    const r = this.root;
    r.innerHTML = "";
    const side = el("div", "side", r);
    const main = el("div", "main", r);
    el("h3", "side", side).textContent = "MAP BUILDER";
    const tip = el("div", "hint", side);
    tip.textContent = "Click/drag to paint. Keys 1–7 pick tools, Ctrl/Cmd+Z undo, Esc closes.";

    el("h4", "", side).textContent = "Tools";
    for (const t of TOOLS) {
      const b = btn(`${t.key}  ${t.label}`, side, () => { this.tool = t.id; this.build(); });
      if (t.id === this.tool) b.classList.add("sel");
    }

    el("h4", "", side).textContent = "Chunk";
    const nameIn = input(side, "name", this.name, (v) => (this.name = v), this.onFocusText);
    nameIn.style.width = "100%";
    const row1 = el("div", "", side);
    label(row1, "Width ");
    const w = input(row1, "", String(this.chunk.width), (v) => {
      const n = Math.max(16, Math.min(120, parseInt(v, 10) || 56));
      const old = this.chunk;
      const c = Editor.blank(n, old.startHeight);
      for (let col = 0; col < Math.min(n, old.width); col++) for (let row = 0; row < ROWS; row++) setChunkTile(c, col, row, chunkTile(old, col, row));
      c.enemies = old.enemies.filter((e) => e.col < n);
      this.chunk = c;
      this.refreshHeights();
      this.draw();
    }, this.onFocusText);
    w.style.width = "48px";
    const row2 = el("div", "", side);
    label(row2, "Validate at ");
    const sp = input(row2, "", String(this.speed), (v) => { this.speed = +v || 70; this.result = null; this.draw(); }, this.onFocusText);
    sp.style.width = "48px";
    label(row2, " px/s, difficulty ");
    const df = input(row2, "", String(this.difficulty), (v) => { this.difficulty = Math.max(0, Math.min(1, +v || 0)); this.result = null; this.draw(); }, this.onFocusText);
    df.style.width = "40px";

    const acts = el("div", "", side);
    btn("New flat", acts, () => this.load(Editor.blank(this.chunk.width, 3)));
    btn("Load current section", acts, () => {
      const pc = this.app.run?.currentPiece;
      if (pc) this.load(pc.chunk, `from ${this.app.run!.seed} Z${pc.zone}.${pc.index}`);
    });
    btn("Validate", acts, () => this.validate());
    btn("Playtest (loops)", acts, () => this.playtest());
    btn("Save", acts, () => this.save(false));
    btn("Save as new", acts, () => this.save(true));
    this.status = el("div", "status", side) as HTMLDivElement;

    el("h4", "", side).textContent = "Your chunk library";
    const use = el("label", "", side);
    const cb = document.createElement("input");
    cb.type = "checkbox";
    cb.checked = this.useMine;
    cb.onchange = () => { this.useMine = cb.checked; this.persist(); };
    use.append(cb, " Mix my chunks into runs");
    this.list = el("div", "list", side) as HTMLDivElement;
    for (const m of this.mine) {
      const item = el("div", "item", this.list);
      el("span", "", item).textContent = `${m.name || m.id}  (h${m.startHeight}→${m.endHeight}, d${m.difficulty})`;
      btn("Load", item, () => { const c = chunkFromLibrary(m); if (c) { this.difficulty = m.difficulty; this.load(c, m.name ?? "", m.id); } });
      btn("✕", item, () => { this.mine = this.mine.filter((x) => x !== m); this.persist(); this.build(); });
    }
    const good = this.getRatings().filter((x) => x.good);
    if (good.length) {
      el("h4", "", side).textContent = "Chunks you rated good";
      const sel = document.createElement("select");
      good.forEach((g, i) => sel.add(new Option(`${g.seed} Z${g.zone}.${g.index} d${g.difficulty.toFixed(2)}`, String(i))));
      side.appendChild(sel);
      btn("Load", side, () => {
        const g = good[+sel.value];
        const c = makeChunk(g.width, g.startHeight);
        c.tiles = decodeB64(g.tiles);
        c.endHeight = g.endHeight;
        c.enemies = g.enemies.map((e) => ({ ...e }));
        this.difficulty = g.difficulty;
        this.speed = Math.round(g.scrollSpeed);
        this.load(c, `rated ${g.seed} Z${g.zone}.${g.index}`);
      });
    }
    const ex = el("div", "", side);
    btn("Copy library JSON", ex, () => void navigator.clipboard.writeText(JSON.stringify(this.library(), null, 2)).then(() => (this.status.textContent = "Copied. Paste into chunks/library.json to ship these chunks."), () => {}));
    btn("Close", ex, () => this.close());

    this.canvas = document.createElement("canvas");
    main.appendChild(this.canvas);
    const at = (e: PointerEvent) => {
      const rect = this.canvas.getBoundingClientRect();
      const s = rect.width / (this.chunk.width * TILE);
      return [Math.floor((e.clientX - rect.left) / s / TILE), Math.floor((e.clientY - rect.top) / s / TILE)];
    };
    this.canvas.onpointerdown = (e) => { this.painting = true; this.pushUndo(); this.canvas.setPointerCapture(e.pointerId); const [c, r] = at(e); this.paint(c, r); };
    this.canvas.onpointermove = (e) => { if (this.painting && this.tool !== "walker" && this.tool !== "drone") { const [c, r] = at(e); this.paint(c, r); } };
    this.canvas.onpointerup = () => (this.painting = false);
    this.draw();
  }

  private draw(): void {
    if (!this.canvas) return;
    const c = this.chunk;
    const main = this.canvas.parentElement!;
    const s = Math.max(0.5, Math.min((main.clientWidth - 20) / (c.width * TILE), (main.clientHeight - 60) / (ROWS * TILE)));
    const dpr = window.devicePixelRatio || 1;
    this.canvas.width = c.width * TILE * s * dpr;
    this.canvas.height = ROWS * TILE * s * dpr;
    this.canvas.style.width = `${c.width * TILE * s}px`;
    this.canvas.style.height = `${ROWS * TILE * s}px`;
    const ctx = this.canvas.getContext("2d")!;
    ctx.setTransform(s * dpr, 0, 0, s * dpr, 0, 0);
    const g = ctx.createLinearGradient(0, 0, 0, ROWS * TILE);
    g.addColorStop(0, "#3a3a3a");
    g.addColorStop(1, "#cfcfcf");
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, c.width * TILE, ROWS * TILE);
    ctx.strokeStyle = "rgba(255,255,255,0.12)";
    ctx.lineWidth = 0.5;
    for (let x = 0; x <= c.width; x++) { ctx.beginPath(); ctx.moveTo(x * TILE, 0); ctx.lineTo(x * TILE, ROWS * TILE); ctx.stroke(); }
    for (let y = 0; y <= ROWS; y++) { ctx.beginPath(); ctx.moveTo(0, y * TILE); ctx.lineTo(c.width * TILE, y * TILE); ctx.stroke(); }
    for (let col = 0; col < c.width; col++) {
      for (let row = 0; row < ROWS; row++) {
        const t = chunkTile(c, col, row), x = col * TILE, y = row * TILE;
        ctx.fillStyle = "#000";
        if (t === Tile.Solid) ctx.fillRect(x, y, TILE, TILE);
        else if (t === Tile.OneWay) ctx.fillRect(x, y, TILE, 5);
        else if (t === Tile.Spike) {
          ctx.beginPath();
          for (let k = 0; k < 3; k++) { ctx.moveTo(x + k * 5.33, y + TILE); ctx.lineTo(x + k * 5.33 + 2.66, y + 6); ctx.lineTo(x + (k + 1) * 5.33, y + TILE); }
          ctx.fill();
        }
      }
    }
    for (const e of c.enemies) {
      ctx.fillStyle = "#000";
      ctx.strokeStyle = "#fff";
      ctx.lineWidth = 1;
      const x = e.col * TILE, y = e.row * TILE;
      if (e.kind === "walker") { ctx.fillRect(x + 2, y + 2, 12, 14); ctx.strokeRect(x + 2, y + 2, 12, 14); }
      else { ctx.beginPath(); ctx.ellipse(x + 8, y + 8, 7, 4, 0, 0, 7); ctx.fill(); ctx.stroke(); }
    }
    // Validator route ghost.
    if (this.result?.ok) {
      ctx.strokeStyle = "rgba(255,255,255,0.9)";
      ctx.setLineDash([3, 3]);
      ctx.lineWidth = 1.5;
      ctx.beginPath();
      this.result.route.forEach((p, i) => (i ? ctx.lineTo(p.x + 5, p.y + 7) : ctx.moveTo(p.x + 5, p.y + 7)));
      ctx.stroke();
      ctx.setLineDash([]);
    }
    if (this.status && !this.status.textContent?.startsWith("Saved")) {
      this.status.textContent = this.result
        ? this.result.ok ? `✔ Clearable at ${this.speed}px/s (route ${this.result.ticks} ticks, searched ${this.result.nodes} states)` : `✘ ${this.result.reason}`
        : `Start height ${c.startHeight}, end height ${c.endHeight}. Validate to check it.`;
    }
  }
}

function confirmish(status: HTMLElement, msg: string): boolean {
  if (status.dataset.armed === msg) { delete status.dataset.armed; return true; }
  status.dataset.armed = msg;
  status.textContent = msg;
  return false;
}

function el(tag: string, cls: string, parent: HTMLElement): HTMLElement {
  const e = document.createElement(tag);
  if (cls) e.className = cls;
  parent.appendChild(e);
  return e;
}
function btn(text: string, parent: HTMLElement, fn: () => void): HTMLButtonElement {
  const b = el("button", "", parent) as HTMLButtonElement;
  b.textContent = text;
  b.onclick = () => { fn(); b.blur(); };
  return b;
}
function label(parent: HTMLElement, text: string): void {
  parent.appendChild(document.createTextNode(text));
}
function input(parent: HTMLElement, placeholder: string, value: string, onChange: (v: string) => void, focus: (t: boolean) => void): HTMLInputElement {
  const i = el("input", "", parent) as HTMLInputElement;
  i.type = "text";
  i.placeholder = placeholder;
  i.value = value;
  i.onchange = () => onChange(i.value);
  i.onfocus = () => focus(true);
  i.onblur = () => focus(false);
  return i;
}

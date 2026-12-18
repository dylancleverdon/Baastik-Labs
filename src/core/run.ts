import { BossFight, type Bullet, type WeakPoint } from "./boss";
import { countItem, ITEMS, rollOffers, type ItemId } from "./items";
import { encodeB64, type ChunkLibrary } from "./library";
import { bounce, makeBody, overlapsSolid, stepBody, touchesSpikes, type Body } from "./body";
import { DT, ROWS, TILE, VIEW_H, VIEW_W } from "./constants";
import type { Input } from "./input";
import { hashString, mix, Rng } from "./rng";
import { THEMES, type Theme } from "./themes";
import { chunkHash, makeChunk, setGround, Tile, type Chunk, type EnemyKind } from "./tiles";
import { validateChunk } from "./validator";
import { marginFor } from "./generator";
import { ARENA_FLOOR, FIGHT_LAYOUT, FLIGHT_LAYOUT, Track, type Piece, type ZoneMods } from "./track";
import type { Tuning } from "./tuning";

export type PlayerClass = "blade" | "ranger";

export interface Player {
  body: Body;
  hp: number;
  maxHp: number;
  invuln: number;
  /** Slash state (blade). */
  slashTicks: number;
  slashCd: number;
  slashDx: number;
  slashDy: number;
  slashHits: Set<object>;
  /** Arrow cooldown (ranger). */
  arrowCd: number;
  aimDx: number;
  aimDy: number;
  runAnim: number;
}

export interface Enemy {
  kind: EnemyKind;
  x: number;
  y: number;
  w: number;
  h: number;
  vx: number;
  baseY: number;
  t: number;
  fireCd: number;
  alive: boolean;
}

export interface Arrow { x: number; y: number; vx: number; vy: number; life: number; }

export interface Particle {
  x: number; y: number; vx: number; vy: number; life: number; max: number;
  color: "accent" | "accent2" | "red" | "white" | "black"; size: number;
}

export interface Afterimage { x: number; y: number; facing: 1 | -1; life: number; }

export interface Door { x: number; themeIndex: number; risky: boolean; }

export type RunMode = "run" | "arena" | "choice" | "items" | "dead" | "cleared";

/** A path decision: which door was taken after each boss. Seed + choices reproduce a run. */
export interface Choice { themeIndex: number; risky: boolean; }

export interface RunConfig {
  seed: string;
  cls: PlayerClass;
  /** Doors already chosen (for replaying a later part of a seed). */
  choices?: Choice[];
  /** Start at a later section (an unlocked save point). */
  startZone?: number;
  /** Curated chunks to mix in, and the share of chunk slots that try the library first. */
  library?: ChunkLibrary;
  libraryShare?: number;
  /** "fight": bosses with a little platforming between; "flight": endless platforming only. */
  mode?: GameMode;
  /** Items after bosses / free power-ups in flight. Default on; the beta build turns them off. */
  powerUps?: boolean;
}

export type GameMode = "fight" | "flight";

export interface DevFlags {
  god: boolean;
  /** Restart the current section automatically on death or when it is cleared. */
  loopSection: boolean;
  /** Override the scroll speed (px/s); 0 = normal. */
  scrollOverride: number;
}

/** A generated chunk you played through (kept for review in the dev panel). */
export type ChunkRecord = Omit<RatingEvent, "good">;

export interface RatingEvent {
  good: boolean;
  seed: string;
  zone: number;
  index: number;
  chunkSeed: number;
  difficulty: number;
  scrollSpeed: number;
  hash: string;
  width: number;
  startHeight: number;
  endHeight: number;
  /** Base64 of the tiles, so a rated chunk can go into the library as-is. */
  tiles: string;
  enemies: { kind: EnemyKind; col: number; row: number }[];
}

const b64 = encodeB64;

function rectsOverlap(ax: number, ay: number, aw: number, ah: number, bx: number, by: number, bw: number, bh: number): boolean {
  return ax < bx + bw && ax + aw > bx && ay < by + bh && ay + ah > by;
}

function circleRect(cx: number, cy: number, r: number, x: number, y: number, w: number, h: number): boolean {
  const nx = Math.max(x, Math.min(cx, x + w)), ny = Math.max(y, Math.min(cy, y + h));
  return (cx - nx) ** 2 + (cy - ny) ** 2 < r * r;
}

export class Run {
  readonly seed: string;
  readonly seedNum: number;
  readonly cls: PlayerClass;
  readonly tuning: Tuning;
  dev: DevFlags = { god: false, loopSection: false, scrollOverride: 0 };

  track = new Track();
  player!: Player;
  enemies: Enemy[] = [];
  pendingEnemies: Enemy[] = [];
  bullets: Bullet[] = [];
  arrows: Arrow[] = [];
  particles: Particle[] = [];
  afterimages: Afterimage[] = [];
  doors: Door[] = [];
  boss: BossFight | null = null;
  bossPiece: Piece | null = null;

  mode: RunMode = "run";
  camX = 0;
  scrollSpeed = 0;
  /** The chasing ninja: world x of his front edge. He runs at the zone's pace; touch you and the run is over. */
  chaserX = -200;
  /** After falling in a hole: where you'll reappear, and how many ticks until you do. */
  pendingSpawn: { x: number; y: number; ticks: number } | null = null;
  tick = 0;
  zone = 0;
  theme: Theme = THEMES[0];
  themeIndex = 0;
  mods: ZoneMods = { difficulty: 0, speed: 0, scoreMult: 1 };
  choices: Choice[] = [];
  score = 0;
  kills = 0;
  bestX = 0;
  /** Sounds etc. for the platform to play this tick. */
  events: string[] = [];
  ratings: RatingEvent[] = [];
  /** Every generated chunk entered this run, for the dev panel's chunk review. */
  seen: ChunkRecord[] = [];
  private lastSeenPiece: Piece | null = null;
  /** The section (piece) the player most recently restarted from, for practice. */
  sectionStart: Piece | null = null;
  message = "";
  messageTicks = 0;
  shake = 0;
  /** World x span of the current zone (for things like the sunrise following your progress). */
  zoneStartX = 0;
  zoneEndX = 0;
  /**
   * How many zones a run has. Beating the last zone's boss clears the run (this is where item
   * picks will go); before that, doors lead on to the next zone.
   */
  zoneLimit = Infinity;
  gameMode?: GameMode;
  powerUps = true;
  /** Flight mode: the zone whose successor has already been built (levels flow seamlessly). */
  private flightBuilt = -1;
  /** Items taken this run, and the three on offer after a boss. */
  items: ItemId[] = [];
  offers: ItemId[] = [];
  /** Aegis chip charge (blocks one hit, recharges each chunk). */
  shield = false;
  private shieldPiece: Piece | null = null;
  /** Highest section whose start has been unlocked as a save point by this run. */
  unlocked = 0;
  readonly startZone: number;
  private library?: ChunkLibrary;
  private libraryShare: number;
  /** Counts section restarts, so tools can tell when an attempt starts over. */
  restarts = 0;

  private replayChoices: Choice[];
  private fx = new Rng(1);
  private clearedArenas = new Set<Piece>();

  constructor(cfg: RunConfig, tuning: Tuning) {
    this.seed = cfg.seed;
    this.seedNum = hashString(cfg.seed);
    this.cls = cfg.cls;
    this.tuning = tuning;
    this.replayChoices = [...(cfg.choices ?? [])];
    this.fx = new Rng(mix(this.seedNum, 99));
    this.library = cfg.library;
    this.libraryShare = cfg.libraryShare ?? 0.5;
    this.startZone = Math.max(0, cfg.startZone ?? 0);
    this.zone = this.startZone;
    this.themeIndex = this.zone % THEMES.length;
    this.theme = THEMES[this.themeIndex];
    this.mods = { difficulty: 0, speed: 0, scoreMult: 1 + this.zone * 0.25 };
    this.gameMode = cfg.mode;
    this.powerUps = cfg.powerUps ?? true;
    if (cfg.mode === "flight") this.track.layout = FLIGHT_LAYOUT;
    if (cfg.mode === "fight") this.track.layout = FIGHT_LAYOUT;
    this.track.buildZone(this.seedNum, this.zone, this.theme, this.themeIndex, this.mods, tuning, this.library, this.libraryShare);
    this.zoneEndX = this.track.endCol * TILE;
    const h = this.track.pieces[0].chunk.startHeight;
    this.player = this.makePlayer(40, (ROWS - h) * TILE - 14);
    this.chaserX = 40 - 130;
    this.queueEnemies(this.track.pieces);
    this.showMessage(this.theme.name, 150);
  }

  private makePlayer(x: number, y: number): Player {
    const body = makeBody(x, y);
    const maxHp = 3;
    return {
      body, hp: maxHp, maxHp, invuln: 0, slashTicks: 0, slashCd: 0, slashDx: 1, slashDy: 0,
      slashHits: new Set(), arrowCd: 0, aimDx: 1, aimDy: 0, runAnim: 0,
    };
  }

  showMessage(text: string, ticks = 120): void {
    this.message = text;
    this.messageTicks = ticks;
  }

  /** 0..1 progress to the end of this level (in flight, to the point the next level takes over). */
  get levelProgress(): number {
    const end = this.gameMode === "flight" ? this.zoneEndX - VIEW_W * 1.2 : this.zoneEndX;
    const span = end - this.zoneStartX;
    return span > 0 ? Math.max(0, Math.min(1, (this.camX - this.zoneStartX) / span)) : 0;
  }

  /** Flight: the next level's look, and how far (0..1) the sky has already turned toward it. */
  get themeBlend(): { next: Theme; k: number } | null {
    if (this.gameMode !== "flight" || this.mode !== "run") return null;
    const p = this.levelProgress;
    if (p < 0.65) return null;
    const x = (p - 0.65) / 0.35;
    return { next: THEMES[(this.themeIndex + 1) % THEMES.length], k: x * x * (3 - 2 * x) };
  }

  /** 0..1 progress through the current zone. */
  get zoneProgress(): number {
    const span = this.zoneEndX - this.zoneStartX;
    return span > 0 ? Math.max(0, Math.min(1, (this.camX - this.zoneStartX) / span)) : 0;
  }

  get currentPiece(): Piece | undefined {
    return this.track.pieceAtCol(Math.floor((this.player.body.x + 5) / TILE));
  }

  private queueEnemies(pieces: Piece[]): void {
    for (const p of pieces) for (const e of p.chunk.enemies) this.pendingEnemies.push(this.makeEnemy(e.kind, (p.startCol + e.col) * TILE, e.row * TILE));
    this.pendingEnemies.sort((a, b) => a.x - b.x);
  }

  private makeEnemy(kind: EnemyKind, x: number, y: number): Enemy {
    if (kind === "walker") return { kind, x: x + 2, y: y + 2, w: 12, h: 14, vx: -28, baseY: y, t: 0, fireCd: 0, alive: true };
    return { kind, x: x + 2, y, w: 12, h: 10, vx: 0, baseY: y, t: 0, fireCd: 90, alive: true };
  }

  // ---------------------------------------------------------------- update

  /** Ticks left of the 3-2-1 countdown at the start of a run (nothing moves meanwhile). */
  countdown = 180;

  update(input: Input): void {
    this.events.length = 0;
    if (this.countdown > 0) {
      const n = Math.ceil(this.countdown / 60);
      if (this.countdown % 60 === 0) { this.showMessage(String(n), 60); this.events.push("count"); }
      this.countdown--;
      if (this.messageTicks > 0) this.messageTicks--;
      if (this.countdown === 0) { this.showMessage("GO!", 45); this.events.push("go"); }
      return;
    }
    this.tick++;
    if (this.messageTicks > 0) this.messageTicks--;
    if (this.shake > 0) this.shake--;
    if (input.rateGood || input.rateBad) this.rate(input.rateGood);

    if (this.mode === "dead" || this.mode === "cleared" || this.mode === "items") {
      this.updateFx();
      return;
    }

    this.updateCamera();
    this.updateFlight();
    if (this.pendingSpawn) {
      if (--this.pendingSpawn.ticks <= 0) this.finishRespawn();
    } else this.updatePlayer(input);
    this.updateEnemies();
    this.updateArrows();
    this.updateBullets();
    if (this.boss) this.updateBoss();
    if (this.mode === "choice") this.updateDoors(input);
    this.updateFx();

    const p = this.player.body;
    if (p.x > this.bestX) {
      this.score += Math.floor(p.x / TILE) - Math.floor(this.bestX / TILE);
      this.bestX = p.x;
    }
    this.track.prune(Math.floor(this.camX / TILE) - 40);

    if (this.dev.loopSection && this.sectionStart && this.mode === "run") {
      const s = this.sectionStart;
      if (p.x >= (s.startCol + s.chunk.width) * TILE) this.restartSection();
    }
  }

  private lastLeftTap = -999;
  private lastRightTap = -999;
  private prevLeft = false;
  private prevRight = false;
  private prevDown = false;

  /** Vertical camera offset (negative = looking up); only tall arenas use it. */
  camY = 0;

  private updateCamera(): void {
    const tall = this.mode === "arena" && !!this.bossPiece?.chunk.sky && !this.pendingSpawn;
    const top = this.bossPiece?.chunk.skyTop ?? 0;
    const yTarget = tall ? Math.max(Math.min(0, top * TILE - 60), Math.min(0, this.player.body.y - 110)) : 0;
    this.camY += (yTarget - this.camY) * 0.08;
    if (Math.abs(this.camY) < 0.05) this.camY = 0;
    if (this.boss) this.boss.viewTop = this.camY;
    if (this.mode === "arena" || this.mode === "choice") return;
    const ahead = this.track.pieceAtCol(Math.floor(this.camX / TILE));
    // Live dev setting: rescale by the ninja pace now vs when this stretch was built.
    let target = ahead ? ahead.scrollSpeed * (this.tuning.ninjaPace / (ahead.ninjaPace || 1)) : this.scrollSpeed;
    if (this.dev.scrollOverride > 0) target = this.dev.scrollOverride;
    // Ease into speed changes so a jump in speed never catches you off guard.
    this.scrollSpeed += (target - this.scrollSpeed) * 0.02;
    if (this.tick < 90) this.scrollSpeed = target * (this.tick / 90);
    // The ninja keeps the old auto-scroll pace (paused while you wait to respawn).
    if (!this.pendingSpawn) this.chaserX += this.scrollSpeed * DT;
    // You're faster than him: pull away, up to about a screen of lead.
    const b = this.player.body;
    this.chaserX = Math.max(this.chaserX, b.x - VIEW_W * 2.5);
    // The camera follows you (a little behind centre so you see what's coming).
    const focusX = this.pendingSpawn ? this.pendingSpawn.x : b.x;
    const camTarget = Math.max(0, focusX - VIEW_W * 0.38);
    this.camX += (camTarget - this.camX) * (this.tick < 2 ? 1 : 0.12);

    // Lock into an arena when it fills the screen.
    const arena = this.track.pieces.find((pc) => pc.kind === "arena" && pc.lockX !== undefined && this.camX >= pc.lockX && !this.clearedArenas.has(pc));
    if (arena && arena.lockX !== undefined) {
      this.camX = arena.lockX;
      this.enterArena(arena);
    }
  }

  private enterArena(pc: Piece): void {
    this.mode = "arena";
    this.bossPiece = pc;
    this.clearedArenas.add(pc);
    this.enemies = [];
    this.bullets = [];
    this.pendingEnemies = this.pendingEnemies.filter((e) => e.x > (pc.startCol + pc.chunk.width) * TILE);
    const floorY = (ROWS - ARENA_FLOOR) * TILE;
    const mini = pc.boss === "mini";
    const intensity = Math.min(1.5, 0.25 + this.zone * 0.2 + this.mods.difficulty);
    this.boss = new BossFight(
      { mini, name: mini ? this.theme.miniName : this.theme.bossName, shape: this.theme.bossShape, intensity, zone: this.zone, spots: pc.chunk.bossSpots },
      mix(this.seedNum, this.zone, pc.index, 7), floorY,
    );
    this.boss.towerTop = (pc.chunk.skyTop ?? 0) * TILE;
    this.showMessage(this.boss.def.name, 120);
    this.events.push(mini ? "miniboss" : "boss");
  }

  private controls(input: Input) {
    const moveX = (input.right ? 1 : 0) - (input.left ? 1 : 0) as -1 | 0 | 1;
    const moveY = (input.down ? 1 : 0) - (input.up ? 1 : 0) as -1 | 0 | 1;
    return { moveX, moveY };
  }

  private updatePlayer(input: Input): void {
    const pl = this.player;
    const b = pl.body;
    const t = this.tuning;
    const { moveX, moveY } = this.controls(input);
    let jumpPressed = input.jumpPressed;
    let dashPressed = input.dashPressed;
    let dX = moveX, dY = moveY;
    // Jump in mid-air spends the dash on a double jump: a fresh jump's lift that keeps your
    // sideways momentum (and can be cut short like a normal jump).
    let doubleJumped = false;
    if (jumpPressed && !b.onGround && b.coyote <= 0 && b.airJumpsLeft <= 0 && b.dashesLeft > 0 && !b.airDashJumped && b.dashTicks <= 0) {
      const below = Math.floor((b.y + b.h + 10) / TILE);
      const nearGround = b.vy > 0 && [b.x + 1, b.x + b.w - 1].some((x) => {
        const g = this.track.tileAt(Math.floor(x / TILE), below);
        return g === Tile.Solid || g === Tile.OneWay;
      });
      if (!nearGround) {
        jumpPressed = false;
        b.dashesLeft--;
        b.airDashJumped = true;
        b.vy = -t.jumpVelocity * 0.95;
        b.jumpCuttable = true;
        doubleJumped = true;
      }
    }
    // Double-tap left or right: dash that way.
    for (const [dir, held] of [[-1, input.left], [1, input.right]] as const) {
      const was = dir < 0 ? this.prevLeft : this.prevRight;
      if (held && !was) {
        const last = dir < 0 ? this.lastLeftTap : this.lastRightTap;
        if (this.tick - last <= 14) { dashPressed = true; dX = dir; dY = 0; }
        if (dir < 0) this.lastLeftTap = dashPressed ? -999 : this.tick; else this.lastRightTap = dashPressed ? -999 : this.tick;
      }
    }
    this.prevLeft = input.left; this.prevRight = input.right;
    const downWas = this.prevDown;
    this.prevDown = input.down;
    const ev = stepBody(b, { moveX: dashPressed && !input.dashPressed ? dX : moveX, moveY: dashPressed && !input.dashPressed ? dY : moveY, jumpHeld: input.jump, jumpPressed, dashPressed, downPressed: input.down && !downWas }, t, this.track);
    if (ev.jumped) this.events.push(ev.airJumped ? "airjump" : "jump");
    if (doubleJumped) { this.events.push("airjump"); this.dust(b.x + b.w / 2, b.y + b.h, 5); }
    if (ev.airJumped) this.dust(b.x + b.w / 2, b.y + b.h, 5);
    if (ev.dashed) {
      this.events.push("dash");
      this.shake = Math.max(this.shake, 2);
    }
    if (ev.landed) this.dust(b.x + b.w / 2, b.y + b.h, 4);
    // Aegis recharges each time you reach a new chunk.
    const here = this.currentPiece;
    if (here && here !== this.lastSeenPiece) {
      this.lastSeenPiece = here;
      if (here.built) this.seen.push(this.record(here));
    }
    if (here && here !== this.shieldPiece) {
      this.shieldPiece = here;
      if (!this.shield && this.items.includes("aegis")) {
        this.shield = true;
        this.events.push("shieldup");
      }
    }
    if (b.dashTicks > 0 && this.tick % 2 === 0) this.afterimages.push({ x: b.x, y: b.y, facing: b.facing, life: 18 });
    if (b.onGround && Math.abs(b.vx) > 10) pl.runAnim += Math.abs(b.vx) * DT * 0.12;
    if (pl.invuln > 0) pl.invuln--;

    // Arena walls are the screen edges; out on the rooftops the camera follows you.
    if (this.mode === "arena") {
      if (b.x < this.camX) { b.x = this.camX; if (b.vx < 0) b.vx = 0; }
      const maxX = this.camX + VIEW_W - b.w;
      if (b.x > maxX) { b.x = maxX; if (b.vx > 0) b.vx = 0; }
    } else if (b.x < this.chaserX && !this.dev.god) {
      this.caught();
      return;
    }
    if (b.y > VIEW_H + 8) {
      this.hurt(true, "fell");
      return;
    }
    const ceil = this.bossPiece?.chunk.sky && this.mode === "arena" ? (this.bossPiece.chunk.skyTop ?? 0) * TILE - 120 : -40;
    if (b.y < ceil) b.y = ceil;
    if (touchesSpikes(b, this.track)) this.hurt(false, "spikes");

    // Aim: up/down override, otherwise facing.
    pl.aimDx = moveX !== 0 ? moveX : moveY !== 0 ? 0 : b.facing;
    pl.aimDy = moveY;
    if (moveY > 0 && b.onGround) pl.aimDy = 0, pl.aimDx = b.facing;

    if (pl.slashCd > 0) pl.slashCd--;
    if (pl.arrowCd > 0) pl.arrowCd--;
    if (input.attackPressed) {
      if (this.cls === "blade" && pl.slashCd <= 0) {
        pl.slashTicks = t.slashTicks;
        pl.slashCd = t.slashCooldownTicks;
        // Blades swing up, down (in the air) or forward.
        pl.slashDy = moveY < 0 ? -1 : moveY > 0 && !b.onGround ? 1 : 0;
        pl.slashDx = pl.slashDy !== 0 ? 0 : b.facing;
        pl.slashHits.clear();
        this.events.push("slash");
      } else if (this.cls === "ranger" && pl.arrowCd <= 0 && this.arrows.length < 5) {
        pl.arrowCd = t.arrowCooldownTicks;
        let dx = pl.aimDx, dy = pl.aimDy;
        if (dx === 0 && dy === 0) dx = b.facing;
        const len = Math.hypot(dx, dy);
        this.arrows.push({ x: b.x + b.w / 2, y: b.y + 5, vx: (dx / len) * t.arrowSpeed, vy: (dy / len) * t.arrowSpeed, life: 70 });
        this.events.push("shoot");
      }
    }
    if (pl.slashTicks > 0) {
      pl.slashTicks--;
      this.resolveSlash();
    }
  }

  /** The slash hitbox in world space. */
  slashBox(): { x: number; y: number; w: number; h: number } {
    const pl = this.player, b = pl.body, r = this.tuning.slashReach * (this.items.includes("edge") ? 1.4 : 1);
    if (pl.slashDy < 0) return { x: b.x - 7, y: b.y - r, w: b.w + 14, h: r + 2 };
    if (pl.slashDy > 0) return { x: b.x - 7, y: b.y + b.h - 2, w: b.w + 14, h: r };
    return pl.slashDx > 0 ? { x: b.x + b.w - 2, y: b.y - 6, w: r, h: b.h + 10 } : { x: b.x - r + 2, y: b.y - 6, w: r, h: b.h + 10 };
  }

  private resolveSlash(): void {
    const pl = this.player;
    const s = this.slashBox();
    let pogo = false;
    for (const e of this.enemies) {
      if (!e.alive || pl.slashHits.has(e)) continue;
      if (rectsOverlap(s.x, s.y, s.w, s.h, e.x, e.y, e.w, e.h)) {
        pl.slashHits.add(e);
        this.killEnemy(e);
        pogo = true;
      }
    }
    if (this.boss) {
      for (const w of this.boss.weakPoints) {
        if (pl.slashHits.has(w)) continue;
        if (circleRect(w.x + this.camX, w.y, w.r, s.x, s.y, s.w, s.h) && this.hitWeakPoint(w)) {
          pl.slashHits.add(w);
          pogo = true;
        }
      }
    }
    // Down-slashing spikes bounces you too.
    if (pl.slashDy > 0 && !pl.slashHits.has(this)) {
      const r = Math.floor((s.y + s.h - 1) / TILE);
      for (let c = Math.floor(s.x / TILE); c <= Math.floor((s.x + s.w) / TILE); c++) {
        if (this.track.tileAt(c, r) === Tile.Spike) pogo = true;
      }
    }
    if (pogo && pl.slashDy > 0 && !pl.slashHits.has(this)) {
      pl.slashHits.add(this); // one pogo per swing
      bounce(pl.body, this.tuning.pogoBounce, true);
      this.events.push("pogo");
    }
  }

  private hitWeakPoint(w: WeakPoint): boolean {
    if (!this.boss || !this.boss.hit(w)) return false;
    this.score += Math.round(100 * this.mods.scoreMult);
    this.burst(w.x + this.camX, w.y, 10, "red");
    this.shake = Math.max(this.shake, 6);
    this.events.push("bosshit");
    return true;
  }

  private killEnemy(e: Enemy): void {
    e.alive = false;
    this.kills++;
    this.score += Math.round(50 * this.mods.scoreMult);
    this.burst(e.x + e.w / 2, e.y + e.h / 2, 10, "accent2");
    this.events.push("kill");
  }

  hurt(respawn: boolean, why: string, ignoreDash = false): void {
    const pl = this.player;
    const invulnerable = pl.invuln > 0 || (!ignoreDash && pl.body.dashTicks > 0) || this.dev.god;
    if (!respawn && !invulnerable && this.shield) {
      // Aegis chip eats the hit.
      this.shield = false;
      pl.invuln = this.tuning.hurtInvulnTicks;
      this.events.push("shield");
      this.burst(pl.body.x + 5, pl.body.y + 7, 14, "white");
      return;
    }
    if (!(invulnerable && !respawn)) {
      if (!this.dev.god) pl.hp--;
      pl.invuln = this.tuning.hurtInvulnTicks;
      this.events.push("hurt");
      this.shake = 10;
      this.burst(pl.body.x + 5, pl.body.y + 7, 12, "black");
    }
    if (pl.hp <= 0) {
      if (this.dev.loopSection && this.sectionStart) {
        this.restartSection();
        return;
      }
      this.mode = "dead";
      this.events.push("dead");
      this.showMessage(why.toUpperCase(), 9999);
      return;
    }
    if (respawn) {
      if (this.dev.loopSection && this.sectionStart) {
        this.restartSection();
        return;
      }
      this.startRespawn();
    } else {
      pl.body.vy = -220;
      pl.body.vx = -pl.body.facing * 120;
    }
  }

  /** The ninja got you: the run is over. */
  private caught(): void {
    if (this.dev.loopSection && this.sectionStart) {
      this.restartSection();
      return;
    }
    this.player.hp = 0;
    this.mode = "dead";
    this.events.push("dead");
    this.burst(this.player.body.x + 5, this.player.body.y + 7, 16, "black");
    this.showMessage("CAUGHT", 9999);
  }

  /** Fell in a hole: show where you'll come back (grey), then bring you back there. */
  private startRespawn(): void {
    const b = this.player.body;
    this.respawnAhead(Math.max(b.x, this.chaserX + 120));
    this.pendingSpawn = { x: b.x, y: b.y, ticks: 90 };
    b.x = -9999;
  }

  private finishRespawn(): void {
    const p = this.pendingSpawn!;
    const b = this.player.body;
    b.x = p.x; b.y = p.y; b.vx = 0; b.vy = 0;
    this.pendingSpawn = null;
    this.player.invuln = Math.max(this.player.invuln, 40);
    this.events.push("respawn");
  }

  /** Put the player on safe ground at or after world x (solid ground or a platform, two tiles wide). */
  private respawnAhead(fromX: number): void {
    const b = this.player.body;
    const floor = (t: Tile) => t === Tile.Solid || t === Tile.OneWay;
    const topOf = (c: number): number => {
      for (let r = 3; r < ROWS; r++) if (floor(this.track.tileAt(c, r))) return r;
      return -1;
    };
    const safe = (c: number): number => {
      const top = topOf(c);
      if (top < 3 || topOf(c + 1) !== top) return -1;
      for (const cc of [c, c + 1]) for (let r = top - 3; r < top; r++) if (this.track.tileAt(cc, r) !== Tile.Empty) return -1;
      return top;
    };
    const start = Math.floor(fromX / TILE) + 1;
    let found = false;
    for (let col = start; col < start + 120 && !found; col++) {
      const top = safe(col);
      if (top > 0) { b.x = col * TILE + 3; b.y = top * TILE - b.h - 1; found = true; }
    }
    // Nothing ahead: fall back to the nearest safe spot behind.
    for (let col = start - 1; col > start - 120 && !found; col--) {
      const top = safe(col);
      if (top > 0) { b.x = col * TILE + 3; b.y = top * TILE - b.h - 1; found = true; }
    }
    b.vx = 0;
    b.vy = 0;
    b.dashTicks = 0;
  }

  private updateEnemies(): void {
    const view = this.camX + VIEW_W + 24;
    while (this.pendingEnemies.length && this.pendingEnemies[0].x < view) this.enemies.push(this.pendingEnemies.shift()!);
    const b = this.player.body;
    for (const e of this.enemies) {
      if (!e.alive) continue;
      e.t++;
      if (e.kind === "walker") {
        const nx = e.x + e.vx * DT;
        // Turn a few px before the lip so the whole body stays on the roof.
        const lead = e.vx < 0 ? nx - 4 : nx + e.w + 3;
        const frontCol = Math.floor(lead / TILE);
        const footRow = Math.floor((e.y + e.h + 1) / TILE);
        const bodyRow = Math.floor((e.y + e.h - 1) / TILE);
        // Walls and slopes both turn them round (they stay on flat roof).
        const blocks = (c: number) => { const g = this.track.tileAt(c, bodyRow); return g === Tile.Solid || g === Tile.SlopeUp || g === Tile.SlopeDown; };
        const wall = blocks(Math.floor((e.vx < 0 ? nx : nx + e.w) / TILE)) || blocks(Math.floor(lead / TILE));
        const isFloor = (c: number) => { const g = this.track.tileAt(c, footRow); return g === Tile.Solid || g === Tile.OneWay; };
        if (wall || !isFloor(frontCol) || !isFloor(Math.floor((e.vx < 0 ? nx : nx + e.w - 1) / TILE))) e.vx = -e.vx;
        else e.x = nx;
      } else {
        e.y = e.baseY + Math.sin(e.t * 0.05) * 10;
        e.fireCd--;
        if (e.fireCd <= 0 && e.x < this.camX + VIEW_W - 10 && e.x > this.camX + 10) {
          e.fireCd = 160;
          const a = Math.atan2(b.y + 7 - e.y, b.x + 5 - e.x);
          this.bullets.push({ x: e.x + 6, y: e.y + 5, vx: Math.cos(a) * 85, vy: Math.sin(a) * 85, r: 2.25, soft: true, warn: 0, life: 300 });
          this.events.push("enemyshot");
        }
      }
      if (rectsOverlap(b.x, b.y, b.w, b.h, e.x, e.y, e.w, e.h)) {
        // Stomp: falling onto an enemy from above kills it and bounces you (both classes).
        const prevBottom = b.y + b.h - b.vy * DT;
        if (b.vy > 0 && prevBottom <= e.y + 6) {
          this.killEnemy(e);
          bounce(b, this.tuning.stompBounce, true);
          this.events.push("stomp");
        } else {
          // Dashing doesn't pass through enemies: contact always hurts.
          this.hurt(false, "hit", true);
        }
      }
      if (e.x < this.camX - 64) e.alive = false;
    }
    this.enemies = this.enemies.filter((e) => e.alive);
  }

  private updateArrows(): void {
    for (const a of this.arrows) {
      a.x += a.vx * DT;
      a.y += a.vy * DT;
      a.life--;
      if (this.track.tileAt(Math.floor(a.x / TILE), Math.floor(a.y / TILE)) === Tile.Solid) a.life = 0;
      for (const e of this.enemies) {
        if (e.alive && a.life > 0 && a.x > e.x && a.x < e.x + e.w && a.y > e.y && a.y < e.y + e.h) {
          this.killEnemy(e);
          if (!this.items.includes("edge")) a.life = 0; // Mono Edge arrows pierce
        }
      }
      if (this.boss && a.life > 0) {
        for (const w of this.boss.weakPoints) {
          if ((a.x - this.camX - w.x) ** 2 + (a.y - w.y) ** 2 < (w.r + 3) ** 2 && w.open && this.hitWeakPoint(w)) {
            a.life = 0;
            break;
          }
        }
      }
    }
    this.arrows = this.arrows.filter((a) => a.life > 0);
  }

  private updateBullets(): void {
    const b = this.player.body;
    const inArena = !!this.boss;
    for (const bl of this.bullets) {
      if (bl.warn > 0) {
        bl.warn--;
        continue;
      }
      bl.x += bl.vx * DT;
      bl.y += bl.vy * DT;
      bl.life--;
      // Boss bullets live in screen space; convert using the locked camera.
      const wx = inArena ? bl.x + this.camX : bl.x;
      if (circleRect(wx, bl.y, bl.r - 1, b.x + 2, b.y + 2, b.w - 4, b.h - 4)) {
        this.hurt(false, "shot", true);
        bl.life = 0;
      }
      if (bl.y > this.camY + VIEW_H + 20 || bl.y < this.camY - 30 || (inArena ? bl.x < -30 || bl.x > VIEW_W + 30 : bl.x < this.camX - 30 || bl.x > this.camX + VIEW_W + 30)) bl.life = 0;
    }
    this.bullets = this.bullets.filter((bl) => bl.life > 0);
  }

  private updateBoss(): void {
    const boss = this.boss!;
    const b = this.player.body;
    boss.update(this.bullets, b.x - this.camX + 5, b.y + 7);
    if (boss.defeated && this.tick % 6 === 0 && boss.deathTicks > 0) {
      this.burst(this.camX + this.fx.range(60, VIEW_W - 60), this.fx.range(30, 170), 14, "accent");
      this.shake = 8;
      this.events.push("explode");
    }
    if (boss.defeated) this.bullets.length = 0;
    if (boss.defeated && boss.deathTicks === 0) {
      const mini = boss.def.mini;
      this.score += Math.round((mini ? 400 : 1500) * this.mods.scoreMult);
      this.boss = null;
      if (mini) {
        this.mode = "run";
        this.showMessage("CLEAR", 60);
      } else {
        // Beating a section's boss unlocks starting at the next section (a save point).
        // Beating a boss adds a health dot and refills health.
        this.player.maxHp++;
        this.player.hp = this.player.maxHp;
        this.unlocked = Math.max(this.unlocked, this.zone + 1);
        this.events.push(`unlock:${this.zone + 1}`);
        if (this.zone + 1 >= this.zoneLimit) {
          this.mode = "cleared";
          this.events.push("cleared");
          this.showMessage("SECTION CLEAR", 9999);
        } else if (this.useDoors) {
          this.openDoors();
        } else {
          this.offers = this.powerUps ? rollOffers(mix(this.seedNum, this.zone, 555), this.items) : [];
          this.mode = this.offers.length ? "items" : "run";
          if (!this.offers.length) this.advanceZone();
        }
      }
    }
  }

  private openDoors(): void {
    this.mode = "choice";
    const pc = this.bossPiece!;
    const rng = new Rng(mix(this.seedNum, this.zone, 31));
    const options = THEMES.map((_, i) => i).filter((i) => i !== this.themeIndex);
    const a = options.splice(rng.int(0, options.length - 1), 1)[0];
    const c = options[rng.int(0, options.length - 1)];
    const riskyLeft = rng.chance(0.5);
    const lx = pc.lockX!;
    this.doors = [
      { x: lx + 6 * TILE, themeIndex: a, risky: riskyLeft },
      { x: lx + 22 * TILE, themeIndex: c, risky: !riskyLeft },
    ];
    this.showMessage("CHOOSE YOUR PATH", 180);
    // Replaying a recorded route: take the same door automatically.
    const next = this.replayChoices.shift();
    if (next) this.takeDoor(next);
  }

  /** Take one of the offered items, then carry on into the next section. */
  pickItem(index: number): void {
    if (this.mode !== "items") return;
    const id = this.offers[Math.max(0, Math.min(this.offers.length - 1, index))];
    this.offers = [];
    if (id) this.addItem(id);
    this.advanceZone();
  }

  addItem(id: ItemId): void {
    this.items.push(id);
    if (id === "plate") {
      this.player.maxHp++;
      this.player.hp = Math.min(this.player.maxHp, this.player.hp + 1);
    }
    if (id === "aegis") this.shield = true;
    this.applyAbilities();
    this.events.push("item");
    this.showMessage(ITEMS.find((d) => d.id === id)!.name, 120);
  }

  private applyAbilities(): void {
    const b = this.player.body;
    b.maxAirJumps = countItem(this.items, "spring");
    b.maxDashes = 3 + countItem(this.items, "thrusters");
    b.glide = countItem(this.items, "glide") > 0;
  }

  /** Doors are the older branching design; off by default (items + linear sections instead). */
  useDoors = false;

  /**
   * Flight mode: near the end of a level the next one is laid on seamlessly. Clearing a level
   * hands you a power-up and makes you 10 faster (the ninja's pace scales with you).
   */
  /** Flight: speed at the start of the current level; it ramps +10 across the level. */
  private flightBase = -1;

  private updateFlight(): void {
    if (this.gameMode === "flight" && this.mode === "run") {
      if (this.flightBase < 0) this.flightBase = this.tuning.runSpeed;
      this.tuning.runSpeed = this.flightBase + Math.round(this.tuning.flightSpeedStep * this.levelProgress * 10) / 10;
    }
    if (this.gameMode !== "flight" || this.flightBuilt === this.zone) return;
    if (this.player.body.x < this.zoneEndX - VIEW_W * 1.2) return;
    this.flightBuilt = this.zone;
    this.flightBase += this.tuning.flightSpeedStep;
    this.tuning.runSpeed = this.flightBase;
    const pick = this.powerUps ? rollOffers(mix(this.seedNum, this.zone, 555), this.items)[0] : undefined;
    if (pick) this.addItem(pick);
    const keepChaser = this.chaserX;
    this.unlocked = Math.max(this.unlocked, this.zone + 1);
    this.advanceZone();
    this.chaserX = keepChaser;
    const name = pick ? ITEMS.find((i) => i.id === pick)?.name : "";
    // Clearing a level drops your empty hearts and gives you one more (full) heart.
    this.player.hp += 1;
    this.player.maxHp = this.player.hp;
    this.showMessage(`${this.theme.name}${name ? "  ·  " + name : ""}`, 180);
    this.events.push("item");
  }

  private advanceZone(): void {
    this.chaserX = this.player.body.x - 150;
    const next = (this.themeIndex + 1) % THEMES.length;
    this.takeDoor({ themeIndex: next, risky: false }, false);
    this.mode = "run";
  }

  private updateDoors(input: Input): void {
    const b = this.player.body;
    for (const d of this.doors) {
      if (Math.abs(b.x + b.w / 2 - (d.x + 12)) < 14 && b.onGround && (input.up || input.menuUp)) {
        this.takeDoor({ themeIndex: d.themeIndex, risky: d.risky });
        return;
      }
    }
  }

  private takeDoor(choice: Choice, recordChoice = true): void {
    if (recordChoice) this.choices.push(choice);
    this.doors = [];
    this.zone++;
    this.themeIndex = choice.themeIndex;
    this.theme = THEMES[choice.themeIndex];
    if (choice.risky) {
      this.mods = { difficulty: this.mods.difficulty + 0.12, speed: this.mods.speed + 10, scoreMult: this.mods.scoreMult + 0.5 };
    } else if (recordChoice) {
      this.mods = { ...this.mods, difficulty: Math.max(-0.1, this.mods.difficulty - 0.05) };
      this.player.hp = Math.min(this.player.maxHp, this.player.hp + 1);
    } else {
      this.mods = { ...this.mods, scoreMult: this.mods.scoreMult + 0.25 };
    }
    const before = this.track.pieces.length;
    this.zoneStartX = this.track.endCol * TILE;
    this.track.buildZone(this.seedNum, this.zone, this.theme, this.themeIndex, this.mods, this.tuning, this.library, this.libraryShare);
    this.queueEnemies(this.track.pieces.slice(before));
    this.zoneEndX = this.track.endCol * TILE;
    this.mode = "run";
    this.scrollSpeed = 0;
    this.showMessage(`${this.theme.name}${choice.risky ? "  ·  RISKY" : ""}`, 150);
    this.events.push("door");
  }

  // ---------------------------------------------------------------- practice tools

  /** Map builder playtest: just this chunk (then a flat run-out), looping, at a given speed. */
  static practice(chunk: Chunk, scrollSpeed: number, difficulty: number, cls: PlayerClass, tuning: Tuning): Run {
    const run = new Run({ seed: "EDITOR", cls }, tuning);
    run.countdown = 0;
    const validation = validateChunk(chunk, tuning, { scrollSpeed, marginPx: marginFor(difficulty) });
    const piece: Piece = {
      kind: "chunk", startCol: 0, chunk, zone: 0, index: 0, scrollSpeed, difficulty,
      built: { chunk, seed: 0, attempt: 0, validation, rejected: 0 },
    };
    const out = makeChunk(40, chunk.endHeight);
    for (let c = 0; c < 40; c++) setGround(out, c, chunk.endHeight);
    run.track.replace([piece, { kind: "chunk", startCol: chunk.width, chunk: out, zone: 0, index: 1, scrollSpeed, difficulty }]);
    run.zoneEndX = (chunk.width + 40) * TILE;
    run.dev.loopSection = true;
    run.restartSection(piece);
    run.showMessage(validation.ok ? "PLAYTEST" : "PLAYTEST · VALIDATOR SAYS NO ROUTE", 120);
    return run;
  }

  /** Restart from the start of the section the player is in (or the remembered one). */
  restartSection(piece?: Piece): void {
    const pc = piece ?? this.sectionStart ?? this.currentPiece;
    if (!pc) return;
    this.sectionStart = pc;
    this.restarts++;
    this.clearedArenas.clear();
    for (const a of this.track.pieces) if (a.kind === "arena" && a.startCol < pc.startCol) this.clearedArenas.add(a);
    this.mode = "run";
    this.boss = null;
    this.bossPiece = null;
    this.bullets = [];
    this.arrows = [];
    this.enemies = [];
    this.doors = [];
    this.pendingEnemies = [];
    this.queueEnemies(this.track.pieces.filter((p) => p.startCol >= pc.startCol));
    this.camX = pc.startCol * TILE;
    this.scrollSpeed = pc.scrollSpeed;
    const pl = this.makePlayer(this.camX + 26, (ROWS - pc.chunk.startHeight) * TILE - 14);
    this.chaserX = this.camX + 26 - 130;
    this.pendingSpawn = null;
    pl.maxHp = this.player.maxHp;
    pl.hp = pl.maxHp;
    this.player = pl;
    this.offers = [];
    this.applyAbilities();
    this.shield = this.items.includes("aegis");
  }

  /** Jump forward to a later section of this seed (builds zones along the default doors). */
  skipToSection(zone: number, index: number): void {
    this.countdown = 0;
    let guard = 0;
    while (this.zone < zone && guard++ < 20) {
      if (!this.boss && this.mode !== "choice") {
        const arena = this.track.pieces.find((p) => p.boss === "boss" && p.zone === this.zone);
        if (!arena) break;
        this.camX = arena.lockX!;
        this.bossPiece = arena;
        this.clearedArenas.add(arena);
        if (this.useDoors) this.openDoors();
        else this.advanceZone();
        continue;
      }
      if (this.mode === "choice") {
        const d = this.replayChoices.shift() ?? { themeIndex: this.doors[0].themeIndex, risky: this.doors[0].risky };
        this.takeDoor(d);
      }
    }
    const target = this.track.pieces.find((p) => p.zone === zone && p.index === index);
    if (target) this.restartSection(target);
  }

  private record(pc: Piece): ChunkRecord {
    const c = pc.chunk;
    return {
      seed: this.seed, zone: pc.zone, index: pc.index, chunkSeed: pc.built?.seed ?? 0,
      difficulty: pc.difficulty, scrollSpeed: pc.scrollSpeed, hash: chunkHash(c), width: c.width,
      startHeight: c.startHeight, endHeight: c.endHeight, tiles: b64(c.tiles), enemies: c.enemies.map((e) => ({ ...e })),
    };
  }

  private rate(good: boolean): void {
    const pc = this.currentPiece;
    if (!pc || !pc.built) {
      this.showMessage("NOT A GENERATED CHUNK", 60);
      return;
    }
    this.ratings.push({ good, ...this.record(pc) });
    this.showMessage(good ? "CHUNK RATED GOOD" : "CHUNK RATED BAD", 60);
    this.events.push(good ? "rategood" : "ratebad");
  }

  // ---------------------------------------------------------------- fx

  private burst(x: number, y: number, n: number, color: Particle["color"]): void {
    for (let i = 0; i < n; i++) {
      const a = this.fx.range(0, Math.PI * 2), s = this.fx.range(40, 160);
      this.particles.push({ x, y, vx: Math.cos(a) * s, vy: Math.sin(a) * s - 40, life: 0, max: this.fx.int(16, 30), color, size: this.fx.int(1, 3) });
    }
  }

  private dust(x: number, y: number, n: number): void {
    for (let i = 0; i < n; i++) this.particles.push({ x, y, vx: this.fx.range(-50, 50), vy: this.fx.range(-40, -5), life: 0, max: 14, color: "black", size: 2 });
  }

  private updateFx(): void {
    for (const p of this.particles) {
      p.x += p.vx * DT;
      p.y += p.vy * DT;
      p.vy += 300 * DT;
      p.life++;
    }
    this.particles = this.particles.filter((p) => p.life < p.max);
    for (const a of this.afterimages) a.life--;
    this.afterimages = this.afterimages.filter((a) => a.life > 0);
  }

  /** A compact digest of the simulation state, for determinism tests and replays. */
  stateHash(): number {
    const b = this.player.body;
    return mix(Math.round(b.x * 100), Math.round(b.y * 100), Math.round(this.camX * 100), this.player.hp, this.enemies.length, this.bullets.length, this.score);
  }
}

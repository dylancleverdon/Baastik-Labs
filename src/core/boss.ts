import { VIEW_H, VIEW_W } from "./constants";
import { Rng } from "./rng";
import type { Theme } from "./themes";

/**
 * Boss fights. The boss itself is scenery: a huge silhouette filling the background that you
 * can't touch. Its attacks are bullet-hell projectiles in the play space. Weak points open up
 * in red on its body; hit them by jumping up and slashing, or with arrows.
 */
export interface Bullet {
  x: number;
  y: number;
  vx: number;
  vy: number;
  r: number;
  /** Unused: no bullet can be slashed. */
  soft: boolean;
  /** Ticks before the bullet becomes dangerous (telegraph). */
  warn: number;
  life: number;
}

export interface WeakPoint {
  x: number;
  y: number;
  r: number;
  hp: number;
  maxHp: number;
  open: boolean;
  /** Moving weak points slide this far either side of baseX (px). */
  sway: number;
  baseX: number;
  phase: number;
  /** Ticks since last hit (for the flash). */
  flash: number;
}

type Pattern = "radial" | "aimed" | "rain" | "sweep" | "wall" | "spiral" | "fan" | "stalk" | "cross" | "gapring" | "spray";

export interface BossDef {
  mini: boolean;
  name: string;
  shape: Theme["bossShape"];
  /** 0..~1.5: bullet density and speed. */
  intensity: number;
  /** Zone index (0 = stage 1); picks the arena layout, weak points and patterns. */
  zone?: number;
  /** Weak point spots from the arena: [x, y, sway]. */
  spots?: [number, number, number][];
}

export class BossFight {
  readonly def: BossDef;
  weakPoints: WeakPoint[] = [];
  tick = 0;
  /** Where bullets come from (the boss's core, in screen space). */
  coreX = VIEW_W / 2;
  coreY = 70;
  /** World y of the top of the screen (negative when the camera has risen). */
  viewTop = 0;
  /** World y of the arena's highest platform (negative for tall arenas). */
  towerTop = 0;
  pattern: Pattern = "radial";
  patternTick = 0;
  openTimer = 0;
  introTicks = 90;
  deathTicks = 0;
  defeated = false;
  private rng: Rng;
  private patterns: Pattern[];
  private sweepAngle = 0;
  private wallGapY = 0;

  /** floorY = screen y of the arena floor top. */
  constructor(def: BossDef, seed: number, floorY: number) {
    this.def = def;
    this.rng = new Rng(seed);
    const z = def.mini ? 0 : def.zone ?? 0;
    // Each boss is tougher: stronger weak points (and more of them, from the arena).
    const hpEach = def.mini ? 2 : [2, 3, 4, 4, 5][Math.min(z, 4)];
    const spots: [number, number, number][] = def.mini
      ? [[150, floorY - 70, 0], [330, floorY - 70, 0], [240, floorY - 125, 0]]
      : def.spots ?? [[90, floorY - 55, 0], [390, floorY - 55, 0], [170, floorY - 100, 0], [310, floorY - 100, 0], [240, floorY - 135, 0]];
    spots.forEach(([x, y, sway], i) => this.weakPoints.push({ x, y, r: 9, hp: hpEach, maxHp: hpEach, open: false, flash: 99, sway, baseX: x, phase: i * 1.7 }));
    this.patterns = def.mini ? ["aimed", "radial", "rain"] : ([
      ["radial", "aimed", "sweep", "rain"],
      ["spiral", "fan", "stalk"],
      ["cross", "gapring", "spray"],
      ["cross", "fan", "gapring", "stalk"],
      ["gapring", "spiral", "spray", "cross", "stalk"],
    ] as Pattern[][])[Math.min(z, 4)];
    this.pattern = this.patterns[0];
    this.coreY = Math.min(40, floorY - 200);
  }

  get alive(): WeakPoint[] {
    return this.weakPoints.filter((w) => w.hp > 0);
  }

  get hpFraction(): number {
    let hp = 0, max = 0;
    for (const w of this.weakPoints) { hp += w.hp; max += w.maxHp; }
    return max ? hp / max : 0;
  }

  /** Damage an open weak point. Returns true if it was hit. */
  hit(w: WeakPoint): boolean {
    if (!w.open || w.hp <= 0 || this.defeated) return false;
    w.hp--;
    w.flash = 0;
    if (w.hp <= 0) w.open = false;
    if (this.alive.length === 0) {
      this.defeated = true;
      this.deathTicks = 120;
    }
    return true;
  }

  update(bullets: Bullet[], playerX: number, playerY: number): void {
    this.tick++;
    for (const w of this.weakPoints) w.flash++;
    if (this.defeated) {
      this.deathTicks = Math.max(0, this.deathTicks - 1);
      return;
    }
    if (this.introTicks > 0) {
      this.introTicks--;
      return;
    }
    const k = this.def.intensity;

    // Weak points open in rounds; more of them open as the boss gets desperate.
    this.openTimer--;
    if (this.openTimer <= 0) {
      const open = this.weakPoints.some((w) => w.open);
      for (const w of this.weakPoints) w.open = false;
      if (open) {
        this.openTimer = Math.round(110 - 30 * Math.min(1, k));
      } else {
        const alive = this.alive;
        const n = Math.min(alive.length, this.hpFraction < 0.4 ? 2 : 1 + (this.rng.chance(0.3) ? 1 : 0));
        for (let i = 0; i < n; i++) {
          const pick = alive.splice(this.rng.int(0, alive.length - 1), 1)[0];
          pick.open = true;
        }
        this.openTimer = 200;
      }
    }

    this.patternTick++;
    const patternLen = 220;
    if (this.patternTick >= patternLen) {
      this.patternTick = 0;
      this.pattern = this.patterns[this.rng.int(0, this.patterns.length - 1)];
      this.sweepAngle = this.rng.range(0, Math.PI * 2);
      this.wallGapY = this.rng.int(0, 2);
    }
    if (this.patternTick < 30) return; // breather between patterns

    const t = this.patternTick;
    for (const w of this.weakPoints) if (w.sway) w.x = w.baseX + Math.sin(this.tick * 0.025 + w.phase) * w.sway;
    const vt = this.viewTop, cy = this.coreY + vt;
    const spd = 70 + 45 * k;
    const shoot = (x: number, y: number, ang: number, s: number, soft = true, warn = 0) =>
      bullets.push({ x, y, vx: Math.cos(ang) * s, vy: Math.sin(ang) * s, r: 3, soft, warn, life: 600 });

    switch (this.pattern) {
      case "radial": {
        const every = Math.round(48 - 16 * Math.min(1, k));
        if (t % every === 0) {
          const n = 10 + Math.round(6 * k);
          const off = this.rng.range(0, Math.PI * 2);
          for (let i = 0; i < n; i++) shoot(this.coreX, cy, off + (i / n) * Math.PI * 2, spd);
        }
        break;
      }
      case "aimed": {
        if (t % Math.round(40 - 12 * Math.min(1, k)) === 0) {
          const base = Math.atan2(playerY - cy, playerX - this.coreX);
          const n = 3 + Math.round(2 * k);
          for (let i = 0; i < n; i++) shoot(this.coreX, cy, base + (i - (n - 1) / 2) * 0.22, spd * 1.25);
        }
        break;
      }
      case "sweep": {
        if (t % 5 === 0) {
          this.sweepAngle += 0.21;
          shoot(this.coreX, cy, this.sweepAngle, spd);
          if (k > 0.6) shoot(this.coreX, cy, this.sweepAngle + Math.PI, spd);
        }
        break;
      }
      case "rain": {
        if (t % Math.max(6, Math.round(14 - 6 * k)) === 0) {
          const x = this.rng.range(10, VIEW_W - 10);
          bullets.push({ x, y: vt - 6, vx: 0, vy: spd * 1.1, r: 3, soft: true, warn: 30, life: 600 });
        }
        break;
      }
      case "spiral": {
        // Three slow rotating arms.
        if (t % 6 === 0) {
          this.sweepAngle += 0.17;
          for (let i = 0; i < 3; i++) shoot(this.coreX, cy, this.sweepAngle + (i * Math.PI * 2) / 3, spd * 0.85);
        }
        break;
      }
      case "fan": {
        // A downward fan from one side of the screen, with a gap that moves each volley.
        if (t % Math.round(56 - 14 * Math.min(1, k)) === 0) {
          const left = (t / 8) % 2 < 1;
          const ox = left ? 20 : VIEW_W - 20;
          const n = 9;
          const gap = this.rng.int(1, n - 3);
          for (let i = 0; i < n; i++) {
            if (i === gap || i === gap + 1) continue;
            const a = Math.PI / 2 + (left ? -1 : 1) * (0.15 + (i / (n - 1)) * 1.1);
            shoot(ox, vt, a, spd, true, 20);
          }
        }
        break;
      }
      case "stalk": {
        // Single drops that follow you from above, with a warning ring.
        if (t % Math.max(14, Math.round(26 - 8 * k)) === 0) {
          const x = Math.max(10, Math.min(VIEW_W - 10, playerX + this.rng.range(-30, 30)));
          bullets.push({ x, y: vt - 6, vx: 0, vy: spd * 1.2, r: 3, soft: true, warn: 30, life: 600 });
        }
        break;
      }
      case "cross": {
        // A rotating cross of four streams.
        if (t % 5 === 0) {
          this.sweepAngle += 0.09;
          for (let i = 0; i < 4; i++) shoot(this.coreX, cy, this.sweepAngle + (i * Math.PI) / 2, spd * 0.9);
        }
        break;
      }
      case "gapring": {
        // A full ring with a gap aimed at you: get into the gap.
        if (t % Math.round(64 - 16 * Math.min(1, k)) === 0) {
          const n = 26;
          const aim = Math.atan2(playerY - cy, playerX - this.coreX);
          for (let i = 0; i < n; i++) {
            const a = aim + (i / n) * Math.PI * 2;
            const d = Math.abs(((a - aim + Math.PI) % (Math.PI * 2)) - Math.PI);
            if (d < 0.38) continue;
            shoot(this.coreX, cy, a, spd * 0.8);
          }
        }
        break;
      }
      case "spray": {
        // A shower of single bullets thrown downward at random angles and speeds.
        if (t % 4 === 0) shoot(this.coreX, cy, this.rng.range(0.35, Math.PI - 0.35), spd * this.rng.range(0.6, 1.1));
        break;
      }
      case "wall": {
        // A column of hard bullets sweeps across the arena with a gap to slip through.
        if (t % 90 === 31) {
          const fromLeft = this.rng.chance(0.5);
          const gap = this.wallGapY = (this.wallGapY + 1 + this.rng.int(0, 1)) % 3;
          const floor = VIEW_H - 32;
          for (let y = floor - 6; y > floor - 150; y -= 11) {
            const rel = floor - y;
            const inGap = rel > 8 + gap * 40 && rel < 8 + gap * 40 + 38;
            if (inGap) continue;
            bullets.push({ x: fromLeft ? -6 : VIEW_W + 6, y, vx: (fromLeft ? 1 : -1) * spd * 0.9, vy: 0, r: 3, soft: false, warn: 40, life: 900 });
          }
        }
        break;
      }
    }
  }
}

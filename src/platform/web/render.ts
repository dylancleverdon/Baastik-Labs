import { App, CONTROL_ITEMS, GAMEOVER_ITEMS, MUSIC_SLOTS, PAUSE_ITEMS, STAGE_COUNT } from "../../core/app";
import { BossFight } from "../../core/boss";
declare const __GAME_VERSION__: string | undefined;
import { DT, ROWS, TILE, VIEW_H, VIEW_W } from "../../core/constants";
import { Rng } from "../../core/rng";
import type { Run } from "../../core/run";
import { THEMES, type Theme } from "../../core/themes";
import { ITEMS, itemDef, type ItemId } from "../../core/items";
import { Tile } from "../../core/tiles";

export interface Overlays {
  route: boolean;
  hitboxes: boolean;
  chunkInfo: boolean;
}

export interface DevHud {
  on: boolean;
  timeScale: number;
  paused: boolean;
  replaying: boolean;
  fps: number;
}

function hex(c: string): [number, number, number] {
  const n = parseInt(c.slice(1), 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}
export function mixColor(a: string, b: string, t: number, alpha = 1): string {
  const x = hex(a), y = hex(b);
  const m = (i: number) => Math.round(x[i] + (y[i] - x[i]) * t);
  return `rgba(${m(0)},${m(1)},${m(2)},${alpha})`;
}

type Prop = "none" | "tank" | "antenna" | "billboard" | "spire" | "crown";
interface Building { x: number; w: number; h: number; tiers: number; prop: Prop; propX: number; windows: [number, number, boolean][]; blink: number; }
interface Cloud { x: number; y: number; w: number; h: number; }
interface Skyline { far: Building[]; mid: Building[]; clouds: Cloud[]; birds: { x: number; y: number; s: number }[]; width: number; }

/** Horizon line: the city's lower floors sink into haze below it, so you feel high up. */
const HORIZON = 168;

function makeSkyline(seed: number): Skyline {
  const rng = new Rng(seed);
  const width = 1400;
  const layer = (minH: number, maxH: number, minW: number, maxW: number, gapMax: number, props: number): Building[] => {
    const out: Building[] = [];
    let x = 0;
    while (x < width) {
      const w = rng.int(minW, maxW), h = rng.int(minH, maxH);
      const windows: [number, number, boolean][] = [];
      for (let wy = 10; wy < h + 40; wy += 6) for (let wx = 3; wx < w - 3; wx += 5) if (rng.chance(0.16)) windows.push([wx, wy, rng.chance(0.4)]);
      const prop = rng.chance(props) ? rng.pick<Prop>(["tank", "antenna", "billboard", "spire", "crown", "antenna"]) : "none";
      out.push({ x, w, h, tiers: rng.int(0, 2), prop, propX: rng.range(0.2, 0.7), windows, blink: rng.int(0, 120) });
      x += w + rng.int(0, gapMax);
    }
    return out;
  };
  const clouds: Cloud[] = [];
  for (let i = 0; i < 9; i++) clouds.push({ x: rng.range(0, width), y: rng.range(30, 130), w: rng.range(80, 220), h: rng.range(3, 7) });
  const birds = Array.from({ length: 6 }, () => ({ x: rng.range(0, VIEW_W), y: rng.range(50, 120), s: rng.range(0.7, 1.2) }));
  return { far: layer(8, 62, 12, 36, 3, 0.35), mid: layer(36, 120, 34, 80, 30, 0.6), clouds, birds, width };
}

/** Cheap per-cell hash for decorating terrain without storing anything. */
function cellHash(c: number, r: number): number {
  let h = Math.imul(c, 374761393) ^ Math.imul(r, 668265263);
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
}

export class Renderer {
  private ctx: CanvasRenderingContext2D;
  private scale = 1;
  private skylines = new Map<string, Skyline>();
  private rainSeed = new Rng(5);
  private drops: { x: number; y: number; s: number }[] = [];

  constructor(private canvas: HTMLCanvasElement) {
    this.ctx = canvas.getContext("2d")!;
    for (let i = 0; i < 90; i++) this.drops.push({ x: this.rainSeed.range(0, VIEW_W), y: this.rainSeed.range(0, VIEW_H), s: this.rainSeed.range(0.6, 1.4) });
  }

  /** Horizontal space kept free on each side (for on-screen controls on touch devices). */
  reserveX = 0;

  resize(): void {
    const dpr = window.devicePixelRatio || 1;
    const s = Math.max(0.5, Math.min((window.innerWidth - this.reserveX * 2) / VIEW_W, window.innerHeight / VIEW_H));
    this.canvas.style.width = `${Math.floor(VIEW_W * s)}px`;
    this.canvas.style.height = `${Math.floor(VIEW_H * s)}px`;
    this.scale = s * dpr;
    this.canvas.width = Math.floor(VIEW_W * this.scale);
    this.canvas.height = Math.floor(VIEW_H * this.scale);
  }

  private skyline(theme: Theme): Skyline {
    let s = this.skylines.get(theme.id);
    if (!s) {
      s = makeSkyline(theme.id.length * 977 + theme.id.charCodeAt(0));
      this.skylines.set(theme.id, s);
    }
    return s;
  }

  private best: number | undefined;

  draw(app: App, overlays: Overlays, dev: DevHud): void {
    this.best = app.save.best;
    const ctx = this.ctx;
    ctx.setTransform(this.scale, 0, 0, this.scale, 0, 0);
    ctx.imageSmoothingEnabled = false;
    if ((app.screen === "controls" || app.screen === "music") && app.run && app.run.mode !== "dead") {
      // Settings opened from the pause menu: over the paused game.
      this.drawRun(app.run, overlays, dev);
      this.ctx.fillStyle = "rgba(0,0,0,0.5)";
      this.ctx.fillRect(0, 0, VIEW_W, VIEW_H);
      if (app.screen === "music") this.drawMusic(app); else this.drawControls(app, app.tick);
    } else if (app.screen === "intro") {
      this.drawIntro(app);
    } else if (app.screen === "title" || app.screen === "controls" || app.screen === "music" || !app.run) {
      this.drawTitle(app);
    } else {
      this.drawRun(app.run, overlays, dev);
      if (app.screen === "items") this.drawItemPick(app);
      if (app.screen === "pause") this.drawMenu("PAUSED", PAUSE_ITEMS.map((i) => ({ resume: "RESUME", "restart-section": "RESTART SECTION", "restart-run": "RESTART SEED", "new-run": "NEW RUN", settings: "SETTINGS", quit: "QUIT TO TITLE" }[i])), app.menuIndex, app.run);
      if (app.screen === "gameover" || app.screen === "cleared") this.drawGameOver(app);
    }
    if (dev.on) this.drawDevHud(app, dev);
  }

  // ------------------------------------------------------------ world

  /** Where the sun/moon sits. A rising sun climbs out of the skyline as the zone goes on. */
  private celestial(theme: Theme, camX: number, progress: number): { x: number; y: number; r: number } {
    const x = 330 - (camX * 0.015) % 60;
    if (theme.celestial === "rising-sun") return { x, y: HORIZON + 26 - progress * 120, r: 30 };
    if (theme.celestial === "moon") return { x: x - 120, y: 62, r: 20 };
    return { x, y: HORIZON - 40, r: 34 };
  }

  /** Level look the sky was last drawn with, and a slow fade when it changes without warning. */
  private shownTheme: Theme | null = null;
  private fade: { from: Theme; t0: number } | null = null;
  private lastBlendK = 0;

  /**
   * Sky changes between levels are gradual: in flight the sky turns toward the next level over the
   * last third of this one; any other change (doors, restarts) fades over a few seconds.
   */
  private drawBlendedBackground(run: Run, camX: number, t: number): void {
    const ctx = this.ctx;
    const theme = run.theme;
    const progress = run.levelProgress;
    if (this.shownTheme && this.shownTheme !== theme) {
      // Already turned in advance: no second fade.
      this.fade = this.lastBlendK > 0.9 ? null : { from: this.shownTheme, t0: t };
    }
    this.shownTheme = theme;
    const blend = run.themeBlend;
    this.lastBlendK = blend?.k ?? 0;
    if (this.fade && (t - this.fade.t0 >= 240 || t < this.fade.t0)) this.fade = null;
    if (this.fade) {
      const k = (t - this.fade.t0) / 240;
      this.drawBackground(this.fade.from, camX, t, run.boss, 1);
      ctx.save(); ctx.globalAlpha = k * k * (3 - 2 * k);
      this.drawBackground(theme, camX, t, run.boss, progress);
      ctx.restore();
      return;
    }
    this.drawBackground(theme, camX, t, run.boss, progress);
    if (blend && blend.k > 0.002) {
      ctx.save(); ctx.globalAlpha = blend.k;
      this.drawBackground(blend.next, camX, t, run.boss, 0);
      ctx.restore();
    }
  }

  /**
   * reveal (intro only): how many layers to show, fractional = the next one fading in.
   * Layers: 0 sky, 1 sun, 2 clouds and birds, 3 far towers and haze, 4 near towers, 5 street glow and weather.
   */
  private drawBackground(theme: Theme, camX: number, t: number, boss: BossFight | null, progress: number, reveal = 99): void {
    const ctx = this.ctx;
    const base = ctx.globalAlpha; // the caller may be cross-fading this whole sky
    const layer = (i: number): boolean => {
      const a = Math.max(0, Math.min(1, reveal - i));
      ctx.globalAlpha = base * a;
      return a > 0;
    };
    ctx.save();
    if (reveal < 99) { ctx.fillStyle = "#000"; ctx.fillRect(0, 0, VIEW_W, VIEW_H); }
    layer(0);
    const rising = theme.celestial === "rising-sun";
    // The sky brightens as the sun comes up.
    const lift = rising ? progress : 0;
    const top = mixColor(theme.skyTop, theme.skyBottom, 0.08 + lift * 0.35);
    const g = ctx.createLinearGradient(0, 0, 0, VIEW_H);
    g.addColorStop(0, top);
    g.addColorStop(0.45, mixColor(theme.skyTop, theme.skyBottom, 0.55 + lift * 0.2));
    g.addColorStop(HORIZON / VIEW_H, theme.skyBottom);
    g.addColorStop(1, mixColor(theme.skyBottom, theme.haze, 0.6));
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, VIEW_W, VIEW_H);

    const sky = this.skyline(theme);
    const sun = this.celestial(theme, camX, progress);

    if (layer(1)) {
    // Glow + disc.
    const glow = ctx.createRadialGradient(sun.x, sun.y, sun.r * 0.5, sun.x, sun.y, sun.r * (theme.celestial === "moon" ? 3 : 6));
    glow.addColorStop(0, mixColor(theme.glow, theme.skyBottom, 0, theme.celestial === "moon" ? 0.35 : 0.6));
    glow.addColorStop(1, mixColor(theme.glow, theme.skyBottom, 0, 0));
    ctx.fillStyle = glow;
    ctx.fillRect(0, 0, VIEW_W, VIEW_H);
    ctx.fillStyle = theme.celestial === "moon" ? mixColor(theme.glow, theme.skyTop, 0.1) : theme.glow;
    ctx.beginPath(); ctx.arc(sun.x, sun.y, sun.r, 0, Math.PI * 2); ctx.fill();
    if (theme.celestial !== "moon") {
      // Synthwave bands cut through the lower half of the sun.
      ctx.fillStyle = mixColor(theme.skyBottom, theme.skyTop, 0.15, 0.9);
      for (let i = 0; i < 5; i++) {
        const by = sun.y + 4 + i * 6;
        if (by < sun.y + sun.r) ctx.fillRect(sun.x - sun.r - 2, by, sun.r * 2 + 4, 1 + i * 0.6);
      }
    }
    if (rising) {
      // Long light shafts fanning from the sun while it's low.
      ctx.save();
      ctx.globalAlpha *= 0.08 * (1 - progress * 0.6);
      ctx.fillStyle = theme.glow;
      for (let i = -4; i <= 4; i++) {
        const a = -Math.PI / 2 + i * 0.28 + Math.sin(t * 0.004 + i) * 0.02;
        ctx.beginPath();
        ctx.moveTo(sun.x, sun.y);
        ctx.lineTo(sun.x + Math.cos(a - 0.05) * 600, sun.y + Math.sin(a - 0.05) * 600);
        ctx.lineTo(sun.x + Math.cos(a + 0.05) * 600, sun.y + Math.sin(a + 0.05) * 600);
        ctx.closePath();
        ctx.fill();
      }
      ctx.restore();
    }
    }

    if (layer(2)) {
    // Thin cloud streaks, lit from below by the sun.
    for (const c of sky.clouds) {
      const x = ((c.x - camX * 0.04 - t * 0.05) % sky.width + sky.width) % sky.width - 200;
      if (x > VIEW_W || x + c.w < 0) continue;
      ctx.fillStyle = mixColor(theme.haze, theme.skyTop, 0.3, 0.55);
      ctx.fillRect(x, c.y, c.w, c.h);
      ctx.fillStyle = mixColor(theme.glow, theme.skyBottom, 0.35, 0.5);
      ctx.fillRect(x + 6, c.y + c.h - 1, c.w - 12, 1);
    }
    if (theme.weather === "motes") this.drawBirds(theme, sky, camX, t);
    }

    if (layer(3)) {
    // Far skyscraper tops (pale with distance), then a haze bank swallowing their lower floors.
    this.drawTowers(theme, sky.far, sky.width, camX * 0.1, HORIZON + 30, mixColor(theme.haze, theme.skyBottom, 0.5), 0.35, t, sun.x);
    const fog = ctx.createLinearGradient(0, HORIZON - 30, 0, VIEW_H);
    fog.addColorStop(0, mixColor(theme.haze, theme.skyBottom, 0.4, 0));
    fog.addColorStop(0.35, mixColor(theme.haze, theme.skyBottom, 0.4, 0.75));
    fog.addColorStop(1, mixColor(theme.haze, theme.skyBottom, 0.3, 0.95));
    ctx.fillStyle = fog;
    ctx.fillRect(0, HORIZON - 30, VIEW_W, VIEW_H);
    }

    if (layer(4)) {
    // Mid towers: rooftops around your height, with water tanks, antennas, billboards.
    this.drawTowers(theme, sky.mid, sky.width, camX * 0.28, VIEW_H + 40, mixColor(theme.haze, theme.skyTop, 0.35), 0.7, t, sun.x);

    // The boss *is* the background: drawn over the city, under the play space.
    if (boss) this.drawBoss(theme, boss, t);
    }

    if (layer(5)) {
    // Far below, the street glows up through the gaps between buildings.
    const street = ctx.createLinearGradient(0, VIEW_H - 50, 0, VIEW_H);
    street.addColorStop(0, mixColor(theme.accent2, theme.haze, 0.5, 0));
    street.addColorStop(1, mixColor(theme.accent2, theme.haze, 0.3, 0.45));
    ctx.fillStyle = street;
    ctx.fillRect(0, VIEW_H - 50, VIEW_W, 50);

    this.drawWeather(theme, t);
    }
    ctx.restore();
  }

  private drawTowers(theme: Theme, bs: Building[], width: number, off: number, base: number, col: string, lights: number, t: number, sunX: number): void {
    const ctx = this.ctx;
    off = ((off % width) + width) % width;
    const lit = mixColor(theme.glow, theme.skyBottom, 0.2, 0.55);
    for (let rep = -1; rep <= 1; rep++) {
      for (const b of bs) {
        const x = b.x - off + rep * width;
        if (x > VIEW_W + 10 || x + b.w < -10) continue;
        const y = base - b.h - 40;
        ctx.fillStyle = col;
        // Setback tiers give the tops a skyscraper profile.
        ctx.fillRect(x, y, b.w, VIEW_H - y);
        for (let k = 1; k <= b.tiers; k++) {
          const inset = (b.w * k) / 6;
          ctx.fillRect(x + inset, y - k * 7, b.w - inset * 2, 8);
        }
        const topY = y - b.tiers * 7;
        const px = x + b.w * b.propX;
        switch (b.prop) {
          case "tank":
            ctx.fillRect(px - 5, topY - 12, 10, 8);
            ctx.fillRect(px - 4, topY - 4, 1, 4); ctx.fillRect(px + 3, topY - 4, 1, 4);
            ctx.beginPath(); ctx.moveTo(px - 6, topY - 12); ctx.lineTo(px, topY - 16); ctx.lineTo(px + 6, topY - 12); ctx.fill();
            break;
          case "antenna":
            ctx.fillRect(px, topY - 22, 1.5, 22);
            if ((t + b.blink) % 90 < 45) { ctx.fillStyle = "#ffffff"; ctx.fillRect(px - 0.5, topY - 24, 2.5, 2.5); }
            break;
          case "spire":
            ctx.beginPath(); ctx.moveTo(px - 4, topY); ctx.lineTo(px, topY - 30); ctx.lineTo(px + 4, topY); ctx.fill();
            break;
          case "crown":
            for (let i = 0; i < 4; i++) ctx.fillRect(x + 2 + i * (b.w - 6) / 3, topY - 6, 2, 6);
            break;
          case "billboard": {
            const bw = Math.min(30, b.w - 4);
            ctx.fillRect(px - 1, topY - 6, 2, 6);
            ctx.fillRect(px - bw / 2, topY - 20, bw, 14);
            ctx.strokeStyle = (t + b.blink) % 200 < 190 ? mixColor(theme.accent2, "#ffffff", 0.2, 0.85) : "rgba(0,0,0,0)";
            ctx.lineWidth = 1;
            ctx.strokeRect(px - bw / 2 + 1.5, topY - 18.5, bw - 3, 11);
            ctx.fillStyle = mixColor(theme.accent, "#ffffff", 0.3, 0.6);
            ctx.fillRect(px - bw / 2 + 4, topY - 14, bw * 0.4, 2);
            break;
          }
        }
        // Sun-side edge catches the light.
        ctx.fillStyle = lit;
        if (x + b.w < sunX) ctx.fillRect(x + b.w - 1, y, 1, VIEW_H - y);
        else if (x > sunX) ctx.fillRect(x, y, 1, VIEW_H - y);
        for (const [wx, wy, alt] of b.windows) {
          ctx.fillStyle = alt ? mixColor(theme.accent2, theme.skyBottom, 0.3, lights * 0.8) : mixColor(theme.glow, theme.skyBottom, 0.3, lights * 0.5);
          ctx.fillRect(x + wx, y + wy, 2, 2);
        }
      }
    }
  }

  private drawWeather(theme: Theme, t: number): void {
    const ctx = this.ctx;
    if (theme.weather === "none") return;
    for (const d of this.drops) {
      let x = d.x, y = d.y;
      switch (theme.weather) {
        case "rain":
          y = (d.y + t * 6 * d.s) % VIEW_H;
          x = (d.x - t * 1.2 * d.s + VIEW_W * 4) % VIEW_W;
          ctx.strokeStyle = mixColor(theme.accent, "#ffffff", 0.5, 0.35);
          ctx.beginPath(); ctx.moveTo(x, y); ctx.lineTo(x - 2, y + 7 * d.s); ctx.stroke();
          break;
        case "embers":
          y = VIEW_H - ((d.y + t * 0.6 * d.s) % VIEW_H);
          x = (d.x + Math.sin(t * 0.02 + d.x) * 10 + VIEW_W) % VIEW_W;
          ctx.fillStyle = mixColor(theme.accent, "#ffffff", 0.2, 0.7);
          ctx.fillRect(x, y, 1.5, 1.5);
          break;
        case "spores":
          y = (d.y + t * 0.25 * d.s) % VIEW_H;
          x = (d.x + Math.sin(t * 0.015 + d.y) * 14 + VIEW_W) % VIEW_W;
          ctx.fillStyle = mixColor(theme.accent, "#ffffff", 0.3, 0.5);
          ctx.beginPath(); ctx.arc(x, y, 1.4 * d.s, 0, 7); ctx.fill();
          break;
        case "motes":
          y = (d.y - t * 0.15 * d.s + VIEW_H * 10) % VIEW_H;
          x = (d.x + t * 0.2 * d.s + Math.sin(t * 0.01 + d.y) * 8) % VIEW_W;
          ctx.fillStyle = mixColor(theme.glow, "#ffffff", 0.3, 0.35);
          ctx.fillRect(x, y, 1.2, 1.2);
          break;
        case "data":
          y = (d.y + t * 2.5 * d.s) % VIEW_H;
          ctx.fillStyle = mixColor(theme.accent2, "#ffffff", 0.4, 0.4);
          ctx.fillRect(Math.round(x / 8) * 8, y, 1, 5);
          break;
      }
    }
  }

  private drawBirds(theme: Theme, sky: Skyline, camX: number, t: number): void {
    const ctx = this.ctx;
    ctx.strokeStyle = mixColor(theme.skyTop, theme.haze, 0.3, 0.8);
    ctx.lineWidth = 1;
    for (const b of sky.birds) {
      const x = ((b.x + t * 0.25 * b.s - camX * 0.06) % (VIEW_W + 40) + VIEW_W + 40) % (VIEW_W + 40) - 20;
      const y = b.y + Math.sin(t * 0.02 + b.x) * 4;
      const f = Math.sin(t * 0.25 * b.s + b.x) * 2;
      ctx.beginPath();
      ctx.moveTo(x - 3 * b.s, y - f);
      ctx.lineTo(x, y);
      ctx.lineTo(x + 3 * b.s, y - f);
      ctx.stroke();
    }
  }

  private drawBoss(theme: Theme, boss: BossFight, t: number): void {
    const ctx = this.ctx;
    const rise = boss.introTicks > 0 ? (boss.introTicks / 90) ** 2 * 220 : 0;
    const shakeX = boss.defeated ? Math.sin(t * 1.3) * 4 : 0;
    const fall = boss.defeated ? (1 - boss.deathTicks / 120) ** 2 * 160 : 0;
    const body = mixColor(theme.haze, theme.skyTop, 0.45);
    const edge = mixColor(theme.accent2, theme.haze, 0.3, 0.9);
    const breathe = Math.sin(t * 0.03) * 3;
    ctx.save();
    // The final boss is a tower in the world: it scrolls with the camera, so you only see
    // all of him (and his weak points) once you climb to the top.
    const towering = boss.def.shape === "titan" && boss.towerTop < 0;
    ctx.translate(shakeX, rise + fall + breathe - (towering ? this.camY : 0));
    if (boss.def.mini) {
      ctx.translate(VIEW_W / 2, 0);
      ctx.scale(0.72, 0.72);
      ctx.translate(-VIEW_W / 2, 10);
    }
    ctx.fillStyle = body;
    ctx.strokeStyle = edge;
    ctx.lineWidth = 2;
    const cx = boss.coreX, cy = boss.coreY;
    ctx.beginPath();
    switch (boss.def.shape) {
      case "sentinel": {
        ctx.moveTo(70, 250); ctx.lineTo(90, 40); ctx.lineTo(160, 0); ctx.lineTo(320, 0); ctx.lineTo(390, 40); ctx.lineTo(410, 250); ctx.closePath();
        ctx.fill(); ctx.stroke();
        ctx.fillStyle = mixColor(theme.accent2, "#000000", 0.2, 0.25 + 0.15 * Math.sin(t * 0.08));
        ctx.fillRect(120, cy - 8, 240, 16);
        ctx.fillStyle = body;
        for (let i = 0; i < 6; i++) ctx.fillRect(110 + i * 45, 180, 30, 70);
        break;
      }
      case "spider": {
        ctx.ellipse(cx, cy + 20, 120, 70, 0, 0, Math.PI * 2);
        ctx.fill(); ctx.stroke();
        ctx.lineWidth = 9; ctx.strokeStyle = body;
        for (let i = 0; i < 4; i++) for (const s of [-1, 1]) {
          const k = Math.sin(t * 0.05 + i) * 6;
          ctx.beginPath();
          ctx.moveTo(cx + s * 60, cy + 40);
          ctx.lineTo(cx + s * (130 + i * 30), cy - 20 + i * 15 + k);
          ctx.lineTo(cx + s * (150 + i * 28), 250);
          ctx.stroke();
        }
        break;
      }
      case "hive": {
        ctx.arc(cx, cy + 50, 120, 0, Math.PI * 2);
        ctx.fill(); ctx.stroke();
        ctx.strokeStyle = mixColor(theme.accent, theme.haze, 0.6, 0.35);
        ctx.lineWidth = 1;
        for (let a = 0; a < 12; a++) {
          ctx.beginPath();
          ctx.arc(cx, cy + 50, 30 + a * 8, a, a + 1.6 + Math.sin(t * 0.02 + a));
          ctx.stroke();
        }
        ctx.lineWidth = 7; ctx.strokeStyle = body;
        for (let i = 0; i < 7; i++) {
          ctx.beginPath();
          const x0 = cx - 90 + i * 30;
          ctx.moveTo(x0, cy + 140);
          ctx.quadraticCurveTo(x0 + Math.sin(t * 0.04 + i) * 25, cy + 190, x0 + Math.sin(t * 0.03 + i * 2) * 15, 260);
          ctx.stroke();
        }
        break;
      }
      case "eye": {
        ctx.arc(cx, cy + 40, 135, 0, Math.PI * 2);
        ctx.fill(); ctx.stroke();
        ctx.strokeStyle = mixColor(theme.accent2, theme.haze, 0.3, 0.5);
        for (let r = 40; r < 130; r += 18) {
          ctx.beginPath();
          ctx.arc(cx, cy + 40, r, t * 0.01 * (r % 36 ? 1 : -1), t * 0.01 * (r % 36 ? 1 : -1) + 4.5);
          ctx.stroke();
        }
        break;
      }
      case "titan": {
        if (towering) {
          // His body stretches from the street up past the top of the climb.
          const top = boss.towerTop - 40;
          ctx.moveTo(150, 270); ctx.lineTo(175, top + 60); ctx.lineTo(305, top + 60); ctx.lineTo(330, 270); ctx.closePath();
          ctx.fill(); ctx.stroke();
          ctx.beginPath();
          ctx.rect(200, top, 80, 64);
          ctx.fill(); ctx.stroke();
          ctx.fillStyle = mixColor(theme.accent2, "#000000", 0.2, 0.3);
          for (let y = top + 90; y < 250; y += 46) ctx.fillRect(190, y, 100, 6);
          ctx.fillStyle = body;
          ctx.beginPath();
        }
        ctx.moveTo(130, 260); ctx.lineTo(150, 90); ctx.lineTo(90, 60); ctx.lineTo(390, 60); ctx.lineTo(330, 90); ctx.lineTo(350, 260); ctx.closePath();
        ctx.fill(); ctx.stroke();
        ctx.beginPath();
        ctx.rect(205, 0, 70, 58);
        ctx.fill(); ctx.stroke();
        ctx.lineWidth = 26; ctx.strokeStyle = body;
        for (const s of [-1, 1]) {
          ctx.beginPath();
          ctx.moveTo(240 + s * 150, 70);
          ctx.lineTo(240 + s * 200, 150 + Math.sin(t * 0.04 + s) * 12);
          ctx.lineTo(240 + s * 180, 250);
          ctx.stroke();
        }
        break;
      }
    }
    ctx.restore();

    // Core (where bullets come from) and weak points are drawn in true screen space so they
    // line up with the hit tests.
    const pulse = 0.5 + 0.5 * Math.sin(t * 0.15);
    if (!boss.defeated && rise === 0) {
      ctx.fillStyle = mixColor(theme.accent2, "#ffffff", 0.5, 0.35 + pulse * 0.3);
      ctx.beginPath(); ctx.arc(cx, cy, 12 + pulse * 3, 0, 7); ctx.fill();
      ctx.fillStyle = "#ffffff";
      ctx.beginPath(); ctx.arc(cx, cy, 5, 0, 7); ctx.fill();
    }
    if (rise > 0) return;
    ctx.save();
    ctx.translate(0, -Math.round(this.camY));
    for (const w of boss.weakPoints) {
      if (w.hp <= 0) {
        ctx.strokeStyle = "rgba(60,0,0,0.7)";
        ctx.lineWidth = 2;
        ctx.beginPath(); ctx.moveTo(w.x - 6, w.y - 6); ctx.lineTo(w.x + 6, w.y + 6); ctx.moveTo(w.x + 6, w.y - 6); ctx.lineTo(w.x - 6, w.y + 6); ctx.stroke();
        continue;
      }
      if (w.open) {
        const flash = w.flash < 6;
        ctx.fillStyle = `rgba(255,30,40,${0.25 + pulse * 0.25})`;
        ctx.beginPath(); ctx.arc(w.x, w.y, w.r + 7 + pulse * 3, 0, 7); ctx.fill();
        ctx.fillStyle = flash ? "#ffffff" : "#ff1a2a";
        ctx.beginPath(); ctx.arc(w.x, w.y, w.r, 0, 7); ctx.fill();
        ctx.fillStyle = "#ffd0d0";
        ctx.beginPath(); ctx.arc(w.x - 2, w.y - 2, 3, 0, 7); ctx.fill();
      } else {
        ctx.strokeStyle = "rgba(120,10,20,0.8)";
        ctx.lineWidth = 2;
        ctx.beginPath(); ctx.arc(w.x, w.y, w.r - 2, 0, 7); ctx.stroke();
      }
    }
    ctx.restore();
  }

  /** Vertical camera offset of the run being drawn. */
  private camY = 0;

  private drawTerrain(run: Run, camX: number): void {
    const ctx = this.ctx;
    const theme = run.theme;
    const c0 = Math.floor(camX / TILE) - 1, c1 = c0 + Math.ceil(VIEW_W / TILE) + 2;
    const tr = run.track;
    const sunX = this.celestial(theme, camX, run.zoneProgress).x;
    for (let c = c0; c <= c1; c++) {
      const x = c * TILE - camX;
      for (let r = Math.min(0, Math.floor(run.camY / TILE) - 1); r < ROWS; r++) {
        const t = tr.tileAt(c, r);
        const y = r * TILE;
        if (t === Tile.SlopeUp || t === Tile.SlopeDown) {
          // Diagonal roof: a solid black wedge with a thin lit edge along the slope.
          ctx.fillStyle = "#000";
          ctx.beginPath();
          if (t === Tile.SlopeUp) { ctx.moveTo(x, y + TILE + 0.5); ctx.lineTo(x + TILE + 0.5, y); ctx.lineTo(x + TILE + 0.5, y + TILE + 0.5); }
          else { ctx.moveTo(x, y); ctx.lineTo(x + TILE + 0.5, y + TILE + 0.5); ctx.lineTo(x, y + TILE + 0.5); }
          ctx.closePath();
          ctx.fill();
          continue;
        }
        if (t === Tile.Solid) {
          ctx.fillStyle = "#000";
          ctx.fillRect(x, y, TILE + 0.5, TILE + 0.5);
          const above = tr.tileAt(c, r - 1);
          const roof = above !== Tile.Solid && above !== Tile.Spike && above !== Tile.SlopeUp && above !== Tile.SlopeDown;
          // Texture in near-black greys (the silhouette still reads as solid black).
          if (roof) {
            // Roof slab: a cap seam just under the surface, with joints every other tile.
            ctx.fillStyle = "#262626";
            ctx.fillRect(x, y + 4, TILE + 0.5, 1);
            if (c % 2 === 0) ctx.fillRect(x, y + 5, 1, 4);
            const prop = cellHash(c, r + 77);
            if (prop < 0.22) {
              // A vent grille on the slab face.
              ctx.fillStyle = "#1e1e1e";
              for (let k = 0; k < 3; k++) ctx.fillRect(x + 4, y + 8 + k * 2, 8, 1);
            }
          } else {
            // Wall face: floor bands every three rows, pilasters every five columns.
            ctx.fillStyle = "#171717";
            if (r % 3 === 0) ctx.fillRect(x, y, TILE + 0.5, 1);
            if (c % 5 === 0) ctx.fillRect(x + 7, y, 2, TILE + 0.5);
          }
          // Building faces: a few dim windows well below the roofline (never near where you stand).
          if (!roof && tr.tileAt(c, r - 2) === Tile.Solid) {
            for (let k = 0; k < 4; k++) {
              const hsh = cellHash(c * 4 + k, r);
              if (hsh < 0.18) {
                ctx.fillStyle = hsh < 0.06 ? mixColor(theme.accent2, "#000000", 0.35, 0.55) : mixColor(theme.glow, "#000000", 0.45, 0.35);
                ctx.fillRect(x + 2 + (k % 2) * 8, y + 3 + (k >> 1) * 7, 3, 3);
              }
            }
          }
        } else if (t === Tile.OneWay) {
          // A steel girder: solid black deck with a truss underneath.
          ctx.fillStyle = "#000";
          ctx.fillRect(x, y, TILE + 0.5, 4);
          ctx.fillRect(x, y + 8, TILE + 0.5, 1.5);
          ctx.strokeStyle = "#000";
          ctx.lineWidth = 1.2;
          ctx.beginPath();
          ctx.moveTo(x, y + 4); ctx.lineTo(x + 8, y + 9); ctx.lineTo(x + 16, y + 4);
          ctx.stroke();
          ctx.fillStyle = "#262626";
          ctx.fillRect(x + 2, y + 1.5, TILE - 4, 1);
        } else if (t === Tile.Spike) {
          ctx.fillStyle = "#000";
          ctx.beginPath();
          for (let k = 0; k < 3; k++) {
            ctx.moveTo(x + k * 5.33, y + TILE);
            ctx.lineTo(x + k * 5.33 + 2.66, y + 6);
            ctx.lineTo(x + (k + 1) * 5.33, y + TILE);
          }
          ctx.fill();
          ctx.fillStyle = theme.accent2;
          for (let k = 0; k < 3; k++) ctx.fillRect(x + k * 5.33 + 2.1, y + 6, 1.2, 2);
        }
      }
    }
  }

  /** Which player model to draw (beta: pick one in the dev panel). */
  charStyle = 6;
  static readonly CHAR_STYLES = ["A · Hooded runner", "B · Courier", "C · Capsule", "D · Athlete", "E · Scarf runner", "F · Trench coat", "G · Visor", "H · Shinobi"];

  private limb(ctx: CanvasRenderingContext2D, x0: number, y0: number, a1: number, l1: number, a2: number, l2: number): void {
    const x1 = x0 + Math.sin(a1) * l1, y1 = y0 + Math.cos(a1) * l1;
    ctx.beginPath(); ctx.moveTo(x0, y0); ctx.lineTo(x1, y1);
    ctx.lineTo(x1 + Math.sin(a2) * l2, y1 + Math.cos(a2) * l2); ctx.stroke();
  }

  /** Two legs with knees: a run cycle on the ground, a tuck in the air. */
  private legs(ctx: CanvasRenderingContext2D, hipY: number, p: number, air: boolean, l: number, w: number): void {
    ctx.lineWidth = w; ctx.lineCap = "round"; ctx.lineJoin = "round";
    for (let i = 0; i < 2; i++) {
      if (air) {
        const front = i === 0;
        this.limb(ctx, 0, hipY, front ? 1.0 : -0.5, l, front ? -0.3 : -0.2, l);
      } else {
        const sw = Math.sin(p + i * Math.PI);
        const thigh = sw * 0.75;
        const shin = thigh - 0.35 - Math.max(0, -Math.cos(p + i * Math.PI)) * 0.9;
        this.limb(ctx, 0, hipY, thigh, l, shin, l);
      }
    }
  }

  /** Two arms pumping opposite the legs, elbows bent. */
  private arms(ctx: CanvasRenderingContext2D, sx: number, sy: number, p: number, air: boolean, l: number, w: number): void {
    ctx.lineWidth = w; ctx.lineCap = "round"; ctx.lineJoin = "round";
    for (let i = 0; i < 2; i++) {
      const a = air ? (i === 0 ? 1.5 : -1.1) : -Math.sin(p + i * Math.PI) * 0.9;
      this.limb(ctx, sx, sy, a, l, a + (air ? (i === 0 ? 0.5 : 0.9) : 1.3), l * 0.9);
    }
  }

  private drawSilhouette(x: number, y: number, facing: 1 | -1, anim: number, air: boolean, vy: number, fill: string, _cls: string, style = this.charStyle): void {
    const ctx = this.ctx;
    ctx.save();
    // Drawn ~30% larger than the hitbox (feet anchored): reads clearly, hits stay forgiving.
    ctx.translate(Math.round(x + 5), Math.round(y + 14));
    ctx.scale(facing * 1.3, 1.3);
    ctx.translate(0, -14);
    ctx.fillStyle = fill;
    ctx.strokeStyle = fill;
    const p = anim * 6;
    const bob = air ? 0 : Math.abs(Math.sin(p)) * -0.5;
    ctx.translate(0, bob);
    void vy;
    if (style >= 4) {
      this.drawHero(ctx, style, p, air, vy);
      ctx.restore();
      return;
    }
    switch (style) {
      case 1: { // Courier: round helmet, backpack, pumping arms.
        ctx.beginPath(); ctx.arc(0.6, 2.6, 2.9, 0, 7); ctx.fill();
        ctx.beginPath(); ctx.moveTo(-2, 5); ctx.lineTo(2.6, 5); ctx.lineTo(1.6, 9.4); ctx.lineTo(-1.6, 9.4); ctx.closePath(); ctx.fill();
        ctx.fillRect(-4.4, 5, 2.8, 3.8); // backpack
        this.arms(ctx, 0.8, 5.8, p, air, 2.3, 1.3);
        this.legs(ctx, 9.2, p, air, 2.5, 1.6);
        break;
      }
      case 2: { // Capsule: one clean rounded body, short legs.
        const r = 3.4;
        ctx.beginPath();
        ctx.moveTo(-r, 4); ctx.arc(0, 3.4, r, Math.PI, 0); ctx.lineTo(r, 8.6); ctx.arc(0, 8.6, r, 0, Math.PI); ctx.closePath(); ctx.fill();
        ctx.lineWidth = 1.6; ctx.lineCap = "round";
        for (let i = 0; i < 2; i++) {
          const sw = air ? (i === 0 ? 1 : -0.6) : Math.sin(p + i * Math.PI);
          const lift = air ? 0.8 : Math.max(0, Math.cos(p + i * Math.PI)) * 1.2;
          ctx.beginPath(); ctx.moveTo(-0.8 + i * 1.6, 11); ctx.lineTo(-0.8 + i * 1.6 + sw * 2.2, 14 - lift); ctx.stroke();
        }
        break;
      }
      case 3: { // Athlete: small head, long limbs, short ponytail.
        ctx.beginPath(); ctx.arc(1, 2.2, 2.3, 0, 7); ctx.fill();
        ctx.lineWidth = 1.2; ctx.lineCap = "round";
        ctx.beginPath(); ctx.moveTo(-1, 1.6); ctx.lineTo(-3.4, 2.6 + (air ? -1 : Math.sin(p * 0.5) * 0.6)); ctx.stroke();
        ctx.beginPath(); ctx.moveTo(-1.4, 4.6); ctx.lineTo(2.4, 4.6); ctx.lineTo(1.2, 8.6); ctx.lineTo(-1.2, 8.6); ctx.closePath(); ctx.fill();
        this.arms(ctx, 0.6, 5.2, p, air, 2.4, 1.1);
        this.legs(ctx, 8.4, p, air, 2.9, 1.4);
        break;
      }
      default: { // Hooded runner: pointed hood, short coat, knees and elbows.
        ctx.beginPath(); ctx.arc(0.6, 2.8, 2.9, 0, 7); ctx.fill();
        ctx.beginPath(); ctx.moveTo(-1.4, 0.4); ctx.lineTo(-4, 2.6); ctx.lineTo(-1.2, 4.6); ctx.closePath(); ctx.fill();
        ctx.beginPath(); ctx.moveTo(-2.4, 5); ctx.lineTo(2.6, 5); ctx.lineTo(2, 10); ctx.lineTo(-3, 10.2); ctx.closePath(); ctx.fill();
        this.arms(ctx, 0.6, 5.8, p, air, 2.3, 1.3);
        this.legs(ctx, 9.6, p, air, 2.3, 1.7);
        break;
      }
    }
    ctx.restore();
  }

  /**
   * The new hero designs (E-H): taller and leaner, a forward sprint lean, angular shapes and
   * something that trails behind and reacts to the motion. Feet at y=14, head top near y=-2.
   */
  private drawHero(ctx: CanvasRenderingContext2D, style: number, p: number, air: boolean, vy: number): void {
    const lean = air ? (vy < 0 ? 0.08 : 0.02) : 0.24;
    // Shear the body forward from the feet: a sprint lean rather than standing upright.
    ctx.translate(0, 14); ctx.transform(1, 0, -lean, 1, 0, 0); ctx.translate(0, -14);
    const flap = Math.sin(p * 1.7), flap2 = Math.sin(p * 1.7 + 1.3);
    const trailY = air ? (vy < 0 ? 2.5 : -2.5) : 0; // trailing cloth lifts as you fall, drops as you rise
    const thinLegs = (hip: number, l: number, w: number) => this.legs(ctx, hip, p, air, l, w);
    const thinArms = (sx: number, sy: number, l: number, w: number) => this.arms(ctx, sx, sy, p, air, l, w);
    ctx.lineCap = "round"; ctx.lineJoin = "round";
    switch (style) {
      case 4: { // E · Scarf runner: sharp hood, long two-tailed scarf streaming behind.
        // Scarf (behind everything).
        ctx.lineWidth = 1.3;
        for (const [ph, len] of [[flap, 9], [flap2, 7]] as const) {
          ctx.beginPath(); ctx.moveTo(-1, 3.6);
          ctx.quadraticCurveTo(-len * 0.5, 3.4 + ph * 1.2 + trailY * 0.5, -len, 2.6 + ph * 2.2 + trailY);
          ctx.stroke();
        }
        // Hood: angular, pointed back.
        ctx.beginPath(); ctx.moveTo(2.8, 1.2); ctx.lineTo(1.6, -1.6); ctx.lineTo(-1.2, -1.8); ctx.lineTo(-3.4, 0.6); ctx.lineTo(-1.6, 3.4); ctx.lineTo(2.4, 3.6); ctx.closePath(); ctx.fill();
        // Torso: broad shoulders tapering to the waist.
        ctx.beginPath(); ctx.moveTo(-2.4, 3.4); ctx.lineTo(2.8, 3.6); ctx.lineTo(1.6, 8.8); ctx.lineTo(-1.4, 8.8); ctx.closePath(); ctx.fill();
        thinArms(0.6, 4.4, 2.6, 1.1);
        thinLegs(8.6, 2.8, 1.35);
        break;
      }
      case 5: { // F · Trench coat: long coat tails flaring behind, swept hair.
        ctx.beginPath(); ctx.moveTo(1.6, 3.6); ctx.lineTo(-2.4, 3.6);
        ctx.lineTo(-3.4 - Math.abs(flap) * 1.5, 10.4 + trailY * 0.4);
        ctx.lineTo(-6.2 + flap * 1.2, 11.6 + trailY);
        ctx.lineTo(-1.8, 9); ctx.lineTo(1.4, 9); ctx.closePath(); ctx.fill();
        // Head with swept-back spikes.
        ctx.beginPath(); ctx.moveTo(2.8, 1.8); ctx.lineTo(2.2, -0.8); ctx.lineTo(-0.6, -1.4); ctx.lineTo(-3.6, -1.2 + flap * 0.4); ctx.lineTo(-1.8, 0.2); ctx.lineTo(-3, 1.4 + flap2 * 0.4); ctx.lineTo(-1, 2.6); ctx.lineTo(1.8, 3.4); ctx.closePath(); ctx.fill();
        // Raised collar and shoulders.
        ctx.beginPath(); ctx.moveTo(-2.6, 3); ctx.lineTo(2.6, 3.4); ctx.lineTo(2, 5.4); ctx.lineTo(-2.4, 5.2); ctx.closePath(); ctx.fill();
        thinArms(0.4, 4.4, 2.6, 1.2);
        thinLegs(8.8, 2.7, 1.35);
        break;
      }
      case 6: { // G · Visor: sleek helmet with a thin lit visor slit, armoured shoulders.
        ctx.beginPath(); ctx.moveTo(3, 2.6); ctx.lineTo(2.6, -0.6); ctx.quadraticCurveTo(0.4, -2.2, -2.4, -0.8); ctx.lineTo(-3.2, 1.6); ctx.lineTo(-1.4, 3.6); ctx.lineTo(2.4, 3.6); ctx.closePath(); ctx.fill();
        ctx.beginPath(); ctx.moveTo(-3, 3.6); ctx.lineTo(3, 3.8); ctx.lineTo(2.2, 5.6); ctx.lineTo(1.4, 9); ctx.lineTo(-1.4, 9); ctx.lineTo(-2.4, 5.6); ctx.closePath(); ctx.fill();
        thinArms(0.6, 4.6, 2.6, 1.15);
        thinLegs(8.8, 2.8, 1.4);
        // Visor slit: the only light on him.
        ctx.strokeStyle = "rgba(255,255,255,0.9)"; ctx.lineWidth = 0.55;
        ctx.beginPath(); ctx.moveTo(0.4, 0.9); ctx.lineTo(2.9, 0.7); ctx.stroke();
        break;
      }
      default: { // H · Shinobi: hood and mask, katana across the back, long headband ribbons.
        ctx.lineWidth = 0.9;
        for (const [ph, len] of [[flap, 8], [flap2, 6.5]] as const) {
          ctx.beginPath(); ctx.moveTo(-2.2, 0.6);
          ctx.quadraticCurveTo(-len * 0.55, 0.2 + ph + trailY * 0.4, -len, ph * 2 + trailY);
          ctx.stroke();
        }
        // Katana: hilt over the shoulder, blade down the back.
        ctx.lineWidth = 0.9;
        ctx.beginPath(); ctx.moveTo(-3.2, 9.6); ctx.lineTo(1.8, 1.4); ctx.stroke();
        ctx.lineWidth = 1.4;
        ctx.beginPath(); ctx.moveTo(1.4, 2.1); ctx.lineTo(2.6, 0.2); ctx.stroke();
        ctx.beginPath(); ctx.moveTo(2.8, 2.4); ctx.lineTo(2.2, -1); ctx.lineTo(-0.6, -1.6); ctx.lineTo(-2.8, 0); ctx.lineTo(-2.4, 2.8); ctx.lineTo(0, 3.8); ctx.closePath(); ctx.fill();
        ctx.beginPath(); ctx.moveTo(-2.2, 3.4); ctx.lineTo(2.4, 3.6); ctx.lineTo(1.4, 8.8); ctx.lineTo(-1.6, 8.8); ctx.closePath(); ctx.fill();
        thinArms(0.4, 4.4, 2.5, 1.15);
        thinLegs(8.6, 2.8, 1.35);
        // Eye slit.
        ctx.strokeStyle = "rgba(255,255,255,0.85)"; ctx.lineWidth = 0.5;
        ctx.beginPath(); ctx.moveTo(0.6, 0.6); ctx.lineTo(2.5, 0.5); ctx.stroke();
        break;
      }
    }
  }

  /** The ninja's feet: a small visual-only platformer that jumps the real rooftops at his pace. */
  private ninja = { x: 0, y: 0, vy: 0, air: false, tick: -1 };

  private stepNinja(run: Run, front: number): number {
    const n = this.ninja, tr = run.track, G = 1400;
    const fx = front - 6; // where his feet are
    // Highest surface he can stand on in this column: roofs, thin platforms and slopes.
    const top = (x: number): number | null => {
      const col = Math.floor(x / TILE), fx = x - col * TILE;
      for (let r = 2; r < ROWS; r++) {
        const t = tr.tileAt(col, r);
        if (t === Tile.Solid || t === Tile.OneWay) return r * TILE;
        if (t === Tile.SlopeUp) return r * TILE + (TILE - fx);
        if (t === Tile.SlopeDown) return r * TILE + fx;
      }
      return null;
    };
    const reset = () => { n.x = fx; n.y = top(fx) ?? top(fx + TILE * 2) ?? VIEW_H - 32; n.vy = 0; n.air = false; };
    if (n.tick < 0 || Math.abs(fx - n.x) > 64 || run.tick < n.tick) reset();
    let steps = Math.min(8, run.tick - n.tick);
    n.tick = run.tick;
    const pace = Math.max(30, run.scrollSpeed);
    while (steps-- > 0) {
      const dx = (fx - n.x) / Math.max(1, steps + 1);
      n.x += dx;
      if (!n.air) {
        const here = top(n.x), ahead = top(n.x + TILE * 0.7);
        const slopeAt = (x: number) => { const c = Math.floor(x / TILE); for (let r = 2; r < ROWS; r++) { const t = tr.tileAt(c, r); if (t !== Tile.Empty) return t === Tile.SlopeUp || t === Tile.SlopeDown; } return false; };
        const onSlope = slopeAt(n.x) || slopeAt(n.x + TILE * 0.7);
        if (onSlope && here !== null && Math.abs(here - n.y) <= TILE) {
          n.y = here; // walk the slope
        } else if (ahead === null || ahead < n.y - 2) {
          // Gap or a ledge up ahead: jump to where the next roof starts.
          let lx = n.x + TILE * 0.7, ly: number | null = ahead;
          if (ahead === null) {
            for (let k = 0; k < 14 && ly === null; k++) { lx += TILE; ly = top(lx); }
          }
          if (ly === null) ly = n.y;
          const landX = Math.floor(lx / TILE) * TILE + 6;
          const T = Math.max(0.3, (landX - n.x) / pace);
          n.vy = Math.min(-160, (ly - n.y - 0.5 * G * T * T) / T);
          n.air = true;
        } else if (here === null || here > n.y + 2) {
          n.air = true; n.vy = 0; // step off a ledge
        } else n.y = here;
      }
      if (n.air) {
        n.vy += G * DT;
        n.y += n.vy * DT;
        const g = top(n.x);
        if (n.vy > 0 && g !== null && n.y >= g && n.y - n.vy * DT <= g + 4) { n.y = g; n.air = false; n.vy = 0; }
        if (n.y > VIEW_H + 30) reset();
      }
    }
    return n.y;
  }

  /** The chasing ninja: pure black (he's a hazard), headband tails, sword on his back. */
  private drawNinja(run: Run, camX: number, t: number): void {
    if (run.boss || run.mode === "choice") return;
    const ctx = this.ctx;
    const tr = run.track;
    const front = run.chaserX;
    const sx = front - camX - 12;
    const gy = this.stepNinja(run, front);
    if (sx < -20) {
      // Off screen: a circle on the left edge at his height (it rises and falls as he jumps),
      // pointing at him, with how far behind he is.
      const gap = Math.max(0, Math.round(((run.pendingSpawn ? run.pendingSpawn.x : run.player.body.x) - front) / TILE));
      const yy = Math.max(14, Math.min(VIEW_H - 14, gy - 12));
      ctx.fillStyle = "#000";
      ctx.beginPath(); ctx.arc(12, yy, 6, 0, 7); ctx.fill();
      ctx.beginPath(); ctx.moveTo(1, yy); ctx.lineTo(7, yy - 4); ctx.lineTo(7, yy + 4); ctx.closePath(); ctx.fill();
      ctx.font = "8px monospace"; ctx.textAlign = "left"; ctx.textBaseline = "middle";
      ctx.fillText(`${gap}m`, 21, yy);
      ctx.textBaseline = "alphabetic";
      return;
    }
    const pace = run.scrollSpeed > 1 ? t * 0.035 * (run.scrollSpeed / 80) : 0;
    ctx.save();
    ctx.translate(Math.round(sx + 6), Math.round(gy));
    ctx.scale(1.45, 1.45);
    ctx.translate(0, -14);
    ctx.fillStyle = "#000"; ctx.strokeStyle = "#000";
    const p = pace * 6;
    // Headband tails streaming back.
    ctx.lineWidth = 0.9;
    ctx.beginPath(); ctx.moveTo(-1, 2); ctx.lineTo(-6, 1 + Math.sin(t * 0.3)); ctx.stroke();
    ctx.beginPath(); ctx.moveTo(-1, 2.4); ctx.lineTo(-5.5, 3.4 + Math.sin(t * 0.3 + 1)); ctx.stroke();
    // Sword on the back.
    ctx.lineWidth = 1;
    ctx.beginPath(); ctx.moveTo(-3.5, 9); ctx.lineTo(2.5, 2.5); ctx.stroke();
    // Body: leaning hard forward.
    ctx.beginPath(); ctx.arc(1.6, 2.6, 2.6, 0, 7); ctx.fill();
    ctx.beginPath(); ctx.moveTo(-1.4, 5); ctx.lineTo(3.2, 4.6); ctx.lineTo(1.8, 9.4); ctx.lineTo(-1.6, 9.4); ctx.closePath(); ctx.fill();
    this.arms(ctx, 1.2, 5.6, p, false, 2.4, 1.2);
    this.legs(ctx, 9.2, p, this.ninja.air, 2.6, 1.6);
    ctx.restore();
  }

  private drawPlayer(run: Run, camX: number, t: number): void {
    const ctx = this.ctx;
    const pl = run.player, b = pl.body;
    for (const a of run.afterimages) {
      this.drawSilhouette(a.x - camX, a.y, a.facing, 0, true, 0, mixColor(run.theme.accent, "#ffffff", 0.2, a.life / 36), run.cls);
    }
    if (pl.invuln > 0 && Math.floor(t / 3) % 2 === 0) return;
    const x = b.x - camX;
    this.drawSilhouette(x, b.y, b.facing, pl.runAnim, !b.onGround, b.vy, "#000", run.cls);
    if (run.shield) {
      ctx.strokeStyle = `rgba(255,255,255,${0.35 + 0.15 * Math.sin(t * 0.1)})`;
      ctx.lineWidth = 1;
      ctx.beginPath(); ctx.arc(x + 5, b.y + 6, 13, 0, Math.PI * 2); ctx.stroke();
    }

    if (pl.slashTicks > 0) {
      const s = run.slashBox();
      const k = pl.slashTicks / run.tuning.slashTicks;
      const cx = s.x - camX + s.w / 2, cy = s.y + s.h / 2;
      ctx.strokeStyle = `rgba(255,255,255,${0.4 + k * 0.6})`;
      ctx.lineWidth = 2.5;
      ctx.beginPath();
      const base = pl.slashDy < 0 ? -Math.PI / 2 : pl.slashDy > 0 ? Math.PI / 2 : pl.slashDx > 0 ? 0 : Math.PI;
      const ox = pl.slashDy !== 0 ? b.x - camX + 5 : b.x - camX + 5;
      const oy = pl.slashDy !== 0 ? b.y + 7 : b.y + 7;
      const sweep = (1 - k) * 1.6;
      ctx.arc(ox, oy, run.tuning.slashReach - 4, base - 1.1 + sweep * 0.3, base + 1.1 - sweep * 0.3);
      ctx.stroke();
      ctx.strokeStyle = mixColor(run.theme.accent, "#ffffff", 0.3, k * 0.8);
      ctx.lineWidth = 5;
      ctx.beginPath();
      ctx.arc(ox, oy, run.tuning.slashReach - 8, base - 0.9, base + 0.9);
      ctx.stroke();
      void cx; void cy;
    }
    if (run.cls === "ranger") {
      // Bow held in the aim direction.
      let dx = pl.aimDx, dy = pl.aimDy;
      if (!dx && !dy) dx = b.facing;
      const a = Math.atan2(dy, dx);
      ctx.strokeStyle = "#000";
      ctx.lineWidth = 1.5;
      ctx.beginPath();
      ctx.arc(x + 5 + Math.cos(a) * 4, b.y + 7 + Math.sin(a) * 4, 5, a - 1.3, a + 1.3);
      ctx.stroke();
    }
  }

  private drawEnemies(run: Run, camX: number, t: number): void {
    const ctx = this.ctx;
    for (const e of run.enemies) {
      const x = e.x - camX, y = e.y;
      ctx.fillStyle = "#000";
      if (e.kind === "walker") {
        ctx.fillRect(x + 1, y + 2, e.w - 2, 8);
        ctx.fillRect(x + 3, y, e.w - 6, 3);
        const l = Math.sin(e.t * 0.3) * 2;
        ctx.fillRect(x + 2 + l, y + 10, 2, 4);
        ctx.fillRect(x + e.w - 4 - l, y + 10, 2, 4);
        ctx.fillStyle = run.theme.accent2;
        ctx.fillRect(e.vx < 0 ? x + 2 : x + e.w - 5, y + 4, 3, 2);
      } else {
        ctx.beginPath(); ctx.ellipse(x + 6, y + 6, 6, 4, 0, 0, 7); ctx.fill();
        ctx.fillRect(x - 3 + Math.sin(t * 0.8) * 2, y, 18, 1.5);
        ctx.fillStyle = e.fireCd < 30 && Math.floor(t / 3) % 2 ? "#ffffff" : run.theme.accent2;
        ctx.beginPath(); ctx.arc(x + 6, y + 6, 1.8, 0, 7); ctx.fill();
      }
    }
  }

  private drawBullets(run: Run, camX: number, t: number): void {
    const ctx = this.ctx;
    const arena = !!run.boss;
    for (const bl of run.bullets) {
      const x = arena ? bl.x : bl.x - camX;
      if (bl.warn > 0) {
        if (Math.floor(t / 4) % 2) continue;
        ctx.strokeStyle = "rgba(255,255,255,0.7)";
        ctx.lineWidth = 1;
        ctx.beginPath(); ctx.arc(Math.max(4, Math.min(VIEW_W - 4, x)), Math.max(4, bl.y), bl.r + 2, 0, 7); ctx.stroke();
        continue;
      }
      ctx.fillStyle = "#ffffff";
      ctx.beginPath(); ctx.arc(x, bl.y, bl.r, 0, 7); ctx.fill();
    }
    ctx.lineWidth = 1.5;
    for (const a of run.arrows) {
      const x = a.x - camX;
      const n = Math.hypot(a.vx, a.vy);
      ctx.strokeStyle = run.theme.accent;
      ctx.beginPath(); ctx.moveTo(x, a.y); ctx.lineTo(x - (a.vx / n) * 9, a.y - (a.vy / n) * 9); ctx.stroke();
      ctx.fillStyle = "#fff";
      ctx.fillRect(x - 1, a.y - 1, 2, 2);
    }
  }

  private drawParticles(run: Run, camX: number): void {
    const ctx = this.ctx;
    for (const p of run.particles) {
      const a = 1 - p.life / p.max;
      ctx.fillStyle =
        p.color === "accent" ? mixColor(run.theme.accent, "#ffffff", 0.2, a) :
        p.color === "accent2" ? mixColor(run.theme.accent2, "#ffffff", 0.2, a) :
        p.color === "red" ? `rgba(255,40,50,${a})` :
        p.color === "white" ? `rgba(255,255,255,${a})` : `rgba(0,0,0,${a})`;
      ctx.fillRect(p.x - camX, p.y, p.size, p.size);
    }
  }

  private drawDoors(run: Run, camX: number, t: number): void {
    const ctx = this.ctx;
    for (const d of run.doors) {
      const th = THEMES[d.themeIndex];
      const x = d.x - camX, floor = (ROWS - 2) * TILE;
      ctx.fillStyle = mixColor(th.skyBottom, th.skyTop, 0.3, 0.9);
      ctx.fillRect(x, floor - 44, 24, 44);
      ctx.fillStyle = "#000";
      ctx.fillRect(x - 3, floor - 48, 30, 4);
      ctx.fillRect(x - 3, floor - 48, 3, 48);
      ctx.fillRect(x + 24, floor - 48, 3, 48);
      ctx.fillStyle = th.accent;
      ctx.fillRect(x, floor - 44, 24, 1);
      ctx.font = "bold 8px monospace";
      ctx.textAlign = "center";
      ctx.fillStyle = "#000";
      ctx.fillText(th.name, x + 12 + 1, floor - 60 + 1);
      ctx.fillStyle = th.accent;
      ctx.fillText(th.name, x + 12, floor - 60);
      ctx.fillStyle = d.risky ? "#ffffff" : "#bdbdbd";
      ctx.fillText(d.risky ? "RISKY  ×1.5" : "SAFE  +1 HP", x + 12, floor - 51);
      const b = run.player.body;
      if (Math.abs(b.x + 5 - (d.x + 12)) < 14) {
        ctx.fillStyle = `rgba(255,255,255,${0.5 + 0.5 * Math.sin(t * 0.2)})`;
        ctx.fillText("▲ UP", x + 12, floor - 72);
      }
    }
  }

  private drawOverlays(run: Run, camX: number, o: Overlays): void {
    const ctx = this.ctx;
    if (o.route || o.chunkInfo) {
      for (const pc of run.track.pieces) {
        const x0 = pc.startCol * TILE - camX;
        if (x0 > VIEW_W || x0 + pc.chunk.width * TILE < 0) continue;
        if (o.chunkInfo) {
          ctx.strokeStyle = "rgba(255,255,255,0.35)";
          ctx.setLineDash([3, 3]);
          ctx.beginPath(); ctx.moveTo(x0, 0); ctx.lineTo(x0, VIEW_H); ctx.stroke();
          ctx.setLineDash([]);
          ctx.font = "7px monospace";
          ctx.textAlign = "left";
          ctx.fillStyle = "rgba(255,255,255,0.85)";
          const label = pc.kind === "arena" ? `Z${pc.zone}.${pc.index} ${pc.boss?.toUpperCase()}` :
            `Z${pc.zone}.${pc.index} seed ${pc.built?.seed.toString(16)} d${pc.difficulty.toFixed(2)} ${pc.scrollSpeed.toFixed(0)}px/s rej ${pc.built?.rejected}`;
          ctx.fillText(label, x0 + 3, 28);
        }
        if (o.route && pc.built?.validation.ok) {
          ctx.strokeStyle = "rgba(255,255,255,0.55)";
          ctx.setLineDash([2, 3]);
          ctx.beginPath();
          pc.built.validation.route.forEach((p, i) => {
            const x = x0 + p.x + 5, y = p.y + 7;
            if (i === 0) ctx.moveTo(x, y); else ctx.lineTo(x, y);
          });
          ctx.stroke();
          ctx.setLineDash([]);
        }
      }
    }
    if (o.hitboxes) {
      const b = run.player.body;
      ctx.strokeStyle = "#0f0";
      ctx.lineWidth = 1;
      ctx.strokeRect(b.x - camX, b.y, b.w, b.h);
      if (run.player.slashTicks > 0) {
        const s = run.slashBox();
        ctx.strokeStyle = "#ff0";
        ctx.strokeRect(s.x - camX, s.y, s.w, s.h);
      }
      ctx.strokeStyle = "#f0f";
      for (const e of run.enemies) ctx.strokeRect(e.x - camX, e.y, e.w, e.h);
    }
  }

  private drawItemPick(app: App): void {
    const run = app.run!;
    const ctx = this.ctx;
    ctx.fillStyle = "rgba(0,0,0,0.7)";
    ctx.fillRect(0, 0, VIEW_W, VIEW_H);
    ctx.textAlign = "center";
    ctx.font = "bold 18px monospace";
    this.glitchText("CHOOSE AN UPGRADE", VIEW_W / 2, 62, run.theme.accent, run.theme.accent2, run.tick);
    ctx.font = "8px monospace";
    this.shadowText("IT LASTS THE WHOLE RUN. ◀ ▶ TO CHOOSE, JUMP TO TAKE", VIEW_W / 2, 78, "rgba(255,255,255,0.75)");
    const n = run.offers.length, w = 128, gap = 14;
    const x0 = (VIEW_W - (n * w + (n - 1) * gap)) / 2;
    run.offers.forEach((id, i) => {
      const def = itemDef(id);
      const x = x0 + i * (w + gap), y = 96;
      const sel = app.menuIndex === i;
      ctx.fillStyle = sel ? "#ffffff" : "rgba(30,30,30,0.95)";
      ctx.fillRect(x, y, w, 112);
      ctx.strokeStyle = sel ? "#ffffff" : "rgba(255,255,255,0.35)";
      ctx.lineWidth = 1;
      ctx.strokeRect(x + 0.5, y + 0.5, w - 1, 111);
      this.drawItemIcon(id, x + w / 2, y + 30, 14, sel ? "#000" : "#fff");
      ctx.fillStyle = sel ? "#000" : "#fff";
      ctx.font = "bold 9px monospace";
      ctx.fillText(def.name, x + w / 2, y + 64);
      ctx.font = "8px monospace";
      this.wrap(def.desc, x + w / 2, y + 80, w - 14, 10, sel ? "#222" : "#bbb");
      const owned = run.items.filter((o) => o === id).length;
      if (owned) {
        ctx.fillStyle = sel ? "#555" : "#888";
        ctx.fillText(`OWNED ×${owned}`, x + w / 2, y + 106);
      }
    });
  }

  private wrap(text: string, x: number, y: number, maxW: number, lh: number, col: string): void {
    const ctx = this.ctx;
    ctx.fillStyle = col;
    let line = "";
    for (const word of text.split(" ")) {
      const test = line ? `${line} ${word}` : word;
      if (ctx.measureText(test).width > maxW && line) {
        ctx.fillText(line, x, y);
        y += lh;
        line = word;
      } else line = test;
    }
    if (line) ctx.fillText(line, x, y);
  }

  /** Simple glyphs for items. */
  private drawItemIcon(id: ItemId, cx: number, cy: number, s: number, col: string): void {
    const ctx = this.ctx;
    ctx.save();
    ctx.translate(cx, cy);
    ctx.strokeStyle = col;
    ctx.fillStyle = col;
    ctx.lineWidth = 2;
    ctx.beginPath();
    switch (id) {
      case "spring":
        for (let i = 0; i < 4; i++) { ctx.moveTo(-s * 0.6, s * 0.6 - i * s * 0.4); ctx.lineTo(s * 0.6, s * 0.4 - i * s * 0.4); }
        ctx.stroke();
        break;
      case "thrusters":
        ctx.moveTo(-s, -s * 0.4); ctx.lineTo(0, -s * 0.4); ctx.lineTo(s, 0); ctx.lineTo(0, s * 0.4); ctx.lineTo(-s, s * 0.4);
        ctx.moveTo(-s, 0); ctx.lineTo(-s * 0.3, 0);
        ctx.stroke();
        break;
      case "plate":
        ctx.moveTo(0, -s); ctx.lineTo(s * 0.8, -s * 0.5); ctx.lineTo(s * 0.7, s * 0.4); ctx.lineTo(0, s); ctx.lineTo(-s * 0.7, s * 0.4); ctx.lineTo(-s * 0.8, -s * 0.5); ctx.closePath();
        ctx.fill();
        break;
      case "aegis":
        ctx.arc(0, 0, s * 0.85, 0, Math.PI * 2);
        ctx.moveTo(s * 0.45, 0); ctx.arc(0, 0, s * 0.45, 0, Math.PI * 2);
        ctx.stroke();
        break;
      case "edge":
        ctx.moveTo(-s, s); ctx.lineTo(s, -s); ctx.moveTo(-s * 0.6, s * 0.2); ctx.lineTo(-s * 0.2, s * 0.6);
        ctx.stroke();
        break;
      case "glide":
        ctx.moveTo(-s, 0); ctx.quadraticCurveTo(0, -s, s, 0); ctx.lineTo(0, s * 0.5); ctx.closePath();
        ctx.fill();
        break;
    }
    ctx.restore();
  }

  private drawHud(run: Run, t: number): void {
    // Items you hold, under the health pips.
    // Top left, stacked so it never reaches the progress line: hearts (10 a row), dash charges, items.
    const heartRows = Math.max(1, Math.ceil(run.player.maxHp / 10));
    const dashY = 10 + heartRows * 13 + 5;
    run.items.forEach((id, i) => this.drawItemIcon(id, 15 + i * 14, dashY + 16, 4.5, "#fff"));
    void ITEMS;
    const ctx = this.ctx;
    for (let i = 0; i < run.player.maxHp; i++) {
      const x = 10 + (i % 10) * 13, y = 10 + Math.floor(i / 10) * 13;
      ctx.fillStyle = "#000";
      ctx.beginPath(); ctx.moveTo(x + 5, y); ctx.lineTo(x + 10, y + 5); ctx.lineTo(x + 5, y + 10); ctx.lineTo(x, y + 5); ctx.closePath(); ctx.fill();
      if (i < run.player.hp) {
        ctx.fillStyle = run.theme.accent;
        ctx.beginPath(); ctx.moveTo(x + 5, y + 2); ctx.lineTo(x + 8, y + 5); ctx.lineTo(x + 5, y + 8); ctx.lineTo(x + 2, y + 5); ctx.closePath(); ctx.fill();
      }
    }
    // Level progress: a line across the top toward a flag at the level's end.
    if (!run.boss) {
      const x0 = VIEW_W / 2 - 70, x1 = VIEW_W / 2 + 70, y = 12;
      const p = run.levelProgress;
      ctx.fillStyle = "rgba(0,0,0,0.55)";
      ctx.fillRect(x0, y - 1, x1 - x0, 2);
      ctx.fillStyle = "#fff";
      ctx.fillRect(x0, y - 1, (x1 - x0) * p, 2);
      // Flag.
      ctx.fillStyle = "#000";
      ctx.fillRect(x1, y - 9, 1.5, 10);
      ctx.beginPath(); ctx.moveTo(x1 + 1.5, y - 9); ctx.lineTo(x1 + 9, y - 6.5); ctx.lineTo(x1 + 1.5, y - 4); ctx.closePath(); ctx.fill();
      // You.
      const px = x0 + (x1 - x0) * p;
      ctx.fillStyle = "#fff";
      ctx.beginPath(); ctx.arc(px, y, 3, 0, Math.PI * 2); ctx.fill();
      ctx.strokeStyle = "#000"; ctx.lineWidth = 1; ctx.stroke();
      const blend = run.themeBlend;
      if (blend) {
        ctx.font = "8px monospace"; ctx.textAlign = "center";
        this.shadowText(`NEXT  ${blend.next.name}`, VIEW_W / 2, y + 13, `rgba(255,255,255,${Math.min(1, blend.k * 3)})`);
      }
    }
    // Dash charges beside the health: full ones white; the one refilling fills from black to
    // white, counter-clockwise from the top.
    {
      const pb = run.player.body;
      const rt = run.tuning.dashRechargeTicks;
      const x0 = 15, cy = dashY;
      for (let i = 0; i < pb.maxDashes; i++) {
        const cx = x0 + i * 13;
        ctx.fillStyle = "#000";
        ctx.beginPath(); ctx.arc(cx, cy, 5.5, 0, Math.PI * 2); ctx.fill();
        const frac = i < pb.dashesLeft ? 1 : i === pb.dashesLeft ? Math.min(1, pb.dashRecharge / rt) : 0;
        if (frac <= 0) continue;
        ctx.fillStyle = "#fff";
        ctx.beginPath();
        if (frac >= 1) ctx.arc(cx, cy, 3.8, 0, Math.PI * 2);
        else { ctx.moveTo(cx, cy); ctx.arc(cx, cy, 3.8, -Math.PI / 2, -Math.PI / 2 - Math.PI * 2 * frac, true); ctx.closePath(); }
        ctx.fill();
      }
    }
    ctx.font = "bold 10px monospace";
    ctx.textAlign = "right";
    this.shadowText(String(run.score).padStart(7, "0"), VIEW_W - 8, 18, "#fff");
    if (this.best !== undefined) {
      ctx.font = "8px monospace";
      this.shadowText(`HI ${String(Math.max(this.best, run.score)).padStart(7, "0")}`, VIEW_W - 8, 40, "rgba(255,255,255,0.8)");
    }
    ctx.font = "8px monospace";
    this.shadowText(`${run.theme.name}  Z${run.zone + 1}`, VIEW_W - 8, 29, run.theme.accent);
    ctx.textAlign = "left";
    this.shadowText(`SEED ${run.seed}`, 8, VIEW_H - 6, "rgba(255,255,255,0.7)");

    if (run.boss) {
      const w = 200, x = (VIEW_W - w) / 2;
      ctx.fillStyle = "rgba(0,0,0,0.7)";
      ctx.fillRect(x - 1, 8, w + 2, 6);
      ctx.fillStyle = "#ffffff";
      ctx.fillRect(x, 9, w * run.boss.hpFraction, 4);
      ctx.font = "bold 8px monospace";
      ctx.textAlign = "center";
      this.shadowText(run.boss.def.name, VIEW_W / 2, 24, "#fff");
    }
    if (run.messageTicks > 0 && run.mode !== "dead") {
      const a = Math.min(1, run.messageTicks / 20);
      const counting = run.countdown > 0 || run.message === "GO!";
      ctx.font = counting ? "bold 56px monospace" : "bold 18px monospace";
      ctx.textAlign = "center";
      ctx.globalAlpha = counting ? 1 : a;
      if (counting) {
        // Big 3-2-1-GO!, each number swelling in as it appears.
        const k = run.countdown > 0 ? 1 + ((run.countdown % 60) / 60) * 0.35 : 1;
        ctx.save();
        ctx.translate(VIEW_W / 2, 120);
        ctx.scale(k, k);
        ctx.fillStyle = "#000";
        ctx.fillText(run.message, 0, 20);
        ctx.restore();
      } else this.glitchText(run.message, VIEW_W / 2, 92, run.theme.accent, run.theme.accent2, t);
      ctx.globalAlpha = 1;
    }
  }

  private shadowText(s: string, x: number, y: number, col: string): void {
    const ctx = this.ctx;
    ctx.fillStyle = col;
    ctx.fillText(s, x, y);
  }

  private glitchText(s: string, x: number, y: number, a: string, b: string, t: number): void {
    const ctx = this.ctx;
    void a; void b; void t;
    ctx.fillStyle = "#000"; ctx.fillText(s, x, y);
  }

  private drawRun(run: Run, overlays: Overlays, _dev: DevHud): void {
    const ctx = this.ctx;
    const t = run.tick;
    ctx.save();
    if (run.shake > 0) ctx.translate((Math.random() - 0.5) * run.shake * 0.6, (Math.random() - 0.5) * run.shake * 0.6);
    const camX = run.camX;
    this.camY = run.camY;
    this.drawBlendedBackground(run, camX, t);
    ctx.save();
    ctx.translate(0, -Math.round(run.camY));
    this.drawTerrain(run, camX);
    this.drawDoors(run, camX, t);
    this.drawEnemies(run, camX, t);
    this.drawPlayer(run, camX, t);
    if (run.pendingSpawn) {
      // Where you'll reappear: a grey stand-in, blinking faster as the moment comes.
      const ps = run.pendingSpawn;
      const blink = ps.ticks > 30 ? 0 : Math.floor(t / 3) % 2;
      if (blink === 0) this.drawSilhouette(ps.x - camX, ps.y, 1, 0, false, 0, "rgba(120,120,120,0.85)", run.cls);
    }
    this.drawNinja(run, camX, t);
    this.drawBullets(run, camX, t);
    this.drawParticles(run, camX);
    this.drawOverlays(run, camX, overlays);
    ctx.restore();
    ctx.restore();
    this.drawHud(run, t);
  }

  // ------------------------------------------------------------ screens

  /**
   * The opening, about a minute: BAASTIK LABS on black, then the title scene builds itself layer by
   * layer (sky, sun, clouds, far towers, near towers, street), the roof and runner, then the logo.
   */
  private drawIntro(app: App): void {
    const ctx = this.ctx;
    const t = app.tick;
    const sec = app.introTicks / 60;
    const theme = THEMES[0];
    const clamp = (v: number) => Math.max(0, Math.min(1, v));
    const ease = (v: number) => { const x = clamp(v); return x * x * (3 - 2 * x); };
    ctx.fillStyle = "#000";
    ctx.fillRect(0, 0, VIEW_W, VIEW_H);
    // 0-9 s: the studio card.
    const card = ease((sec - 1.5) / 2) * (1 - ease((sec - 7) / 2));
    if (card > 0) {
      ctx.save();
      ctx.globalAlpha = card;
      ctx.textAlign = "center";
      ctx.fillStyle = "#fff";
      ctx.font = "bold 22px monospace";
      ctx.fillText("B A A S T I K", VIEW_W / 2, VIEW_H / 2 - 4);
      ctx.font = "10px monospace";
      ctx.fillStyle = "rgba(255,255,255,0.7)";
      ctx.fillText("L  A  B  S", VIEW_W / 2, VIEW_H / 2 + 14);
      ctx.fillRect(VIEW_W / 2 - 60 * ease((sec - 2.5) / 3), VIEW_H / 2 + 22, 120 * ease((sec - 2.5) / 3), 1);
      ctx.restore();
    }
    if (sec < 9) return;
    // 9-45 s: the city builds up, one layer every 6 s.
    const reveal = (sec - 9) / 6;
    this.drawBackground(theme, t * 1.2, t, null, 0.3 + 0.12 * Math.sin(t * 0.004), reveal);
    // 45-51 s: the roof and the runner.
    const roof = ease((sec - 45) / 6);
    if (roof > 0) {
      ctx.save();
      ctx.globalAlpha = roof;
      ctx.fillStyle = "#000";
      ctx.fillRect(0, VIEW_H - 40, VIEW_W, 40);
      ctx.fillStyle = theme.accent;
      ctx.fillRect(0, VIEW_H - 40, VIEW_W, 1);
      const rx = ((t * 1.6) % (VIEW_W + 60)) - 30;
      this.drawSilhouette(rx, VIEW_H - 54, 1, t * 0.09, false, 0, "#000", app.cls);
      ctx.restore();
    }
    // 51-59 s: the name.
    const logo = ease((sec - 51) / 6);
    if (logo > 0) {
      ctx.save();
      ctx.globalAlpha = logo;
      ctx.textAlign = "center";
      ctx.font = "bold 44px monospace";
      this.glitchText("CONCRETE", VIEW_W / 2, 78 + (1 - logo) * 10, theme.accent, theme.accent2, t);
      ctx.restore();
    }
    ctx.textAlign = "center";
    ctx.font = "8px monospace";
    this.shadowText("PRESS ENTER TO SKIP", VIEW_W / 2, VIEW_H - 4, `rgba(255,255,255,${0.35 * (1 - ease((sec - 55) / 3))})`);
  }

  private drawTitle(app: App): void {
    const ctx = this.ctx;
    const t = app.tick;
    const theme = THEMES[0];
    const camX = t * 1.2;
    this.drawBackground(theme, camX, t, null, 0.3 + 0.12 * Math.sin(t * 0.004));
    ctx.fillStyle = "#000";
    ctx.fillRect(0, VIEW_H - 40, VIEW_W, 40);
    ctx.fillStyle = theme.accent;
    ctx.fillRect(0, VIEW_H - 40, VIEW_W, 1);
    // A runner crossing the title screen.
    const rx = ((t * 1.6) % (VIEW_W + 60)) - 30;
    this.drawSilhouette(rx, VIEW_H - 54, 1, t * 0.09, false, 0, "#000", app.cls);

    ctx.textAlign = "center";
    ctx.font = "bold 44px monospace";
    this.glitchText("CONCRETE", VIEW_W / 2, 78, theme.accent, theme.accent2, t);
    ctx.font = "bold 10px monospace";
    ctx.font = "8px monospace";
    this.shadowText(`BETA v${typeof __GAME_VERSION__ === "string" ? __GAME_VERSION__ : "dev"}`, VIEW_W / 2, 12, "rgba(255,255,255,0.7)");
    ctx.font = "bold 10px monospace";
    this.shadowText(`HIGH SCORE  ${String(app.save.best).padStart(7, "0")}`, VIEW_W / 2, 96, "#fff");

    // Menu: seed, stage select (1-8; locked ones greyed with a padlock), start.
    const unlocked = Math.min(STAGE_COUNT, app.save.unlocked + 1);
    const stage = Math.min(app.startZone, app.save.unlocked);
    if (app.screen === "controls") return this.drawControls(app, t);
    if (app.screen === "music") return this.drawMusic(app);
    // Rows: mode, seed, stage, difficulty, start, controls.
    const rows = [114, 132, 152, 172, 192, 210];
    const M = 1; // offset of the old rows (mode was added on top)
    ctx.font = "bold 11px monospace";
    rows.forEach((y, i) => {
      if (app.menuIndex !== i) return;
      ctx.fillStyle = "rgba(0,0,0,0.75)";
      ctx.fillRect(VIEW_W / 2 - 120, y - 11, 240, i === 2 ? 20 : 15);
      ctx.fillStyle = theme.accent;
      ctx.fillRect(VIEW_W / 2 - 120, y - 11, 2, i === 2 ? 20 : 15);
    });
    const flight = app.save.mode === "flight";
    this.shadowText(`MODE  ${flight ? "< FLIGHT >" : "< FIGHT >"}`, VIEW_W / 2, rows[0], app.menuIndex === 0 ? theme.accent : "#fff");
    const seedSel = app.menuIndex === M;
    this.shadowText(`SEED  [${app.seedText ? app.seedText.padEnd(8, " ") : "RANDOM  "}]${seedSel && Math.floor(t / 20) % 2 ? "_" : " "}`, VIEW_W / 2, rows[M], seedSel ? theme.accent : "#fff");
    for (let i = 0; i < STAGE_COUNT; i++) {
      const bx = VIEW_W / 2 - 94 + i * 24, by = rows[M + 1] - 9;
      const open = i < unlocked;
      const cur = i === stage;
      ctx.fillStyle = open ? (cur ? "#ffffff" : "rgba(255,255,255,0.35)") : "rgba(120,120,120,0.35)";
      ctx.fillRect(bx, by, 18, 16);
      if (open) {
        ctx.fillStyle = cur ? "#000" : "#fff";
        ctx.font = "bold 10px monospace";
        ctx.fillText(String(i + 1), bx + 9, by + 12);
      } else {
        // Padlock.
        ctx.strokeStyle = "rgba(60,60,60,0.9)"; ctx.lineWidth = 1.4;
        ctx.beginPath(); ctx.arc(bx + 9, by + 7, 2.6, Math.PI, 0); ctx.stroke();
        ctx.fillStyle = "rgba(60,60,60,0.9)";
        ctx.fillRect(bx + 5.5, by + 7, 7, 6);
      }
    }
    ctx.font = "bold 11px monospace";
    const easy = app.save.difficulty === "easy";
    this.shadowText(flight ? "DIFFICULTY  -" : `DIFFICULTY  ${easy ? "< EASY >" : "< HARD >"}`, VIEW_W / 2, rows[M + 2], app.menuIndex === M + 2 ? theme.accent : flight ? "rgba(255,255,255,0.6)" : "#fff");
    this.shadowText("START RUN", VIEW_W / 2, rows[M + 3], app.menuIndex === M + 3 ? theme.accent : "#fff");
    this.shadowText("SETTINGS", VIEW_W / 2, rows[M + 4], app.menuIndex === M + 4 ? theme.accent : "#fff");
  }

  /** Key labels per action, supplied by the platform input each frame. */
  keys: Record<string, string> = {};

  private drawControls(app: App, t: number): void {
    const ctx = this.ctx;
    const accent = THEMES[0].accent;
    ctx.fillStyle = "rgba(0,0,0,0.85)";
    ctx.fillRect(VIEW_W / 2 - 130, 92, 260, 176);
    ctx.textAlign = "left";
    ctx.font = "bold 10px monospace";
    const vol = (v: number | undefined) => { const n = v ?? 8; return "■".repeat(n) + "□".repeat(10 - n); };
    const vals: Record<string, string> = { ...this.keys, music: vol(app.save.volMusic), sfx: vol(app.save.volSfx) };
    const names: Record<string, string> = { music: "MUSIC VOLUME", sfx: "SOUND VOLUME", songs: "SONGS  ▶", left: "MOVE LEFT", right: "MOVE RIGHT", up: "UP / AIM UP", down: "DOWN / FAST-FALL", jump: "JUMP", attack: "ATTACK", dash: "DASH", reset: "RESET TO DEFAULTS", back: "BACK" };
    CONTROL_ITEMS.forEach((item, i) => {
      const y = 104 + i * 13.5;
      const sel = app.menuIndex === i;
      if (sel) { ctx.fillStyle = "#fff"; ctx.fillRect(VIEW_W / 2 - 126, y - 9, 2, 12); }
      const col = sel ? accent : "#fff";
      this.shadowText(names[item], VIEW_W / 2 - 118, y, col);
      if (item in vals) {
        const waiting = app.rebinding === item;
        ctx.textAlign = "right";
        this.shadowText(waiting ? (Math.floor(t / 15) % 2 ? "PRESS A KEY" : "") : vals[item], VIEW_W / 2 + 122, y, col);
        ctx.textAlign = "left";
      }
    });
    ctx.textAlign = "center";
    ctx.font = "8px monospace";
    this.shadowText("DOUBLE-TAP JUMP IN THE AIR = UP-DASH · ESC PAUSE / CANCEL · ` DEV", VIEW_W / 2, VIEW_H - 4, "rgba(255,255,255,0.6)");
  }

  /** Song display names (from tracks.json "names"). */
  songNames: Record<string, string> = {};

  /** Settings > SONGS: which song plays on each level, the bosses, the title and game over. */
  private drawMusic(app: App): void {
    const ctx = this.ctx;
    const accent = THEMES[0].accent;
    ctx.fillStyle = "rgba(0,0,0,0.85)";
    ctx.fillRect(VIEW_W / 2 - 150, 84, 300, 184);
    ctx.font = "bold 10px monospace";
    const label: Record<string, string> = { boss: "BOSS FIGHTS", title: "TITLE SCREEN", gameover: "GAME OVER", back: "BACK" };
    const DEFAULT: Record<string, string> = { level2: "late", level4: "datacore", level5: "stage5", boss: "boss", title: "title", gameover: "gameover" };
    const name = (k: string) => (this.songNames[k] ?? k).toUpperCase();
    MUSIC_SLOTS.forEach((slot, i) => {
      const y = 96 + i * 14.5;
      const sel = app.menuIndex === i;
      if (sel) { ctx.fillStyle = "#fff"; ctx.fillRect(VIEW_W / 2 - 146, y - 9, 2, 12); }
      const col = sel ? accent : "#fff";
      ctx.textAlign = "left";
      const lv = slot.startsWith("level") ? `LEVEL ${slot.slice(5)}` : label[slot];
      this.shadowText(lv, VIEW_W / 2 - 138, y, col);
      if (slot === "back") return;
      const pick = app.save.songs?.[slot];
      const text = pick ? name(pick) : `DEFAULT (${name(DEFAULT[slot] ?? "run")})`;
      ctx.textAlign = "right";
      this.shadowText(sel ? `< ${text} >` : text, VIEW_W / 2 + 142, y, pick ? col : sel ? col : "rgba(255,255,255,0.6)");
    });
    ctx.textAlign = "center";
    ctx.font = "8px monospace";
    this.shadowText("LEFT / RIGHT TO CHANGE · THE HIGHLIGHTED SONG PLAYS", VIEW_W / 2, VIEW_H - 4, "rgba(255,255,255,0.6)");
  }

  private drawMenu(title: string, items: string[], index: number, run: Run): void {
    const ctx = this.ctx;
    ctx.fillStyle = "rgba(0,0,0,0.6)";
    ctx.fillRect(0, 0, VIEW_W, VIEW_H);
    ctx.textAlign = "center";
    ctx.font = "bold 20px monospace";
    this.glitchText(title, VIEW_W / 2, 80, run.theme.accent, run.theme.accent2, run.tick);
    ctx.font = "bold 11px monospace";
    items.forEach((s, i) => this.shadowText((i === index ? "▶ " : "  ") + s, VIEW_W / 2, 120 + i * 18, i === index ? run.theme.accent : "#fff"));
  }

  private drawGameOver(app: App): void {
    const run = app.run!;
    const ctx = this.ctx;
    this.drawMenu(app.screen === "cleared" ? "SECTION CLEAR" : "RUN OVER", GAMEOVER_ITEMS.map((i) => ({ retry: "RETRY THIS SEED", new: "NEW SEED", title: "TITLE" }[i])), app.menuIndex, run);
    ctx.font = "9px monospace";
    this.shadowText(`${run.message}  ·  SCORE ${run.score}  ·  ZONE ${run.zone + 1} ${run.theme.name}`, VIEW_W / 2, 104, "#fff");
    this.shadowText(`SEED ${run.seed}${run.choices.length ? "  ·  ROUTE " + run.choices.map((c) => `${c.themeIndex}${c.risky ? "R" : "S"}`).join("-") : ""}`, VIEW_W / 2, 196, "rgba(255,255,255,0.75)");
  }

  private drawDevHud(app: App, dev: DevHud): void {
    const ctx = this.ctx;
    const run = app.run;
    ctx.font = "7px monospace";
    ctx.textAlign = "left";
    const pc = run?.currentPiece;
    const lines = [
      `DEV  ${dev.fps.toFixed(0)}fps  x${dev.timeScale}${dev.paused ? "  PAUSED (. = step)" : ""}${dev.replaying ? "  REPLAY" : ""}`,
      run ? `tick ${run.tick}  scroll ${run.scrollSpeed.toFixed(0)}px/s  mode ${run.mode}${run.dev.god ? "  GOD" : ""}${run.dev.loopSection ? "  LOOP" : ""}` : "",
      pc ? `section Z${pc.zone}.${pc.index} ${pc.kind}${pc.built ? ` seed ${pc.built.seed.toString(16)} d${pc.difficulty.toFixed(2)}` : ""}` : "",
    ];
    lines.forEach((l, i) => l && this.shadowText(l, 50, 12 + i * 9, "#9effa0"));
  }
}

import type { Input } from "./input";
import { normalizeSeed, seedCodeFrom } from "./rng";
import { Run, type Choice, type PlayerClass } from "./run";
import { createTuning, type Tuning } from "./tuning";

/**
 * Screen flow: title -> run -> pause / game over. Platform-agnostic: a platform feeds Input
 * each tick and draws whatever state this exposes.
 */
export type Screen = "title" | "run" | "pause" | "gameover" | "cleared";

export const TITLE_ITEMS = ["class", "seed", "start"] as const;
export const PAUSE_ITEMS = ["resume", "restart-section", "restart-run", "quit"] as const;
export const GAMEOVER_ITEMS = ["retry", "new", "title"] as const;

export class App {
  screen: Screen = "title";
  tuning: Tuning = createTuning();
  run: Run | null = null;
  menuIndex = 2;
  cls: PlayerClass = "blade";
  /** Seed being typed on the title screen; empty means "random". */
  seedText = "";
  tick = 0;
  /** Sounds for the platform this tick. */
  events: string[] = [];
  /** Supplies fresh entropy for random seeds (platform-provided; core stays deterministic). */
  entropy: () => number = () => (Date.now() * 2654435761) >>> 0;

  update(input: Input): void {
    this.tick++;
    this.events = [];
    switch (this.screen) {
      case "title": return this.updateTitle(input);
      case "run": return this.updateRun(input);
      case "pause": return this.updatePause(input);
      case "gameover":
      case "cleared": return this.updateGameOver(input);
    }
  }

  startRun(seed?: string, choices?: Choice[]): void {
    const s = normalizeSeed(seed ?? this.seedText) || seedCodeFrom(this.entropy());
    this.run = new Run({ seed: s, cls: this.cls, choices }, this.tuning);
    this.screen = "run";
    this.events.push("start");
  }

  private nav(input: Input, count: number): void {
    if (input.menuUp) { this.menuIndex = (this.menuIndex + count - 1) % count; this.events.push("menu"); }
    if (input.menuDown) { this.menuIndex = (this.menuIndex + 1) % count; this.events.push("menu"); }
  }

  private updateTitle(input: Input): void {
    this.nav(input, TITLE_ITEMS.length);
    const item = TITLE_ITEMS[this.menuIndex];
    if (item === "class" && (input.menuLeft || input.menuRight || input.confirm)) {
      this.cls = this.cls === "blade" ? "ranger" : "blade";
      this.events.push("menu");
    }
    if (item === "seed") {
      if (input.text) this.seedText = normalizeSeed(this.seedText + input.text);
      if (input.backspace) this.seedText = this.seedText.slice(0, -1);
      if (input.menuLeft || input.menuRight) this.seedText = "";
      if (input.confirm) this.menuIndex = 2;
      return;
    }
    if (item === "start" && (input.confirm || input.jumpPressed)) this.startRun();
  }

  private updateRun(input: Input): void {
    const run = this.run!;
    if (input.pause) {
      this.screen = "pause";
      this.menuIndex = 0;
      this.events.push("pause");
      return;
    }
    run.update(input);
    this.events.push(...run.events);
    if ((run.mode === "dead" || run.mode === "cleared") && run.messageTicks < 9999 - 70) {
      this.screen = run.mode === "dead" ? "gameover" : "cleared";
      this.menuIndex = 0;
    }
  }

  private updatePause(input: Input): void {
    this.nav(input, PAUSE_ITEMS.length);
    if (input.pause || input.back) { this.screen = "run"; return; }
    if (!input.confirm) return;
    const run = this.run!;
    switch (PAUSE_ITEMS[this.menuIndex]) {
      case "resume": this.screen = "run"; break;
      case "restart-section": run.restartSection(run.currentPiece); this.screen = "run"; break;
      case "restart-run": this.startRun(run.seed); break;
      case "quit": this.screen = "title"; this.menuIndex = 2; break;
    }
  }

  private updateGameOver(input: Input): void {
    this.nav(input, GAMEOVER_ITEMS.length);
    if (!input.confirm) return;
    const run = this.run!;
    switch (GAMEOVER_ITEMS[this.menuIndex]) {
      case "retry": this.startRun(run.seed); break;
      case "new": this.startRun(""); break;
      case "title": this.screen = "title"; this.menuIndex = 2; break;
    }
  }
}

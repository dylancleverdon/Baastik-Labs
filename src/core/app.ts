import type { Input } from "./input";
import type { ChunkLibrary } from "./library";
import { normalizeSeed, seedCodeFrom } from "./rng";
import { Run, type Choice, type PlayerClass } from "./run";
import { createTuning, type Tuning } from "./tuning";

/**
 * Screen flow: title -> run -> (item pick after each boss) -> pause / game over. Platform-agnostic:
 * a platform feeds Input each tick and draws whatever state this exposes.
 */
export type Screen = "intro" | "title" | "run" | "pause" | "items" | "gameover" | "cleared" | "controls" | "music";

export const TITLE_ITEMS = ["mode", "seed", "section", "difficulty", "start", "controls"] as const;
/** Rows of the controls screen: rebindable actions, then reset and back. */
export const CONTROL_ITEMS = ["music", "sfx", "songs", "left", "right", "up", "down", "jump", "attack", "dash", "reset", "back"] as const;
/** Rows of the music screen: which song plays where ("level1".. = running on that level). */
export const MUSIC_SLOTS = ["level1", "level2", "level3", "level4", "level5", "level6", "level7", "level8", "boss", "title", "gameover", "back"] as const;
/** Stages shown on the title screen (placeholders past the ones built). */
export const STAGE_COUNT = 8;
export const PAUSE_ITEMS = ["resume", "restart-section", "restart-run", "new-run", "settings", "quit"] as const;
export const GAMEOVER_ITEMS = ["new", "retry", "title"] as const;

/** What persists between runs (the platform stores it). */
export interface SaveData {
  /** Highest section you may start from (0 = only the first). Unlocked by beating bosses. */
  unlocked: number;
  best: number;
  /** Easy: run speed 150. Hard (default): 190. */
  difficulty?: "easy" | "hard";
  /** Fight (bosses, default) or flight (endless platforming). */
  mode?: "fight" | "flight";
  /** Volume 0-10 for music and sound effects. */
  volMusic?: number;
  volSfx?: number;
  /** Song chosen per music slot (MUSIC_SLOTS); missing = the built-in default. */
  songs?: Record<string, string>;
}

export class App {
  screen: Screen = "title";
  tuning: Tuning = createTuning();
  run: Run | null = null;
  menuIndex: number = TITLE_ITEMS.indexOf("start");
  cls: PlayerClass = "blade";
  /** Power-ups (items) on or off; a dev setting, off for this build. */
  powerUps = false;
  /** Seed being typed on the title screen; empty means "random". */
  seedText = "";
  /** Section to start from (a save point). */
  startZone = 0;
  save: SaveData = { unlocked: 0, best: 0 };
  /** Called whenever `save` changes. */
  onSave: (s: SaveData) => void = () => {};
  library?: ChunkLibrary;
  tick = 0;
  /** Action waiting for a new key on the controls screen (the platform captures the key and clears it). */
  rebinding: string | null = null;
  /** Where the settings screen returns to. */
  private settingsFrom: "title" | "pause" = "title";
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
      case "items": return this.updateItems(input);
      case "controls": return this.updateControls(input);
      case "music": return this.updateMusic(input);
      case "intro": return this.updateIntro(input);
      case "gameover":
      case "cleared": return this.updateGameOver(input);
    }
  }

  startRun(seed?: string, choices?: Choice[], startZone = this.startZone): void {
    const s = normalizeSeed(seed ?? this.seedText) || seedCodeFrom(this.entropy());
    const flight = this.save.mode === "flight";
    // Flight starts at 150 and speeds up 10 per level cleared; fight uses the difficulty setting.
    const zone = Math.min(startZone, this.save.unlocked);
    // Flight starts at 150 and is 10 faster per level, so starting later starts faster.
    this.tuning.runSpeed = flight ? 150 + this.tuning.flightSpeedStep * zone : this.save.difficulty === "easy" ? 150 : 190;
    this.run = new Run({ seed: s, cls: this.cls, choices, startZone: zone, library: this.library, mode: flight ? "flight" : "fight", powerUps: this.powerUps }, this.tuning);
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
    if (item === "section") {
      const n = this.save.unlocked + 1;
      if (input.menuLeft) this.startZone = (this.startZone + n - 1) % n;
      if (input.menuRight) this.startZone = (this.startZone + 1) % n;
      if (input.menuLeft || input.menuRight) this.events.push("menu");
      if (input.confirm) return this.startRun();
    }
    if (item === "mode" && (input.menuLeft || input.menuRight || input.confirm)) {
      this.save = { ...this.save, mode: this.save.mode === "flight" ? "fight" : "flight" };
      this.onSave(this.save);
      this.events.push("menu");
    }
    if (item === "difficulty" && this.save.mode !== "flight" && (input.menuLeft || input.menuRight || input.confirm)) {
      this.save = { ...this.save, difficulty: this.save.difficulty === "easy" ? "hard" : "easy" };
      this.onSave(this.save);
      this.events.push("menu");
    }
    if (item === "seed") {
      if (input.text) this.seedText = normalizeSeed(this.seedText + input.text);
      if (input.backspace) this.seedText = this.seedText.slice(0, -1);
      if (input.menuLeft || input.menuRight) this.seedText = "";
      if (input.confirm) this.startRun();
      return;
    }
    if (item === "start" && (input.confirm || input.jumpPressed)) this.startRun();
    if (item === "controls" && input.confirm) { this.settingsFrom = "title"; this.screen = "controls"; this.menuIndex = 0; this.events.push("menu"); }
  }

  /** Songs the player can pick from (set by the platform once it knows its music). */
  songOptions: string[] = [];

  /** Opening: BAASTIK LABS on black, the title scene builds up, then the menu. Any key skips. */
  static readonly INTRO_TICKS = 64 * 60;
  introTicks = 0;

  private updateIntro(input: Input): void {
    this.introTicks++;
    const skip = input.confirm || input.pause || input.back || input.jumpPressed;
    if (skip || this.introTicks >= App.INTRO_TICKS) { this.screen = "title"; this.menuIndex = 0; }
  }

  private updateMusic(input: Input): void {
    const leave = () => { this.screen = "controls"; this.menuIndex = CONTROL_ITEMS.indexOf("songs"); };
    if (input.back || input.pause) return leave();
    this.nav(input, MUSIC_SLOTS.length);
    const slot = MUSIC_SLOTS[this.menuIndex];
    if (slot === "back") { if (input.confirm) { this.events.push("menu"); leave(); } return; }
    const d = input.menuRight || input.confirm ? 1 : input.menuLeft ? -1 : 0;
    if (!d) return;
    // "" = default, then each song.
    const opts = ["", ...this.songOptions];
    const cur = Math.max(0, opts.indexOf(this.save.songs?.[slot] ?? ""));
    const next = opts[(cur + d + opts.length) % opts.length];
    const songs = { ...(this.save.songs ?? {}) };
    if (next) songs[slot] = next; else delete songs[slot];
    this.save = { ...this.save, songs };
    this.onSave(this.save);
    this.events.push("menu");
  }

  private updateControls(input: Input): void {
    if (this.rebinding) return; // the platform is waiting for a key
    const leave = () => {
      if (this.settingsFrom === "pause") { this.screen = "pause"; this.menuIndex = PAUSE_ITEMS.indexOf("settings"); }
      else { this.screen = "title"; this.menuIndex = TITLE_ITEMS.indexOf("controls"); }
    };
    if (input.back || input.pause) return leave();
    this.nav(input, CONTROL_ITEMS.length);
    const item = CONTROL_ITEMS[this.menuIndex];
    if (item === "music" || item === "sfx") {
      const key = item === "music" ? "volMusic" : "volSfx";
      const v = this.save[key] ?? 8;
      const d = input.menuRight || input.confirm ? 1 : input.menuLeft ? -1 : 0;
      if (d) {
        this.save = { ...this.save, [key]: input.confirm && v === 10 ? 0 : Math.max(0, Math.min(10, v + d)) };
        this.onSave(this.save);
        this.events.push("menu");
      }
      return;
    }
    if (!input.confirm) return;
    this.events.push("menu");
    if (item === "back") leave();
    else if (item === "songs") { this.screen = "music"; this.menuIndex = 0; }
    else if (item === "reset") this.events.push("rebind:reset");
    else { this.rebinding = item; this.events.push(`rebind:${item}`); }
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
    for (const e of run.events) {
      if (e.startsWith("unlock:")) {
        const z = parseInt(e.slice(7), 10);
        if (z > this.save.unlocked) {
          this.save = { ...this.save, unlocked: z };
          this.onSave(this.save);
        }
      }
    }
    if (run.mode === "items") {
      this.screen = "items";
      this.menuIndex = 1;
      return;
    }
    if ((run.mode === "dead" || run.mode === "cleared") && run.messageTicks < 9999 - 70) {
      this.screen = run.mode === "dead" ? "gameover" : "cleared";
      this.menuIndex = 0;
      if (run.score > this.save.best) {
        this.save = { ...this.save, best: run.score };
        this.onSave(this.save);
      }
    }
  }

  private updateItems(input: Input): void {
    const run = this.run!;
    const n = run.offers.length;
    if (input.menuLeft || input.menuUp) { this.menuIndex = (this.menuIndex + n - 1) % n; this.events.push("menu"); }
    if (input.menuRight || input.menuDown) { this.menuIndex = (this.menuIndex + 1) % n; this.events.push("menu"); }
    if (input.confirm || input.jumpPressed) {
      run.pickItem(this.menuIndex);
      this.events.push(...run.events, "item");
      this.screen = "run";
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
      case "restart-run": this.startRun(run.seed, undefined, run.startZone); break;
      case "new-run": this.startRun(seedCodeFrom(this.entropy()), undefined, 0); break;
      case "settings": this.settingsFrom = "pause"; this.screen = "controls"; this.menuIndex = 0; break;
      case "quit": this.screen = "title"; this.menuIndex = TITLE_ITEMS.indexOf("start"); break;
    }
  }

  private updateGameOver(input: Input): void {
    this.nav(input, GAMEOVER_ITEMS.length);
    if (!input.confirm) return;
    const run = this.run!;
    switch (GAMEOVER_ITEMS[this.menuIndex]) {
      case "retry": this.startRun(run.seed, undefined, run.startZone); break;
      case "new": this.startRun(""); break;
      case "title": this.screen = "title"; this.menuIndex = TITLE_ITEMS.indexOf("start"); break;
    }
  }
}

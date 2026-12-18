import builtinLibrary from "../../../chunks/library.json";
import { App, MUSIC_SLOTS, type SaveData } from "../../core/app";
import { DT } from "../../core/constants";
import type { ChunkLibrary } from "../../core/library";
import type { Run } from "../../core/run";
import { WebAudio } from "./audio";
import { DevPanel } from "./devpanel";
import { Editor } from "./editor";
import { WebInput, type Action } from "./input";
import { Renderer } from "./render";
import { installTouchControls, isTouchDevice } from "./touch";

const canvas = document.getElementById("game") as HTMLCanvasElement;
const app = new App();
app.screen = "intro"; // every launch opens on the intro (any key skips)
app.entropy = () => (crypto.getRandomValues(new Uint32Array(1))[0] ^ Date.now()) >>> 0;

// Save points and best score persist on this device.
const SAVE_KEY = "concrete.save";
try {
  const s = JSON.parse(localStorage.getItem(SAVE_KEY) ?? "null") as SaveData | null;
  if (s && typeof s.unlocked === "number") app.save = { unlocked: s.unlocked, best: s.best ?? 0, difficulty: s.difficulty === "easy" ? "easy" : "hard", mode: s.mode === "flight" ? "flight" : "fight", volMusic: s.volMusic ?? 8, volSfx: s.volSfx ?? 8, songs: s.songs && typeof s.songs === "object" ? s.songs : {} };
} catch { /* fresh save */ }
app.onSave = (s) => {
  try { localStorage.setItem(SAVE_KEY, JSON.stringify(s)); } catch { /* not persisted */ }
};

const renderer = new Renderer(canvas);
const input = new WebInput(window);
const audio = new WebAudio();
for (const ev of ["keydown", "pointerdown", "touchstart"]) window.addEventListener(ev, () => audio.resumeMusic(), { passive: true });
void audio.loadManifest().then(() => { app.songOptions = audio.songKeys; renderer.songNames = audio.names; });
const dev = new DevPanel(app, (typing) => (input.suspended = typing));

// Chunk library: the shipped one plus (optionally) chunks you built in the map builder.
const shipped = builtinLibrary as ChunkLibrary;
const editor = new Editor(app, () => dev.ratings, () => refreshLibrary(), (typing) => (input.suspended = typing));
function refreshLibrary(): void {
  app.library = { version: 1, chunks: [...shipped.chunks, ...(editor.useMine ? editor.library().chunks : [])] };
}
refreshLibrary();
dev.openEditor = () => editor.show();
dev.playtest = (r) => editor.loadRecord(r);

if (isTouchDevice()) {
  installTouchControls(input);
  renderer.reserveX = 150; // controls live in their own columns beside the game, never over it
}
(window as unknown as { concrete: unknown }).concrete = { app, dev, editor, renderer };

renderer.resize();
window.addEventListener("resize", () => renderer.resize());

let last = performance.now();
let acc = 0;
let fps = 60;
let lastRun: Run | null = null;

/** Built-in song per music slot; the MUSIC settings page can override any of them. */
const DEFAULT_SONGS: Record<string, string[]> = {
  title: ["title"], gameover: ["gameover"], boss: ["boss"],
  level2: ["late", "run"], level4: ["datacore", "run"], level5: ["stage5", "run"],
};

function songsFor(slot: string): string[] {
  const pick = app.save.songs?.[slot];
  const base = DEFAULT_SONGS[slot] ?? (slot.startsWith("level") ? ["run"] : []);
  return pick ? [pick, ...base] : base;
}

function musicFor(): string[] {
  const run = app.run;
  // Songs page: preview the song on the highlighted row. The rest of settings plays the title music.
  if (app.screen === "music") {
    const slot = MUSIC_SLOTS[app.menuIndex];
    return slot === "back" ? songsFor("title") : songsFor(slot);
  }
  if (app.screen === "controls") return songsFor("title");
  if (app.screen === "intro") return ["intro", ...songsFor("title")];
  if (app.screen === "title" || !run) return songsFor("title");
  if (app.screen === "gameover") return songsFor("gameover");
  if (run.boss) return run.boss.def.mini ? ["miniboss", ...songsFor("boss")] : songsFor("boss");
  return songsFor(`level${run.zone + 1}`);
}

function tick(): void {
  const live = input.poll();
  const inp = dev.filterInput(live);
  app.update(inp);
  if (app.run !== lastRun) {
    lastRun = app.run;
    dev.onNewRun();
  }
  dev.collect();
  for (const e of app.events) {
    audio.sfx(e);
    if (e === "rebind:reset") input.resetKeys();
    else if (e.startsWith("rebind:")) input.rebind(e.slice(7) as Action, () => (app.rebinding = null));
  }
}

function frame(now: number): void {
  const dt = Math.min(0.1, (now - last) / 1000);
  last = now;
  fps = fps * 0.95 + (1 / Math.max(dt, 0.001)) * 0.05;
  const scale = app.screen === "run" ? dev.timeScale : 1;
  if (editor.open) {
    acc = 0;
    input.poll();
  } else if (dev.paused && app.screen === "run") {
    while (dev.stepRequests > 0) { dev.stepRequests--; tick(); }
    acc = 0;
  } else {
    acc += dt * scale;
    let n = 0;
    while (acc >= DT && n < 8) { tick(); acc -= DT; n++; }
    if (n === 8) acc = 0;
  }
  audio.music(musicFor());
  renderer.charStyle = dev.charStyle;
  renderer.keys = input.bindings();
  audio.setVolumes(app.save.volMusic ?? 8, app.save.volSfx ?? 8);
  renderer.draw(app, dev.enabled ? dev.overlays : { route: false, hitboxes: false, chunkInfo: false }, { on: dev.enabled, timeScale: dev.timeScale, paused: dev.paused, replaying: !!dev.replay, fps });
  requestAnimationFrame(frame);
}
requestAnimationFrame(frame);

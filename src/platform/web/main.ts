import { App } from "../../core/app";
import { DT } from "../../core/constants";
import type { Run } from "../../core/run";
import { WebAudio } from "./audio";
import { DevPanel } from "./devpanel";
import { WebInput } from "./input";
import { Renderer } from "./render";

const canvas = document.getElementById("game") as HTMLCanvasElement;
const app = new App();
app.entropy = () => (crypto.getRandomValues(new Uint32Array(1))[0] ^ Date.now()) >>> 0;
const renderer = new Renderer(canvas);
const input = new WebInput(window);
const audio = new WebAudio();
void audio.loadManifest();
const dev = new DevPanel(app, (typing) => (input.suspended = typing));
(window as unknown as { afterimage: unknown }).afterimage = { app, dev };

renderer.resize();
window.addEventListener("resize", () => renderer.resize());

let last = performance.now();
let acc = 0;
let fps = 60;
let lastRun: Run | null = null;

function musicFor(): string[] {
  const run = app.run;
  if (app.screen === "title" || !run) return ["title"];
  if (app.screen === "gameover") return ["gameover"];
  if (run.boss) return run.boss.def.mini ? ["miniboss", "boss"] : ["boss"];
  return [`zone-${run.theme.id}`, "run"];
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
  for (const e of app.events) audio.sfx(e);
}

function frame(now: number): void {
  const dt = Math.min(0.1, (now - last) / 1000);
  last = now;
  fps = fps * 0.95 + (1 / Math.max(dt, 0.001)) * 0.05;
  const scale = app.screen === "run" ? dev.timeScale : 1;
  if (dev.paused && app.screen === "run") {
    while (dev.stepRequests > 0) { dev.stepRequests--; tick(); }
    // Still let pause/menu input through while the sim is frozen.
    acc = 0;
  } else {
    acc += dt * scale;
    let n = 0;
    while (acc >= DT && n < 8) { tick(); acc -= DT; n++; }
    if (n === 8) acc = 0;
  }
  audio.music(musicFor());
  renderer.draw(app, dev.overlays, { on: dev.enabled, timeScale: dev.timeScale, paused: dev.paused, replaying: !!dev.replay, fps });
  requestAnimationFrame(frame);
}
requestAnimationFrame(frame);

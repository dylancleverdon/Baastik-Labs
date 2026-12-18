import { decodeB64 } from "../../core/library";
import type { App } from "../../core/app";
import type { Input } from "../../core/input";
import type { Choice, ChunkRecord, RatingEvent } from "../../core/run";
import { THEMES } from "../../core/themes";
import { ZONE_LAYOUT } from "../../core/track";
import { DEFAULT_TUNING, type Tuning } from "../../core/tuning";
import { Renderer, type Overlays } from "./render";

/**
 * Beta tooling, toggled with ` (backquote). Slow motion, frame step, practice any section of
 * any seed, loop it, replay your last attempt, show the validator's route, rate chunks for the
 * library, and tune movement live.
 */
export class DevPanel {
  open = false;
  enabled = false;
  timeScale = 1;
  paused = false;
  /** Which player model to draw (A-D); kept even with the panel closed. */
  charStyle = Math.max(0, Math.min(7, parseInt(localStorage.getItem("concrete.char2") ?? "6", 10) || 0));
  stepRequests = 0;
  overlays: Overlays = { route: false, hitboxes: false, chunkInfo: false };
  ratings: RatingEvent[] = [];
  /** Every generated chunk you've played through (newest first, capped), for review any time. */
  seen: ChunkRecord[] = [];
  private reviewBox: HTMLElement | null = null;
  private reviewFilter: "all" | "unrated" | "good" | "bad" = "unrated";
  private reviewDirty = true;
  playtest: (r: ChunkRecord) => void = () => {};
  /** Your 1-10 difficulty rating per chunk (by hash). */
  hardness: Record<string, number> = {};

  /** Inputs recorded since the last section restart, and replay playback. */
  recording: Input[] = [];
  replay: Input[] | null = null;
  replayIndex = 0;
  private lastRestarts = -1;

  private root: HTMLDivElement;
  private status!: HTMLSpanElement;
  private ratingCount!: HTMLSpanElement;

  constructor(private app: App, private onFocusText: (typing: boolean) => void) {
    app.powerUps = localStorage.getItem("concrete.powerups") === "1";
    this.load();
    this.root = document.createElement("div");
    this.root.id = "dev";
    document.body.appendChild(this.root);
    this.build();
    window.addEventListener("keydown", (e) => this.hotkey(e));
  }

  static readonly SCALES = [0.1, 0.25, 0.5, 0.75, 1, 1.25, 1.5, 2];

  private save(): void {
    try {
    localStorage.setItem("concrete.dev", JSON.stringify({ enabled: this.enabled, overlays: this.overlays, timeScale: this.timeScale }));
    localStorage.setItem("concrete.tuning", JSON.stringify(this.app.tuning));
    localStorage.setItem("concrete.ratings", JSON.stringify(this.ratings));
    try {
      localStorage.setItem("concrete.seen", JSON.stringify(this.seen));
      localStorage.setItem("concrete.hardness", JSON.stringify(this.hardness));
    } catch { /* storage full */ }
    } catch {
      /* storage unavailable (e.g. sandboxed preview): settings just won't persist */
    }
  }

  private load(): void {
    try {
      const d = JSON.parse(localStorage.getItem("concrete.dev") ?? "{}");
      if (d.overlays) this.overlays = { ...this.overlays, ...d.overlays };
      // Speed always starts at 1x; the panel opens closed.
      this.enabled = false;
      const t = JSON.parse(localStorage.getItem("concrete.tuning") ?? "{}");
      for (const k of Object.keys(DEFAULT_TUNING) as (keyof Tuning)[]) if (typeof t[k] === "number") this.app.tuning[k] = t[k];
      this.ratings = JSON.parse(localStorage.getItem("concrete.ratings") ?? "[]");
      this.seen = JSON.parse(localStorage.getItem("concrete.seen") ?? "[]");
      this.hardness = JSON.parse(localStorage.getItem("concrete.hardness") ?? "{}");
      // Chunks rated before the review list existed show up in it too.
      for (const r of this.ratings) if (!this.seen.some((x) => x.hash === r.hash)) { const { good: _g, ...rec } = r; this.seen.push(rec); }
    } catch {
      /* fresh start */
    }
  }

  toggle(): void {
    this.open = !this.open;
    // Closing the panel turns every beta tool off: normal speed, no HUD, no overlays.
    this.enabled = this.open;
    if (!this.open) {
      this.timeScale = 1;
      this.paused = false;
    }
    this.root.style.display = this.open ? "block" : "none";
    this.save();
  }

  setScale(s: number): void {
    this.timeScale = s;
    this.refresh();
    this.save();
  }

  private hotkey(e: KeyboardEvent): void {
    if ((e.target as HTMLElement)?.tagName === "INPUT" && (e.target as HTMLInputElement).type === "text") return;
    if (e.code === "F2") {
      this.openEditor();
      e.preventDefault();
      return;
    }
    if (e.code === "Backquote" || e.code === "F1") {
      this.toggle();
      e.preventDefault();
      return;
    }
    if (!this.enabled || this.app.screen !== "run") return;
    const i = DevPanel.SCALES.indexOf(this.timeScale);
    switch (e.code) {
      case "Minus": this.setScale(DevPanel.SCALES[Math.max(0, (i < 0 ? 4 : i) - 1)]); break;
      case "Equal": this.setScale(DevPanel.SCALES[Math.min(DevPanel.SCALES.length - 1, (i < 0 ? 4 : i) + 1)]); break;
      case "Digit0": this.setScale(1); break;
      case "Comma": this.paused = !this.paused; this.refresh(); break;
      case "Period": this.stepRequests++; this.paused = true; this.refresh(); break;
      case "KeyR": this.restartSection(); break;
      case "KeyT": this.startReplay(); break;
      default: return;
    }
    e.preventDefault();
  }

  restartSection(): void {
    const run = this.app.run;
    if (!run) return;
    this.replay = null;
    run.restartSection(run.sectionStart ?? run.currentPiece);
  }

  startReplay(): void {
    const run = this.app.run;
    if (!run || !run.sectionStart || !this.recording.length) return;
    const rec = this.recording;
    run.restartSection(run.sectionStart);
    this.replay = rec;
    this.replayIndex = 0;
    this.lastRestarts = run.restarts;
  }

  /** Called every tick with the live input; returns the input the game should actually use. */
  filterInput(live: Input): Input {
    const run = this.app.run;
    if (run && run.restarts !== this.lastRestarts) {
      this.lastRestarts = run.restarts;
      if (!this.replay) this.recording = [];
    }
    if (this.replay && run && this.app.screen === "run") {
      if (this.replayIndex < this.replay.length) {
        const inp = { ...this.replay[this.replayIndex++] };
        inp.pause = live.pause;
        return inp;
      }
      this.recording = this.replay;
      this.replay = null;
    }
    if (this.app.screen === "run") this.recording.push({ ...live, rateGood: false, rateBad: false, pause: false });
    return live;
  }

  collect(): void {
    const run = this.app.run;
    if (run && run.seen.length) {
      for (const r of run.seen) {
        this.seen = this.seen.filter((x) => x.hash !== r.hash);
        this.seen.unshift(r);
      }
      run.seen.length = 0;
      this.seen.length = Math.min(this.seen.length, 300);
      this.reviewDirty = true;
      this.save();
      this.refresh();
    }
    if (run && run.ratings.length) {
      for (const r of run.ratings) this.ratings = this.ratings.filter((x) => x.hash !== r.hash);
      this.ratings.push(...run.ratings);
      this.reviewDirty = true;
      run.ratings.length = 0;
      this.save();
      this.refresh();
    }
  }

  private ratingOf(hash: string): RatingEvent | undefined {
    for (let i = this.ratings.length - 1; i >= 0; i--) if (this.ratings[i].hash === hash) return this.ratings[i];
    return undefined;
  }

  private rateRecord(r: ChunkRecord, good: boolean): void {
    this.ratings = this.ratings.filter((x) => x.hash !== r.hash);
    this.ratings.push({ good, ...r });
    this.save();
    this.reviewDirty = true;
    this.refresh();
  }

  /** The chunk review list: a picture of each chunk you've played, with rate and playtest buttons. */
  private renderReview(): void {
    const box = this.reviewBox;
    if (!box || !this.reviewDirty) return;
    this.reviewDirty = false;
    box.innerHTML = "";
    const list = this.seen.filter((r) => {
      const rt = this.ratingOf(r.hash);
      return this.reviewFilter === "all" || (this.reviewFilter === "unrated" ? !rt : this.reviewFilter === "good" ? rt?.good : rt && !rt.good);
    });
    if (!list.length) {
      const d = document.createElement("div"); d.className = "hint";
      d.textContent = this.seen.length ? "Nothing in this filter." : "Play a run: every chunk you pass is saved here.";
      box.appendChild(d);
      return;
    }
    for (const r of list.slice(0, 120)) {
      const row = document.createElement("div");
      row.style.cssText = "border-top:1px solid #333;padding:4px 0";
      const cv = document.createElement("canvas");
      const k = 3, rows = 17;
      cv.width = r.width * k; cv.height = rows * k;
      cv.style.cssText = "display:block;background:#bbb;max-width:100%;image-rendering:pixelated";
      const g = cv.getContext("2d")!;
      const tiles = decodeB64(r.tiles);
      for (let c = 0; c < r.width; c++) for (let y = 0; y < rows; y++) {
        const t = tiles[c * rows + y];
        if (!t) continue;
        g.fillStyle = t === 1 ? "#000" : t === 2 ? "#c00" : "#444";
        g.fillRect(c * k, y * k, k, t === 3 ? 1 : k);
      }
      g.fillStyle = "#fff";
      for (const e of r.enemies) g.fillRect(e.col * k, e.row * k, k, k);
      row.appendChild(cv);
      const rt = this.ratingOf(r.hash);
      const info = document.createElement("div");
      info.textContent = `${r.seed} Z${r.zone}.${r.index} · generator diff ${r.difficulty.toFixed(2)} · ${rt ? (rt.good ? "GOOD" : "BAD") : "unrated"}`;
      row.appendChild(info);
      const mk = (t: string, fn: () => void) => { const bt = document.createElement("button"); bt.textContent = t; bt.onclick = fn; row.appendChild(bt); };
      mk("Good", () => this.rateRecord(r, true));
      mk("Bad", () => this.rateRecord(r, false));
      mk("Playtest", () => this.playtest(r));
      const sel = document.createElement("select");
      sel.add(new Option("Difficulty –", "0"));
      for (let i = 1; i <= 10; i++) sel.add(new Option(`Difficulty ${i}`, String(i)));
      sel.value = String(this.hardness[r.hash] ?? 0);
      sel.onchange = () => {
        const v = +sel.value;
        if (v) this.hardness[r.hash] = v; else delete this.hardness[r.hash];
        this.save();
      };
      row.appendChild(sel);
      box.appendChild(row);
    }
  }

  refresh(): void {
    const run = this.app.run;
    this.renderReview();
    if (this.status) this.status.textContent = `speed x${this.timeScale}${this.paused ? " · paused" : ""}${this.replay ? " · replaying" : ""}${run ? ` · seed ${run.seed}` : ""}`;
    if (this.ratingCount) {
      const good = this.ratings.filter((r) => r.good).length;
      this.ratingCount.textContent = `${this.ratings.length} rated (${good} good, ${this.ratings.length - good} bad)`;
    }
  }

  private build(): void {
    const r = this.root;
    r.style.display = "none";
    r.innerHTML = "";
    const h = (tag: string, text = "", parent: HTMLElement = r) => {
      const el = document.createElement(tag);
      el.textContent = text;
      parent.appendChild(el);
      return el;
    };
    const button = (text: string, fn: () => void, parent: HTMLElement) => {
      const b = h("button", text, parent) as HTMLButtonElement;
      b.onclick = () => { fn(); b.blur(); };
      return b;
    };
    const check = (label: string, get: () => boolean, set: (v: boolean) => void, parent: HTMLElement) => {
      const l = h("label", "", parent);
      const c = document.createElement("input");
      c.type = "checkbox";
      c.checked = get();
      c.onchange = () => { set(c.checked); this.save(); c.blur(); };
      l.prepend(c);
      l.append(" " + label);
    };
    const textInput = (placeholder: string, parent: HTMLElement, width = "80px") => {
      const i = document.createElement("input");
      i.type = "text";
      i.placeholder = placeholder;
      i.style.width = width;
      i.onfocus = () => this.onFocusText(true);
      i.onblur = () => this.onFocusText(false);
      parent.appendChild(i);
      return i;
    };

    h("h3", "CONCRETE · BETA TOOLS");
    button("Open map builder  (F2)", () => this.openEditor(), h("div"));
    this.status = h("div") as HTMLSpanElement;
    this.status.className = "status";

    h("h4", "Game settings");
    check("Power-ups (items after bosses, free pick-ups in flight)", () => this.app.powerUps, (v) => {
      this.app.powerUps = v;
      localStorage.setItem("concrete.powerups", v ? "1" : "0");
    }, h("div"));
    h("div", "Takes effect from the next run.");
    {
      const row = h("div");
      const lab = document.createElement("label");
      lab.textContent = "Flight speed gain per level ";
      const inp = document.createElement("input");
      inp.type = "number"; inp.min = "0"; inp.max = "100"; inp.step = "1"; inp.style.width = "60px";
      inp.value = String(this.app.tuning.flightSpeedStep);
      inp.onchange = () => { this.app.tuning.flightSpeedStep = Math.max(0, +inp.value || 0); this.save(); };
      lab.appendChild(inp);
      row.appendChild(lab);
      h("div", "Default 10. Applies right away (the current level ramps by the new amount).");
    }
    {
      const row = h("div");
      const lab = document.createElement("label");
      lab.textContent = "Ninja speed % ";
      const inp = document.createElement("input");
      inp.type = "number"; inp.min = "10"; inp.max = "300"; inp.step = "5"; inp.style.width = "60px";
      inp.value = String(Math.round(this.app.tuning.ninjaPace * 100));
      inp.onchange = () => { this.app.tuning.ninjaPace = Math.max(0.1, Math.min(3, (+inp.value || 100) / 100)); this.save(); };
      lab.appendChild(inp);
      row.appendChild(lab);
      h("div", "Default 100. Applies right away; new levels are also checked as clearable at this pace (set it near or above your run speed and some may come out flat).");
    }

    h("h4", "Character model (beta: pick one)");
    const cm = h("div");
    Renderer.CHAR_STYLES.forEach((label, i) =>
      button(label, () => { this.charStyle = i; localStorage.setItem("concrete.char2", String(i)); this.refresh(); }, cm));

    h("h4", "Speed");
    const sp = h("div");
    for (const s of DevPanel.SCALES) button(`${s}x`, () => this.setScale(s), sp);
    const pp = h("div");
    button("Pause / resume  ( , )", () => { this.paused = !this.paused; this.refresh(); }, pp);
    button("Step frame  ( . )", () => { this.stepRequests++; this.paused = true; this.refresh(); }, pp);
    h("div", "Keys: - / = slower / faster, 0 = normal").className = "hint";

    h("h4", "Practice a section");
    const pr = h("div");
    const seedIn = textInput("SEED", pr);
    const zoneIn = document.createElement("select");
    for (let z = 0; z < 6; z++) zoneIn.add(new Option(`Zone ${z + 1}`, String(z)));
    pr.appendChild(zoneIn);
    const secIn = document.createElement("select");
    ZONE_LAYOUT.forEach((k, i) => secIn.add(new Option(`${i}: ${k === "chunk" ? "chunk" : k === "mini" ? "mini-boss" : "BOSS"}`, String(i))));
    pr.appendChild(secIn);
    const pr2 = h("div");
    const routeIn = textInput("route e.g. 2R-4S", pr2, "120px");
    const clsIn = document.createElement("select");
    clsIn.add(new Option("Blade", "blade"));
    clsIn.add(new Option("Ranger", "ranger"));
    pr2.appendChild(clsIn);
    button("Go", () => {
      const choices: Choice[] = routeIn.value.split(/[-,\s]+/).filter(Boolean).map((s) => ({ themeIndex: Math.min(THEMES.length - 1, parseInt(s, 10) || 0), risky: /r/i.test(s) }));
      this.app.cls = clsIn.value as "blade" | "ranger";
      this.app.startRun(seedIn.value || this.app.run?.seed || "", choices);
      this.app.run!.skipToSection(parseInt(zoneIn.value, 10), parseInt(secIn.value, 10));
      this.app.run!.dev = { ...this.app.run!.dev, ...this.devFlags };
      this.recording = [];
      this.refresh();
    }, pr2);
    button("Use current", () => {
      const run = this.app.run, pc = run?.currentPiece;
      if (!run || !pc) return;
      seedIn.value = run.seed;
      zoneIn.value = String(pc.zone);
      secIn.value = String(pc.index);
      routeIn.value = run.choices.map((c) => `${c.themeIndex}${c.risky ? "R" : "S"}`).join("-");
      clsIn.value = run.cls;
    }, pr2);
    const pr3 = h("div");
    button("Restart section  (R)", () => this.restartSection(), pr3);
    button("Replay last attempt  (T)", () => this.startReplay(), pr3);
    check("Loop section (restart on death / clear)", () => this.devFlags.loopSection, (v) => { this.devFlags.loopSection = v; this.applyFlags(); }, h("div"));
    check("God mode (no damage)", () => this.devFlags.god, (v) => { this.devFlags.god = v; this.applyFlags(); }, h("div"));
    const so = h("div");
    h("span", "Scroll speed override ", so);
    const range = document.createElement("input");
    range.type = "range"; range.min = "0"; range.max = "200"; range.value = "0";
    const rv = h("span", " auto", so);
    range.oninput = () => { this.devFlags.scrollOverride = +range.value; rv.textContent = +range.value ? ` ${range.value}px/s` : " auto"; this.applyFlags(); };
    so.insertBefore(range, rv);

    h("h4", "Overlays");
    const ov = h("div");
    check("Validator route ghost", () => this.overlays.route, (v) => (this.overlays.route = v), ov);
    check("Hitboxes", () => this.overlays.hitboxes, (v) => (this.overlays.hitboxes = v), ov);
    check("Chunk borders + info", () => this.overlays.chunkInfo, (v) => (this.overlays.chunkInfo = v), ov);

    h("h4", "Chunk library (beta)");
    this.ratingCount = h("div") as HTMLSpanElement;
    h("div", "Rate the chunk you're in: ] good, [ bad").className = "hint";
    const cr = h("div");
    button("Export ratings JSON", () => {
      const blob = new Blob([JSON.stringify({ version: 1, ratings: this.ratings.map((r) => ({ ...r, hardness: this.hardness[r.hash] })), hardness: this.hardness }, null, 2)], { type: "application/json" });
      const a = document.createElement("a");
      a.href = URL.createObjectURL(blob);
      a.download = `concrete-chunk-ratings-${Date.now()}.json`;
      a.click();
    }, cr);
    button("Copy ratings JSON", () => void navigator.clipboard.writeText(JSON.stringify({ version: 1, ratings: this.ratings.map((r) => ({ ...r, hardness: this.hardness[r.hash] })), hardness: this.hardness }, null, 2)).catch(() => {}), cr);
    let armed = 0;
    const clear = button("Clear", () => {
      if (Date.now() - armed > 3000) { armed = Date.now(); clear.textContent = "Click again to clear"; return; }
      this.ratings = []; this.save(); this.refresh(); clear.textContent = "Clear";
    }, cr);

    h("h4", "Chunk review");
    h("div", "Every chunk you play is saved here (latest 300). Review them any time, even from the title screen.").className = "hint";
    const rf = h("div");
    (["unrated", "good", "bad", "all"] as const).forEach((f) => button(f[0].toUpperCase() + f.slice(1), () => { this.reviewFilter = f; this.reviewDirty = true; this.refresh(); }, rf));
    this.reviewBox = h("div");
    this.reviewBox.style.cssText = "max-height:340px;overflow-y:auto";
    this.reviewDirty = true;

    h("h4", "Movement tuning (live)");
    const tu = h("div");
    tu.className = "tuning";
    for (const k of Object.keys(DEFAULT_TUNING) as (keyof Tuning)[]) {
      const row = h("div", "", tu);
      h("span", k, row);
      const def = DEFAULT_TUNING[k];
      const i = document.createElement("input");
      i.type = "number";
      i.step = def >= 100 ? "10" : def >= 10 ? "1" : "0.05";
      i.value = String(this.app.tuning[k]);
      i.onchange = () => { this.app.tuning[k] = +i.value; this.save(); };
      row.appendChild(i);
    }
    const tb = h("div");
    button("Reset tuning", () => { Object.assign(this.app.tuning, DEFAULT_TUNING); this.save(); this.build(); this.root.style.display = "block"; }, tb);
    button("Copy tuning JSON", () => void navigator.clipboard.writeText(JSON.stringify(this.app.tuning, null, 2)), tb);
    h("div", "Tuning changes apply to newly built zones' validation too, so restart the run after big changes.").className = "hint";
    this.refresh();
  }

  /** Set by main: opens the map builder. */
  openEditor: () => void = () => {};

  devFlags = { god: false, loopSection: false, scrollOverride: 0 };
  private applyFlags(): void {
    if (this.app.run) this.app.run.dev = { ...this.devFlags };
  }

  /** Keep flags on new runs. */
  onNewRun(): void {
    this.applyFlags();
    this.recording = [];
    this.replay = null;
    this.refresh();
  }
}

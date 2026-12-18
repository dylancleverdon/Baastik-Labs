/**
 * Music is yours: drop files into /music and list them in music/tracks.json (see music/README.md).
 * Missing tracks are simply silent. Sound effects are tiny placeholder synth blips.
 */
type TrackMap = Record<string, string>;

export class WebAudio {
  private ctx: AudioContext | null = null;
  private tracks: TrackMap = {};
  /** Display names from tracks.json "names" (else the key). */
  names: Record<string, string> = {};
  private current: { key: string; el: HTMLAudioElement } | null = null;
  musicVolume = 0.7;
  sfxVolume = 0.5;

  async loadManifest(base = "music/"): Promise<void> {
    try {
      const r = await fetch(base + "tracks.json");
      if (!r.ok) return;
      const raw = (await r.json()) as Record<string, unknown>;
      for (const [k, v] of Object.entries(raw)) if (typeof v === "string" && v) this.tracks[k] = base + v;
      if (raw.names && typeof raw.names === "object") this.names = { ...(raw.names as Record<string, string>) };
    } catch {
      /* no music folder: silent */
    }
  }

  /** Browsers hold back sound until the first key or tap: start the current song then. */
  resumeMusic(): void {
    const el = this.current?.el;
    if (el && el.paused) void el.play().catch(() => {});
  }

  /** Song keys available, in tracks.json order. */
  get songKeys(): string[] { return Object.keys(this.tracks); }

  private ensure(): AudioContext | null {
    if (!this.ctx) {
      try { this.ctx = new AudioContext(); } catch { return null; }
    }
    if (this.ctx.state === "suspended") void this.ctx.resume();
    return this.ctx;
  }

  /** Player volume settings, 0-10 each. */
  setVolumes(music: number, sfx: number): void {
    const m = 0.85 * Math.max(0, Math.min(10, music)) / 10;
    this.sfxVolume = 0.6 * Math.max(0, Math.min(10, sfx)) / 10;
    if (m === this.musicVolume) return;
    this.musicVolume = m;
    const cur = this.current?.el;
    if (cur && !this.fading.some((f) => f.el === cur)) cur.volume = m;
    for (const f of this.fading) if (f.el === cur) f.to = m;
  }

  /** Seconds a crossfade between two songs takes. */
  fadeSeconds = 2;
  private fading: { el: HTMLAudioElement; from: number; to: number; t0: number }[] = [];
  private fadeTimer: ReturnType<typeof setInterval> | null = null;

  /**
   * Play the first key in the list that has a track; keeps playing if already on it.
   * Your songs share one length and tempo, so a new song starts at the same point the old one
   * had reached and the two crossfade: the music never jumps back to bar one.
   */
  music(keys: string[]): void {
    const key = keys.find((k) => this.tracks[k]);
    if (this.current?.key === key) return;
    const old = this.current;
    if (old) this.fade(old.el, 0);
    this.current = null;
    if (!key) return;
    const el = new Audio(this.tracks[key]);
    el.loop = true;
    el.volume = 0;
    const prev = old?.el;
    const start = () => {
      if (this.current?.el !== el) return;
      // The game-over song is its own piece: it starts from the top instead of in step.
      const at = prev && key !== "gameover" && old?.key !== "gameover" ? prev.currentTime : 0;
      if (at > 0 && Number.isFinite(el.duration) && el.duration > 0) el.currentTime = at % el.duration;
      void el.play().catch(() => {});
      this.fade(el, this.musicVolume);
    };
    this.current = { key, el };
    if (el.readyState >= 1) start(); else el.addEventListener("loadedmetadata", start, { once: true });
  }

  /** Ramp a song's volume to a target over fadeSeconds (pausing it once silent). */
  private fade(el: HTMLAudioElement, to: number): void {
    this.fading = this.fading.filter((f) => f.el !== el);
    this.fading.push({ el, from: el.volume, to, t0: performance.now() });
    if (this.fadeTimer) return;
    this.fadeTimer = setInterval(() => {
      const now = performance.now();
      this.fading = this.fading.filter((f) => {
        const k = Math.min(1, (now - f.t0) / (this.fadeSeconds * 1000));
        f.el.volume = Math.max(0, Math.min(1, f.from + (f.to - f.from) * k));
        if (k < 1) return true;
        if (f.to === 0) f.el.pause();
        return false;
      });
      if (!this.fading.length && this.fadeTimer) { clearInterval(this.fadeTimer); this.fadeTimer = null; }
    }, 30);
  }

  sfx(name: string): void {
    const ctx = this.ensure();
    if (!ctx || this.sfxVolume <= 0) return;
    const p = SFX[name];
    if (!p) return;
    const t = ctx.currentTime;
    const o = ctx.createOscillator();
    const g = ctx.createGain();
    o.type = p.type;
    o.frequency.setValueAtTime(p.f0, t);
    o.frequency.exponentialRampToValueAtTime(Math.max(20, p.f1), t + p.dur);
    g.gain.setValueAtTime(p.vol * this.sfxVolume, t);
    g.gain.exponentialRampToValueAtTime(0.0001, t + p.dur);
    o.connect(g).connect(ctx.destination);
    o.start(t);
    o.stop(t + p.dur + 0.02);
  }
}

const SFX: Record<string, { type: OscillatorType; f0: number; f1: number; dur: number; vol: number }> = {
  jump: { type: "square", f0: 300, f1: 620, dur: 0.09, vol: 0.12 },
  dash: { type: "sawtooth", f0: 900, f1: 120, dur: 0.12, vol: 0.1 },
  slash: { type: "triangle", f0: 1200, f1: 300, dur: 0.07, vol: 0.18 },
  shoot: { type: "square", f0: 1400, f1: 700, dur: 0.05, vol: 0.08 },
  pogo: { type: "square", f0: 500, f1: 1100, dur: 0.08, vol: 0.12 },
  stomp: { type: "square", f0: 200, f1: 700, dur: 0.1, vol: 0.14 },
  kill: { type: "sawtooth", f0: 600, f1: 80, dur: 0.15, vol: 0.12 },
  hurt: { type: "sawtooth", f0: 220, f1: 50, dur: 0.3, vol: 0.2 },
  bosshit: { type: "square", f0: 160, f1: 60, dur: 0.18, vol: 0.2 },
  explode: { type: "sawtooth", f0: 120, f1: 30, dur: 0.35, vol: 0.15 },
  enemyshot: { type: "sine", f0: 800, f1: 400, dur: 0.08, vol: 0.05 },
  menu: { type: "square", f0: 700, f1: 700, dur: 0.04, vol: 0.06 },
  start: { type: "square", f0: 400, f1: 1600, dur: 0.25, vol: 0.12 },
  door: { type: "triangle", f0: 300, f1: 900, dur: 0.4, vol: 0.15 },
  dead: { type: "sawtooth", f0: 300, f1: 30, dur: 0.9, vol: 0.2 },
  airjump: { type: "square", f0: 450, f1: 900, dur: 0.09, vol: 0.12 },
  shield: { type: "triangle", f0: 1400, f1: 500, dur: 0.25, vol: 0.18 },
  count: { type: "square", f0: 440, f1: 440, dur: 0.12, vol: 0.12 },
  go: { type: "square", f0: 880, f1: 880, dur: 0.3, vol: 0.14 },
  shieldup: { type: "sine", f0: 700, f1: 1400, dur: 0.15, vol: 0.08 },
  item: { type: "triangle", f0: 500, f1: 1500, dur: 0.35, vol: 0.15 },
  rategood: { type: "sine", f0: 600, f1: 1200, dur: 0.12, vol: 0.12 },
  ratebad: { type: "sine", f0: 600, f1: 200, dur: 0.12, vol: 0.12 },
};

/**
 * Music is yours: drop files into /music and list them in music/tracks.json (see music/README.md).
 * Missing tracks are simply silent. Sound effects are tiny placeholder synth blips.
 */
type TrackMap = Record<string, string>;

export class WebAudio {
  private ctx: AudioContext | null = null;
  private tracks: TrackMap = {};
  private current: { key: string; el: HTMLAudioElement } | null = null;
  musicVolume = 0.7;
  sfxVolume = 0.5;

  async loadManifest(base = "music/"): Promise<void> {
    try {
      const r = await fetch(base + "tracks.json");
      if (!r.ok) return;
      const raw = (await r.json()) as TrackMap;
      for (const [k, v] of Object.entries(raw)) if (typeof v === "string" && v) this.tracks[k] = base + v;
    } catch {
      /* no music folder: silent */
    }
  }

  private ensure(): AudioContext | null {
    if (!this.ctx) {
      try { this.ctx = new AudioContext(); } catch { return null; }
    }
    if (this.ctx.state === "suspended") void this.ctx.resume();
    return this.ctx;
  }

  /** Play the first key in the list that has a track; keeps playing if already on it. */
  music(keys: string[]): void {
    const key = keys.find((k) => this.tracks[k]);
    if (!key) {
      if (this.current) { this.fadeOut(this.current.el); this.current = null; }
      return;
    }
    if (this.current?.key === key) return;
    if (this.current) this.fadeOut(this.current.el);
    const el = new Audio(this.tracks[key]);
    el.loop = true;
    el.volume = 0;
    void el.play().catch(() => {});
    this.current = { key, el };
    const step = () => {
      if (this.current?.el !== el) return;
      el.volume = Math.min(this.musicVolume, el.volume + 0.05);
      if (el.volume < this.musicVolume) setTimeout(step, 50);
    };
    step();
  }

  private fadeOut(el: HTMLAudioElement): void {
    const step = () => {
      el.volume = Math.max(0, el.volume - 0.07);
      if (el.volume > 0) setTimeout(step, 50); else el.pause();
    };
    step();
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
  shieldup: { type: "sine", f0: 700, f1: 1400, dur: 0.15, vol: 0.08 },
  item: { type: "triangle", f0: 500, f1: 1500, dur: 0.35, vol: 0.15 },
  rategood: { type: "sine", f0: 600, f1: 1200, dur: 0.12, vol: 0.12 },
  ratebad: { type: "sine", f0: 600, f1: 200, dur: 0.12, vol: 0.12 },
};

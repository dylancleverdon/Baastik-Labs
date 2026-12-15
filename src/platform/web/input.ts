import { emptyInput, type Input } from "../../core/input";

export type Action = "left" | "right" | "up" | "down" | "jump" | "attack" | "dash";

export const ACTIONS: Action[] = ["left", "right", "up", "down", "jump", "attack", "dash"];
export const DEFAULT_KEYS: Record<string, Action> = {
  ArrowLeft: "left", KeyA: "left",
  ArrowRight: "right", KeyD: "right",
  ArrowUp: "up", KeyW: "up",
  ArrowDown: "down", KeyS: "down",
  Space: "jump", KeyZ: "jump",
  KeyX: "attack", KeyK: "attack",
  KeyC: "dash", KeyJ: "dash", ShiftLeft: "dash", ShiftRight: "dash",
};
const STORE = "concrete.keys";
function loadKeys(): Record<string, Action> {
  try { const k = JSON.parse(localStorage.getItem(STORE) || "null"); if (k && typeof k === "object") return k; } catch { /* default */ }
  return { ...DEFAULT_KEYS };
}
let KEYS: Record<string, Action> = loadKeys();

/** Short label for a key code ("KeyJ" -> "J", "ArrowLeft" -> "←"). */
export function keyLabel(code: string): string {
  const arrows: Record<string, string> = { ArrowLeft: "←", ArrowRight: "→", ArrowUp: "↑", ArrowDown: "↓" };
  if (arrows[code]) return arrows[code];
  if (code.startsWith("Key")) return code.slice(3);
  if (code.startsWith("Digit")) return code.slice(5);
  return code.replace(/(Left|Right)$/, "").toUpperCase();
}

/**
 * Keyboard + gamepad. Presses are latched between ticks so a tap shorter than a tick still
 * registers (important for responsiveness at any frame rate or time scale).
 */
export class WebInput {
  private held = new Set<Action>();
  private pressed = new Set<Action>();
  private menu = { up: false, down: false, left: false, right: false, confirm: false, back: false, pause: false, backspace: false, rateGood: false, rateBad: false };
  private text = "";
  private padPrev: boolean[] = [];
  private padAxisPrev = { x: 0, y: 0 };
  /** Set when a text field in the dev panel has focus, so typing there doesn't play the game. */
  suspended = false;
  /** When set, the next key press is bound to this action instead of being played. */
  private capture: ((code: string | null) => void) | null = null;

  /** Bind the next key pressed to `action` (Escape cancels). */
  rebind(action: Action, done: () => void): void {
    this.capture = (code) => {
      if (code) {
        for (const k of Object.keys(KEYS)) if (KEYS[k] === action || k === code) delete KEYS[k];
        KEYS[code] = action;
        localStorage.setItem(STORE, JSON.stringify(KEYS));
      }
      this.held.clear();
      done();
    };
  }

  resetKeys(): void {
    KEYS = { ...DEFAULT_KEYS };
    localStorage.removeItem(STORE);
  }

  /** Key labels per action, for the controls screen. */
  bindings(): Record<string, string> {
    const out: Record<string, string> = {};
    for (const a of ACTIONS) out[a] = Object.keys(KEYS).filter((k) => KEYS[k] === a).map(keyLabel).filter((v, i, l) => l.indexOf(v) === i).join(" / ") || "—";
    return out;
  }

  constructor(target: Window) {
    target.addEventListener("keydown", (e) => {
      if (this.suspended) return;
      if (this.capture) {
        e.preventDefault();
        if (e.repeat) return;
        const cb = this.capture;
        this.capture = null;
        cb(e.code === "Escape" ? null : e.code);
        return;
      }
      const a = KEYS[e.code];
      if (a) {
        if (!e.repeat) this.pressed.add(a);
        this.held.add(a);
      }
      switch (e.code) {
        case "ArrowUp": this.menu.up = true; break;
        case "ArrowDown": this.menu.down = true; break;
        case "ArrowLeft": this.menu.left = true; break;
        case "ArrowRight": this.menu.right = true; break;
        case "Enter": case "NumpadEnter": this.menu.confirm = true; break;
        case "Space": if (!e.repeat) this.menu.confirm = true; break;
        case "Escape": case "KeyP": if (!e.repeat) { this.menu.pause = true; this.menu.back = true; } break;
        case "Backspace": this.menu.backspace = true; break;
        case "BracketRight": this.menu.rateGood = true; break;
        case "BracketLeft": this.menu.rateBad = true; break;
      }
      if (e.key.length === 1 && /[a-z0-9]/i.test(e.key)) this.text += e.key;
      if (a || e.code === "Space" || e.code.startsWith("Arrow") || e.code === "Backspace") e.preventDefault();
    });
    target.addEventListener("keyup", (e) => {
      const a = KEYS[e.code];
      if (a) this.held.delete(a);
    });
    target.addEventListener("blur", () => this.held.clear());
  }

  /** On-screen (touch) buttons feed the same held/pressed state as keys. */
  virtualDown(a: Action): void {
    if (!this.held.has(a)) this.pressed.add(a);
    this.held.add(a);
    if (a === "up") this.menu.up = true;
    if (a === "down") this.menu.down = true;
    if (a === "left") this.menu.left = true;
    if (a === "right") this.menu.right = true;
    if (a === "jump") this.menu.confirm = true;
  }

  virtualUp(a: Action): void {
    this.held.delete(a);
  }

  virtualPause(): void {
    this.menu.pause = true;
    this.menu.back = true;
  }

  poll(): Input {
    const inp = emptyInput();
    const pad = this.pollPad();
    for (const a of ["left", "right", "up", "down", "jump", "attack", "dash"] as Action[]) {
      inp[a] = this.held.has(a) || pad.held.has(a);
    }
    inp.jumpPressed = this.pressed.has("jump") || pad.pressed.has("jump");
    inp.attackPressed = this.pressed.has("attack") || pad.pressed.has("attack");
    inp.dashPressed = this.pressed.has("dash") || pad.pressed.has("dash");
    inp.menuUp = this.menu.up || pad.menu.up;
    inp.menuDown = this.menu.down || pad.menu.down;
    inp.menuLeft = this.menu.left || pad.menu.left;
    inp.menuRight = this.menu.right || pad.menu.right;
    inp.confirm = this.menu.confirm || pad.menu.confirm;
    inp.back = this.menu.back || pad.menu.back;
    inp.pause = this.menu.pause || pad.menu.pause;
    inp.backspace = this.menu.backspace;
    inp.rateGood = this.menu.rateGood;
    inp.rateBad = this.menu.rateBad;
    inp.text = this.text;
    this.pressed.clear();
    for (const k of Object.keys(this.menu) as (keyof typeof this.menu)[]) this.menu[k] = false;
    this.text = "";
    return inp;
  }

  /** Standard-mapping gamepad: A jump, X/Y attack, B/RB dash, Start pause, d-pad or left stick. */
  private pollPad() {
    const held = new Set<Action>(), pressed = new Set<Action>();
    const menu = { up: false, down: false, left: false, right: false, confirm: false, back: false, pause: false };
    const pads = navigator.getGamepads ? navigator.getGamepads() : [];
    const gp = Array.from(pads).find((p) => p && p.connected);
    if (!gp) return { held, pressed, menu };
    const btn = (i: number) => !!gp.buttons[i]?.pressed;
    const edge = (i: number) => btn(i) && !this.padPrev[i];
    const ax = gp.axes[0] ?? 0, ay = gp.axes[1] ?? 0;
    const dz = 0.35;
    if (btn(14) || ax < -dz) held.add("left");
    if (btn(15) || ax > dz) held.add("right");
    if (btn(12) || ay < -dz) held.add("up");
    if (btn(13) || ay > dz) held.add("down");
    if (btn(0)) held.add("jump");
    if (btn(2) || btn(3)) held.add("attack");
    if (btn(1) || btn(5) || btn(7)) held.add("dash");
    if (edge(0)) pressed.add("jump");
    if (edge(2) || edge(3)) pressed.add("attack");
    if (edge(1) || edge(5) || edge(7)) pressed.add("dash");
    const sx = ax < -0.5 ? -1 : ax > 0.5 ? 1 : 0, sy = ay < -0.5 ? -1 : ay > 0.5 ? 1 : 0;
    menu.up = edge(12) || (sy === -1 && this.padAxisPrev.y !== -1);
    menu.down = edge(13) || (sy === 1 && this.padAxisPrev.y !== 1);
    menu.left = edge(14) || (sx === -1 && this.padAxisPrev.x !== -1);
    menu.right = edge(15) || (sx === 1 && this.padAxisPrev.x !== 1);
    menu.confirm = edge(0);
    menu.back = edge(1);
    menu.pause = edge(9);
    this.padAxisPrev = { x: sx, y: sy };
    this.padPrev = gp.buttons.map((b) => b.pressed);
    return { held, pressed, menu };
  }
}

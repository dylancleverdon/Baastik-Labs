import type { Action, WebInput } from "./input";

/**
 * On-screen controls for phones and tablets: a d-pad on the left, jump / attack / dash on the
 * right, pause top-right. Multi-touch, and each button tracks its own pointer so you can hold
 * a direction while tapping jump. Only shown on touch devices.
 */
export function isTouchDevice(): boolean {
  return "ontouchstart" in window || navigator.maxTouchPoints > 0;
}

export function installTouchControls(input: WebInput): void {
  const root = document.createElement("div");
  root.id = "touch";
  document.body.appendChild(root);

  const button = (label: string, cls: string, down: () => void, up: () => void) => {
    const b = document.createElement("div");
    b.className = `tbtn ${cls}`;
    b.textContent = label;
    const pointers = new Set<number>();
    b.addEventListener("pointerdown", (e) => {
      e.preventDefault();
      b.setPointerCapture(e.pointerId);
      if (!pointers.size) down();
      pointers.add(e.pointerId);
      b.classList.add("on");
    });
    const end = (e: PointerEvent) => {
      if (!pointers.delete(e.pointerId)) return;
      if (!pointers.size) {
        up();
        b.classList.remove("on");
      }
    };
    b.addEventListener("pointerup", end);
    b.addEventListener("pointercancel", end);
    b.addEventListener("lostpointercapture", end);
    root.appendChild(b);
    return b;
  };
  const act = (label: string, cls: string, a: Action) => button(label, cls, () => input.virtualDown(a), () => input.virtualUp(a));

  act("◀", "left", "left");
  act("▶", "right", "right");
  act("▲", "up", "up");
  act("▼", "down", "down");
  act("JUMP", "jump", "jump");
  act("HIT", "attack", "attack");
  act("DASH", "dash", "dash");
  button("II", "pause", () => input.virtualPause(), () => {});

  const style = document.createElement("style");
  style.textContent = `
    html, body { touch-action: none; user-select: none; -webkit-user-select: none; -webkit-touch-callout: none; }
    #touch { position: fixed; inset: 0; pointer-events: none; z-index: 5; }
    .tbtn { position: absolute; pointer-events: auto; display: flex; align-items: center; justify-content: center;
      width: 64px; height: 64px; border-radius: 50%; background: rgba(255,255,255,0.16); border: 2px solid rgba(255,255,255,0.45);
      color: rgba(255,255,255,0.85); font: bold 14px ui-monospace, monospace; touch-action: none; }
    .tbtn.on { background: rgba(255,255,255,0.45); color: #000; }
    .left  { left: 8px;   bottom: 84px; width: 62px; height: 62px; }
    .right { left: 80px;  bottom: 84px; width: 62px; height: 62px; }
    .up    { left: 47px;  bottom: 156px; width: 56px; height: 56px; }
    .down  { left: 47px;  bottom: 18px;  width: 56px; height: 56px; }
    .jump  { right: 10px; bottom: 16px; width: 84px; height: 84px; }
    .attack{ right: 84px; bottom: 86px; width: 60px; height: 60px; }
    .dash  { right: 10px; bottom: 116px; width: 62px; height: 62px; }
    .pause { right: 14px; top: 14px; width: 44px; height: 44px; border-radius: 10px; }
  `;
  document.head.appendChild(style);
}

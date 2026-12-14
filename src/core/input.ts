/**
 * One tick's worth of player input, produced by a platform adapter (keyboard, gamepad, touch...).
 * "Pressed" flags are true only on the tick the button went down; adapters must latch presses
 * that happen between ticks so none are lost.
 */
export interface Input {
  left: boolean;
  right: boolean;
  up: boolean;
  down: boolean;
  jump: boolean;
  attack: boolean;
  dash: boolean;

  jumpPressed: boolean;
  attackPressed: boolean;
  dashPressed: boolean;

  /** Menu navigation (pressed edges). */
  menuUp: boolean;
  menuDown: boolean;
  menuLeft: boolean;
  menuRight: boolean;
  confirm: boolean;
  back: boolean;
  pause: boolean;

  /** Characters typed this tick (for seed entry), and backspace presses. */
  text: string;
  backspace: boolean;

  /** Beta tooling: rate the chunk under the player. */
  rateGood: boolean;
  rateBad: boolean;
}

export function emptyInput(): Input {
  return {
    left: false, right: false, up: false, down: false,
    jump: false, attack: false, dash: false,
    jumpPressed: false, attackPressed: false, dashPressed: false,
    menuUp: false, menuDown: false, menuLeft: false, menuRight: false,
    confirm: false, back: false, pause: false,
    text: "", backspace: false,
    rateGood: false, rateBad: false,
  };
}

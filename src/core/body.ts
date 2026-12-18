import { DT, ROWS, TILE } from "./constants";
import { isSlope, Tile, type TileQuery } from "./tiles";
import type { Tuning } from "./tuning";

/**
 * The player's movement body. This one function is the whole movement model, and the level
 * validator runs exactly this code, so anything it says is reachable really is.
 */
export interface Body {
  x: number;
  y: number;
  w: number;
  h: number;
  vx: number;
  vy: number;
  onGround: boolean;
  facing: 1 | -1;
  coyote: number;
  buffer: number;
  /** Rising from a jump that can still be cut short by releasing the button. */
  jumpCuttable: boolean;
  dashTicks: number;
  dashCooldown: number;
  /** Dash charges ready to use; they refill one at a time on a timer. */
  dashesLeft: number;
  /** Ticks into refilling the next dash charge. */
  dashRecharge: number;
  /** The mid-air double jump was used this time in the air. */
  airDashJumped: boolean;
  airJumpsLeft: number;
  /** Abilities (items can raise these; the validator always uses the base kit). */
  maxDashes: number;
  maxAirJumps: number;
  /** Hold jump while falling to glide. */
  glide: boolean;
  /** Ticks left of ignoring one-way platforms (after dropping through). */
  dropTicks: number;
  /** On a slope: downhill direction (-1 / 1), else 0. */
  slope: number;
}

export interface Controls {
  moveX: -1 | 0 | 1;
  moveY: -1 | 0 | 1;
  jumpHeld: boolean;
  jumpPressed: boolean;
  dashPressed: boolean;
  /** Down was just pressed (drops through a one-way platform). */
  downPressed?: boolean;
}

export interface StepEvents {
  jumped: boolean;
  airJumped: boolean;
  landed: boolean;
  dashed: boolean;
  hitWall: boolean;
}

export const PLAYER_W = 10;
export const PLAYER_H = 14;

export function makeBody(x: number, y: number): Body {
  return {
    x, y, w: PLAYER_W, h: PLAYER_H, vx: 0, vy: 0, onGround: false, facing: 1,
    coyote: 0, buffer: 0, jumpCuttable: false, dashTicks: 0, dashCooldown: 0, dashesLeft: 3, dashRecharge: 0, airDashJumped: false, airJumpsLeft: 0,
    maxDashes: 3, maxAirJumps: 0, glide: false, dropTicks: 0, slope: 0,
  };
}

export function cloneBody(b: Body): Body {
  return { ...b };
}

function approach(v: number, target: number, step: number): number {
  return v < target ? Math.min(v + step, target) : Math.max(v - step, target);
}

/**
 * Slopes: the surface under the body's centre, if it stands on (or just in) a slope tile.
 * Returns [surfaceY, downhillDir] or null.
 */
function slopeUnder(b: Body, world: TileQuery, reach: number, sink = 10): [number, number] | null {
  const cx = b.x + b.w / 2, bottom = b.y + b.h;
  const col = Math.floor(cx / TILE);
  const lx = cx - col * TILE;
  for (let r = Math.floor((bottom - sink) / TILE); r <= Math.floor((bottom + reach) / TILE); r++) {
    const t = world.tileAt(col, r);
    if (!isSlope(t)) continue;
    const surf = r * TILE + (t === Tile.SlopeUp ? TILE - lx : lx);
    if (bottom >= surf - reach && bottom <= surf + sink) return [surf, t === Tile.SlopeUp ? -1 : 1];
  }
  return null;
}

function blocksSide(t: Tile): boolean {
  return t === Tile.Solid;
}

export function overlapsSolid(b: Body, world: TileQuery): boolean {
  const c0 = Math.floor(b.x / TILE), c1 = Math.floor((b.x + b.w - 0.001) / TILE);
  const r0 = Math.floor(b.y / TILE), r1 = Math.floor((b.y + b.h - 0.001) / TILE);
  for (let c = c0; c <= c1; c++) for (let r = r0; r <= r1; r++) if (blocksSide(world.tileAt(c, r))) return true;
  return false;
}

/** True if the body's hurtbox (slightly shrunk, to be fair) touches spikes. */
export function touchesSpikes(b: Body, world: TileQuery): boolean {
  const inset = 3;
  const x0 = b.x + inset, x1 = b.x + b.w - inset, y0 = b.y + inset, y1 = b.y + b.h - 0.5;
  const c0 = Math.floor(x0 / TILE), c1 = Math.floor(x1 / TILE);
  const r0 = Math.floor(y0 / TILE), r1 = Math.floor(y1 / TILE);
  for (let c = c0; c <= c1; c++) {
    for (let r = r0; r <= r1; r++) {
      if (world.tileAt(c, r) !== Tile.Spike) continue;
      // Spikes occupy the lower 10 px of their tile.
      if (y1 > r * TILE + 6) return true;
    }
  }
  return false;
}

function moveX(b: Body, dx: number, world: TileQuery): boolean {
  b.x += dx;
  const r0 = Math.floor(b.y / TILE);
  // A lip of a few px at your feet (the top of a slope) is stepped over, not a wall.
  let r1 = Math.floor((b.y + b.h - 0.001) / TILE);
  if (b.onGround && r1 * TILE > b.y + b.h - 7) r1--;
  if (dx > 0) {
    const c = Math.floor((b.x + b.w - 0.001) / TILE);
    for (let r = r0; r <= r1; r++) if (blocksSide(world.tileAt(c, r))) {
      b.x = c * TILE - b.w;
      return true;
    }
  } else if (dx < 0) {
    const c = Math.floor(b.x / TILE);
    for (let r = r0; r <= r1; r++) if (blocksSide(world.tileAt(c, r))) {
      b.x = (c + 1) * TILE;
      return true;
    }
  }
  return false;
}

/** Returns +1 if it landed, -1 if it bonked a ceiling, 0 otherwise. */
function moveY(b: Body, dy: number, world: TileQuery): number {
  const prevBottom = b.y + b.h;
  b.y += dy;
  const c0 = Math.floor(b.x / TILE), c1 = Math.floor((b.x + b.w - 0.001) / TILE);
  if (dy > 0) {
    const r = Math.floor((b.y + b.h - 0.001) / TILE);
    if (r >= ROWS) return 0;
    for (let c = c0; c <= c1; c++) {
      const t = world.tileAt(c, r);
      const top = r * TILE;
      // Solid tucked under a slope tile isn't floor: the slope's surface is (see slopeUnder).
      if ((t === Tile.Solid && !isSlope(world.tileAt(c, r - 1))) || (t === Tile.OneWay && b.dropTicks <= 0 && prevBottom <= top + 0.01)) {
        b.y = top - b.h;
        return 1;
      }
    }
  } else if (dy < 0) {
    const r = Math.floor(b.y / TILE);
    if (r < 0) return 0;
    for (let c = c0; c <= c1; c++) if (world.tileAt(c, r) === Tile.Solid) {
      b.y = (r + 1) * TILE;
      return -1;
    }
  }
  return 0;
}

function standingOnOneWay(b: Body, world: TileQuery): boolean {
  if (!b.onGround) return false;
  const r = Math.floor((b.y + b.h + 1) / TILE);
  const c0 = Math.floor(b.x / TILE), c1 = Math.floor((b.x + b.w - 0.001) / TILE);
  let any = false;
  for (let c = c0; c <= c1; c++) {
    const t = world.tileAt(c, r);
    if (t === Tile.Solid) return false;
    if (t === Tile.OneWay) any = true;
  }
  return any;
}

/** Launch the body upward (stomps, pogo bounces). Refreshes the dash. */
export function bounce(b: Body, speed: number, cuttable: boolean): void {
  b.vy = -speed;
  b.onGround = false;
  b.coyote = 0;
  b.jumpCuttable = cuttable;
  b.airDashJumped = false;
  b.dashTicks = 0;
}

export function stepBody(b: Body, c: Controls, t: Tuning, world: TileQuery): StepEvents {
  const ev: StepEvents = { jumped: false, airJumped: false, landed: false, dashed: false, hitWall: false };

  if (c.moveX !== 0) b.facing = c.moveX;
  b.buffer = c.jumpPressed ? t.jumpBufferTicks : Math.max(0, b.buffer - 1);
  b.coyote = b.onGround ? t.coyoteTicks : Math.max(0, b.coyote - 1);
  if (b.dashCooldown > 0) b.dashCooldown--;
  if (b.dropTicks > 0) b.dropTicks--;
  if (b.dashesLeft < b.maxDashes) {
    if (++b.dashRecharge >= t.dashRechargeTicks) { b.dashesLeft++; b.dashRecharge = 0; }
  } else b.dashRecharge = 0;
  if (b.onGround) {
    b.airDashJumped = false;
    b.airJumpsLeft = b.maxAirJumps;
  }

  // Drop through a one-way platform: tap down (or down + jump).
  if (((c.jumpPressed && c.moveY > 0) || c.downPressed) && standingOnOneWay(b, world)) {
    b.dropTicks = 10;
    b.buffer = 0;
    b.onGround = false;
    b.coyote = 0;
  }

  // Dash: 8-way, spends a charge (charges refill one at a time on a timer).
  if (c.dashPressed && b.dashesLeft > 0 && b.dashCooldown <= 0) {
    let dx: number = c.moveX, dy: number = c.moveY;
    if (dx === 0 && dy === 0) dx = b.facing;
    if (b.onGround && dy > 0) dy = 0;
    if (dx === 0 && dy === 0) dx = b.facing;
    const len = Math.hypot(dx, dy);
    b.vx = (dx / len) * t.dashSpeed;
    b.vy = (dy / len) * t.dashSpeed;
    b.dashTicks = t.dashTicks;
    b.dashCooldown = t.dashCooldownTicks;
    b.dashesLeft--;
    b.jumpCuttable = false;
    ev.dashed = true;
  }

  const canJump = b.buffer > 0 && b.coyote > 0;
  // Air jumps (items) fire on the press itself, so an early press near the ground still buffers.
  const airJump = !canJump && c.jumpPressed && b.coyote <= 0 && !b.onGround && b.airJumpsLeft > 0 && b.dropTicks <= 0;

  if (b.dashTicks > 0) {
    b.dashTicks--;
    if (canJump || airJump) {
      // Dash-jump: cancel the dash into a jump and keep the horizontal momentum.
      b.dashTicks = 0;
    } else if (b.dashTicks === 0) {
      b.vx *= t.dashEndKeep;
      if (b.vy < 0) b.vy *= t.dashEndKeep;
    }
  }

  if (b.dashTicks <= 0) {
    // Horizontal control. Full authority in the air: reversing uses airTurnAccel.
    // Hills: a little slower running up, a little faster running down.
    const hill = b.slope !== 0 && b.onGround && c.moveX !== 0 ? (c.moveX === b.slope ? t.slopeDownhill : t.slopeUphill) : 1;
    const top = t.runSpeed * hill;
    const target = c.moveX * top;
    let accel: number;
    if (c.moveX !== 0 && Math.abs(b.vx) > top && Math.sign(b.vx) === c.moveX) {
      accel = t.overspeedDecay;
    } else if (b.onGround) {
      accel = c.moveX === 0 ? t.groundDecel : Math.sign(b.vx) === -c.moveX ? t.groundTurnAccel : t.groundAccel;
    } else {
      accel = c.moveX === 0 ? t.airDrag : Math.sign(b.vx) === -c.moveX ? t.airTurnAccel : t.airAccel;
    }
    // On a slope with no input there is no grip: the slide below takes over.
    if (!(b.slope !== 0 && b.onGround && c.moveX === 0)) b.vx = approach(b.vx, target, accel * DT);

    if (canJump) {
      b.vy = -t.jumpVelocity;
      b.onGround = false;
      b.coyote = 0;
      b.buffer = 0;
      b.jumpCuttable = true;
      ev.jumped = true;
    } else if (airJump) {
      b.vy = -t.jumpVelocity * 0.9;
      b.airJumpsLeft--;
      b.buffer = 0;
      b.jumpCuttable = true;
      ev.jumped = true;
      ev.airJumped = true;
    }

    // Jump cancel: releasing jump while rising cuts the jump short immediately.
    if (b.jumpCuttable && !c.jumpHeld && b.vy < 0) {
      b.vy *= t.jumpCut;
      b.jumpCuttable = false;
    }
    if (b.vy >= 0) b.jumpCuttable = false;

    let g = b.vy < 0 ? t.gravity : t.gravity * t.fallGravityMult;
    let maxFall = t.maxFall;
    if (c.jumpHeld && Math.abs(b.vy) < t.apexThreshold) g *= t.apexGravityMult;
    if (b.glide && c.jumpHeld && b.vy > 0) {
      g *= 0.5;
      maxFall = t.maxFall * 0.3;
    }
    if (c.moveY > 0 && !b.onGround) {
      g = t.fastFallGravity;
      maxFall = t.fastFallMax;
    }
    b.vy = Math.min(b.vy + g * DT, Math.max(maxFall, b.vy));
    // Gliding eases you down to its slow fall speed rather than snapping.
    if (b.glide && c.jumpHeld && b.vy > maxFall) b.vy = Math.max(maxFall, b.vy - 1600 * DT);
  }

  // Standing still on a slope: you start slipping downhill.
  if (b.slope !== 0 && b.onGround && c.moveX === 0 && b.dashTicks <= 0) {
    b.vx += b.slope * t.slopeSlide * DT;
    b.vx = Math.max(-t.slopeSlideMax, Math.min(t.slopeSlideMax, b.vx));
  }
  if (moveX(b, b.vx * DT, world)) {
    b.vx = 0;
    ev.hitWall = true;
  }
  const wasGround = b.onGround;
  let ry = moveY(b, b.vy * DT, world);
  // Slopes: stand on the diagonal surface (sticking to it on the way down when grounded).
  b.slope = 0;
  if (b.vy >= 0 || ry === 1) {
    const sl = slopeUnder(b, world, wasGround ? 8 : 0, 10 + Math.max(0, b.vy) * DT);
    if (sl && (ry !== 1 || sl[0] < b.y + b.h)) {
      b.y = sl[0] - b.h;
      ry = 1;
      b.slope = sl[1];
    }
  }
  if (ry === 1) {
    b.vy = 0;
    b.onGround = true;
    if (!wasGround) ev.landed = true;
  } else {
    b.onGround = false;
    if (ry === -1) {
      b.vy = 0;
      b.jumpCuttable = false;
    }
  }
  return ev;
}

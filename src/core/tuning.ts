/**
 * Every movement and combat feel number lives here, so the feel can be tuned in one place
 * (and live, from the dev panel). Units: pixels, pixels/second, ticks (1/60 s).
 * The level validator uses these same numbers, so retuning keeps generated levels honest.
 */
export interface Tuning {
  runSpeed: number;
  /** Downhill pull when you stand still on a slope (px/s²) and its top speed. */
  slopeSlide: number;
  slopeSlideMax: number;
  groundAccel: number;
  groundTurnAccel: number;
  groundDecel: number;
  airAccel: number;
  /** Acceleration when pushing against your current air velocity: high = snappy mid-air reversals. */
  airTurnAccel: number;
  airDrag: number;
  /** How fast speed above runSpeed (from dashes) bleeds off while you keep holding forward. */
  overspeedDecay: number;

  gravity: number;
  fallGravityMult: number;
  /** Gravity multiplier near the top of a held jump, for a little hang time. */
  apexGravityMult: number;
  apexThreshold: number;
  maxFall: number;
  fastFallGravity: number;
  fastFallMax: number;

  jumpVelocity: number;
  /** On releasing jump while rising, upward speed is multiplied by this (jump cancel). */
  jumpCut: number;
  coyoteTicks: number;
  jumpBufferTicks: number;

  dashSpeed: number;
  dashTicks: number;
  dashCooldownTicks: number;
  /** Ticks to refill one dash charge. */
  dashRechargeTicks: number;
  /** Run speed multipliers on slopes. */
  /** Flight mode: speed gained over each level (also how much faster each later start stage is). */
  flightSpeedStep: number;
  /** Ninja speed multiplier (1 = normal). Levels are validated against it when built. */
  ninjaPace: number;
  slopeUphill: number;
  slopeDownhill: number;
  /** Speed kept (as a fraction) when a dash ends. */
  dashEndKeep: number;

  stompBounce: number;
  pogoBounce: number;

  slashTicks: number;
  slashCooldownTicks: number;
  slashReach: number;
  arrowSpeed: number;
  arrowCooldownTicks: number;

  hurtInvulnTicks: number;
}

export const DEFAULT_TUNING: Readonly<Tuning> = {
  runSpeed: 150,
  slopeSlide: 520,
  slopeSlideMax: 150,
  groundAccel: 1900,
  groundTurnAccel: 3200,
  groundDecel: 2400,
  airAccel: 1600,
  airTurnAccel: 3000,
  airDrag: 900,
  overspeedDecay: 500,

  gravity: 1400,
  fallGravityMult: 1.3,
  apexGravityMult: 0.55,
  apexThreshold: 45,
  maxFall: 430,
  fastFallGravity: 2800,
  fastFallMax: 600,

  jumpVelocity: 430,
  jumpCut: 0.35,
  coyoteTicks: 6,
  jumpBufferTicks: 7,

  dashSpeed: 330,
  dashTicks: 9,
  dashCooldownTicks: 18,
  dashRechargeTicks: 75,
  flightSpeedStep: 10,
  ninjaPace: 1,
  slopeUphill: 0.88,
  slopeDownhill: 1.12,
  dashEndKeep: 0.6,

  stompBounce: 380,
  pogoBounce: 400,

  slashTicks: 8,
  slashCooldownTicks: 14,
  slashReach: 24,
  arrowSpeed: 440,
  arrowCooldownTicks: 12,

  hurtInvulnTicks: 70,
};

export function createTuning(overrides: Partial<Tuning> = {}): Tuning {
  return { ...DEFAULT_TUNING, ...overrides };
}

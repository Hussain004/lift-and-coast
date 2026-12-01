/**
 * Brake pedal application time: how long a keyboard/pad brake takes to reach
 * full pressure (release is instant). A real driver gets to peak pedal in
 * about a tenth of a second; the short ramp only takes the digital edge off
 * a key press. ABS (a real per-wheel slip control in lib/sim/carModel.ts) is
 * a separate toggle and does not touch this.
 */
export const BRAKE_RAMP_SECONDS = 0.1;

/** Keyboard steering: lock gained per second while a key is held, and lost per second on release. */
export const STEER_RATE = 5;
export const STEER_CENTER_RATE = 7;

/**
 * Rate-limited steering toward a target lock, with return-to-center when
 * no steering input is held. Keeps keyboard steering from snapping straight
 * to full lock (plan section 5, "Input shaping").
 */
export function stepSteering(
  current: number,
  target: number,
  dt: number,
  rate: number,
  centerRate: number
): number {
  const towardTarget = target !== 0;
  const activeRate = towardTarget ? rate : centerRate;
  const goal = towardTarget ? target : 0;
  const delta = goal - current;
  const maxStep = activeRate * dt;
  if (Math.abs(delta) <= maxStep) return goal;
  return current + Math.sign(delta) * maxStep;
}

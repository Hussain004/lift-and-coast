// Small race-distance helpers shared by the player car and the safety car.

/**
 * Signed gap from one car to another along the lap, metres (positive = the
 * other car is ahead), wrapped to within half a lap.
 */
export function unwrapGap(
  ownLap: number,
  ownProgressMeters: number,
  otherLap: number,
  otherProgressMeters: number,
  trackLengthMeters: number
): number {
  const raw = (otherLap - ownLap) * trackLengthMeters + (otherProgressMeters - ownProgressMeters);
  const half = trackLengthMeters / 2;
  if (raw > half) return raw - trackLengthMeters;
  if (raw < -half) return raw + trackLengthMeters;
  return raw;
}

/** Index of the line point at a lap station. */
export function lineIndexAtProgress(progressMeters: number, trackLengthMeters: number, n: number): number {
  const i = Math.round((progressMeters / trackLengthMeters) * n);
  return ((i % n) + n) % n;
}

import { hashDriverCode, type AIDifficulty } from "../ai/personalities";
import { difficultyGripUse, driverProfile } from "../sim/drivers";
import { getRaceLine, speedProfile } from "../sim/raceLine";
import { trackGeom } from "../sim/trackProbe";
import { F1_2026 } from "../sim/carModel";
import type { TrackData } from "../tracks/types";
import type { QualifyingTimes } from "./qualifying";

/**
 * A driven lap lands a little slower than the speed profile it targets
 * (braking lead, line tracking, traction on exit). Measured with the headless
 * AI on the new car: ~2.5% over the profile on a clean single-car lap.
 */
const EXECUTION_FACTOR = 1.025;

/** Lap-to-lap scatter from a driver's consistency, as a fraction. */
const CONSISTENCY_SPREAD = 0.006;

function lapTime(track: TrackData, grip: number): number {
  const line = getRaceLine(track);
  const v = speedProfile(line.curvature, line.ds, trackGeom(track), F1_2026, grip);
  let t = 0;
  for (let i = 0; i < line.n; i++) t += line.ds[i] / Math.max(1, (v[i] + v[(i + 1) % line.n]) / 2);
  return t;
}

/**
 * Reference qualifying laps for a player-only session (no AI cars run): each
 * rival's lap is the same speed-profile model the live AI drives to, at that
 * driver's grip use for the chosen difficulty, plus a small deterministic
 * scatter that grows as consistency falls.
 */
export function createQualifyingReferenceTimes(
  track: TrackData,
  rivals: readonly { code: string }[],
  difficulty: AIDifficulty
): QualifyingTimes {
  const cache = new Map<number, number>();
  return {
    player: null,
    opponents: rivals.map(({ code }) => {
      const p = driverProfile(code);
      const grip = Math.round(p.pace * difficultyGripUse(difficulty) * 1000) / 1000;
      let base = cache.get(grip);
      if (base === undefined) {
        base = lapTime(track, grip);
        cache.set(grip, base);
      }
      const jitter = (((hashDriverCode(code) >>> 8) % 1000) / 999 - 0.5) * 2;
      const time = base * EXECUTION_FACTOR * (1 + jitter * CONSISTENCY_SPREAD * (1.5 - p.consistency));
      return Number.isFinite(time) && time > 0 ? time : null;
    }),
  };
}

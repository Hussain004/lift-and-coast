import type { DamageState } from "../physics/damage";
import type { StrategyWearSample } from "./strategy";
/** The pose/velocity surface a car body exposes (app/race/sim.tsx SimBody). */
export interface PoseBody {
  translation(): { x: number; y: number; z: number };
  rotation(): { x: number; y: number; z: number; w: number };
  linvel(): { x: number; y: number; z: number };
  angvel(): { x: number; y: number; z: number };
  setTranslation(p: { x: number; y: number; z: number }, wake: boolean): void;
  setRotation(q: { x: number; y: number; z: number; w: number }, wake: boolean): void;
  setLinvel(v: { x: number; y: number; z: number }, wake: boolean): void;
  setAngvel(v: { x: number; y: number; z: number }, wake: boolean): void;
}

export interface RewindSample {
  position: { x: number; y: number; z: number };
  rotation: { x: number; y: number; z: number; w: number };
  linvel: { x: number; y: number; z: number };
  angvel: { x: number; y: number; z: number };
  /** The car's damage grip multiplier at this instant (player only), so a
   * flashback to before a hit also undoes the damage from it. */
  damage?: number;
  /** The per-part damage at this instant (player only). */
  damageParts?: DamageState;
  /** Tyre age/temperature and fuel at this instant (player only), so a
   * flashback also gives the tyre life back. */
  wear?: StrategyWearSample;
}

/** Length of the rewindable past, shared by the player and the AI so both
 * cars scrub the same timeline (see Scene.tsx's shared rewind flag) - one
 * constant, not two that can drift apart. */
export const REWIND_CAPACITY_SECONDS = 15;

/**
 * Fixed-timestep ring buffer of recent physics states, for a "hold to
 * rewind" flashback after spinning off. Backed by a plain array - at 60Hz
 * for a few seconds of history that's a few hundred elements, and shift()
 * on that is trivial, so a true circular buffer would be premature.
 */
export function createRewindBuffer(capacitySeconds: number, timestep: number) {
  const capacity = Math.max(1, Math.round(capacitySeconds / timestep));
  const samples: RewindSample[] = [];

  function push(sample: RewindSample) {
    samples.push(sample);
    if (samples.length > capacity) samples.shift();
  }

  function indexFor(secondsAgo: number): number | null {
    if (samples.length === 0) return null;
    const stepsBack = Math.round(secondsAgo / timestep);
    return Math.min(samples.length - 1, Math.max(0, samples.length - 1 - stepsBack));
  }

  /** Read-only peek at the state `secondsAgo` back, clamped to what's available. */
  function sampleAt(secondsAgo: number): RewindSample | null {
    const idx = indexFor(secondsAgo);
    return idx === null ? null : samples[idx];
  }

  /**
   * Resumes the timeline from `secondsAgo` back, discarding every sample
   * newer than that point - the scrubbed-past "future" is genuinely gone,
   * so a later rewind can't jump into stale data left over from this one.
   *
   * ponytail: this means history is consumed by rewinding - if you rewind
   * 3s back then immediately rewind again, there's only ~2s of buffer left
   * (from the resume point backward), not another full 5s. Deliberate
   * simplification over tracking a separate write cursor to let pushes
   * overwrite the discarded future; revisit if repeated back-to-back
   * rewinds turn out to matter for feel.
   */
  function resumeFrom(secondsAgo: number): RewindSample | null {
    const idx = indexFor(secondsAgo);
    if (idx === null) return null;
    const sample = samples[idx];
    samples.length = idx + 1;
    return sample;
  }

  function oldestAvailableSeconds(): number {
    return Math.max(0, samples.length - 1) * timestep;
  }

  function clear() {
    samples.length = 0;
  }

  return { push, sampleAt, resumeFrom, oldestAvailableSeconds, clear };
}

/** Reads a physics body's full dynamic state into a rewind sample. */
export function snapshotOf(body: PoseBody): RewindSample {
  const p = body.translation();
  const r = body.rotation();
  const lv = body.linvel();
  const av = body.angvel();
  return {
    position: { x: p.x, y: p.y, z: p.z },
    rotation: { x: r.x, y: r.y, z: r.z, w: r.w },
    linvel: { x: lv.x, y: lv.y, z: lv.z },
    angvel: { x: av.x, y: av.y, z: av.z },
  };
}

/** Writes a rewind sample back onto a body, optionally killing velocities
 * (scrubbing holds the car still at each past pose; resuming restores the
 * recorded motion so it drives away naturally). */
export function applySnapshot(body: PoseBody, sample: RewindSample, zeroVelocity: boolean) {
  body.setTranslation(sample.position, true);
  body.setRotation(sample.rotation, true);
  body.setLinvel(zeroVelocity ? { x: 0, y: 0, z: 0 } : sample.linvel, true);
  body.setAngvel(zeroVelocity ? { x: 0, y: 0, z: 0 } : sample.angvel, true);
}

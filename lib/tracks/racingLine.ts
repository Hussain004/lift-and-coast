// The racing line's point format and its on-track ribbon. The line itself is
// computed in lib/sim/raceLine.ts and served through racingLineCache.ts.

export type AISteeringMode = "pure-pursuit" | "spa-optimal";
export type RacingLinePaceCapMode = "hard" | "smooth";
export type RacingLineProfile = "default" | "pro" | "ace";

export type ThrottleZone = "throttle" | "lift" | "brake-medium" | "brake-hard";

export interface RacingLinePoint {
  position: [number, number, number];
  /** Physically-plausible target speed at this point, m/s. */
  targetSpeedMs: number;
  /**
   * Same profile, but assuming Push-to-Pass boost (see energy.ts) is being
   * deployed on approach - only ever higher than targetSpeedMs where a
   * boost-eligible straight/corner-exit lets you actually carry more speed,
   * and identical to it wherever a real corner's braking distance (backward
   * pass, unboosted MAX_DECEL_MS2 - brakes aren't boosted) is already the
   * binding constraint. See boostEligible and the module comment on
   * computeCappedSpeedProfile for why this falls out of the same two-pass
   * algorithm for free instead of needing separate lookahead logic.
   */
  boostedTargetSpeedMs: number;
  /**
   * True where deploying boost right now would actually let the car carry
   * more speed than the unboosted profile - i.e. an acceleration-limited
   * stretch (a straight, a corner exit), not a deceleration-limited one
   * (already braking for what's ahead). This is what makes boost deployment
   * closed-loop rather than a naive zone gate: a corner's braking point is
   * governed by the SAME unboosted decel pass in both profiles, so this
   * flag can never stay true into the zone where boosting would actually
   * cause an overspeed problem.
   */
  boostEligible: boolean;
  /** AI-facing classification, retained as the conservative safety envelope. */
  zone: ThrottleZone;
  /**
   * Driver-facing braking target. It uses the local curvature cap and the
   * measured brake capability rather than the deliberately conservative AI
   * decel cap, so the visible ribbon does not ask the player to brake earlier
   * than the car actually needs.
   * Optional for small synthetic line fixtures in tests and integrations.
   */
  displayTargetSpeedMs?: number;
  /** Driver-facing color band, independent from the AI's `zone`. */
  displayZone?: ThrottleZone;
  /** Arc length from this point to the next (wrapping at the lap), meters. */
  distanceToNextMeters: number;
  /** Controller profile to use for this generated line. */
  steeringMode?: AISteeringMode;
  /** Optional controller tuning, carried with the line for headless parity. */
  steeringCornerLookaheadMeters?: number;
  steeringStraightLookaheadMeters?: number;
  steeringCrossTrackGain?: number;
  /** Corner pace ceiling; the default profile leaves this at its 1.18 bound. */
  steeringMaxPace?: number;
  /** Optional smooth corner-to-straight pace-cap blend for tuned profiles. */
  paceCapMode?: RacingLinePaceCapMode;
  /** Lateral-grip safety factor used to build this line's target profile. */
  lateralSafetyFactor?: number;
}


// Driver-facing braking bands, m/s^2 of deceleration (the 2026 car brakes at
// up to ~5 g, so "hard" starts well above what the old car could do).
const DISPLAY_LIFT_DECEL_THRESHOLD = 1.5;
const DISPLAY_BRAKE_MEDIUM_DECEL_THRESHOLD = 8;
const DISPLAY_BRAKE_HARD_DECEL_THRESHOLD = 24;

function classifyDisplayZone(decelMs2: number): ThrottleZone {
  if (decelMs2 <= DISPLAY_LIFT_DECEL_THRESHOLD) return "throttle";
  if (decelMs2 <= DISPLAY_BRAKE_MEDIUM_DECEL_THRESHOLD) return "lift";
  if (decelMs2 <= DISPLAY_BRAKE_HARD_DECEL_THRESHOLD) return "brake-medium";
  return "brake-hard";
}

// Live cue: how far ahead to look for an overspeed and how much over the
// target counts. Corner speeds only (below ~250 km/h); straights stay green.
const LIVE_REACTION_DISTANCE_METERS = 10;
const LIVE_OVERSPEED_WINDOW_METERS = 35;
const LIVE_SPEED_TOLERANCE_FRACTION = 0.05;
const LIVE_CORNER_SPEED_THRESHOLD_MS = 70;
const ZONE_SEVERITY: Record<ThrottleZone, number> = {
  throttle: 0,
  lift: 1,
  "brake-medium": 2,
  "brake-hard": 3,
};

function unitTangentAt(points: readonly (readonly [number, number, number])[], i: number): { x: number; z: number } {
  const n = points.length;
  const p = points[((i - 1) % n + n) % n];
  const q = points[(((i + 1) % n) + n) % n];
  const tx = q[0] - p[0];
  const tz = q[2] - p[2];
  const len = Math.hypot(tx, tz) || 1;
  return { x: tx / len, z: tz / len };
}

function nearestPointIndex(
  line: RacingLinePoint[],
  x: number,
  z: number,
  warmStartIndex?: number
): number {
  if (warmStartIndex !== undefined && line.length > 0) {
    const n = line.length;
    let bestIdx = -1;
    let bestDistSq = Infinity;
    for (let k = -40; k <= 40; k++) {
      const i = (warmStartIndex + k + n) % n;
      const [lx, , lz] = line[i].position;
      const distSq = (lx - x) ** 2 + (lz - z) ** 2;
      if (distSq < bestDistSq) {
        bestDistSq = distSq;
        bestIdx = i;
      }
    }
    if (bestIdx >= 0 && bestDistSq <= 30 * 30) return bestIdx;
  }
  let nearestIdx = 0;
  let nearestDistSq = Infinity;
  for (let i = 0; i < line.length; i++) {
    const [lx, , lz] = line[i].position;
    const distSq = (lx - x) ** 2 + (lz - z) ** 2;
    if (distSq < nearestDistSq) {
      nearestDistSq = distSq;
      nearestIdx = i;
    }
  }
  return nearestIdx;
}

function mostSevereZone(a: ThrottleZone, b: ThrottleZone): ThrottleZone {
  return ZONE_SEVERITY[a] >= ZONE_SEVERITY[b] ? a : b;
}

/**
 * Recolors the racing line ribbon's vertex colors in place for a stretch
 * ahead of the car's actual current position. The baked driver-facing zone
 * is the primary instruction: green means the local profile is throttle,
 * while yellow/orange/red mark its actual braking approach. Only the short
 * reaction window around the car compares current speed with the local
 * target, so a fast car cannot turn the entire visible horizon red just by
 * being above the profile.
 *
 * Only repaints `lookaheadMeters` ahead of the car each call - points
 * behind the car, or not yet reached, keep whatever color they last had
 * (the initial static classification, or a stale live snapshot from the
 * last time the car passed nearby). Both are outside the driver's forward
 * view in practice, so resetting a trailing window every frame wasn't
 * judged worth the extra bookkeeping.
 */
export function updateLiveZoneColors(
  line: RacingLinePoint[],
  colors: Float32Array,
  carX: number,
  carZ: number,
  currentSpeedMs: number,
  lookaheadMeters: number,
  zoneColor: Record<ThrottleZone, [number, number, number]>,
  warmStartIndex?: number
): number {
  const n = line.length;
  const nearest = nearestPointIndex(line, carX, carZ, warmStartIndex);
  let distance = 0;
  for (let k = 0; k < n; k++) {
    const i = (nearest + k) % n;
    const d = Math.max(distance, LIVE_REACTION_DISTANCE_METERS);
    // Use the driver-facing baked zone for the road ahead. Only the first
    // short reaction window is allowed to escalate it when the car is
    // genuinely carrying too much speed right now; the old all-distance
    // calculation repainted a fast straight red from end to end.
    //
    // The escalation is gated to corner targets only (see
    // LIVE_CORNER_SPEED_THRESHOLD_MS): on a flat-out straight the line's own
    // cap is the "target" and the car legally exceeds it, so there is no
    // overspeed to warn about - only a real corner target below the threshold
    // can be overshot.
    let zone = line[i].displayZone ?? line[i].zone;
    if (distance <= LIVE_OVERSPEED_WINDOW_METERS) {
      const driverTarget = line[i].displayTargetSpeedMs ?? line[i].targetSpeedMs;
      if (driverTarget < LIVE_CORNER_SPEED_THRESHOLD_MS) {
        const toleratedTarget = driverTarget * (1 + LIVE_SPEED_TOLERANCE_FRACTION);
        const decelNeeded = Math.max(0, (currentSpeedMs ** 2 - toleratedTarget ** 2) / (2 * d));
        zone = mostSevereZone(zone, classifyDisplayZone(decelNeeded));
      }
    }
    const [r, g, b] = zoneColor[zone];
    const idx = i * 6;
    colors[idx] = r;
    colors[idx + 1] = g;
    colors[idx + 2] = b;
    colors[idx + 3] = r;
    colors[idx + 4] = g;
    colors[idx + 5] = b;
    distance += line[i].distanceToNextMeters;
    if (distance > lookaheadMeters) break;
  }
  // Hand the anchor to the next frame: a moving car's nearest point moves
  // a point or two per frame, so the next call's warm-started windowed
  // search is equivalent to the full scan at a fraction of the cost.
  return nearest;
}

export interface RacingLineRibbon {
  /** Flat [x, y, z, x, y, z, ...] vertex positions, left/right pairs per point. */
  positions: Float32Array;
  /** Flat [r, g, b, r, g, b, ...] per-vertex colors, 0-1 range. */
  colors: Float32Array;
  /** Triangle vertex indices. */
  indices: Uint32Array;
}

/**
 * A flat, colored ribbon mesh tracing the racing line - "wide, like an F1
 * game's throttle map" rather than a thin wireframe line. Both vertices at
 * a given point share that point's own driver-facing zone color, so the color
 * only varies along the line's length, not across its width. Small, fixed
 * width (not the track's own width) - this is an overlay drawn on top of
 * the track surface, not a lane.
 */
export function buildRacingLineRibbon(
  line: RacingLinePoint[],
  halfWidthMeters: number,
  zoneColor: Record<ThrottleZone, [number, number, number]>
): RacingLineRibbon {
  const n = line.length;
  const points = line.map((p) => p.position);
  const positions = new Float32Array(n * 2 * 3);
  const colors = new Float32Array(n * 2 * 3);

  for (let i = 0; i < n; i++) {
    const [x, y, z] = points[i];
    const tangent = unitTangentAt(points, i);
    const rightX = -tangent.z;
    const rightZ = tangent.x;
    const [r, g, b] = zoneColor[line[i].displayZone ?? line[i].zone];

    const leftIdx = i * 2 * 3;
    const rightIdx = leftIdx + 3;
    positions[leftIdx] = x - rightX * halfWidthMeters;
    positions[leftIdx + 1] = y;
    positions[leftIdx + 2] = z - rightZ * halfWidthMeters;
    positions[rightIdx] = x + rightX * halfWidthMeters;
    positions[rightIdx + 1] = y;
    positions[rightIdx + 2] = z + rightZ * halfWidthMeters;

    colors[leftIdx] = r;
    colors[leftIdx + 1] = g;
    colors[leftIdx + 2] = b;
    colors[rightIdx] = r;
    colors[rightIdx + 1] = g;
    colors[rightIdx + 2] = b;
  }

  const indices = new Uint32Array(n * 6);
  for (let i = 0; i < n; i++) {
    const l0 = i * 2;
    const r0 = l0 + 1;
    const l1 = ((i + 1) % n) * 2;
    const r1 = l1 + 1;
    const o = i * 6;
    indices[o] = l0;
    indices[o + 1] = r0;
    indices[o + 2] = l1;
    indices[o + 3] = r0;
    indices[o + 4] = r1;
    indices[o + 5] = l1;
  }

  return { positions, colors, indices };
}

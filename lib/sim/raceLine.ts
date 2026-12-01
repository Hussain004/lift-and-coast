// The racing line and the speed the car can carry along it.
//
// Line: minimum-curvature path inside the track edges, solved by projected
// Gauss-Seidel on per-point lateral offsets (coarse-to-fine strides so the
// solution converges over whole corners, not just between neighbours). It
// touches the edges where a real line does - turn-in, apex, exit - because
// that is what minimising curvature inside bounds produces.
//
// Speed: from this car's own grip envelope (tyres + downforce) and power,
// with the forward (acceleration) and backward (braking) passes sharing the
// friction circle with the cornering load.

import type { TrackData } from "../tracks/types";
import { trackGeom, type TrackGeom } from "./trackProbe";
import { AIR_DENSITY, F1_2026, GRAVITY, mgukPower, peakTyreForce, type CarSpec } from "./carModel";

export interface RaceLine {
  n: number;
  /** Lateral offset from the centreline (right +), per centreline index. */
  offset: Float64Array;
  x: Float64Array;
  z: Float64Array;
  /** Signed curvature of the line, 1/m, positive = turning right. */
  curvature: Float64Array;
  /** Distance from point i to point i+1 along the line. */
  ds: Float64Array;
  /** Speed the reference driver can carry, m/s. */
  speed: Float64Array;
  /** Lap time along the line at that speed, s. */
  lapTime: number;
}

/** Margin from the painted edge to the car's centre on the line. */
const EDGE_MARGIN = 1.15;
/** Empirical: the four-tyre sum overstates what a car with load transfer and
 * a balance limit can use (calibrated against the step model's skidpad). */
const LATERAL_EFFICIENCY = 0.88;
const LONG_EFFICIENCY = 0.85;

export function lateralCapacity(v: number, spec: CarSpec = F1_2026, grip = 1): number {
  const df = 0.5 * AIR_DENSITY * v * v * spec.clA;
  const perWheel = (spec.massKg * GRAVITY + df) / 4;
  return (2 * peakTyreForce(perWheel, spec) * (1 + spec.rearGripFactor) * grip * LATERAL_EFFICIENCY) / spec.massKg;
}

/**
 * Speed-sensitive lock for keyboard/pad steering: the fraction of full lock
 * the fronts can actually use at this speed (geometric lock for the car's
 * cornering limit plus a little slip angle), so full left means "as much
 * grip as there is" rather than a lock that only scrubs the fronts.
 */
export function steerLockScale(speed: number, spec: CarSpec = F1_2026): number {
  const v = Math.max(8, Math.abs(speed));
  const useful = (spec.wheelbase * lateralCapacity(v, spec)) / (v * v) + spec.peakSlipAngleRad * 1.25;
  return Math.min(1, Math.max(0.12, useful / spec.maxSteerRad));
}

function brakeCapacity(v: number, spec: CarSpec, grip: number): number {
  const df = 0.5 * AIR_DENSITY * v * v * spec.clA;
  const perWheel = (spec.massKg * GRAVITY + df) / 4;
  const drag = 0.5 * AIR_DENSITY * v * v * spec.cdA;
  return (4 * peakTyreForce(perWheel, spec) * grip * LONG_EFFICIENCY + drag) / spec.massKg;
}

function driveCapacity(v: number, spec: CarSpec, grip: number, lowDrag: boolean): number {
  const vv = Math.max(v, 5);
  const power = (spec.icePowerW * 0.97 + mgukPower(vv, spec)) * spec.drivetrainEfficiency;
  const drag = 0.5 * AIR_DENSITY * vv * vv * (lowDrag ? spec.cdALowDrag : spec.cdA);
  const df = 0.5 * AIR_DENSITY * vv * vv * (lowDrag ? spec.clALowDrag : spec.clA);
  // Rear axle carries ~56% of load under drive.
  const traction = 2 * peakTyreForce(((spec.massKg * GRAVITY + df) * 0.56) / 2, spec) * spec.rearGripFactor * grip * 0.9;
  return (Math.min(power / vv, traction) - drag - spec.rollingResistance * spec.massKg * GRAVITY) / spec.massKg;
}

function optimiseOffsets(g: TrackGeom): Float64Array {
  const n = g.n;
  const o = new Float64Array(n);
  const lo = new Float64Array(n);
  const hi = new Float64Array(n);
  // Centreline curvature (right +) over +-3 points, to stop the inside offset
  // from folding the line through itself at hairpins.
  for (let i = 0; i < n; i++) {
    const a = (i - 3 + n) % n;
    const b = (i + 3) % n;
    const cross = g.tx[a] * g.tz[b] - g.tz[a] * g.tx[b];
    const kappa = cross / (6 * g.spacing);
    const half = Math.max(0.3, g.halfWidth[i] - EDGE_MARGIN);
    lo[i] = -half;
    hi[i] = half;
    if (kappa > 1e-4) hi[i] = Math.min(hi[i], 0.7 / kappa);
    else if (kappa < -1e-4) lo[i] = Math.max(lo[i], -0.7 / -kappa);
  }
  const px = new Float64Array(n);
  const pz = new Float64Array(n);
  for (let i = 0; i < n; i++) {
    px[i] = g.x[i];
    pz[i] = g.z[i];
  }
  const strides = [48, 24, 12, 6, 3, 1];
  for (const k of strides) {
    const sweeps = k === 1 ? 300 : 120;
    for (let sw = 0; sw < sweeps; sw++) {
      for (let i = 0; i < n; i++) {
        const a2 = (i - 2 * k + 2 * n) % n;
        const a1 = (i - k + n) % n;
        const b1 = (i + k) % n;
        const b2 = (i + 2 * k) % n;
        const tx = (-px[a2] + 4 * px[a1] + 4 * px[b1] - px[b2]) / 6;
        const tz = (-pz[a2] + 4 * pz[a1] + 4 * pz[b1] - pz[b2]) / 6;
        let off = (tx - g.x[i]) * g.rx[i] + (tz - g.z[i]) * g.rz[i];
        off = off < lo[i] ? lo[i] : off > hi[i] ? hi[i] : off;
        // Relaxed update keeps the coarse strides from overshooting.
        o[i] += (off - o[i]) * 0.8;
        px[i] = g.x[i] + g.rx[i] * o[i];
        pz[i] = g.z[i] + g.rz[i] * o[i];
      }
    }
  }
  return o;
}

export function computeRaceLine(track: TrackData, spec: CarSpec = F1_2026, grip = 1): RaceLine {
  const g = trackGeom(track);
  const n = g.n;
  const offset = optimiseOffsets(g);
  const x = new Float64Array(n);
  const z = new Float64Array(n);
  for (let i = 0; i < n; i++) {
    x[i] = g.x[i] + g.rx[i] * offset[i];
    z[i] = g.z[i] + g.rz[i] * offset[i];
  }
  const ds = new Float64Array(n);
  for (let i = 0; i < n; i++) {
    const j = (i + 1) % n;
    ds[i] = Math.hypot(x[j] - x[i], z[j] - z[i]) || 1e-3;
  }
  // Curvature from heading change over +-2 points, lightly smoothed.
  const raw = new Float64Array(n);
  for (let i = 0; i < n; i++) {
    const a = (i - 2 + n) % n;
    const a1 = (i - 1 + n) % n;
    const b = (i + 2) % n;
    const b1 = (i + 1) % n;
    const h1 = Math.atan2(z[a1] - z[a], x[a1] - x[a]);
    const h2 = Math.atan2(z[b] - z[b1], x[b] - x[b1]);
    let dh = h2 - h1;
    while (dh > Math.PI) dh -= 2 * Math.PI;
    while (dh < -Math.PI) dh += 2 * Math.PI;
    const arc = ds[a] + ds[a1] + ds[i] + ds[b1];
    // atan2(z, x) increases when turning toward +z from +x, i.e. clockwise
    // seen from above (y up, z toward the viewer) - a right turn.
    raw[i] = dh / (arc * 0.75);
  }
  const curvature = new Float64Array(n);
  for (let i = 0; i < n; i++) {
    let sum = 0;
    for (let k = -2; k <= 2; k++) sum += raw[(i + k + n) % n];
    curvature[i] = sum / 5;
  }

  const speed = speedProfile(curvature, ds, g, spec, grip);
  let lapTime = 0;
  for (let i = 0; i < n; i++) lapTime += ds[i] / Math.max(1, (speed[i] + speed[(i + 1) % n]) / 2);
  return { n, offset, x, z, curvature, ds, speed, lapTime };
}

export function speedProfile(curvature: Float64Array, ds: Float64Array, g: TrackGeom, spec: CarSpec, grip: number): Float64Array {
  const n = curvature.length;
  const vTop = 95;
  const vCorner = new Float64Array(n);
  for (let i = 0; i < n; i++) {
    const k = Math.abs(curvature[i]);
    let v = vTop;
    if (k > 1e-5) {
      // v^2 k = a_lat(v): fixed point (a_lat grows with v through downforce).
      v = 20;
      for (let it = 0; it < 30; it++) {
        const vNew = Math.sqrt(lateralCapacity(v, spec, grip) / k);
        if (Math.abs(vNew - v) < 0.01) break;
        v = 0.5 * v + 0.5 * vNew;
      }
      v = Math.min(vTop, v);
    }
    // Crests unload the car; compressions load it.
    const vert = 1 + Math.max(-0.5, Math.min(0.5, (g.vcurv[i] * v * v) / GRAVITY));
    vCorner[i] = Math.min(vTop, v * Math.sqrt(Math.max(0.5, vert)));
  }
  const v = Float64Array.from(vCorner);
  const latUse = (i: number, vv: number) => {
    const cap = lateralCapacity(vv, spec, grip);
    const used = vv * vv * Math.abs(curvature[i]);
    return Math.max(0, 1 - (used / cap) ** 2);
  };
  // Two laps of passes so the wrap-around settles.
  for (let pass = 0; pass < 2; pass++) {
    // Forward: acceleration-limited.
    for (let k = 0; k < n; k++) {
      const i = k;
      const j = (k + 1) % n;
      const lowDrag = Math.abs(curvature[i]) < 1 / 800;
      const acc = Math.max(0, driveCapacity(v[i], spec, grip, lowDrag)) * Math.sqrt(latUse(i, v[i]));
      const vNext = Math.sqrt(v[i] * v[i] + 2 * acc * ds[i]);
      if (vNext < v[j]) v[j] = vNext;
    }
    // Backward: braking-limited.
    for (let k = n - 1; k >= 0; k--) {
      const i = k;
      const j = (k + 1) % n;
      const dec = brakeCapacity(v[j], spec, grip) * Math.sqrt(latUse(j, v[j]));
      const vPrev = Math.sqrt(v[j] * v[j] + 2 * dec * ds[i]);
      if (vPrev < v[i]) v[i] = vPrev;
    }
  }
  return v;
}

const lineCache = new WeakMap<TrackData, RaceLine>();

export function getRaceLine(track: TrackData): RaceLine {
  let line = lineCache.get(track);
  if (!line) {
    line = computeRaceLine(track);
    lineCache.set(track, line);
  }
  return line;
}

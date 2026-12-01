// Fast, allocation-light track queries for the simulation: where a point is
// relative to the centerline (index, segment fraction, lateral offset), how
// high the surface is there, what the surface is, and where the barrier is.
//
// Every car probes its body and four wheels every step, so lookups walk from
// the previous index instead of searching the whole lap.

import type { TrackData } from "../tracks/types";
import { bankingAt } from "../tracks/banking";
import { barrierProfileForTrack } from "../tracks/environment";
import { nearestCenterlineIndex, type TrackLimitStatus } from "../tracks/trackLimits";
import { getPitLane, laneCovers, type PitLane } from "../tracks/pitLane";
import { classifySurface, type SurfaceSample } from "../tracks/surfaces";

export interface TrackGeom {
  track: TrackData;
  n: number;
  length: number;
  spacing: number;
  x: Float64Array;
  y: Float64Array;
  z: Float64Array;
  /** Unit tangent and right-hand normal per point. */
  tx: Float64Array;
  tz: Float64Array;
  rx: Float64Array;
  rz: Float64Array;
  halfWidth: Float64Array;
  /** Barrier inside face, metres from the centerline (each side). */
  wall: Float64Array;
  /** Longitudinal grade dy/ds and vertical curvature d2y/ds2. */
  grade: Float64Array;
  vcurv: Float64Array;
  /** Cross slope tan(bank) (rise to the right per metre). */
  bank: Float64Array;
  lane: PitLane | null;
}

const cache = new WeakMap<TrackData, TrackGeom>();
/** |d2y/ds2| cap: 0.3 g of crest/compression at 83 m/s. */
const MAX_VCURV = (0.3 * 9.81) / (83 * 83);

export function trackGeom(track: TrackData): TrackGeom {
  const hit = cache.get(track);
  if (hit) return hit;
  const n = track.centerline.length;
  const g: TrackGeom = {
    track,
    n,
    length: track.lengthMeters,
    spacing: track.lengthMeters / n,
    x: new Float64Array(n),
    y: new Float64Array(n),
    z: new Float64Array(n),
    tx: new Float64Array(n),
    tz: new Float64Array(n),
    rx: new Float64Array(n),
    rz: new Float64Array(n),
    halfWidth: new Float64Array(n),
    wall: new Float64Array(n),
    grade: new Float64Array(n),
    vcurv: new Float64Array(n),
    bank: new Float64Array(n),
    lane: getPitLane(track),
  };
  const setback = barrierProfileForTrack(track.id).setbackMeters;
  for (let i = 0; i < n; i++) {
    const p = track.centerline[i];
    g.x[i] = p[0];
    g.y[i] = p[1];
    g.z[i] = p[2];
    g.halfWidth[i] = track.width[i] / 2;
    g.wall[i] = track.width[i] / 2 + setback;
    g.bank[i] = Math.tan(bankingAt(track.id, (i / n) * track.lengthMeters, track.lengthMeters));
  }
  for (let i = 0; i < n; i++) {
    const a = (i - 1 + n) % n;
    const b = (i + 1) % n;
    const dx = g.x[b] - g.x[a];
    const dz = g.z[b] - g.z[a];
    const len = Math.hypot(dx, dz) || 1;
    g.tx[i] = dx / len;
    g.tz[i] = dz / len;
    g.rx[i] = -dz / len;
    g.rz[i] = dx / len;
  }
  // Smoothed grade and vertical curvature. The elevation comes from a ~90 m
  // DEM, so differentiating it twice over a short window invents sharp crests
  // (it cost Spa seven seconds a lap in unloaded corners). Curvature is taken
  // over +-40 m and clamped to +-0.3 g at 300 km/h-equivalent.
  const k = 8;
  const kv = 20;
  const ds = g.spacing * k;
  const dv = g.spacing * kv;
  for (let i = 0; i < n; i++) {
    const ya = g.y[(i - k + n) % n];
    const yb = g.y[(i + k) % n];
    g.grade[i] = (yb - ya) / (2 * ds);
    const va = g.y[(i - kv + n) % n];
    const vb = g.y[(i + kv) % n];
    const c = (vb - 2 * g.y[i] + va) / (dv * dv);
    g.vcurv[i] = Math.max(-MAX_VCURV, Math.min(MAX_VCURV, c));
  }
  cache.set(track, g);
  return g;
}

export interface Probe {
  /** Segment start index and fraction toward the next point. */
  i: number;
  t: number;
  /** Arc-length station, metres from the start line. */
  s: number;
  /** Signed lateral offset, + = right of travel. */
  lateral: number;
  /** Surface height under the point. */
  y: number;
}

export function createProbe(): Probe {
  return { i: -1, t: 0, s: 0, lateral: 0, y: 0 };
}

function segDistSq(g: TrackGeom, i: number, x: number, z: number): number {
  const j = i + 1 === g.n ? 0 : i + 1;
  const ax = g.x[i];
  const az = g.z[i];
  const bx = g.x[j] - ax;
  const bz = g.z[j] - az;
  const l2 = bx * bx + bz * bz || 1;
  let t = ((x - ax) * bx + (z - az) * bz) / l2;
  t = t < 0 ? 0 : t > 1 ? 1 : t;
  const dx = x - ax - t * bx;
  const dz = z - az - t * bz;
  return dx * dx + dz * dz;
}

/**
 * Locates (x, z) on the track, writing into `out`. `out.i` is used as the
 * search hint; pass a fresh probe (i = -1) for a cold lookup. `y` is used to
 * pick the right deck at a crossover.
 */
export function locate(g: TrackGeom, x: number, z: number, out: Probe, yHint?: number): Probe {
  const n = g.n;
  let i = out.i;
  let best: number;
  if (i < 0 || i >= n) {
    i = nearestCenterlineIndex(g.track, x, z, yHint).nearestIndex;
    best = segDistSq(g, i, x, z);
  } else {
    best = segDistSq(g, i, x, z);
    // Walk downhill in both directions.
    for (let step = 0; step < 60; step++) {
      const f = i + 1 === n ? 0 : i + 1;
      const b = i === 0 ? n - 1 : i - 1;
      const df = segDistSq(g, f, x, z);
      const db = segDistSq(g, b, x, z);
      if (df < best && df <= db) {
        i = f;
        best = df;
      } else if (db < best) {
        i = b;
        best = db;
      } else break;
    }
    // Lost (teleport, crossover): fall back to the global search.
    const half = g.halfWidth[i];
    if (best > (g.wall[i] + 30) * (g.wall[i] + 30) || (yHint !== undefined && Math.abs(g.y[i] - yHint) > 4 && half > 0)) {
      const j = nearestCenterlineIndex(g.track, x, z, yHint).nearestIndex;
      if (segDistSq(g, j, x, z) < best - 1) {
        i = j;
        best = segDistSq(g, j, x, z);
      }
    }
  }
  // Prefer the segment that starts at or before the projection.
  let j = i + 1 === n ? 0 : i + 1;
  let ax = g.x[i];
  let az = g.z[i];
  let bx = g.x[j] - ax;
  let bz = g.z[j] - az;
  let t = ((x - ax) * bx + (z - az) * bz) / (bx * bx + bz * bz || 1);
  if (t < 0) {
    j = i;
    i = i === 0 ? n - 1 : i - 1;
    ax = g.x[i];
    az = g.z[i];
    bx = g.x[j] - ax;
    bz = g.z[j] - az;
    t = ((x - ax) * bx + (z - az) * bz) / (bx * bx + bz * bz || 1);
  }
  t = t < 0 ? 0 : t > 1 ? 1 : t;
  const px = ax + t * bx;
  const pz = az + t * bz;
  const rx = g.rx[i] + (g.rx[j] - g.rx[i]) * t;
  const rz = g.rz[i] + (g.rz[j] - g.rz[i]) * t;
  const lateral = (x - px) * rx + (z - pz) * rz;
  const cy = g.y[i] + (g.y[j] - g.y[i]) * t;
  const bank = g.bank[i] + (g.bank[j] - g.bank[i]) * t;
  out.i = i;
  out.t = t;
  out.s = (i + t) * g.spacing;
  out.lateral = lateral;
  out.y = cy + bank * lateral;
  return out;
}

/** Lerp a per-point array at a probe. */
export function at(arr: Float64Array, p: Probe): number {
  const j = p.i + 1 === arr.length ? 0 : p.i + 1;
  return arr[p.i] + (arr[j] - arr[p.i]) * p.t;
}

/** Track heading (yaw, this project's convention) at a probe. */
export function headingAt(g: TrackGeom, p: Probe): number {
  const tx = at(g.tx, p);
  const tz = at(g.tz, p);
  return Math.atan2(-tx, -tz);
}

const statusScratch: TrackLimitStatus = {
  distanceFromEdgeMeters: 0,
  rawDistanceFromEdgeMeters: 0,
  inPitLane: false,
  isOffTrack: false,
  progressMeters: 0,
  lateralMeters: 0,
  nearestIndex: 0,
};

/** Surface under a located point (kerb / gravel / grass / run-off / pit lane). */
export function surfaceAt(g: TrackGeom, p: Probe): SurfaceSample {
  const idx = p.t > 0.5 ? (p.i + 1) % g.n : p.i;
  const past = Math.max(0, Math.abs(p.lateral) - g.halfWidth[idx]);
  const inLane = g.lane !== null && laneCovers(g.lane, idx, p.lateral);
  statusScratch.rawDistanceFromEdgeMeters = past;
  statusScratch.distanceFromEdgeMeters = inLane ? 0 : past;
  statusScratch.inPitLane = inLane;
  statusScratch.isOffTrack = !inLane && past > 0;
  statusScratch.progressMeters = p.s;
  statusScratch.lateralMeters = p.lateral;
  statusScratch.nearestIndex = idx;
  return classifySurface(g.track, statusScratch);
}

/** Point on the track at station s with lateral offset (right +). */
export function pointAt(g: TrackGeom, s: number, lateral: number): { x: number; z: number; y: number } {
  const L = g.length;
  const ss = ((s % L) + L) % L;
  const f = ss / g.spacing;
  const i = Math.floor(f) % g.n;
  const j = (i + 1) % g.n;
  const t = f - Math.floor(f);
  const rx = g.rx[i] + (g.rx[j] - g.rx[i]) * t;
  const rz = g.rz[i] + (g.rz[j] - g.rz[i]) * t;
  return {
    x: g.x[i] + (g.x[j] - g.x[i]) * t + rx * lateral,
    z: g.z[i] + (g.z[j] - g.z[i]) * t + rz * lateral,
    y: g.y[i] + (g.y[j] - g.y[i]) * t + (g.bank[i] + (g.bank[j] - g.bank[i]) * t) * lateral,
  };
}

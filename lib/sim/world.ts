// The shared simulation world: every car on one fixed-step clock, the track
// surface under each wheel, the barriers, car-to-car contact, and the air
// (slipstream on straights, dirty air in corners).
//
// Control code runs at TICK_HZ (60) through onTick callbacks; the car dynamics
// substep at SUBSTEPS per tick (240 Hz) so the tyres stay stable.

import type { TrackData } from "../tracks/types";
import type { SurfaceSample } from "../tracks/surfaces";
import {
  createCarState,
  defaultConditions,
  F1_2026,
  idleInput,
  setWorldVelocity,
  speedOf,
  stepCar,
  worldVelocity,
  type CarConditions,
  type CarInput,
  type CarSpec,
  type CarState,
} from "./carModel";
import { at, createProbe, locate, surfaceAt, trackGeom, type Probe, type TrackGeom } from "./trackProbe";

export const TICK_HZ = 60;
export const TICK_SECONDS = 1 / TICK_HZ;
export const SUBSTEPS = 4;

// Footprint of the drawn car (lib/race/carSculpt.ts: nose 2.84 m ahead of
// the CG, gearbox/wing 2.40 m behind, 1.92 m wide).
/** Contact: three circles along the car's axis. */
const CONTACT_RADIUS = 0.95;
const CONTACT_OFFSETS = [1.89, 0, -1.45];
/** Car outline corners (forward, left) for the barrier check. */
const CORNERS: [number, number][] = [
  [2.84, 0.96],
  [2.84, -0.96],
  [-2.4, 0.96],
  [-2.4, -0.96],
];
const WALL_RESTITUTION = 0.2;
const WALL_FRICTION = 0.35;
const CAR_RESTITUTION = 0.25;
const CAR_FRICTION = 0.15;

export interface SimCar {
  id: number;
  spec: CarSpec;
  state: CarState;
  input: CarInput;
  cond: CarConditions;
  /** Owner-set multipliers folded into cond every substep. */
  gripScale: number;
  wheelGrip: [number, number, number, number];
  downforceScale: number;
  dragScale: number;
  powerScale: number;
  /** World-computed air effects (1 = clean air). */
  slipstream: number;
  dirtyAir: number;
  probe: Probe;
  /** Surface under each wheel (FL, FR, RL, RR) after the last substep. */
  surfaces: SurfaceSample[];
  kerbFraction: number;
  /** Surface height under the car and visual attitude. */
  y: number;
  pitch: number;
  roll: number;
  /** Largest contact impulse this tick, N*s, and where (body frame). */
  impactImpulse: number;
  impactLocal: { forward: number; left: number };
  /** Excluded from integration (pit-lane runs, replays, remote cars). */
  kinematic: boolean;
  /** Excluded from contact (ghosts, cars in the garage). */
  ghost: boolean;
  /** Unwrapped distance along the lap, metres (laps * length + station). */
  distance: number;
  lastStation: number;
  /** Pose at the start of the current tick, for render interpolation. */
  prev: { x: number; z: number; yaw: number; y: number };
  /** Extra mass (fuel), kg, on top of the spec's base. */
  baseMassKg: number;
}

export function createSimCar(id: number, x: number, z: number, yaw: number, spec: CarSpec = F1_2026): SimCar {
  return {
    id,
    spec: { ...spec },
    state: createCarState(x, z, yaw, 0, spec),
    input: idleInput(),
    cond: defaultConditions(),
    gripScale: 1,
    wheelGrip: [1, 1, 1, 1],
    downforceScale: 1,
    dragScale: 1,
    powerScale: 1,
    slipstream: 1,
    dirtyAir: 1,
    probe: createProbe(),
    surfaces: [],
    kerbFraction: 0,
    y: 0,
    pitch: 0,
    roll: 0,
    impactImpulse: 0,
    impactLocal: { forward: 0, left: 0 },
    kinematic: false,
    ghost: false,
    distance: 0,
    lastStation: -1,
    prev: { x, z, yaw, y: 0 },
    baseMassKg: spec.massKg,
  };
}

type TickFn = (dt: number) => void;

export class SimWorld {
  readonly track: TrackData;
  readonly geom: TrackGeom;
  cars: SimCar[] = [];
  private beforeTick: TickFn[] = [];
  private afterTick: TickFn[] = [];
  private accumulator = 0;
  paused = false;
  readonly timestep = TICK_SECONDS;
  /** Fraction of a tick elapsed since the last one (render interpolation). */
  alpha = 0;

  constructor(track: TrackData) {
    this.track = track;
    this.geom = trackGeom(track);
  }

  add(car: SimCar): SimCar {
    this.cars.push(car);
    this.settle(car);
    return car;
  }

  remove(car: SimCar): void {
    this.cars = this.cars.filter((c) => c !== car);
  }

  onBeforeTick(fn: TickFn): () => void {
    this.beforeTick.push(fn);
    return () => {
      this.beforeTick = this.beforeTick.filter((f) => f !== fn);
    };
  }

  onAfterTick(fn: TickFn): () => void {
    this.afterTick.push(fn);
    return () => {
      this.afterTick = this.afterTick.filter((f) => f !== fn);
    };
  }

  /** Real-time driver: call with the frame delta; runs whole ticks. */
  advance(frameSeconds: number): number {
    if (this.paused) return 0;
    this.accumulator += Math.min(frameSeconds, 0.1);
    let ticks = 0;
    while (this.accumulator >= TICK_SECONDS && ticks < 8) {
      this.tick();
      this.accumulator -= TICK_SECONDS;
      ticks++;
    }
    if (ticks === 8) this.accumulator = 0;
    this.alpha = this.accumulator / TICK_SECONDS;
    return ticks;
  }

  /** One control tick plus its physics substeps. */
  tick(): void {
    for (const car of this.cars) {
      car.prev.x = car.state.x;
      car.prev.z = car.state.z;
      car.prev.yaw = car.state.yaw;
      car.prev.y = car.y;
    }
    for (const fn of this.beforeTick) fn(TICK_SECONDS);
    this.updateAir();
    const h = TICK_SECONDS / SUBSTEPS;
    for (const car of this.cars) {
      car.impactImpulse = 0;
    }
    for (let k = 0; k < SUBSTEPS; k++) {
      for (const car of this.cars) {
        if (car.kinematic) continue;
        this.prepare(car);
        stepCar(car.state, car.input, car.cond, h, car.spec);
        this.walls(car);
      }
      this.contacts();
    }
    for (const car of this.cars) this.settle(car);
    for (const fn of this.afterTick) fn(TICK_SECONDS);
  }

  /** Re-locates a car after a teleport and refreshes its derived state. */
  settle(car: SimCar): void {
    const g = this.geom;
    locate(g, car.state.x, car.state.z, car.probe, car.y);
    const p = car.probe;
    car.y = p.y;
    // Unwrapped lap distance.
    if (car.lastStation < 0) {
      // First placement: a grid slot behind the line is a negative distance,
      // not most of a lap ahead.
      car.distance = p.s > g.length / 2 ? p.s - g.length : p.s;
    } else {
      let d = p.s - car.lastStation;
      if (d < -g.length / 2) d += g.length;
      else if (d > g.length / 2) d -= g.length;
      car.distance += d;
    }
    car.lastStation = p.s;
    // Attitude: track grade and bank plus a little weight transfer.
    const heading = car.state.yaw;
    const tx = at(g.tx, p);
    const tz = at(g.tz, p);
    const fx = -Math.sin(heading);
    const fz = -Math.cos(heading);
    const along = fx * tx + fz * tz;
    const grade = at(g.grade, p) * along;
    const bank = at(g.bank, p) * along;
    const targetPitch = Math.atan(grade) - car.state.ax * 0.0011;
    const targetRoll = Math.atan(bank) - car.state.ay * 0.0009;
    car.pitch += (targetPitch - car.pitch) * 0.35;
    car.roll += (targetRoll - car.roll) * 0.35;
  }

  // Per-substep: wheel surfaces, slope, air.
  private prepare(car: SimCar): void {
    const g = this.geom;
    const s = car.state;
    const p = locate(g, s.x, s.z, car.probe, car.y);
    const tx = at(g.tx, p);
    const tz = at(g.tz, p);
    const rx = at(g.rx, p);
    const rz = at(g.rz, p);
    const fx = -Math.sin(s.yaw);
    const fz = -Math.cos(s.yaw);
    const lx = -Math.cos(s.yaw);
    const lz = Math.sin(s.yaw);
    const along = fx * tx + fz * tz;
    const c = car.cond;
    c.grade = at(g.grade, p) * along;
    c.verticalCurvature = at(g.vcurv, p);
    // Bank rises to the right; the car's left is -right when aligned.
    const leftDotRight = lx * rx + lz * rz;
    c.crossGrade = at(g.bank, p) * leftDotRight;
    c.downforceScale = car.downforceScale * car.dirtyAir;
    c.dragScale = car.dragScale * car.slipstream;
    c.powerScale = car.powerScale;
    // Wheels: offset the body probe through the track frame (no extra search).
    const spec = car.spec;
    const a = spec.cgToFront;
    const b = spec.wheelbase - a;
    let kerbs = 0;
    for (let i = 0; i < 4; i++) {
      const wf = i < 2 ? a : -b;
      const wl = (i % 2 === 0 ? 1 : -1) * (i < 2 ? spec.trackFront : spec.trackRear) * 0.5;
      const dxw = fx * wf + lx * wl;
      const dzw = fz * wf + lz * wl;
      wheelProbe.i = p.i;
      wheelProbe.t = p.t;
      wheelProbe.s = p.s + dxw * tx + dzw * tz;
      wheelProbe.lateral = p.lateral + dxw * rx + dzw * rz;
      const shift = (wheelProbe.s - p.s) / g.spacing + p.t;
      const di = Math.floor(shift);
      wheelProbe.i = (((p.i + di) % g.n) + g.n) % g.n;
      wheelProbe.t = shift - di;
      const surf = surfaceAt(g, wheelProbe);
      car.surfaces[i] = surf;
      if (surf.surface === "kerb") kerbs++;
      c.grip[i] = surf.gripMultiplier * car.gripScale * car.wheelGrip[i];
      // Surface constants were tuned for the old 220 kg car; scale to this mass.
      c.surfaceDrag[i] = surf.dragCoefficient * (car.spec.massKg / 220);
    }
    car.kerbFraction = kerbs / 4;
  }

  private walls(car: SimCar): void {
    const g = this.geom;
    const s = car.state;
    const p = locate(g, s.x, s.z, car.probe, car.y);
    const rx = at(g.rx, p);
    const rz = at(g.rz, p);
    const wall = at(g.wall, p);
    const fx = -Math.sin(s.yaw);
    const fz = -Math.cos(s.yaw);
    const lx = -Math.cos(s.yaw);
    const lz = Math.sin(s.yaw);
    let worst = 0;
    let worstIdx = -1;
    let worstSide = 0;
    for (let k = 0; k < 4; k++) {
      const [cf, cl] = CORNERS[k];
      const lat = p.lateral + (fx * cf + lx * cl) * rx + (fz * cf + lz * cl) * rz;
      const pen = Math.abs(lat) - wall;
      if (pen > worst) {
        worst = pen;
        worstIdx = k;
        worstSide = Math.sign(lat);
      }
    }
    if (worstIdx < 0) return;
    // Normal points back toward the track.
    const nx = -rx * worstSide;
    const nz = -rz * worstSide;
    s.x += nx * worst;
    s.z += nz * worst;
    const [cf, cl] = CORNERS[worstIdx];
    const ox = fx * cf + lx * cl;
    const oz = fz * cf + lz * cl;
    applyContact(car, ox, oz, nx, nz, Infinity, 0, 0, 0, WALL_RESTITUTION, WALL_FRICTION);
  }

  private contacts(): void {
    const cars = this.cars;
    for (let i = 0; i < cars.length; i++) {
      const A = cars[i];
      if (A.ghost) continue;
      for (let j = i + 1; j < cars.length; j++) {
        const B = cars[j];
        if (B.ghost) continue;
        const dx0 = B.state.x - A.state.x;
        const dz0 = B.state.z - A.state.z;
        if (dx0 * dx0 + dz0 * dz0 > 49) continue;
        collidePair(A, B);
      }
    }
  }

  // Slipstream and dirty air from the car ahead (per tick).
  private updateAir(): void {
    const cars = this.cars;
    const L = this.geom.length;
    for (const me of cars) {
      me.slipstream = 1;
      me.dirtyAir = 1;
      const v = speedOf(me.state);
      if (v < 20 || me.ghost) continue;
      let bestGap = Infinity;
      let lat = 0;
      for (const other of cars) {
        if (other === me || other.ghost) continue;
        let gap = other.probe.s - me.probe.s;
        if (gap < -L / 2) gap += L;
        else if (gap > L / 2) gap -= L;
        if (gap <= 2 || gap > 60) continue;
        if (gap < bestGap) {
          bestGap = gap;
          lat = Math.abs(other.probe.lateral - me.probe.lateral);
        }
      }
      if (bestGap === Infinity) continue;
      const aligned = Math.max(0, 1 - lat / 3);
      // Tow: up to ~22% less drag tucked in, fading out by 60 m.
      me.slipstream = 1 - 0.22 * aligned * Math.max(0, 1 - bestGap / 60);
      // Wake: up to ~25% less downforce within 25 m.
      me.dirtyAir = 1 - 0.25 * Math.max(0, 1 - lat / 4) * Math.max(0, 1 - bestGap / 25);
    }
  }
}

const wheelProbe = createProbe();

/**
 * Applies a contact impulse at body-relative world offset (ox, oz) along the
 * normal (nx, nz) pointing into car A. `other` velocity at the contact point
 * (vbx, vbz) and its inverse mass terms are folded in by collidePair.
 */
function applyContact(
  car: SimCar,
  ox: number,
  oz: number,
  nx: number,
  nz: number,
  _otherMass: number,
  vbx: number,
  vbz: number,
  otherInvEff: number,
  restitution: number,
  friction: number
): number {
  const s = car.state;
  const m = car.spec.massKg;
  const I = car.spec.yawInertia;
  const v = worldVelocity(s);
  // Point velocity: v + w x r, with w about +y: (w*rz, -w*rx).
  const pvx = v.x + s.yawRate * oz - vbx;
  const pvz = v.z - s.yawRate * ox - vbz;
  const vn = pvx * nx + pvz * nz;
  if (vn >= 0) return 0;
  const rxn = oz * nx - ox * nz;
  const invEff = 1 / m + (rxn * rxn) / I + otherInvEff;
  const jn = (-(1 + restitution) * vn) / invEff;
  // Friction along the tangent.
  const tx = -nz;
  const tz = nx;
  const vt = pvx * tx + pvz * tz;
  const rxt = oz * tx - ox * tz;
  const invEffT = 1 / m + (rxt * rxt) / I + otherInvEff;
  let jt = -vt / invEffT;
  const maxT = friction * jn;
  jt = Math.max(-maxT, Math.min(maxT, jt));
  const jx = nx * jn + tx * jt;
  const jz = nz * jn + tz * jt;
  setWorldVelocity(s, v.x + jx / m, v.z + jz / m);
  s.yawRate += (oz * jx - ox * jz) / I;
  if (jn > car.impactImpulse) {
    car.impactImpulse = jn;
    const fx = -Math.sin(s.yaw);
    const fz = -Math.cos(s.yaw);
    const lx = -Math.cos(s.yaw);
    const lz = Math.sin(s.yaw);
    car.impactLocal.forward = ox * fx + oz * fz;
    car.impactLocal.left = ox * lx + oz * lz;
  }
  // Scrub the wheels to the new ground speed so contact doesn't leave them spinning wildly.
  return jn;
}

function collidePair(A: SimCar, B: SimCar): void {
  const sa = A.state;
  const sb = B.state;
  const afx = -Math.sin(sa.yaw);
  const afz = -Math.cos(sa.yaw);
  const bfx = -Math.sin(sb.yaw);
  const bfz = -Math.cos(sb.yaw);
  let best = 0;
  let bi = 0;
  let bj = 0;
  let bnx = 0;
  let bnz = 0;
  for (let i = 0; i < 3; i++) {
    const ax = sa.x + afx * CONTACT_OFFSETS[i];
    const az = sa.z + afz * CONTACT_OFFSETS[i];
    for (let j = 0; j < 3; j++) {
      const bx = sb.x + bfx * CONTACT_OFFSETS[j];
      const bz = sb.z + bfz * CONTACT_OFFSETS[j];
      const dx = ax - bx;
      const dz = az - bz;
      const d2 = dx * dx + dz * dz;
      const pen = 2 * CONTACT_RADIUS - Math.sqrt(d2);
      if (pen > best) {
        best = pen;
        bi = i;
        bj = j;
        const d = Math.sqrt(d2) || 1;
        bnx = dx / d;
        bnz = dz / d;
      }
    }
  }
  if (best <= 0) return;
  const kinA = A.kinematic;
  const kinB = B.kinematic;
  // Separate.
  const shareA = kinA ? 0 : kinB ? 1 : 0.5;
  const shareB = kinB ? 0 : kinA ? 1 : 0.5;
  sa.x += bnx * best * shareA;
  sa.z += bnz * best * shareA;
  sb.x -= bnx * best * shareB;
  sb.z -= bnz * best * shareB;
  // Contact point: midway between the two circle centres.
  const cxA = afx * CONTACT_OFFSETS[bi] - bnx * CONTACT_RADIUS;
  const czA = afz * CONTACT_OFFSETS[bi] - bnz * CONTACT_RADIUS;
  const cxB = bfx * CONTACT_OFFSETS[bj] + bnx * CONTACT_RADIUS;
  const czB = bfz * CONTACT_OFFSETS[bj] + bnz * CONTACT_RADIUS;
  const va = worldVelocity(sa);
  const vb = worldVelocity(sb);
  const pax = va.x + sa.yawRate * czA;
  const paz = va.z - sa.yawRate * cxA;
  const pbx = vb.x + sb.yawRate * czB;
  const pbz = vb.z - sb.yawRate * cxB;
  const relN = (pax - pbx) * bnx + (paz - pbz) * bnz;
  if (relN >= 0) return;
  const rA = czA * bnx - cxA * bnz;
  const rB = czB * bnx - cxB * bnz;
  const invA = kinA ? 0 : 1 / A.spec.massKg + (rA * rA) / A.spec.yawInertia;
  const invB = kinB ? 0 : 1 / B.spec.massKg + (rB * rB) / B.spec.yawInertia;
  if (invA + invB === 0) return;
  const jn = (-(1 + CAR_RESTITUTION) * relN) / (invA + invB);
  const tx = -bnz;
  const tz = bnx;
  const relT = (pax - pbx) * tx + (paz - pbz) * tz;
  let jt = -relT / (invA + invB);
  const maxT = CAR_FRICTION * jn;
  jt = Math.max(-maxT, Math.min(maxT, jt));
  const jx = bnx * jn + tx * jt;
  const jz = bnz * jn + tz * jt;
  if (!kinA) applyRaw(A, cxA, czA, jx, jz, jn);
  if (!kinB) applyRaw(B, cxB, czB, -jx, -jz, jn);
}

function applyRaw(car: SimCar, ox: number, oz: number, jx: number, jz: number, jn: number): void {
  const s = car.state;
  const v = worldVelocity(s);
  setWorldVelocity(s, v.x + jx / car.spec.massKg, v.z + jz / car.spec.massKg);
  s.yawRate += (oz * jx - ox * jz) / car.spec.yawInertia;
  if (jn > car.impactImpulse) {
    car.impactImpulse = jn;
    const fx = -Math.sin(s.yaw);
    const fz = -Math.cos(s.yaw);
    const lx = -Math.cos(s.yaw);
    const lz = Math.sin(s.yaw);
    car.impactLocal.forward = ox * fx + oz * fz;
    car.impactLocal.left = ox * lx + oz * lz;
  }
}

/** Places a car at a pose with a speed along its heading. */
export function placeCar(world: SimWorld, car: SimCar, x: number, z: number, yaw: number, speed = 0): void {
  const st = createCarState(x, z, yaw, speed, car.spec);
  Object.assign(car.state, st);
  car.probe.i = -1;
  // lastStation is kept, so the distance raced carries across the move.
  world.settle(car);
  car.prev.x = x;
  car.prev.z = z;
  car.prev.yaw = yaw;
  car.prev.y = car.y;
}

/** Interpolated render pose between the last two ticks. */
export function renderPose(car: SimCar, alpha: number): { x: number; y: number; z: number; yaw: number } {
  let dy = car.state.yaw - car.prev.yaw;
  if (dy > Math.PI) dy -= 2 * Math.PI;
  else if (dy < -Math.PI) dy += 2 * Math.PI;
  // A teleport (reset, rewind) should not smear across the gap.
  const jump = Math.abs(car.state.x - car.prev.x) + Math.abs(car.state.z - car.prev.z) > 12;
  const a = jump ? 1 : alpha;
  return {
    x: car.prev.x + (car.state.x - car.prev.x) * a,
    z: car.prev.z + (car.state.z - car.prev.z) * a,
    y: car.prev.y + (car.y - car.prev.y) * a,
    yaw: car.prev.yaw + dy * a,
  };
}

// An AI racing driver on the shared car model. It drives the same physics the
// player does - no speed caps, no grip cheats - so pace comes from how much of
// the car's grip it dares to use, and racing comes from where it puts the car.
//
// Each tick it decides a lane (lateral offset from the racing line) and a
// target speed, then steers and pedals toward them:
//   steering  pure pursuit on the lane-shifted line + yaw-rate feedback
//   speed     its own speed profile (the car's envelope x its grip use)
//   racecraft follow, attack down the inside of the next corner, cover the
//             inside when defending, give room side by side, and make
//             mistakes at a rate set by its consistency.

import type { AIDifficulty } from "../ai/personalities";
import { speedOf } from "./carModel";
import { difficultyGripUse, difficultyMistakes, driverProfile, type DriverProfile } from "./drivers";
import { speedProfile, type RaceLine } from "./raceLine";
import { at, headingAt, type TrackGeom } from "./trackProbe";
import { placeCar, type SimCar, type SimWorld } from "./world";

export interface AIDriver {
  code: string;
  profile: DriverProfile;
  car: SimCar;
  line: RaceLine;
  speed: Float64Array;
  rng: () => number;
  mistakeScale: number;
  /** Current and wanted lateral offset from the racing line, m (right +). */
  lane: number;
  laneTarget: number;
  mode: "race" | "attack" | "defend" | "follow";
  modeTimer: number;
  attackSide: number;
  /** Seconds since the lights went out (negative before). */
  sinceStart: number;
  reaction: number;
  stuckTimer: number;
  mistakeTimer: number;
  inBrakeZone: boolean;
  /** Owner-set ceiling (safety car, pit limiter), m/s. */
  speedCap: number;
  recoveries: number;
  /** Optional per-tick debug trace. */
  trace?: number[][];
}

function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const profileCache = new WeakMap<RaceLine, Map<number, Float64Array>>();

function profileFor(line: RaceLine, g: TrackGeom, car: SimCar, grip: number): Float64Array {
  let byGrip = profileCache.get(line);
  if (!byGrip) {
    byGrip = new Map();
    profileCache.set(line, byGrip);
  }
  const key = Math.round(grip * 1000);
  let v = byGrip.get(key);
  if (!v) {
    v = speedProfile(line.curvature, line.ds, g, car.spec, key / 1000);
    byGrip.set(key, v);
  }
  return v;
}

export function createAIDriver(
  world: SimWorld,
  car: SimCar,
  line: RaceLine,
  code: string,
  difficulty: AIDifficulty,
  seed: number
): AIDriver {
  const profile = driverProfile(code);
  const rng = mulberry32(seed);
  const grip = profile.pace * difficultyGripUse(difficulty);
  return {
    code,
    profile,
    car,
    line,
    speed: profileFor(line, world.geom, car, grip),
    rng,
    mistakeScale: difficultyMistakes(difficulty),
    lane: 0,
    laneTarget: 0,
    mode: "race",
    modeTimer: 0,
    attackSide: 0,
    sinceStart: -1,
    reaction: 0.32 - 0.16 * profile.starts + rng() * 0.12,
    stuckTimer: 0,
    mistakeTimer: 0,
    inBrakeZone: false,
    speedCap: Infinity,
    recoveries: 0,
  };
}

/** Lerp a per-index array at a fractional station. */
function sample(arr: Float64Array, g: TrackGeom, s: number): number {
  const L = g.length;
  const f = ((((s % L) + L) % L) / g.spacing);
  const i = Math.floor(f) % g.n;
  const j = (i + 1) % g.n;
  const t = f - Math.floor(f);
  return arr[i] + (arr[j] - arr[i]) * t;
}

/** Signed station gap from a to b, wrapped to (-L/2, L/2]. */
function gapTo(g: TrackGeom, a: SimCar, b: SimCar): number {
  let d = b.probe.s - a.probe.s;
  if (d <= -g.length / 2) d += g.length;
  else if (d > g.length / 2) d -= g.length;
  return d;
}

/** Sign of the next significant corner within `range` m (+1 right, -1 left, 0 none) and its distance. */
function nextCorner(ai: AIDriver, g: TrackGeom, s: number, range: number): { side: number; dist: number } {
  const line = ai.line;
  for (let d = 20; d < range; d += 6) {
    const k = sample(line.curvature, g, s + d);
    if (Math.abs(k) > 1 / 180) return { side: Math.sign(k), dist: d };
  }
  return { side: 0, dist: Infinity };
}

export interface DriveContext {
  raceStarted: boolean;
  /** Called with the car when the driver gives up and needs resetting. */
  allowRecovery?: boolean;
}

export function driveAI(ai: AIDriver, world: SimWorld, dt: number, ctx: DriveContext): void {
  const g = world.geom;
  const car = ai.car;
  const st = car.state;
  const inp = car.input;
  const p = car.probe;
  const v = speedOf(st);
  const prof = ai.profile;
  inp.abs = true;
  inp.tc = true;
  inp.autoGear = true;
  inp.shiftUp = false;
  inp.shiftDown = false;
  // Same baseline MGU-K deployment the player's car runs when not boosting.
  inp.deploy = 0.75;

  if (!ctx.raceStarted) {
    ai.sinceStart = -1;
    inp.throttle = 0;
    inp.brake = 1;
    inp.steer = 0;
    return;
  }
  if (ai.sinceStart < 0) ai.sinceStart = 0;
  ai.sinceStart += dt;

  // --- Recovery: beached, spun to a stop, or facing the wrong way.
  const heading = headingAt(g, p);
  let headErr = st.yaw - heading;
  while (headErr > Math.PI) headErr -= 2 * Math.PI;
  while (headErr < -Math.PI) headErr += 2 * Math.PI;
  // Stuck = slow or pointing the wrong way with nobody in front holding it
  // up (a queue at a hairpin is not a crash).
  let blocked = false;
  for (const other of world.cars) {
    if (other === car || other.ghost) continue;
    const gap = gapTo(g, car, other);
    if (gap > 0 && gap < 18 && Math.abs(other.probe.lateral - p.lateral) < 4) {
      blocked = true;
      break;
    }
  }
  if (ai.sinceStart > 3 && !blocked && (v < 2.5 || Math.abs(headErr) > 2.2)) ai.stuckTimer += dt;
  else ai.stuckTimer = Math.max(0, ai.stuckTimer - dt);
  if (ai.stuckTimer > 2.5 && ctx.allowRecovery !== false) {
    recover(ai, world);
    return;
  }

  const s = p.s;
  const line = ai.line;
  const halfW = at(g.halfWidth, p);
  const lineOff = sample(line.offset, g, s);

  // --- Racecraft: pick a lane and any speed limit from traffic.
  let followCap = Infinity;
  let ahead: SimCar | null = null;
  let aheadGap = Infinity;
  let behind: SimCar | null = null;
  let behindGap = Infinity;
  const myLat = p.lateral;
  let squeeze = 0;
  const adjacent: SimCar[] = [];
  for (const other of world.cars) {
    if (other === car || other.ghost) continue;
    const gap = gapTo(g, car, other);
    const dLat = other.probe.lateral - myLat;
    if (gap > 0 && gap < 120) {
      const myPathLat = lineOff + ai.lane;
      // In my lane if it overlaps where I am or the path I am about to drive.
      const overlaps = Math.abs(other.probe.lateral - myPathLat) < 2.2 || Math.abs(dLat) < 2.1;
      if (overlaps) {
        // Never closer than I could stop to its speed (assume ~2.5 g, minus margin).
        const vo = speedOf(other.state);
        // Opening lap: the pack is nose to tail, so leave more room.
        const firstLap = car.distance < 2000;
        const room = Math.max(0, gap - (firstLap ? 7.5 : 5.5));
        followCap = Math.min(followCap, Math.sqrt(vo * vo + 2 * (firstLap ? 16 : 24) * room));
        if (gap < aheadGap) {
          ahead = other;
          aheadGap = gap;
        }
      }
    } else if (gap < 0 && gap > -40 && -gap < behindGap) {
      behind = other;
      behindGap = -gap;
    }
    // Side by side: keep a car's width of room.
    if (Math.abs(gap) < 5.8 && Math.abs(dLat) < 2.4) {
      const push = (2.4 - Math.abs(dLat)) * (dLat > 0 ? -1 : 1);
      squeeze += push;
    }
    // Alongside into a corner on the outside: the inside car owns the apex.
    if (gap > -1.5 && gap < 6 && Math.abs(dLat) < 4) adjacent.push(other);
  }

  ai.modeTimer = Math.max(0, ai.modeTimer - dt);
  const corner = nextCorner(ai, g, s, 260);
  const usable = Math.max(0.5, halfW - 1.1);
  const clampLane = (lat: number) => Math.max(-usable, Math.min(usable, lat)) - lineOff;

  if (ahead) {
    const vo = speedOf(ahead.state);
    const closing = v - vo;
    const myPace = sample(ai.speed, g, s + 40);
    const attackRange = 10 + 30 * prof.aggression;
    const fasterCar = closing > 0.8 || myPace > vo + 2;
    if (ai.mode !== "attack" && ai.modeTimer === 0 && aheadGap < attackRange && fasterCar && ai.sinceStart > 2) {
      // Down the inside of the next corner if there is room, else the other side.
      const preferred = corner.side !== 0 ? corner.side : Math.sign(ahead.probe.lateral) * -1 || 1;
      for (const side of [preferred, -preferred]) {
        const want = ahead.probe.lateral + side * 2.9;
        if (Math.abs(want) <= usable) {
          ai.mode = "attack";
          ai.attackSide = side;
          ai.modeTimer = 4 + 3 * prof.aggression;
          ai.laneTarget = clampLane(want);
          break;
        }
      }
    }
    if (ai.mode !== "attack") {
      ai.mode = "follow";
      const followGap = 7 + (1 - prof.aggression) * 8;
      followCap = Math.min(followCap, vo + 0.7 * (aheadGap - followGap));
    }
  }
  let yieldCorner = false;
  if (corner.side !== 0 && corner.dist < 140) {
    for (const other of adjacent) {
      const outside = (myLat - other.probe.lateral) * corner.side < 0;
      if (outside && ai.rng() > prof.aggression * 0.02) yieldCorner = true;
    }
  }
  if (ai.mode === "attack") {
    // A lunge from too far back into the braking zone is called off.
    const tooFar = corner.dist < 70 && aheadGap > 4 + 6 * prof.aggression;
    if (!ahead || ai.modeTimer === 0 || aheadGap > 60 || tooFar || yieldCorner) {
      ai.mode = ahead ? "follow" : "race";
      ai.modeTimer = 1.5;
    } else {
      ai.laneTarget = clampLane(ahead.probe.lateral + ai.attackSide * 2.9);
      // Overtake button: full deployment while making the move.
      inp.deploy = 1;
    }
  } else if (ai.mode === "follow" && !ahead) {
    ai.mode = "race";
  }
  // Defend: one move to the inside when a faster car closes before a corner.
  if (ai.mode === "race" && behind && behindGap < 18 && corner.dist < 220) {
    const closing = speedOf(behind.state) - v;
    if (closing > 1 && ai.rng() < prof.defence * 0.08) {
      ai.mode = "defend";
      ai.modeTimer = 2.5;
      ai.laneTarget = clampLane(corner.side * usable * 0.7);
    }
  }
  if (ai.mode === "defend" && ai.modeTimer === 0) ai.mode = "race";
  if (ai.mode === "race") ai.laneTarget = 0;

  const rate = (ai.mode === "attack" ? 4.5 : 2.2) * dt;
  ai.lane += Math.max(-rate, Math.min(rate, ai.laneTarget - ai.lane));
  ai.lane += Math.max(-6 * dt, Math.min(6 * dt, squeeze * 0.5));
  ai.lane = clampLane(lineOff + ai.lane);

  // --- Speed target.
  const lead = 0.3 - 0.12 * prof.braking - (ai.mistakeTimer > 0 ? 0.28 : 0);
  let vt = sample(ai.speed, g, s + v * Math.max(0.04, lead) + 2);
  // Braking-zone entry: roll for a mistake (outbraking itself).
  const braking = vt < v - 3;
  if (braking && !ai.inBrakeZone) {
    const rate = (1 - prof.consistency) * 0.06 * ai.mistakeScale;
    if (ai.rng() < rate) ai.mistakeTimer = 1.2;
  }
  ai.inBrakeZone = braking;
  ai.mistakeTimer = Math.max(0, ai.mistakeTimer - dt);
  // Off the line in a corner is a tighter (inside) or longer (outside) arc.
  const k = Math.abs(sample(line.curvature, g, s + 10));
  if (k > 1 / 300) vt *= 1 - Math.min(0.12, 0.014 * Math.abs(ai.lane));
  // Lights-out launch after the driver's reaction time.
  if (ai.sinceStart < ai.reaction) vt = 0;
  if (yieldCorner) vt *= 0.93;
  vt = Math.min(vt, followCap, ai.speedCap);
  if (squeeze !== 0 && ai.mode !== "attack") vt *= 0.985;

  const err = vt - v;
  if (ai.sinceStart < ai.reaction) {
    inp.throttle = 0;
    inp.brake = 1;
  } else if (err > 0) {
    inp.throttle = Math.min(1, 0.3 + err * 0.6);
    inp.brake = 0;
  } else if (err > -1.2) {
    inp.throttle = Math.max(0, 0.3 + err * 0.3);
    inp.brake = 0;
  } else {
    inp.throttle = 0;
    inp.brake = Math.min(1, 0.15 + -err * 0.2);
  }
  // Feel for the rear: ease off when it starts to slide.
  const rearSlip = Math.max(st.wheels[2].slip, st.wheels[3].slip);
  if (rearSlip > 1.15 && inp.throttle > 0) inp.throttle *= Math.max(0.2, 1 - (rearSlip - 1.15) * 1.5);
  // Understeer: the front is past its peak, so lift (and trail the brake) to load it.
  const frontSlip = Math.max(st.wheels[0].slip, st.wheels[1].slip);
  if (frontSlip > 1.3 && v > 15) {
    inp.throttle = Math.min(inp.throttle, 0.1);
    inp.brake = Math.max(inp.brake, Math.min(0.35, (frontSlip - 1.3) * 0.8));
  }
  // Low-drag mode on straights at full throttle.
  let straight = inp.throttle > 0.95 && v > 45;
  if (straight) {
    for (let d = 0; d < 140; d += 10) {
      if (Math.abs(sample(line.curvature, g, s + d)) > 1 / 700) {
        straight = false;
        break;
      }
    }
  }
  inp.lowDrag = straight;

  // --- Steering: pure pursuit to a point on the lane-shifted line.
  const ld = Math.max(8, Math.min(45, 6 + 0.42 * v));
  const ts = s + ld;
  const tLat = sample(line.offset, g, ts) + ai.lane;
  const L = g.length;
  const f = ((((ts % L) + L) % L) / g.spacing);
  const i0 = Math.floor(f) % g.n;
  const i1 = (i0 + 1) % g.n;
  const tt = f - Math.floor(f);
  const lx0 = g.x[i0] + (g.x[i1] - g.x[i0]) * tt;
  const lz0 = g.z[i0] + (g.z[i1] - g.z[i0]) * tt;
  const rx = g.rx[i0] + (g.rx[i1] - g.rx[i0]) * tt;
  const rz = g.rz[i0] + (g.rz[i1] - g.rz[i0]) * tt;
  const px = lx0 + rx * tLat;
  const pz = lz0 + rz * tLat;
  const dx = px - st.x;
  const dz = pz - st.z;
  const fx = -Math.sin(st.yaw);
  const fz = -Math.cos(st.yaw);
  const lx = -Math.cos(st.yaw);
  const lz = Math.sin(st.yaw);
  const xf = dx * fx + dz * fz;
  const yl = dx * lx + dz * lz;
  const kappa = (2 * yl) / Math.max(1, xf * xf + yl * yl);
  let delta = Math.atan(car.spec.wheelbase * kappa);
  const yawRateWanted = v * kappa;
  delta += 0.06 * (yawRateWanted - st.yawRate);
  // Never wind on more lock than the front tyres can use.
  const frontAngle = Math.max(Math.abs(st.wheels[0].slipAngle), Math.abs(st.wheels[1].slipAngle));
  if (frontAngle > car.spec.peakSlipAngleRad * 1.4 && Math.sign(delta) === Math.sign(st.steerRad) && Math.abs(delta) > Math.abs(st.steerRad)) {
    delta = st.steerRad;
  }
  inp.steer = Math.max(-1, Math.min(1, delta / car.spec.maxSteerRad));
  ai.trace?.push([s, v, vt, p.lateral, lineOff + ai.lane, inp.steer, st.yawRate, st.vy, inp.throttle, inp.brake, st.wheels[2].slip, st.wheels[0].slip]);
}

/** Puts a beached or spun car back on the racing line a little further on. */
export function recover(ai: AIDriver, world: SimWorld): void {
  const g = world.geom;
  const car = ai.car;
  // Same place on the lap, never further on (no gaining places), in a gap.
  let s = car.probe.s;
  for (let tries = 0; tries < 10; tries++) {
    const clear = world.cars.every((o) => {
      if (o === car) return true;
      let d = o.probe.s - s;
      if (d < -g.length / 2) d += g.length;
      if (d > g.length / 2) d -= g.length;
      return Math.abs(d) > 25;
    });
    if (clear) break;
    s -= 30;
  }
  const lat = sample(ai.line.offset, g, s);
  const L = g.length;
  const f = ((((s % L) + L) % L) / g.spacing);
  const i = Math.floor(f) % g.n;
  const x = g.x[i] + g.rx[i] * lat;
  const z = g.z[i] + g.rz[i] * lat;
  const yaw = Math.atan2(-g.tx[i], -g.tz[i]);
  let moved = s - car.probe.s;
  if (moved < -L / 2) moved += L;
  const keep = car.distance;
  placeCar(world, car, x, z, yaw, 18);
  // Keep lap distance continuous (recovery moves forward a little).
  car.distance = keep + moved;
  car.lastStation = car.probe.s;
  ai.lane = 0;
  ai.laneTarget = 0;
  ai.mode = "race";
  ai.stuckTimer = 0;
  ai.recoveries++;
}

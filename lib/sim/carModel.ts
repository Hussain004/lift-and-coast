// The car. One deterministic, allocation-free step function that the player,
// every AI car and the headless tests all call, so there is exactly one
// physics path.
//
// Planar rigid body (x, z, yaw, forward/lateral velocity, yaw rate) on four
// tyres. Height, grade and crest/compression load come from the track surface,
// so the car follows elevation without a 3D solver that can flip. Each wheel
// carries its own spin speed, so wheelspin, lockups, the friction circle and
// snap oversteer come out of the tyre model, not out of special cases.
//
// Units: SI. Body frame: X forward, Y left, yaw positive = turning left
// (counter-clockwise seen from above) - the same sense as the world yaw used
// by three.js here, where forward at yaw 0 is -Z.

export interface CarSpec {
  massKg: number;
  yawInertia: number;
  wheelbase: number;
  /** CG to front axle, m. Front static weight share = cgToRear / wheelbase. */
  cgToFront: number;
  trackFront: number;
  trackRear: number;
  cgHeight: number;
  wheelRadius: number;
  wheelInertiaFront: number;
  wheelInertiaRear: number;
  /** Peak tyre friction at the reference load. */
  mu: number;
  /** Rear tyres are much wider than the fronts: extra peak grip per load. */
  rearGripFactor: number;
  /** Load sensitivity: peak force ~ Fz^exp, so mu falls as load climbs. */
  loadExponent: number;
  referenceLoadN: number;
  peakSlipAngleRad: number;
  peakSlipRatio: number;
  /** Magic-formula shape: C sets how far grip falls past the peak. */
  tyreShapeC: number;
  /** Share of lateral load transfer carried by the front axle. */
  rollFrontShare: number;
  clA: number;
  clALowDrag: number;
  cdA: number;
  cdALowDrag: number;
  /** Share of downforce on the front axle. */
  aeroBalanceFront: number;
  icePowerW: number;
  /** Combustion engine power the drivetrain still makes below the band. */
  mgukPowerW: number;
  /** MGU-K deployment tapers out between these road speeds (2026 rules). */
  mgukFadeStartMs: number;
  mgukFadeEndMs: number;
  drivetrainEfficiency: number;
  gearRatios: number[];
  redlineRpm: number;
  launchRpm: number;
  idleRpm: number;
  /** Total brake torque available at the four wheels, N*m. */
  brakeTorqueTotal: number;
  /** Front share of brake torque. */
  brakeBias: number;
  maxSteerRad: number;
  rollingResistance: number;
  /** Rear differential locking per 240 Hz step (0 open .. 1 spool). */
  diffLock: number;
  /** Seconds the drive is cut during an upshift. */
  shiftCutSeconds: number;
}

// A 2026-regulation car. Mass is the 768 kg minimum plus a mid-race fuel
// load. Power: ~400 kW combustion plus a 350 kW MGU-K whose deployment fades
// out from 290 to 355 km/h. Aero: a reduced-downforce 2026 car, still about
// 2x its weight at 300 km/h in corner mode; straight mode sheds most of the
// drag and a good part of the downforce.
export const F1_2026: CarSpec = {
  massKg: 800,
  yawInertia: 1050,
  wheelbase: 3.4,
  cgToFront: 1.84,
  trackFront: 1.6,
  trackRear: 1.55,
  cgHeight: 0.3,
  wheelRadius: 0.36,
  wheelInertiaFront: 0.9,
  wheelInertiaRear: 1.4,
  mu: 1.8,
  rearGripFactor: 1.1,
  loadExponent: 0.88,
  referenceLoadN: 2000,
  peakSlipAngleRad: 0.1,
  peakSlipRatio: 0.1,
  tyreShapeC: 1.42,
  rollFrontShare: 0.55,
  clA: 5.4,
  clALowDrag: 3.0,
  cdA: 1.2,
  cdALowDrag: 0.78,
  aeroBalanceFront: 0.43,
  icePowerW: 400_000,
  mgukPowerW: 350_000,
  mgukFadeStartMs: 290 / 3.6,
  mgukFadeEndMs: 355 / 3.6,
  drivetrainEfficiency: 0.93,
  // Overall ratios (gearbox x final drive), 8 forward gears.
  gearRatios: [15.6, 12.3, 10.1, 8.6, 7.4, 6.45, 5.6, 4.9],
  redlineRpm: 12000,
  launchRpm: 7500,
  idleRpm: 4000,
  brakeTorqueTotal: 26_000,
  brakeBias: 0.56,
  maxSteerRad: 0.36,
  rollingResistance: 0.012,
  diffLock: 0.12,
  shiftCutSeconds: 0.03,
};

export const AIR_DENSITY = 1.2;
export const GRAVITY = 9.81;
/** Below this the slip denominators stop shrinking (keeps standstill sane). */
const SLIP_MIN_SPEED = 4;
const ACCEL_FILTER_HZ = 9;

export interface CarInput {
  throttle: number;
  brake: number;
  /** -1..1, positive steers left. Fraction of maxSteerRad at the wheels. */
  steer: number;
  /** MGU-K deployment fraction 0..1 (the energy system decides). */
  deploy: number;
  lowDrag: boolean;
  /** Edge-triggered gear requests (manual box). */
  shiftUp: boolean;
  shiftDown: boolean;
  /** Driver aids. */
  abs: boolean;
  tc: boolean;
  autoGear: boolean;
}

/** Per-step world/condition multipliers the caller computes. */
export interface CarConditions {
  /** Per-wheel friction multiplier (surface x compound x wear x temp x damage). FL, FR, RL, RR. */
  grip: [number, number, number, number];
  /** Per-wheel extra drag, N per m/s (gravel, grass). */
  surfaceDrag: [number, number, number, number];
  downforceScale: number;
  dragScale: number;
  powerScale: number;
  /** Track grade along the car's heading (dy/ds), and vertical curvature d2y/ds2. */
  grade: number;
  verticalCurvature: number;
  /** Cross slope: surface rise per metre toward the car's left (banking). */
  crossGrade: number;
}

export interface WheelState {
  omega: number;
  spinAngle: number;
  loadN: number;
  slipRatio: number;
  slipAngle: number;
  /** Combined normalised slip; > 1 means past the grip peak (sliding). */
  slip: number;
  fx: number;
  fy: number;
}

export interface CarState {
  x: number;
  z: number;
  yaw: number;
  /** Body-frame velocity, m/s: forward, and to the left. */
  vx: number;
  vy: number;
  yawRate: number;
  /** Filtered body-frame acceleration, m/s^2 (drives load transfer). */
  ax: number;
  ay: number;
  steerRad: number;
  gear: number;
  rpm: number;
  shiftTimer: number;
  wheels: [WheelState, WheelState, WheelState, WheelState];
  /** Outputs for HUD/audio. */
  driveForceN: number;
  absActive: boolean;
  tcActive: boolean;
  downforceN: number;
}

function wheel(): WheelState {
  return { omega: 0, spinAngle: 0, loadN: 0, slipRatio: 0, slipAngle: 0, slip: 0, fx: 0, fy: 0 };
}

export function createCarState(x: number, z: number, yaw: number, speed = 0, spec: CarSpec = F1_2026): CarState {
  const omega = speed / spec.wheelRadius;
  const s: CarState = {
    x, z, yaw, vx: speed, vy: 0, yawRate: 0, ax: 0, ay: 0, steerRad: 0,
    gear: 1, rpm: spec.idleRpm, shiftTimer: 0,
    wheels: [wheel(), wheel(), wheel(), wheel()],
    driveForceN: 0, absActive: false, tcActive: false, downforceN: 0,
  };
  for (const w of s.wheels) w.omega = omega;
  if (speed > 0) s.gear = gearForSpeed(speed, spec);
  return s;
}

export function defaultConditions(): CarConditions {
  return {
    grip: [1, 1, 1, 1],
    surfaceDrag: [0, 0, 0, 0],
    downforceScale: 1,
    dragScale: 1,
    powerScale: 1,
    grade: 0,
    verticalCurvature: 0,
    crossGrade: 0,
  };
}

export function idleInput(): CarInput {
  return {
    throttle: 0, brake: 0, steer: 0, deploy: 1, lowDrag: false,
    shiftUp: false, shiftDown: false, abs: true, tc: true, autoGear: true,
  };
}

export function speedOf(s: CarState): number {
  return Math.hypot(s.vx, s.vy);
}

/** World-frame velocity (x, z). */
export function worldVelocity(s: CarState): { x: number; z: number } {
  const fx = -Math.sin(s.yaw);
  const fz = -Math.cos(s.yaw);
  // left = (-cos yaw, +sin yaw)
  return { x: s.vx * fx - s.vy * Math.cos(s.yaw), z: s.vx * fz + s.vy * Math.sin(s.yaw) };
}

/** Sets body-frame velocity from a world-frame one. */
export function setWorldVelocity(s: CarState, vxWorld: number, vzWorld: number): void {
  const fx = -Math.sin(s.yaw);
  const fz = -Math.cos(s.yaw);
  const lx = -Math.cos(s.yaw);
  const lz = Math.sin(s.yaw);
  s.vx = vxWorld * fx + vzWorld * fz;
  s.vy = vxWorld * lx + vzWorld * lz;
}

export function engineRpm(wheelOmega: number, gear: number, spec: CarSpec): number {
  const ratio = gear >= 1 ? spec.gearRatios[gear - 1] : spec.gearRatios[0];
  return Math.abs(wheelOmega) * ratio * (60 / (2 * Math.PI));
}

export function gearForSpeed(speed: number, spec: CarSpec): number {
  const omega = speed / spec.wheelRadius;
  for (let g = 1; g <= spec.gearRatios.length; g++) {
    if (engineRpm(omega, g, spec) < spec.redlineRpm * 0.93) return g;
  }
  return spec.gearRatios.length;
}

/** Fraction of peak engine power available at this rpm. */
export function powerCurve(rpm: number, spec: CarSpec): number {
  if (rpm >= spec.redlineRpm + 250) return 0;
  if (rpm >= spec.redlineRpm) return 1 - (rpm - spec.redlineRpm) / 250;
  if (rpm >= 10_500) return 1;
  if (rpm <= 5000) return 0.45 * Math.max(0.2, rpm / 5000);
  return 0.45 + 0.55 * ((rpm - 5000) / 5500);
}

/** MGU-K power available at this road speed (before the deploy fraction). */
export function mgukPower(speed: number, spec: CarSpec): number {
  if (speed <= spec.mgukFadeStartMs) return spec.mgukPowerW;
  if (speed >= spec.mgukFadeEndMs) return 0;
  return spec.mgukPowerW * (1 - (speed - spec.mgukFadeStartMs) / (spec.mgukFadeEndMs - spec.mgukFadeStartMs));
}

// Normalised magic-formula curve, peak 1 at s = 1. With C = 1.42 a fully
// sliding tyre keeps ~80% of its peak: enough of a cliff to be felt and
// caught, not so much that every slide is a spin.
function shapeB(c: number): number {
  return Math.tan(Math.PI / (2 * c));
}

function tyreCurve(s: number, b: number, c: number): number {
  return Math.sin(c * Math.atan(b * s));
}

/** Peak tyre force for a given load (load-sensitive). */
export function peakTyreForce(loadN: number, spec: CarSpec): number {
  if (loadN <= 0) return 0;
  return spec.mu * spec.referenceLoadN * Math.pow(loadN / spec.referenceLoadN, spec.loadExponent);
}

// Wheel order: FL, FR, RL, RR. Positions in the body frame (X fwd, Y left).
function wheelPos(spec: CarSpec, i: number): [number, number] {
  const front = i < 2;
  const left = i % 2 === 0;
  const x = front ? spec.cgToFront : -(spec.wheelbase - spec.cgToFront);
  const halfTrack = (front ? spec.trackFront : spec.trackRear) / 2;
  return [x, left ? halfTrack : -halfTrack];
}

const scratchFx = [0, 0, 0, 0];
const scratchFy = [0, 0, 0, 0];

/**
 * Advances the car by dt (use <= 1/200 s). Mutates and returns `s`.
 */
export function stepCar(s: CarState, input: CarInput, cond: CarConditions, dt: number, spec: CarSpec = F1_2026): CarState {
  const m = spec.massKg;
  const L = spec.wheelbase;
  const a = spec.cgToFront;
  const b = L - a;
  const R = spec.wheelRadius;
  const B = shapeB(spec.tyreShapeC);
  const C = spec.tyreShapeC;
  const speed = Math.hypot(s.vx, s.vy);

  // --- Steering (the caller shapes the input; the rack just follows it).
  s.steerRad = Math.max(-1, Math.min(1, input.steer)) * spec.maxSteerRad;

  // --- Aero.
  const lowDrag = input.lowDrag;
  const q = 0.5 * AIR_DENSITY * s.vx * Math.abs(s.vx);
  const downforce = Math.max(0, q) * (lowDrag ? spec.clALowDrag : spec.clA) * cond.downforceScale;
  const drag = q * (lowDrag ? spec.cdALowDrag : spec.cdA) * cond.dragScale;
  s.downforceN = downforce;

  // --- Vertical load: gravity on the slope plus crest/compression.
  const vertical = Math.max(0, GRAVITY + cond.verticalCurvature * s.vx * s.vx);
  const weight = m * vertical;
  const frontStatic = (weight * b) / L;
  const rearStatic = (weight * a) / L;
  const dfFront = downforce * spec.aeroBalanceFront;
  const dfRear = downforce - dfFront;
  const longTransfer = (m * s.ax * spec.cgHeight) / L;
  const latTransferF = (m * s.ay * spec.cgHeight * spec.rollFrontShare) / spec.trackFront;
  const latTransferR = (m * s.ay * spec.cgHeight * (1 - spec.rollFrontShare)) / spec.trackRear;
  const frontAxle = frontStatic + dfFront - longTransfer;
  const rearAxle = rearStatic + dfRear + longTransfer;
  // ay > 0 is acceleration to the left: load moves to the right-hand wheels.
  const loads = [
    frontAxle / 2 - latTransferF,
    frontAxle / 2 + latTransferF,
    rearAxle / 2 - latTransferR,
    rearAxle / 2 + latTransferR,
  ];
  for (let i = 0; i < 4; i++) loads[i] = Math.max(0, loads[i]);

  // --- Gearbox.
  const gears = spec.gearRatios.length;
  if (s.shiftTimer > 0) s.shiftTimer = Math.max(0, s.shiftTimer - dt);
  const rearOmega = (s.wheels[2].omega + s.wheels[3].omega) / 2;
  if (s.gear >= 1) {
    if (input.autoGear) {
      const rpmNow = engineRpm(rearOmega, s.gear, spec);
      if (rpmNow > spec.redlineRpm * 0.985 && s.gear < gears && s.shiftTimer === 0) {
        s.gear += 1;
        s.shiftTimer = spec.shiftCutSeconds;
      } else if (s.gear > 1 && s.shiftTimer === 0) {
        const lower = engineRpm(rearOmega, s.gear - 1, spec);
        if (lower < spec.redlineRpm * 0.86) {
          s.gear -= 1;
          s.shiftTimer = spec.shiftCutSeconds * 0.5;
        }
      }
    } else {
      if (input.shiftUp && s.gear < gears) {
        s.gear += 1;
        s.shiftTimer = spec.shiftCutSeconds;
      }
      // A manual downshift that would over-rev is refused (seamless boxes do).
      if (input.shiftDown && s.gear > 1 && engineRpm(rearOmega, s.gear - 1, spec) < spec.redlineRpm + 200) {
        s.gear -= 1;
        s.shiftTimer = spec.shiftCutSeconds * 0.5;
      }
    }
  }
  const reverse = s.gear === 0;
  const ratio = reverse ? -spec.gearRatios[0] : spec.gearRatios[Math.max(1, s.gear) - 1];
  const wheelRpm = engineRpm(rearOmega, Math.max(1, s.gear), spec);
  const throttle = Math.max(0, Math.min(1, input.throttle));
  // A slipping launch clutch holds the engine at launch revs until the
  // wheels catch up.
  const rpm = Math.max(wheelRpm, throttle > 0.05 && s.gear <= 1 ? spec.launchRpm : spec.idleRpm);
  s.rpm = s.rpm + (rpm - s.rpm) * Math.min(1, dt * 40);
  const engineOmega = Math.max(1, (rpm * 2 * Math.PI) / 60);
  let crankTorque = 0;
  if (s.shiftTimer === 0 || !input.autoGear) {
    if (throttle > 0.01) {
      const ice = spec.icePowerW * powerCurve(rpm, spec);
      const k = mgukPower(speed, spec) * Math.max(0, Math.min(1, input.deploy));
      crankTorque = (throttle * (ice + k) * cond.powerScale) / engineOmega;
    } else {
      // Overrun: engine braking plus some regen, stronger at high rpm. It
      // only resists the wheels turning in the gear's direction and fades
      // out below walking pace, where the clutch opens (anti-stall).
      const wheelSpeed = rearOmega * R * (s.gear === 0 ? -1 : 1);
      const engaged = Math.max(0, Math.min(1, (wheelSpeed - 2) / 4));
      crankTorque = -(25 + 35 * (rpm / spec.redlineRpm)) * engaged;
    }
  }
  if (s.shiftTimer > 0 && throttle > 0.01) crankTorque *= 0.25;
  let driveTorque = crankTorque * Math.abs(ratio) * spec.drivetrainEfficiency * (reverse ? -1 : 1);
  if (reverse) driveTorque = Math.max(-1500, Math.min(1500, driveTorque * 0.3));

  // --- Traction control: trim drive torque when a rear wheel spins past the peak.
  s.tcActive = false;
  if (input.tc && driveTorque > 0) {
    const vRef = Math.max(SLIP_MIN_SPEED, Math.abs(s.vx));
    const spin = Math.max(s.wheels[2].omega, s.wheels[3].omega) * R - s.vx;
    const slip = spin / vRef;
    const limit = spec.peakSlipRatio * 1.05;
    // Longitudinal spin, or the rear already sliding sideways (power oversteer).
    const combined = Math.max(s.wheels[2].slip, s.wheels[3].slip);
    const cut = Math.max(
      slip > limit ? Math.min(1, (slip - limit) / (spec.peakSlipRatio * 0.8)) : 0,
      combined > 1.12 ? Math.min(1, (combined - 1.12) / 0.6) : 0,
    );
    if (cut > 0) {
      driveTorque *= 1 - 0.85 * cut;
      s.tcActive = true;
    }
  }
  s.driveForceN = driveTorque / R;

  // --- Brakes, with ABS easing pressure on a wheel past the slip peak.
  const brake = Math.max(0, Math.min(1, input.brake));
  s.absActive = false;

  // --- Tyre forces.
  let fxBody = 0;
  let fyBody = 0;
  let mz = 0;
  const cosD = Math.cos(s.steerRad);
  const sinD = Math.sin(s.steerRad);
  for (let i = 0; i < 4; i++) {
    const w = s.wheels[i];
    const [px, py] = wheelPos(spec, i);
    const steered = i < 2;
    // Contact-patch velocity in the body frame.
    const vpx = s.vx - s.yawRate * py;
    const vpy = s.vy + s.yawRate * px;
    const vLong = steered ? vpx * cosD + vpy * sinD : vpx;
    const vLat = steered ? -vpx * sinD + vpy * cosD : vpy;
    const denom = Math.max(SLIP_MIN_SPEED, Math.abs(vLong));
    const load = loads[i];
    const peak = peakTyreForce(load, spec) * cond.grip[i] * (steered ? 1 : spec.rearGripFactor);
    const kSlip = spec.peakSlipRatio;
    const tanA = Math.tan(spec.peakSlipAngleRad);

    // Wheel spin, solved implicitly against the tyre's own stiffness so the
    // stiff low-speed tyre cannot blow the integrator up.
    const inertia = steered ? spec.wheelInertiaFront : spec.wheelInertiaRear;
    let torque = 0;
    if (!steered) torque = driveTorque / 2;
    let brakeTorque = brake * spec.brakeTorqueTotal * (steered ? spec.brakeBias : 1 - spec.brakeBias) * 0.5;
    const fxAt = (omega: number): number => {
      const sx = ((omega * R - vLong) / denom) / kSlip;
      const sy = (vLat / denom) / tanA;
      const sMag = Math.hypot(sx, sy);
      if (sMag < 1e-9) return 0;
      return (peak * tyreCurve(sMag, B, C) * sx) / sMag;
    };
    const fx0 = fxAt(w.omega);
    // Upper bound of dFx/domega: the small-slip slope.
    const kStiff = ((peak * B * C) / (kSlip * denom)) * R + 1e-6;
    const h = dt / inertia;
    const base = w.omega + h * (torque - R * fx0 + R * kStiff * w.omega);
    const den = 1 + h * R * kStiff;
    // ABS: cap the pressure so the wheel settles at a target slip ratio
    // (exact for this implicit step). The target shrinks with the tyre's
    // lateral slip so a cornering wheel keeps its side grip, and the rears
    // run below peak so the car stays straight under full pedal.
    if (input.abs && brakeTorque > 0 && vLong > 3) {
      const sy = vLat / denom / tanA;
      const target = (steered ? 0.95 : 0.8) * Math.sqrt(Math.max(0.1, 1 - sy * sy)) * kSlip;
      const omegaTarget = (vLong - target * denom) / R;
      const maxTorque = Math.max(0, (base - omegaTarget * den) / h);
      if (brakeTorque > maxTorque) {
        brakeTorque = maxTorque;
        s.absActive = true;
      }
    }
    const brakeImpulse = h * brakeTorque;
    if (Math.abs(base) <= brakeImpulse) w.omega = 0;
    else w.omega = (base - Math.sign(base) * brakeImpulse) / den;
    w.spinAngle = (w.spinAngle + w.omega * dt) % (Math.PI * 2);

    // Forces from the updated spin.
    const sx = ((w.omega * R - vLong) / denom) / kSlip;
    const sy = (vLat / denom) / tanA;
    const sMag = Math.hypot(sx, sy);
    let fx = 0;
    let fy = 0;
    if (sMag > 1e-9) {
      const f = peak * tyreCurve(sMag, B, C);
      fx = (f * sx) / sMag;
      fy = (-f * sy) / sMag;
    }
    w.loadN = load;
    w.slipRatio = sx * kSlip;
    w.slipAngle = Math.atan2(vLat, Math.max(0.5, Math.abs(vLong)));
    w.slip = sMag;
    w.fx = fx;
    w.fy = fy;
    scratchFx[i] = steered ? fx * cosD - fy * sinD : fx;
    scratchFy[i] = steered ? fx * sinD + fy * cosD : fy;
    fxBody += scratchFx[i];
    fyBody += scratchFy[i];
    mz += px * scratchFy[i] - py * scratchFx[i];
  }

  // Limited-slip differential: pull the rear wheels toward a common speed.
  const mean = (s.wheels[2].omega + s.wheels[3].omega) / 2;
  const lock = 1 - Math.pow(1 - spec.diffLock, dt * 240);
  s.wheels[2].omega += (mean - s.wheels[2].omega) * lock;
  s.wheels[3].omega += (mean - s.wheels[3].omega) * lock;

  // --- Resistances.
  let resist = drag + spec.rollingResistance * weight * Math.tanh(s.vx);
  let surfaceDrag = 0;
  for (let i = 0; i < 4; i++) surfaceDrag += cond.surfaceDrag[i];
  resist += surfaceDrag * s.vx * 0.25;
  const gradeForce = m * GRAVITY * cond.grade;

  const fx = fxBody - resist - gradeForce;
  const fy = fyBody - surfaceDrag * s.vy * 0.25 - m * GRAVITY * cond.crossGrade;

  // --- Integrate (body frame, semi-implicit).
  const axBody = fx / m;
  const ayBody = fy / m;
  s.vx += (axBody + s.yawRate * s.vy) * dt;
  s.vy += (ayBody - s.yawRate * s.vx) * dt;
  s.yawRate += (mz / spec.yawInertia) * dt;
  // Very low speed: settle instead of creeping in circles.
  if (speed < 0.3 && throttle < 0.02) {
    s.yawRate *= 0.9;
    s.vy *= 0.9;
  }
  s.yaw += s.yawRate * dt;
  if (s.yaw > Math.PI) s.yaw -= 2 * Math.PI;
  else if (s.yaw < -Math.PI) s.yaw += 2 * Math.PI;
  const sinY = Math.sin(s.yaw);
  const cosY = Math.cos(s.yaw);
  // forward = (-sin, -cos), left = (-cos, +sin)
  s.x += (-sinY * s.vx - cosY * s.vy) * dt;
  s.z += (-cosY * s.vx + sinY * s.vy) * dt;

  const alpha = 1 - Math.exp(-2 * Math.PI * ACCEL_FILTER_HZ * dt);
  s.ax += (axBody - s.ax) * alpha;
  s.ay += (ayBody - s.ay) * alpha;
  return s;
}

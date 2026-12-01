// Car geometry and pose helpers shared by the race, the car meshes and the
// track tools. The vehicle dynamics themselves live in lib/sim/carModel.ts.
import { Quaternion, Vector3 } from "three";

export interface WheelLayout {
  /** Position of the wheel relative to the chassis origin. */
  position: [number, number, number];
  radius: number;
  isSteering: boolean;
  isDriven: boolean;
}

// Axle stations of the simulated car (lib/sim/carModel.ts: 3.4 m wheelbase,
// CG 1.84 m behind the front axle). The body sculpt is stretched to fit them
// (see bodyZ in lib/race/carSculpt.ts).
const FRONT_Z = -1.84;
const REAR_Z = 1.56;

// Forward is -Z. Front wheels (-Z) steer; rear wheels (+Z) are driven.
// FL, FR, RL, RR, on the simulated axles.
export const CAR_WHEELS: WheelLayout[] = [
  { position: [-0.82, -0.35, FRONT_Z], radius: 0.34, isSteering: true, isDriven: false },
  { position: [0.82, -0.35, FRONT_Z], radius: 0.34, isSteering: true, isDriven: false },
  { position: [-0.82, -0.35, REAR_Z], radius: 0.34, isSteering: false, isDriven: true },
  { position: [0.82, -0.35, REAR_Z], radius: 0.34, isSteering: false, isDriven: true },
];

/** Half extents of the car body (x, y, z), for mesh fitting. */
export const CHASSIS_HALF_EXTENTS: [number, number, number] = [0.96, 0.4, 2.62];

/** The car's mass for code that still wants a single figure (the line tools). */
export const CHASSIS_MASS = 800;
/** Static load per wheel, N (telemetry panel scale). */
export const STATIC_WHEEL_LOAD_N = (CHASSIS_MASS * 9.81) / 4;

/**
 * The four wheels' ground positions (x, z) in CAR_WHEELS order, for the
 * surface checks and the all-four-wheels-off track-limits rule.
 */
export function wheelGroundPositions(body: {
  translation(): { x: number; y: number; z: number };
  rotation(): { x: number; y: number; z: number; w: number };
}): { x: number; z: number }[] {
  const t = body.translation();
  const r = body.rotation();
  const rotation = new Quaternion(r.x, r.y, r.z, r.w);
  return CAR_WHEELS.map((wheel) => {
    const local = new Vector3(...wheel.position).applyQuaternion(rotation);
    return { x: t.x + local.x, z: t.z + local.z };
  });
}

/** Off-track distance past which a car is put back on the grid (a backstop). */
export const OFF_TRACK_RESET_METERS = 700;
/** Absolute distance from the origin that also triggers the backstop. */
export const WORLD_EDGE_RESET_METERS = 1150;
/** How far past the circuit's furthest point the world-edge backstop sits. */
export const TRACK_EDGE_MARGIN_METERS = 150;

/** Yaw (rotation about +Y) from a quaternion; forward at yaw 0 is -Z. */
export function yawFromQuaternion(x: number, y: number, z: number, w: number): number {
  return Math.atan2(2 * (w * y + x * z), 1 - 2 * (y * y + z * z));
}

/** Signed forward speed from a world velocity and heading. */
export function computeSignedForwardSpeed(linvel: { x: number; z: number }, yawRad: number): number {
  return linvel.x * -Math.sin(yawRad) + linvel.z * -Math.cos(yawRad);
}

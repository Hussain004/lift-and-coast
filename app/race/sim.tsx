"use client";

// The race's physics runtime: a stand-in for the parts of @react-three/rapier
// the race code used (Physics, useBeforePhysicsStep, useRapier().world), now
// driving the project's own car simulation (lib/sim). Bodies are SimBody
// adapters exposing the same pose/velocity accessors, so race logic that only
// reads or writes a pose did not have to change.

import { createContext, useContext, useEffect, useMemo, useRef, type ReactNode } from "react";
import { useFrame } from "@react-three/fiber";
import type { TrackData } from "@/lib/tracks/types";
import { gearForSpeed, setWorldVelocity, worldVelocity } from "@/lib/sim/carModel";
import { SimWorld, type SimCar } from "@/lib/sim/world";

const SimContext = createContext<SimWorld | null>(null);

/** Height of the chassis origin above the road (the car meshes hang off it). */
export const RIDE_HEIGHT = 0.68;

export function Physics({ track, paused, children }: { track: TrackData; paused?: boolean; children?: ReactNode }) {
  const world = useMemo(() => new SimWorld(track), [track]);
  const pausedRef = useRef(paused === true);
  useEffect(() => {
    pausedRef.current = paused === true;
  }, [paused]);
  // Negative priority: runs before the default (0) frame callbacks, so cameras
  // and HUD read this frame's poses, without taking over R3F's render loop.
  useFrame((_, dt) => {
    if (!pausedRef.current) world.advance(dt);
  }, -10);
  return <SimContext.Provider value={world}>{children}</SimContext.Provider>;
}

export function useSimWorld(): SimWorld {
  const world = useContext(SimContext);
  if (!world) throw new Error("useSimWorld outside <Physics>");
  return world;
}

/** Same shape as react-three-rapier's: `world.timestep` is the tick length. */
export function useRapier(): { world: SimWorld } {
  return { world: useSimWorld() };
}

/** Runs once per simulation tick (60 Hz), before the car dynamics step. */
export function useBeforePhysicsStep(cb: (world: SimWorld) => void): void {
  const world = useSimWorld();
  const ref = useRef(cb);
  useEffect(() => {
    ref.current = cb;
  });
  useEffect(() => world.onBeforeTick(() => ref.current(world)), [world]);
}

export function useAfterPhysicsStep(cb: (world: SimWorld) => void): void {
  const world = useSimWorld();
  const ref = useRef(cb);
  useEffect(() => {
    ref.current = cb;
  });
  useEffect(() => world.onAfterTick(() => ref.current(world)), [world]);
}

interface V3 {
  x: number;
  y: number;
  z: number;
}
interface Q4 {
  x: number;
  y: number;
  z: number;
  w: number;
}

/** Yaw-pitch-roll (YXZ) to quaternion, three.js conventions. */
export function quatFromYpr(yaw: number, pitch: number, roll: number): Q4 {
  const cy = Math.cos(yaw / 2), sy = Math.sin(yaw / 2);
  const cp = Math.cos(pitch / 2), sp = Math.sin(pitch / 2);
  const cr = Math.cos(roll / 2), sr = Math.sin(roll / 2);
  // q = qy * qx * qz
  return {
    x: cy * sp * cr + sy * cp * sr,
    y: sy * cp * cr - cy * sp * sr,
    z: cy * cp * sr - sy * sp * cr,
    w: cy * cp * cr + sy * sp * sr,
  };
}

function yawOf(q: Q4): number {
  return Math.atan2(2 * (q.w * q.y + q.x * q.z), 1 - 2 * (q.y * q.y + q.z * q.z));
}

/**
 * A car body in the RigidBody shape the race code already speaks:
 * translation/rotation/linvel/angvel and their setters.
 */
/* eslint-disable @typescript-eslint/no-unused-vars -- RigidBody-shaped signatures keep the wake flag */
export class SimBody {
  constructor(
    readonly car: SimCar,
    readonly world: SimWorld
  ) {}

  translation(): V3 {
    return { x: this.car.state.x, y: this.car.y + RIDE_HEIGHT, z: this.car.state.z };
  }

  rotation(): Q4 {
    return quatFromYpr(this.car.state.yaw, this.car.pitch, this.car.roll);
  }

  linvel(): V3 {
    const v = worldVelocity(this.car.state);
    return { x: v.x, y: 0, z: v.z };
  }

  angvel(): V3 {
    return { x: 0, y: this.car.state.yawRate, z: 0 };
  }

  mass(): number {
    return this.car.spec.massKg;
  }

  /** Moves the car without touching its drivetrain (gear, rpm, wheel spin). */
  setTranslation(p: V3, _wake?: boolean): void {
    const s = this.car.state;
    s.x = p.x;
    s.z = p.z;
    this.car.probe.i = -1;
    this.car.lastStation = -1;
    const keep = this.car.distance;
    this.world.settle(this.car);
    this.car.distance = keep;
    this.car.lastStation = this.car.probe.s;
    this.car.prev.x = p.x;
    this.car.prev.z = p.z;
    this.car.prev.y = this.car.y;
  }

  setRotation(q: Q4, _wake?: boolean): void {
    const s = this.car.state;
    const v = worldVelocity(s);
    s.yaw = yawOf(q);
    setWorldVelocity(s, v.x, v.z);
    this.car.prev.yaw = s.yaw;
  }

  setLinvel(v: V3, _wake?: boolean): void {
    const s = this.car.state;
    setWorldVelocity(s, v.x, v.z);
    // Wheels roll at the new road speed, in a gear that suits it.
    const omega = s.vx / this.car.spec.wheelRadius;
    for (const w of s.wheels) w.omega = omega;
    if (s.gear !== 0) s.gear = s.vx > 1 ? gearForSpeed(s.vx, this.car.spec) : 1;
  }

  setAngvel(v: V3, _wake?: boolean): void {
    this.car.state.yawRate = v.y;
  }

  /** Fuel load on top of the car's base mass. */
  setAdditionalMass(kg: number, _wake?: boolean): void {
    this.car.spec.massKg = this.car.baseMassKg + kg;
  }
}

/**
 * Wheel-level readouts in the shape the old raycast controller offered
 * (speed, steer and spin angles, contact points, loads), for the HUD, audio,
 * telemetry and skid marks.
 */
export class SimController {
  constructor(readonly car: SimCar) {}

  /** Signed forward speed, m/s. */
  currentVehicleSpeed(): number {
    return this.car.state.vx;
  }

  wheelSteering(i: number): number {
    return i < 2 ? this.car.state.steerRad : 0;
  }

  /** Rolling angle; negative about +X rolls the wheel forward (toward -Z). */
  wheelRotation(i: number): number {
    return -this.car.state.wheels[i].spinAngle;
  }

  wheelIsInContact(_i: number): boolean {
    return true;
  }

  wheelContactPoint(i: number): V3 {
    const s = this.car.state;
    const spec = this.car.spec;
    const fwd = i < 2 ? spec.cgToFront : -(spec.wheelbase - spec.cgToFront);
    const left = (i % 2 === 0 ? 1 : -1) * (i < 2 ? spec.trackFront : spec.trackRear) * 0.5;
    const fx = -Math.sin(s.yaw);
    const fz = -Math.cos(s.yaw);
    const lx = -Math.cos(s.yaw);
    const lz = Math.sin(s.yaw);
    return { x: s.x + fx * fwd + lx * left, y: this.car.y, z: s.z + fz * fwd + lz * left };
  }

  wheelSuspensionForce(i: number): number {
    return this.car.state.wheels[i].loadN;
  }

  /** Longitudinal tyre force over one tick, N*s (positive drives). */
  wheelForwardImpulse(i: number): number {
    return this.car.state.wheels[i].fx * (1 / 60);
  }
}

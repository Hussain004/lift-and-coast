"use client";

import { useEffect, useMemo, useRef } from "react";
import * as THREE from "three";
import { useFrame } from "@react-three/fiber";
import { useBeforePhysicsStep, useRapier, SimBody, SimController, RIDE_HEIGHT } from "./sim";
import { getPitLane, pitGateHalfWidth } from "@/lib/tracks/pitLane";
import { buildPitPath, planPitLap, samplePath, startPitRun, stepPitRun, type PitPath, type PitRunState } from "@/lib/race/pitRun";
import { CAR_WHEELS, OFF_TRACK_RESET_METERS, wheelGroundPositions } from "@/lib/physics/vehicle";
import { F1CarBody } from "./F1CarBody";
import { allWheelsOffTrack, checkTrackLimits, worldEdgeResetMeters } from "@/lib/tracks/trackLimits";
import { createStrategySystem } from "@/lib/race/strategy";
import { createWeatherSystem } from "@/lib/physics/weather";
import type { WeatherHandle } from "@/lib/race/raceOps";
import { hashDriverCode, type AIDifficulty } from "@/lib/ai/personalities";
import { createAIDriver, driveAI } from "@/lib/sim/aiDriver";
import { getRaceLine, steerLockScale } from "@/lib/sim/raceLine";
import { createSimCar, placeCar, renderPose } from "@/lib/sim/world";
import { speedOf } from "@/lib/sim/carModel";
import type { NetPoseState } from "./NetSync";
import { createLapTimer, LINE_HALF_WIDTH_METERS, standingsLapCount } from "@/lib/race/lapTimer";
import { createProgressTracker, trackProgress } from "@/lib/race/progressTracker";
import { applySnapshot, createRewindBuffer, REWIND_CAPACITY_SECONDS, snapshotOf } from "@/lib/race/rewindBuffer";
import { createPoseRing } from "@/lib/race/poseRing";
import { applyReplayPose, type RaceReplay } from "@/lib/race/raceReplay";
import { createPose } from "@/lib/race/raceRecorder";
import { REPLAY_CAPACITY_SECONDS, type SharedReplay } from "@/lib/race/replay";
import { gridSlot } from "@/lib/race/grid";
import { catchUpBonusMs, safetyCarCapMs, type SafetyCarState } from "@/lib/race/safetyCar";
import type { AudioSnapshot } from "@/lib/audio/raceAudio";
import { limiterAmount, rpmTo01, skidAmount01 } from "@/lib/audio/raceAudio";
import type { RaceState } from "@/lib/race/racePosition";
import type { QualifyingTimes } from "@/lib/race/qualifying";
import type { CarPose } from "@/lib/net/snapshots";
import type { TrackData } from "@/lib/tracks/types";

/** How far before the pit entry the AI leaves the racing line for its stop. */
const PIT_APPROACH_METERS = 150;

/**
 * One AI opponent. It drives the same simulated car as the player (lib/sim),
 * through the AI driver in lib/sim/aiDriver.ts - its own racing line, speed
 * profile and racecraft, shaped by the authored personality of the driver
 * (lib/sim/drivers.ts) and the meeting's difficulty. This component wires
 * that driver into the race: grid, lap timing and standings, qualifying
 * times, pit stops, the safety car, flashbacks, replays, online guests,
 * audio and the minimap.
 */
export function AICar({
  track,
  raceRef,
  minimapMarkerEls,
  raceStartRef,
  qualifyingRef,
  sharedRewindActiveRef,
  sharedReplayRef,
  raceReplayRef,
  gridSlotIndex = 1,
  aiIndex = 0,
  /** This rival's FIA code - selects its deterministic personality (pace,
   * aggression, risk, tire curve, passing side; see personalities.ts). */
  driverCode = "YOU",
  driverNumber = null,
  pitLapOverride = null,
  /** Meeting difficulty tier (see personalities.ts) - scales AI pace and
   * aggression only; the player's car is untouched. */
  difficulty = "pro" as AIDifficulty,
  /** Per-race random seed (see Scene.tsx) - mistake scheduling only; the
   * traits themselves are session-stable so the same code always has the
   * same character. */
  sessionSeedRef,
  safetyCarRef,
  /** Total race laps (see Scene.tsx) - the tire curve's clock. */
  raceLaps = 3,
  trafficRef,
  trafficKey,
  netInputRef,
  netPoseRef,
  carPosesRef,
  bodyColor = "#ff5a3c",
  audioRef,
  weatherRef,
  sessionMode = "race",
}: {
  track: TrackData;
  raceRef?: React.RefObject<RaceState>;
  /**
   * One minimap dot per rival, written by index (see aiIndex) - plain SVG
   * circles inside the same rotating group as the track path (see
   * page.tsx), so they inherit the egocentric transform for free.
   */
  minimapMarkerEls?: React.RefObject<(SVGCircleElement | null)[]>;
  /** Grid start (Scene.tsx) - throttle is locked out while false. */
  raceStartRef?: React.RefObject<boolean>;
  /**
   * Written by Car.tsx while the player holds the rewind key (see
   * Scene.tsx) - this car scrubs its own past alongside the player's so
   * a flashback rewinds the whole world. Each car keeps its own cursor
   * in lockstep from the same flag (same timestep, same capacity), so no
   * ordering between the two physics steps matters.
   */
  sharedRewindActiveRef?: React.RefObject<boolean>;
  /**
   * Instant replay (written by Car.tsx): while active this car shows its own
   * recorded pose from `secondsBack` behind live and does not simulate, so
   * the whole field is replayed and frozen together; when it ends the car is
   * put back on its live pose.
   */
  sharedReplayRef?: React.RefObject<SharedReplay>;
  /** Whole-race recording + post-race replay (see lib/race/raceReplay.ts). */
  raceReplayRef?: React.RefObject<RaceReplay>;
  /** Playable Qualifying (see lib/race/qualifying.ts) - shared with Car.tsx. */
  qualifyingRef?: React.RefObject<QualifyingTimes>;
  /**
   * This car's grid slot (0-based, see gridSlot in grid.ts) and index
   * among the rivals (see resolveFieldRoster) - the scene assigns slots
   * from the qualifying order, or staggered-from-pole without one.
   */
  gridSlotIndex?: number;
  aiIndex?: number;
  /**
   * This rival's FIA code - selects its deterministic personality (pace,
   * aggression, risk, tire curve, passing side; see personalities.ts).
   */
  driverCode?: string;
  /** Race number worn on the engine cover (see CarBodyMesh). */
  driverNumber?: number | null;
  /** Debug/verification: force this AI to pit at the end of this lap (?aipit=). */
  pitLapOverride?: number | null;
  /**
   * Meeting difficulty tier (see personalities.ts) - scales AI pace and
   * aggression only; the player's car is untouched.
   */
  difficulty?: AIDifficulty;
  /**
   * Per-race random seed (see Scene.tsx's sessionSeedRef) - mistake
   * scheduling only; the traits themselves are session-stable so the same
   * code always has the same character. Read live every tick through the
   * ref, so dealing the seed needs no re-render.
   */
  sessionSeedRef?: React.RefObject<number>;
  /** Safety car / VSC state (Scene.tsx): caps the straight-line speed and stops overtaking. */
  safetyCarRef?: React.RefObject<SafetyCarState>;
  /** Total race laps (see Scene.tsx) - the tire curve's clock. */
  raceLaps?: number;
  /**
   * Live traffic table (see Scene.tsx): this car reports its world
   * position here every physics tick under trafficKey, and reads the
   * table to place slow/stopped obstacles laterally (see
   * squeezeDecision) instead of guessing from the line.
   */
  trafficRef?: React.RefObject<Record<string, { x: number; z: number }>>;
  trafficKey?: string;
  /**
   * Remote-human driving (plan section 16): when present, this car is a
   * guest's car simulated on the host - inputs come over the net instead
   * of the path follower, always with auto gears (a guest's manual shifts
   * don't cross the wire; pace matches to within gearing). Stale input
   * (guest lagged or gone >500ms) falls back to the path follower, so a
   * dropped guest's car keeps racing as AI instead of parking on track.
   * Absent entirely for solo AI (and every AI on guests, which don't
   * simulate at all).
   */
  netInputRef?: React.RefObject<{ throttle: number; brake: number; steer: number; atMs: number } | null>;
  /**
   * The guest's own pose for this car (see NetSync's NetPoseState), written
   * by NetHost on its "pose" stream. The host's simulation is the shared
   * truth, but a guest is the final word on its own car, so a divergence
   * beyond a few metres is nudged out here (never a teleport) - that is
   * what keeps the guest's screen and everyone else's agreeing instead of
   * fighting, which is what the pre-fix jitter was.
   */
  netPoseRef?: React.RefObject<NetPoseState | null>;
  /**
   * Per-slot pose table (see Scene.tsx) - written every physics tick for
   * the host's snapshot broadcast. Keyed by grid slot (see gridSlotIndex).
   */
  carPosesRef?: React.RefObject<Record<number, CarPose>>;
  /** Garage pick (see lib/race/roster.ts) - this rival's own team livery. */
  bodyColor?: string;
  /** Shared with the race audio rig (see app/race/RaceAudioRig.tsx) - this
   * car fills in its own opponent slot every render frame. */
  audioRef?: React.RefObject<AudioSnapshot>;
  weatherRef?: React.RefObject<WeatherHandle>;
  sessionMode?: "practice" | "qualifying" | "race";
}) {
  const { world } = useRapier();
  const chassisRef = useRef<SimBody | null>(null);
  const controllerRef = useRef<SimController | null>(null);
  const groupRef = useRef<THREE.Group>(null);
  const steerRefs = useRef<(THREE.Group | null)[]>([]);
  const spinRefs = useRef<(THREE.Group | null)[]>([]);
  const lapTimerRef = useRef(
    createLapTimer({
      startPos: track.startPos,
      lineHalfWidth: pitGateHalfWidth(track, LINE_HALF_WIDTH_METERS),
      startsBehindLine: gridSlot(track, gridSlotIndex).startsBehindLine,
    })
  );
  const aiLapInvalidRef = useRef(false);
  const aiLapInvalidAtSecondsRef = useRef<number | null>(null);
  const aiBestLapRef = useRef<number | null>(null);
  const aiBufferRef = useRef(createRewindBuffer(REWIND_CAPACITY_SECONDS, 1 / 60));
  const aiReplayRef = useRef(createPoseRing(REPLAY_CAPACITY_SECONDS, 1 / 60));
  const raceReplayPoseRef = useRef(createPose());
  const aiWasReplayingRef = useRef(false);
  const progressTrackerRef = useRef(createProgressTracker());
  const strategyRef = useRef(createStrategySystem({ mode: "balanced" }));
  const localWeatherRef = useRef<WeatherHandle>(createWeatherSystem("clear"));
  const effectiveWeatherRef = weatherRef ?? localWeatherRef;
  const aiCursorRef = useRef(0);
  const aiWasRewindingRef = useRef(false);
  const pitRunRef = useRef<{ path: PitPath; state: PitRunState; stopSeconds: number } | null>(null);
  const pitDoneRef = useRef(false);
  const pitPoseRef = useRef({ x: 0, y: 0, z: 0, yaw: 0 });
  const driverRef = useRef<ReturnType<typeof createAIDriver> | null>(null);
  const line = useMemo(() => getRaceLine(track), [track]);

  const spawn = useMemo(() => gridSlot(track, gridSlotIndex), [track, gridSlotIndex]);

  useEffect(() => {
    const car = createSimCar(100 + aiIndex, spawn.x, spawn.z, spawn.headingRad);
    world.add(car);
    const body = new SimBody(car, world);
    chassisRef.current = body;
    controllerRef.current = new SimController(car);
    driverRef.current = createAIDriver(world, car, line, driverCode, difficulty, (sessionSeedRef?.current ?? 0) ^ hashDriverCode(driverCode));
    return () => {
      world.remove(car);
      chassisRef.current = null;
      controllerRef.current = null;
      driverRef.current = null;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [world, line]);

  useBeforePhysicsStep(() => {
    const body = chassisRef.current;
    const ai = driverRef.current;
    if (!body || !ai) return;
    const car = body.car;
    car.kinematic = false;

    // Post-race replay: posed from the whole-race recording (slot aiIndex + 1).
    const raceReplay = raceReplayRef?.current;
    if (raceReplay?.active) {
      car.kinematic = true;
      if (raceReplay.recorder.poseAt(aiIndex + 1, raceReplay.t, raceReplayPoseRef.current)) {
        applyReplayPose(body, raceReplayPoseRef.current);
      }
      return;
    }
    if (raceReplay && sessionMode === "race") {
      const at = body.translation();
      const rot = body.rotation();
      raceReplay.recorder.write(aiIndex + 1, at.x, at.y, at.z, rot.x, rot.y, rot.z, rot.w);
    }

    const replay = sharedReplayRef?.current;
    if (replay?.active) {
      aiWasReplayingRef.current = true;
      car.kinematic = true;
      const sample = aiReplayRef.current.sampleAt(replay.secondsBack);
      if (sample) applySnapshot(body, sample, true);
      return;
    }
    if (aiWasReplayingRef.current) {
      aiWasReplayingRef.current = false;
      const live = aiReplayRef.current.sampleAt(0);
      if (live) applySnapshot(body, live, false);
    }

    // Guest pose reconciliation (online): nudge toward the guest's own copy
    // on gross divergence only.
    const guestPose = netPoseRef?.current ?? null;
    const guestInput = netInputRef?.current ?? null;
    const netFresh = guestInput !== null && Date.now() - guestInput.atMs < 500;
    if (guestPose && netFresh && Date.now() - guestPose.atMs < 500) {
      const cur = body.translation();
      const gp = guestPose.pose.position;
      const dx = gp[0] - cur.x;
      const dz = gp[2] - cur.z;
      if (Math.hypot(dx, dz) > 3) body.setTranslation({ x: cur.x + dx * 0.33, y: cur.y, z: cur.z + dz * 0.33 }, true);
    }

    const pos = body.translation();
    const limitStatus = checkTrackLimits(track, pos.x, pos.z, pos.y);
    const trackedProgress = trackProgress(track, pos.x, pos.z, progressTrackerRef.current, pos.y).progressMeters;
    if (
      !Number.isFinite(pos.x + pos.z + car.state.vx + car.state.vy) ||
      limitStatus.distanceFromEdgeMeters > OFF_TRACK_RESET_METERS ||
      Math.hypot(pos.x, pos.z) > worldEdgeResetMeters(track)
    ) {
      placeCar(world, car, spawn.x, spawn.z, spawn.headingRad, 0);
      aiWasRewindingRef.current = false;
      aiCursorRef.current = 0;
      return;
    }

    // Flashback: scrub with the player, resume on release.
    if (sharedRewindActiveRef?.current ?? false) {
      aiWasRewindingRef.current = true;
      pitRunRef.current = null;
      car.kinematic = true;
      aiCursorRef.current = Math.min(aiCursorRef.current + world.timestep, aiBufferRef.current.oldestAvailableSeconds());
      const sample = aiBufferRef.current.sampleAt(aiCursorRef.current);
      if (sample) applySnapshot(body, sample, true);
      return;
    }
    if (aiWasRewindingRef.current) {
      const sample = aiBufferRef.current.resumeFrom(aiCursorRef.current);
      if (sample) applySnapshot(body, sample, false);
      const rolledBackTo = lapTimerRef.current.rewindBy(aiCursorRef.current);
      if (aiLapInvalidAtSecondsRef.current === null || rolledBackTo <= aiLapInvalidAtSecondsRef.current) {
        aiLapInvalidRef.current = false;
        aiLapInvalidAtSecondsRef.current = null;
      }
      aiCursorRef.current = 0;
      aiWasRewindingRef.current = false;
    }

    const raceStarted = raceStartRef?.current ?? true;
    if (raceStarted) {
      const lap = lapTimerRef.current.update({ x: pos.x, z: pos.z }, world.timestep);
      if (raceRef?.current) {
        const opponents = raceRef.current.opponents;
        while (opponents.length <= aiIndex) opponents.push({ lapCount: 0, progressMeters: 0, speedMs: 0 });
        opponents[aiIndex] = {
          lapCount: standingsLapCount(lap, trackedProgress, track.lengthMeters),
          progressMeters: trackedProgress,
          speedMs: car.state.vx,
          lastLapSeconds: lap.lastLapSeconds,
          bestLapSeconds: aiBestLapRef.current,
        };
      }
      if (allWheelsOffTrack(track, wheelGroundPositions(body), CAR_WHEELS[0].radius)) {
        if (!aiLapInvalidRef.current) aiLapInvalidAtSecondsRef.current = lap.currentLapSeconds;
        aiLapInvalidRef.current = true;
      }
      if (lap.crossedFinishLine && lap.lastLapSeconds !== null) {
        if (!aiLapInvalidRef.current && (aiBestLapRef.current === null || lap.lastLapSeconds < aiBestLapRef.current)) {
          aiBestLapRef.current = lap.lastLapSeconds;
        }
        if (qualifyingRef?.current && !aiLapInvalidRef.current) {
          const times = qualifyingRef.current.opponents;
          while (times.length <= aiIndex) times.push(null);
          const prev = times[aiIndex];
          if (prev === null || lap.lastLapSeconds < prev) times[aiIndex] = lap.lastLapSeconds;
        }
        aiLapInvalidRef.current = false;
      }
    }

    // Pit stop: a scripted run down the lane; the car leaves the simulation
    // (kinematic) until the lane exit hands it back.
    const pitRun = pitRunRef.current;
    if (pitRun) {
      stepPitRun(pitRun.state, pitRun.path, world.timestep, pitRun.stopSeconds);
      if (raceRef?.current) {
        const opponents = raceRef.current.opponents;
        if (opponents[aiIndex]) opponents[aiIndex] = { ...opponents[aiIndex], inPit: true, speedMs: pitRun.state.v };
      }
      const pose = samplePath(pitRun.path, pitRun.state.s, pitPoseRef.current);
      car.kinematic = !pitRun.state.done;
      car.ghost = !pitRun.state.done;
      placeCar(world, car, pose.x, pose.z, pose.yaw, pitRun.state.v);
      if (pitRun.state.done) {
        pitRunRef.current = null;
        pitDoneRef.current = true;
        car.ghost = false;
        strategyRef.current.setCompound(strategyRef.current.state.compound === "hard" ? "medium" : "hard");
      }
      return;
    }
    if (!pitDoneRef.current && sessionMode === "race" && raceStarted && !netFresh) {
      const lane = getPitLane(track);
      const planLap = lane ? planPitLap(raceLaps, hashDriverCode(driverCode), pitLapOverride) : null;
      const myLapNow = raceRef?.current?.opponents[aiIndex]?.lapCount ?? 0;
      const entryProgress = lane ? (lane.entryIndex / track.centerline.length) * track.lengthMeters : 0;
      if (
        lane &&
        planLap !== null &&
        planLap > 0 &&
        myLapNow === planLap - 1 &&
        trackedProgress >= entryProgress - PIT_APPROACH_METERS &&
        trackedProgress < entryProgress
      ) {
        const idx = limitStatus.nearestIndex;
        const path = buildPitPath(track, lane, idx, limitStatus.lateralMeters, RIDE_HEIGHT, 1 + aiIndex);
        pitRunRef.current = {
          path,
          state: startPitRun(speedOf(car.state)),
          stopSeconds: 2.4 + ((hashDriverCode(driverCode) >>> 3) % 9) / 10,
        };
        return;
      }
    }

    // Driving.
    const weather = effectiveWeatherRef.current.snapshot();
    car.gripScale = weather.gripMultiplier * (pitDoneRef.current ? 1.005 : 1);
    car.dragScale = weather.dragMultiplier;
    if (netFresh && guestInput) {
      // A guest drives this car from their machine.
      car.input.throttle = guestInput.throttle;
      car.input.brake = guestInput.brake;
      // The guest uploads steer before its speed-sensitive lock (Car.tsx
      // applies it on the driver's own machine), so apply it here too.
      car.input.steer = guestInput.steer * steerLockScale(car.state.vx, car.spec);
      car.input.deploy = 0.75;
      car.input.autoGear = true;
      car.input.abs = true;
      car.input.tc = true;
      car.input.lowDrag = false;
    } else {
      const scBase = safetyCarRef?.current ? safetyCarCapMs(safetyCarRef.current) : null;
      let gap: number | null = null;
      if (scBase !== null) {
        // Nearest car ahead on the road (by distance raced), so the queue
        // closes up behind the safety car; the leader gets no bonus.
        for (const other of world.cars) {
          const d = other.distance - car.distance;
          if (other !== car && !other.ghost && d > 0 && (gap === null || d < gap)) gap = d;
        }
      }
      ai.speedCap = scBase === null ? Infinity : scBase + catchUpBonusMs(gap);
      driveAI(ai, world, world.timestep, { raceStarted });
    }

    const snap = snapshotOf(body);
    aiBufferRef.current.push(snap);
    aiReplayRef.current.push(snap);
    if (trafficRef && trafficKey !== undefined) trafficRef.current[trafficKey] = { x: pos.x, z: pos.z };
    if (carPosesRef) {
      const rot = body.rotation();
      const lv = body.linvel();
      carPosesRef.current[gridSlotIndex] = {
        position: [pos.x, pos.y, pos.z],
        rotation: [rot.x, rot.y, rot.z, rot.w],
        linvel: [lv.x, lv.y, lv.z],
      };
    }
  });

  useFrame(() => {
    const controller = controllerRef.current;
    const body = chassisRef.current;
    if (!controller || !body) return;
    const car = body.car;
    const pose = renderPose(car, world.alpha);
    const group = groupRef.current;
    if (group) {
      group.position.set(pose.x, pose.y + RIDE_HEIGHT, pose.z);
      group.rotation.set(car.pitch, pose.yaw, car.roll, "YXZ");
    }
    const marker = minimapMarkerEls?.current?.[aiIndex];
    if (marker) {
      marker.setAttribute("cx", pose.x.toFixed(1));
      marker.setAttribute("cy", pose.z.toFixed(1));
    }
    if (audioRef) {
      const st = car.state;
      audioRef.current.opponents[aiIndex] = {
        rpm01: rpmTo01(st.rpm),
        limiter01: limiterAmount(st.rpm),
        throttle01: Math.min(1, Math.max(0, car.input.throttle)),
        skid01: skidAmount01(-st.vy, st.vx),
        x: pose.x,
        y: pose.y + RIDE_HEIGHT,
        z: pose.z,
        yawRad: pose.yaw,
        vx: body.linvel().x,
        vz: body.linvel().z,
        gear: st.gear,
        kerb01: car.kerbFraction,
        shiftSerial: 0,
      };
    }
    CAR_WHEELS.forEach((wheel, i) => {
      const steerGroup = steerRefs.current[i];
      const spinGroup = spinRefs.current[i];
      if (steerGroup && wheel.isSteering) steerGroup.rotation.y = controller.wheelSteering(i);
      if (spinGroup) spinGroup.rotation.x = controller.wheelRotation(i);
    });
  });

  return (
    <group ref={groupRef} position={[spawn.x, spawn.y, spawn.z]} rotation={[0, spawn.headingRad, 0]}>
      <F1CarBody bodyColor={bodyColor} steerRefs={steerRefs} spinRefs={spinRefs} raceNumber={driverNumber ?? null} lod />
    </group>
  );
}

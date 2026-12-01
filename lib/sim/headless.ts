// Headless race runner: a field of AI cars on one track, no rendering. Used by
// the tests and for tuning; the game itself drives the same world in real time.
import type { AIDifficulty } from "../ai/personalities";
import type { TrackData } from "../tracks/types";
import { createAIDriver, driveAI, type AIDriver } from "./aiDriver";
import { getRaceLine } from "./raceLine";
import { createSimCar, placeCar, SimWorld } from "./world";

export interface HeadlessResult {
  laps: number[][];
  order: string[];
  overtakes: number;
  contacts: number;
  recoveries: number;
  offTrackSeconds: number;
  drivers: AIDriver[];
  /** [time, code, kind] events for diagnosis. */
  events: [number, string, string][];
}

export function runHeadlessRace(
  track: TrackData,
  codes: string[],
  laps: number,
  difficulty: AIDifficulty = "pro",
  seed = 1,
  maxSeconds = 60 * 60
): HeadlessResult {
  const world = new SimWorld(track);
  const line = getRaceLine(track);
  const g = world.geom;
  const drivers: AIDriver[] = [];
  // Grid: two columns, 8 m apart, staggered, behind the line.
  codes.forEach((code, k) => {
    const back = 10 + k * 8;
    const s = g.length - back;
    const i = Math.floor(s / g.spacing) % g.n;
    const lat = (k % 2 === 0 ? -1 : 1) * Math.min(2.5, g.halfWidth[i] - 1.5);
    const x = g.x[i] + g.rx[i] * lat;
    const z = g.z[i] + g.rz[i] * lat;
    const yaw = Math.atan2(-g.tx[i], -g.tz[i]);
    const car = world.add(createSimCar(k, x, z, yaw));
    placeCar(world, car, x, z, yaw, 0);
    car.distance = -back;
    car.lastStation = car.probe.s;
    drivers.push(createAIDriver(world, car, line, code, difficulty, seed * 1000 + k));
  });
  const lapTimes: number[][] = codes.map(() => []);
  const lastCross = codes.map(() => 0);
  let t = 0;
  let overtakes = 0;
  let contacts = 0;
  let offTrack = 0;
  let prevOrder = drivers.map((d) => d.car.id);
  const events: [number, string, string][] = [];
  const lastRec = drivers.map(() => 0);
  world.onBeforeTick((dt) => {
    for (const d of drivers) driveAI(d, world, dt, { raceStarted: t > 1 });
  });
  while (t < maxSeconds) {
    world.tick();
    t += world.timestep;
    let done = true;
    for (let k = 0; k < drivers.length; k++) {
      const c = drivers[k].car;
      const lapNo = Math.floor(c.distance / g.length);
      if (lapNo > lapTimes[k].length && c.distance > 0) {
        if (lapNo >= 1) lapTimes[k].push(t - lastCross[k]);
        lastCross[k] = t;
      }
      if (lapTimes[k].length < laps) done = false;
      if (c.impactImpulse > 400) {
        contacts++;
        events.push([t, drivers[k].code, "contact"]);
      }
      if (drivers[k].recoveries > lastRec[k]) {
        lastRec[k] = drivers[k].recoveries;
        events.push([t, drivers[k].code, "recovery"]);
      }
      if (c.surfaces.filter((x) => x.surface !== "asphalt" && x.surface !== "kerb").length === 4) offTrack += world.timestep;
    }
    const order = [...drivers].sort((a, b) => b.car.distance - a.car.distance).map((d) => d.car.id);
    if (t > 8) for (let k = 0; k < order.length; k++) if (order[k] !== prevOrder[k]) overtakes += 0.5;
    prevOrder = order;
    if (done) break;
  }
  return {
    laps: lapTimes,
    order: [...drivers].sort((a, b) => b.car.distance - a.car.distance).map((d) => d.code),
    overtakes: Math.round(overtakes),
    contacts,
    recoveries: drivers.reduce((n, d) => n + d.recoveries, 0),
    offTrackSeconds: offTrack,
    drivers,
    events,
  };
}

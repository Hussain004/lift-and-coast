// The player's control path driven by a keyboard: digital keys, the real
// steering ramp and brake rise, the speed-sensitive lock, ABS and TC. The
// "driver" is the AI's wish quantized to key presses at human rate (50 ms),
// so this checks that the car is drivable on keys, not that the AI is.
import { describe, expect, it } from "vitest";
import { getTrack } from "../../lib/tracks/trackData";
import { createAIDriver, driveAI } from "../../lib/sim/aiDriver";
import { getRaceLine, steerLockScale } from "../../lib/sim/raceLine";
import { createSimCar, placeCar, SimWorld } from "../../lib/sim/world";
import { gridSlot } from "../../lib/race/grid";
import { BRAKE_RAMP_SECONDS, STEER_CENTER_RATE, STEER_RATE, stepSteering } from "../../lib/input/steering";

function keyboardLap(trackId: string) {
  const track = getTrack(trackId);
  const world = new SimWorld(track);
  const g = world.geom;
  const spot = gridSlot(track, 0);
  const car = world.add(createSimCar(0, spot.x, spot.z, spot.headingRad));
  placeCar(world, car, spot.x, spot.z, spot.headingRad, 0);
  const ai = createAIDriver(world, car, getRaceLine(track), "VER", "ace", 1);
  const dt = world.timestep;
  let keySteer = 0, keyThrottle = false, keyBrake = false;
  let steer = 0, brake = 0, tick = 0, spinTicks = 0, offTicks = 0;
  let maxYawErr = 0;
  world.onBeforeTick(() => {
    driveAI(ai, world, dt, { raceStarted: tick > 30, allowRecovery: false });
    const wish = car.input;
    if (tick % 3 === 0) {
      const scale = steerLockScale(car.state.vx, car.spec);
      const target = Math.max(-1, Math.min(1, wish.steer / scale));
      const d = target - steer;
      if (d > 0.03) keySteer = steer < 0 && target <= 0 ? 0 : 1;
      else if (d < -0.03) keySteer = steer > 0 && target >= 0 ? 0 : -1;
      else if (Math.abs(target) < 0.03) keySteer = 0;
      keyThrottle = wish.throttle > 0.5;
      keyBrake = wish.brake > 0.25;
    }
    steer = stepSteering(steer, keySteer, dt, STEER_RATE, STEER_CENTER_RATE);
    brake = keyBrake ? Math.min(1, brake + dt / BRAKE_RAMP_SECONDS) : 0;
    wish.steer = steer * steerLockScale(car.state.vx, car.spec);
    wish.throttle = keyThrottle && !keyBrake ? 1 : 0;
    wish.brake = brake;
    wish.abs = true;
    wish.tc = true;
    wish.autoGear = true;
    tick++;
  });
  const startDist = car.distance;
  while (car.distance - startDist < g.length + 5 && tick < 60 * 200) {
    world.tick();
    const p = car.probe;
    const i = p.i;
    let yawErr = Math.abs(car.state.yaw - Math.atan2(-g.tx[i], -g.tz[i]));
    yawErr = Math.min(yawErr, 2 * Math.PI - (yawErr % (2 * Math.PI)));
    if (car.state.vx > 10) maxYawErr = Math.max(maxYawErr, yawErr);
    if (yawErr > Math.PI / 2) spinTicks++;
    if (Math.abs(p.lateral) > g.halfWidth[i] + 1) offTicks++;
  }
  return { seconds: tick / 60, completed: car.distance - startDist >= g.length, spinTicks, offSeconds: offTicks / 60, maxYawErr };
}

describe("keyboard driver", () => {
  // Standing-start lap on keys; the AI's own standing lap is ~88.8 s / ~97.8 s.
  const limit: Record<string, number> = { monza: 94, singapore: 105 };
  for (const id of ["monza", "singapore"]) {
    it(`completes a clean lap of ${id} on keys with TC and ABS`, () => {
      const r = keyboardLap(id);
      process.stdout.write(`\n${id}: ${r.seconds.toFixed(2)}s off ${r.offSeconds.toFixed(1)}s maxYawErr ${(r.maxYawErr * 57.3).toFixed(0)}deg\n`);
      expect(r.completed).toBe(true);
      expect(r.spinTicks).toBe(0);
      expect(r.offSeconds).toBeLessThan(2);
      expect(r.seconds).toBeLessThan(limit[id]);
    }, 60000);
  }
});

import { describe, expect, it } from "vitest";
import * as THREE from "three";
import { quatFromYpr } from "../../app/race/sim";
import { yawFromQuaternion } from "../../lib/physics/vehicle";

describe("quatFromYpr", () => {
  it("matches three.js YXZ Euler and round-trips yaw", () => {
    for (const [yaw, pitch, roll] of [[0.3, 0.05, -0.02], [-2.9, -0.04, 0.03], [1.57, 0, 0], [3.0, 0.1, 0.1]]) {
      const q = quatFromYpr(yaw, pitch, roll);
      const t = new THREE.Quaternion().setFromEuler(new THREE.Euler(pitch, yaw, roll, "YXZ"));
      expect(Math.abs(q.x * t.x + q.y * t.y + q.z * t.z + q.w * t.w)).toBeCloseTo(1, 9);
      expect(yawFromQuaternion(q.x, q.y, q.z, q.w)).toBeCloseTo(yaw, 1);
    }
  });
});

import { SimBody } from "../../app/race/sim";
import { createSimCar, SimWorld } from "../../lib/sim/world";
import { getTrack } from "../../lib/tracks/trackData";
import { applySnapshot, snapshotOf } from "../../lib/race/rewindBuffer";

describe("SimBody pose writes", () => {
  it("restoring a snapshot at speed keeps a sensible gear and drive", () => {
    const track = getTrack("monza");
    const world = new SimWorld(track);
    const g = world.geom;
    const car = world.add(createSimCar(0, g.x[0], g.z[0], Math.atan2(-g.tx[0], -g.tz[0])));
    const body = new SimBody(car, world);
    body.setLinvel({ x: -g.tx[0] * -80, y: 0, z: -g.tz[0] * -80 });
    body.setLinvel({ x: g.tx[0] * 80, y: 0, z: g.tz[0] * 80 });
    const snap = snapshotOf(body);
    applySnapshot(body, snap, false);
    car.input.throttle = 1;
    world.tick();
    expect(car.state.gear).toBeGreaterThanOrEqual(6);
    expect(car.state.driveForceN).toBeGreaterThan(2000);
    expect(car.state.vx).toBeGreaterThan(79);
  });
});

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

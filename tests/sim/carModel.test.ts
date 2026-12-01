import { describe, expect, it } from "vitest";
import { createCarState, defaultConditions, idleInput, stepCar } from "../../lib/sim/carModel";

const dt = 1 / 240;

describe("2026 car model hits real-world performance targets", () => {
  it("0-100 ~2.6 s, 0-200 ~4.8 s, top speed 320-345 km/h", () => {
    const s = createCarState(0, 0, 0, 0);
    const inp = { ...idleInput(), throttle: 1, lowDrag: true };
    const c = defaultConditions();
    let t = 0, t100 = 0, t200 = 0;
    while (t < 40) {
      stepCar(s, inp, c, dt);
      t += dt;
      if (!t100 && s.vx * 3.6 >= 100) t100 = t;
      if (!t200 && s.vx * 3.6 >= 200) t200 = t;
    }
    expect(t100).toBeGreaterThan(2.3);
    expect(t100).toBeLessThan(3.0);
    expect(t200).toBeLessThan(5.6);
    expect(s.vx * 3.6).toBeGreaterThan(320);
    expect(s.vx * 3.6).toBeLessThan(345);
  });

  it("brakes at ~5 g from 300 km/h and stops straight", () => {
    const s = createCarState(0, 0, 0, 300 / 3.6);
    const inp = { ...idleInput(), brake: 1 };
    let peak = 0;
    while (s.vx > 1) {
      const v0 = s.vx;
      stepCar(s, inp, defaultConditions(), dt);
      peak = Math.max(peak, (v0 - s.vx) / dt / 9.81);
    }
    expect(peak).toBeGreaterThan(4.5);
    expect(Math.abs(s.yaw)).toBeLessThan(0.01);
  });
});

describe("coasting", () => {
  it("stays put with no input and coasts down without ever rolling backwards", () => {
    const dt = 1 / 240;
    const still = createCarState(0, 0, 0, 0);
    for (let k = 0; k < 240 * 10; k++) stepCar(still, idleInput(), defaultConditions(), dt);
    expect(Math.abs(still.vx)).toBeLessThan(0.05);

    const coast = createCarState(0, 0, 0, 30);
    let minV = Infinity;
    for (let k = 0; k < 240 * 30; k++) {
      stepCar(coast, idleInput(), defaultConditions(), dt);
      minV = Math.min(minV, coast.vx);
    }
    expect(minV).toBeGreaterThan(-0.05);
    expect(coast.vx).toBeLessThan(5);
  });
});

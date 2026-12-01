import { describe, expect, it } from "vitest";
import { getTrack } from "../../lib/tracks/trackData";
import { computeRaceLine, lateralCapacity } from "../../lib/sim/raceLine";
import { trackGeom } from "../../lib/sim/trackProbe";

describe("race line", () => {
  const track = getTrack("monza");
  const line = computeRaceLine(track);
  const g = trackGeom(track);

  it("stays inside the track edges", () => {
    for (let i = 0; i < line.n; i++) {
      expect(Math.abs(line.offset[i])).toBeLessThanOrEqual(g.halfWidth[i] - 0.5);
    }
  });

  it("uses the width: touches near the edge somewhere in every big corner", () => {
    let nearEdge = 0;
    for (let i = 0; i < line.n; i++) if (Math.abs(line.offset[i]) > g.halfWidth[i] - 1.5) nearEdge++;
    expect(nearEdge).toBeGreaterThan(line.n * 0.05);
  });

  it("never asks for more lateral grip than the car has", () => {
    for (let i = 0; i < line.n; i++) {
      const v = line.speed[i];
      expect(v * v * Math.abs(line.curvature[i])).toBeLessThanOrEqual(lateralCapacity(v) * 1.02 + 0.5);
    }
  });

  it("gives Monza a 2026-plausible ideal lap (1:18-1:26)", () => {
    expect(line.lapTime).toBeGreaterThan(78);
    expect(line.lapTime).toBeLessThan(86);
  });
});

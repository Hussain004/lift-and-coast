import { describe, expect, it } from "vitest";
import { getTrack } from "../lib/tracks/trackData";
import { createQualifyingReferenceTimes } from "../lib/race/qualifyingField";

const rivals = [
  { code: "VER" },
  { code: "LEC" },
  { code: "NOR" },
];

describe("createQualifyingReferenceTimes", () => {
  it("creates a finite, driver-specific reference lap for every rival", () => {
    const times = createQualifyingReferenceTimes(getTrack("spielberg"), rivals, "pro");
    expect(times.player).toBeNull();
    expect(times.opponents).toHaveLength(rivals.length);
    expect(times.opponents.every((time) => typeof time === "number" && Number.isFinite(time) && time > 0)).toBe(true);
    expect(new Set(times.opponents).size).toBeGreaterThan(1);
    expect(createQualifyingReferenceTimes(getTrack("spielberg"), rivals, "pro")).toEqual(times);
  });

  it("handles a player-only empty reference field", () => {
    expect(createQualifyingReferenceTimes(getTrack("monza"), [], "ace")).toEqual({
      player: null,
      opponents: [],
    });
  });

  it("places Monza Pro and Ace references around competitive targets", () => {
    const track = getTrack("monza");
    const pro = createQualifyingReferenceTimes(track, [{ code: "VER" }], "pro").opponents[0];
    const ace = createQualifyingReferenceTimes(track, [{ code: "VER" }], "ace").opponents[0];
    expect(pro).not.toBeNull();
    expect(ace).not.toBeNull();
    // The headless ace AI drives Monza in ~1:23.7 on the 2026 car model.
    expect(pro as number).toBeGreaterThan(83);
    expect(pro as number).toBeLessThan(88);
    expect(ace as number).toBeGreaterThan(82);
    expect(ace as number).toBeLessThan(86);
    expect(ace as number).toBeLessThan(pro as number);
  });

  it("keeps the reference field ordered by difficulty", () => {
    const track = getTrack("spielberg");
    const rookie = createQualifyingReferenceTimes(track, rivals, "rookie");
    const pro = createQualifyingReferenceTimes(track, rivals, "pro");
    const ace = createQualifyingReferenceTimes(track, rivals, "ace");
    const average = (times: number[]) => times.reduce((sum, time) => sum + time, 0) / times.length;
    expect(average(rookie.opponents as number[])).toBeGreaterThan(average(pro.opponents as number[]));
    expect(average(pro.opponents as number[])).toBeGreaterThan(average(ace.opponents as number[]));
  });
});

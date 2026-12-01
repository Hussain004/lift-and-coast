import { describe, expect, it } from "vitest";
import outlines from "../data/tracks/outlines.json";

// Direction of travel per circuit, checked against the official timing
// position traces (one lap of car positions, in driving order) on 2026-12-02.
// Singapore was the one circuit the source polyline had backwards (its T1 came
// out a right-hander); build-track.mts now reverses it. Madrid has no
// reference trace yet, so it is not pinned here.
const REAL_DIRECTION: Record<string, "clockwise" | "counterclockwise"> = {
  silverstone: "clockwise", spa: "clockwise", monza: "clockwise", suzuka: "clockwise",
  spielberg: "clockwise", bahrain: "clockwise", zandvoort: "clockwise", budapest: "clockwise",
  melbourne: "clockwise", montreal: "clockwise", mexico: "clockwise", shanghai: "clockwise",
  hockenheim: "clockwise", sepang: "clockwise", sochi: "clockwise", nurburgring: "clockwise",
  monaco: "clockwise", barcelona: "clockwise", lusail: "clockwise",
  cota: "counterclockwise", interlagos: "counterclockwise", yasmarina: "counterclockwise",
  miami: "counterclockwise", baku: "counterclockwise", singapore: "counterclockwise",
  lasvegas: "counterclockwise", jeddah: "counterclockwise", imola: "counterclockwise",
  istanbul: "counterclockwise",
};

describe("circuit direction of travel", () => {
  for (const [id, dir] of Object.entries(REAL_DIRECTION)) {
    it(`${id} runs ${dir}`, () => {
      const o = (outlines as { id: string; direction: string }[]).find((t) => t.id === id);
      expect(o?.direction).toBe(dir);
    });
  }
});

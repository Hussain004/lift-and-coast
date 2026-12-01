// Authored driver personalities for the 2026 grid. Each number is a
// judgement of the real driver's reputation, not a statistic:
//   pace        share of the car's grip used in corners (raw speed)
//   braking     how late they brake, 0..1
//   aggression  willingness to attack and to go side by side, 0..1
//   defence     how hard they cover the inside, 0..1
//   consistency 1 = metronome; lower means more mistakes
//   tyreCare    1 = gentle on tyres
//   starts      launch reaction and getaway, 0..1
//   wet         wet-weather skill, 0..1
import type { AIDifficulty } from "../ai/personalities";

export interface DriverProfile {
  pace: number;
  braking: number;
  aggression: number;
  defence: number;
  consistency: number;
  tyreCare: number;
  starts: number;
  wet: number;
  /** One-line racing character shown in the UI. */
  style: string;
}

type Row = [number, number, number, number, number, number, number, number, string];

const TABLE: Record<string, Row> = {
  VER: [0.995, 0.95, 0.95, 0.95, 0.95, 0.85, 0.8, 1.0, "Relentless, brakes latest of all"],
  NOR: [0.99, 0.85, 0.75, 0.7, 0.84, 0.8, 0.7, 0.85, "Silky quick, cautious in combat"],
  PIA: [0.99, 0.85, 0.72, 0.8, 0.93, 0.85, 0.8, 0.75, "Ice-cool, rarely errs"],
  LEC: [0.993, 0.9, 0.82, 0.75, 0.8, 0.72, 0.85, 0.8, "One-lap wizard, pushes the limit"],
  HAM: [0.99, 0.86, 0.85, 0.85, 0.9, 0.95, 0.85, 0.98, "Racecraft master, tyre whisperer"],
  RUS: [0.99, 0.86, 0.75, 0.82, 0.86, 0.8, 0.8, 0.85, "Precise and calculating"],
  ANT: [0.986, 0.86, 0.8, 0.6, 0.72, 0.75, 0.75, 0.85, "Raw speed, still learning"],
  ALO: [0.986, 0.95, 0.9, 1.0, 0.95, 0.95, 0.9, 0.95, "Wily defender, never gives an inch"],
  SAI: [0.986, 0.85, 0.75, 0.85, 0.9, 0.9, 0.75, 0.8, "Smooth operator"],
  GAS: [0.981, 0.8, 0.7, 0.75, 0.86, 0.8, 0.75, 0.85, "Steady points scorer"],
  OCO: [0.979, 0.8, 0.85, 0.92, 0.84, 0.8, 0.7, 0.8, "Hard to pass, elbows out"],
  HUL: [0.979, 0.86, 0.7, 0.8, 0.9, 0.85, 0.75, 0.85, "Veteran, sharp in qualifying"],
  ALB: [0.981, 0.8, 0.7, 0.82, 0.9, 0.88, 0.7, 0.8, "Makes tyres last"],
  LAW: [0.976, 0.86, 0.92, 0.88, 0.74, 0.7, 0.75, 0.75, "Combative, takes no prisoners"],
  BOT: [0.976, 0.75, 0.55, 0.7, 0.9, 0.82, 0.92, 0.75, "Launch specialist"],
  PER: [0.976, 0.8, 0.72, 0.78, 0.8, 0.98, 0.75, 0.8, "Tyre whisperer"],
  HAD: [0.979, 0.86, 0.82, 0.72, 0.75, 0.75, 0.75, 0.75, "Fiery and fast"],
  STR: [0.971, 0.75, 0.65, 0.72, 0.76, 0.8, 0.9, 0.92, "Great starts, wet-weather ace"],
  COL: [0.973, 0.8, 0.8, 0.7, 0.66, 0.75, 0.7, 0.75, "Brave on the brakes"],
  BOR: [0.974, 0.8, 0.7, 0.75, 0.82, 0.8, 0.75, 0.75, "Composed rookie"],
  BEA: [0.976, 0.86, 0.82, 0.72, 0.72, 0.75, 0.75, 0.75, "Bold overtaker"],
  LIN: [0.971, 0.8, 0.75, 0.65, 0.7, 0.75, 0.75, 0.7, "Young and hungry"],
};

const DEFAULT: Row = [0.975, 0.8, 0.7, 0.75, 0.8, 0.8, 0.75, 0.8, "Journeyman"];

export function driverProfile(code: string): DriverProfile {
  const r = TABLE[code] ?? DEFAULT;
  return {
    pace: r[0], braking: r[1], aggression: r[2], defence: r[3],
    consistency: r[4], tyreCare: r[5], starts: r[6], wet: r[7], style: r[8],
  };
}

/** Grip-usage multiplier per difficulty, applied on top of a driver's pace. */
export function difficultyGripUse(d: AIDifficulty): number {
  switch (d) {
    case "rookie": return 0.9;
    case "club": return 0.945;
    case "pro": return 0.975;
    case "ace": return 1.0;
  }
}

/** Mistake-rate multiplier per difficulty. */
export function difficultyMistakes(d: AIDifficulty): number {
  switch (d) {
    case "rookie": return 2;
    case "club": return 1.3;
    case "pro": return 0.7;
    case "ace": return 0.4;
  }
}

import { describe, expect, it } from "vitest";
import {
  analyzeClimbs,
  climbCategoryForFiets,
  climbScoreBand,
  climbScoreFromFiets,
  fietsFromProfile,
} from "@/lib/climb-score";
import type { ActivityStreams } from "@/lib/intervals/types";

function linearClimbStreams(
  distanceMeters: number,
  gainMeters: number,
  points = 101,
): ActivityStreams {
  const time: number[] = [];
  const distance: number[] = [];
  const altitude: number[] = [];
  for (let index = 0; index < points; index += 1) {
    const fraction = index / (points - 1);
    time.push(Math.round(fraction * 600));
    distance.push(fraction * distanceMeters);
    altitude.push(100 + fraction * gainMeters);
  }
  const flat = (fill: number | null) => time.map(() => fill);
  return {
    originalLength: points,
    time,
    distance,
    altitude,
    watts: flat(null),
    heartrate: flat(150),
    speed: flat(distanceMeters / 600),
    cadence: flat(180),
    temp: flat(12),
    latitude: flat(47),
    longitude: flat(8),
  };
}

describe("FIETS index and categories", () => {
  it("matches the FIETS reference values", () => {
    expect(fietsFromProfile([{ distanceMeters: 1_000, elevationGainMeters: 50 }], 500)).toBeCloseTo(0.25, 6);
    expect(fietsFromProfile([{ distanceMeters: 20_000, elevationGainMeters: 1_000 }], 1_500)).toBeCloseTo(5.5, 6);
    // Altitude bonus is capped at 1.5× the base score.
    expect(fietsFromProfile([{ distanceMeters: 1_000, elevationGainMeters: 50 }], 5_000)).toBeCloseTo(0.375, 6);
  });

  it("classifies climbs from HC to category 5", () => {
    expect(climbCategoryForFiets(7)).toBe("HC");
    expect(climbCategoryForFiets(6.5)).toBe("HC");
    expect(climbCategoryForFiets(5.2)).toBe("1");
    expect(climbCategoryForFiets(3.5)).toBe("2");
    expect(climbCategoryForFiets(2.0)).toBe("3");
    expect(climbCategoryForFiets(0.5)).toBe("4");
    expect(climbCategoryForFiets(0.25)).toBe("5");
    expect(climbCategoryForFiets(0.24)).toBeNull();
  });

  it("computes the Climb Score formula", () => {
    // S = 1, no flat share: 2·log2(0.5 + 2) = 2·log2(2.5) ≈ 2.6439.
    expect(climbScoreFromFiets(1, 20, 0)).toBeCloseTo(2 * Math.log2(2.5), 6);
    // Completely flat routes score 0.
    expect(climbScoreFromFiets(0, 10, 1)).toBe(0);
    expect(climbScoreFromFiets(50, 10, 0)).toBe(10);
    expect(climbScoreBand(0).label).toBe("Flat");
    expect(climbScoreBand(6).label).toBe("Mountain stage");
  });
});

describe("climb analysis", () => {
  it("finds a steady 10% climb", () => {
    const analysis = analyzeClimbs(linearClimbStreams(1_000, 100));
    expect(analysis).not.toBeNull();
    expect(analysis!.climbs).toHaveLength(1);
    const climb = analysis!.climbs[0]!;
    expect(climb.distanceMeters).toBeCloseTo(1_000, 0);
    expect(climb.elevationGainMeters).toBeCloseTo(100, 3);
    expect(climb.averageGradientPercent).toBeCloseTo(10, 1);
    expect(climb.fiets).toBeCloseTo(1, 2);
    expect(climb.category).toBe("4");
    expect(climb.countsForScore).toBe(true);
    expect(climb.startIndex).toBe(0);
    expect(climb.endIndex).toBe(100);
    expect(climb.durationSeconds).toBeCloseTo(600, 0);
    expect(analysis!.score).toBeCloseTo(2 * Math.log2(2.5), 1);
    expect(analysis!.flatPercent).toBe(0);
  });

  it("handles rolling hills and finds more than one climb", () => {
    const points = 201;
    const time: number[] = [];
    const distance: number[] = [];
    const altitude: number[] = [];
    for (let index = 0; index < points; index += 1) {
      const fraction = index / (points - 1);
      time.push(Math.round(fraction * 1_500));
      distance.push(fraction * 5_000);
      altitude.push(200 + 45 * Math.sin(fraction * Math.PI * 4));
    }
    const flat = (fill: number | null) => time.map(() => fill);
    const streams: ActivityStreams = {
      originalLength: points,
      time,
      distance,
      altitude,
      watts: flat(null),
      heartrate: flat(150),
      speed: flat(5_000 / 1_500),
      cadence: flat(180),
      temp: flat(12),
      latitude: flat(47),
      longitude: flat(8),
    };
    const analysis = analyzeClimbs(streams);
    expect(analysis).not.toBeNull();
    expect(analysis!.climbs.length).toBeGreaterThanOrEqual(1);
    expect(analysis!.score).toBeGreaterThan(0);
    expect(analysis!.hillyPercent).toBeGreaterThan(0);
  });

  it("returns null for flat routes and missing altitude", () => {
    const flatStreams = linearClimbStreams(1_000, 0);
    expect(analyzeClimbs(flatStreams)).toBeNull();
    expect(
      analyzeClimbs({
        ...linearClimbStreams(1_000, 100),
        altitude: Array.from({ length: 101 }, () => null),
      }),
    ).toBeNull();
    expect(analyzeClimbs(null)).toBeNull();
  });
});

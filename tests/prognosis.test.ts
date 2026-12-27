import { describe, expect, it } from "vitest";
import {
  buildPrognosisTable,
  buildVo2maxEstimates,
  buildVo2maxShape,
  compareModelsFromResult,
  computeMarathonShape,
  estimateEffectiveVo2max,
  marathonShapeLongRunTarget,
  marathonShapeWeeklyTarget,
  predictBock,
  predictCameron,
  predictRiegel,
  predictSteffny,
  raceEquivalentVo2max,
  shapeAdjustmentForDistance,
  vo2maxRaceTime,
} from "@/lib/prognosis";
import type { ActivitySummary } from "@/lib/intervals/types";

function run(date: string, distanceMeters: number, seconds: number, hr = 150): ActivitySummary {
  return {
    id: `a-${date}-${distanceMeters}`,
    name: "Run",
    startDateLocal: `${date}T07:00:00`,
    startDate: `${date}T05:00:00Z`,
    type: "Run",
    distanceMeters,
    movingTimeSeconds: seconds,
    elevationGainMeters: 30,
    averageSpeedMps: distanceMeters / seconds,
    averageHeartRate: hr,
    averageWatts: null,
    trainingLoad: 50,
    limited: false,
  };
}

describe("Daniels–Gilbert effective VO2max", () => {
  it("matches the Runalyze table: 10 km in 40:00 gives 52", () => {
    const vo2 = raceEquivalentVo2max(10_000, 2_400);
    expect(vo2).not.toBeNull();
    expect(vo2!).toBeCloseTo(52, 0);
    expect(raceEquivalentVo2max(5_000, 19 * 60 + 17)!).toBeCloseTo(52, 0);
    expect(raceEquivalentVo2max(21_097.5, 88 * 60 + 28)!).toBeCloseTo(52, 0);
  });

  it("solves race times back from a VO2max", () => {
    const time = vo2maxRaceTime(52, 10);
    expect(time).not.toBeNull();
    expect(time!).toBeGreaterThan(2_380);
    expect(time!).toBeLessThan(2_420);
  });

  it("estimates effective VO2max from pace and heart rate", () => {
    // 10 km in 50:00 (200 m/min) at 150 bpm with max HR 185.
    const estimate = estimateEffectiveVo2max({
      distanceMeters: 10_000,
      durationSeconds: 3_000,
      averageHeartRate: 150,
    }, { maxHeartRate: 185 });
    expect(estimate).not.toBeNull();
    // Fraction = exp((150/185 - 1.00466) / 0.68725) ≈ 0.754; speed at max ≈ 265 m/min.
    expect(estimate!).toBeGreaterThan(50.5);
    expect(estimate!).toBeLessThan(51.5);
  });

  it("applies the correction factor and rejects unusable runs", () => {
    const base = estimateEffectiveVo2max({
      distanceMeters: 10_000,
      durationSeconds: 3_000,
      averageHeartRate: 150,
    }, { maxHeartRate: 185 })!;
    const corrected = estimateEffectiveVo2max({
      distanceMeters: 10_000,
      durationSeconds: 3_000,
      averageHeartRate: 150,
    }, { maxHeartRate: 185, correctionFactor: 0.9 })!;
    expect(corrected).toBeCloseTo(base * 0.9, 5);
    expect(
      estimateEffectiveVo2max({
        distanceMeters: 10_000,
        durationSeconds: 200,
        averageHeartRate: 150,
      }),
    ).toBeNull();
    expect(
      estimateEffectiveVo2max({
        distanceMeters: 10_000,
        durationSeconds: 3_000,
        averageHeartRate: null,
      }),
    ).toBeNull();
  });
});

describe("VO2max shape and marathon shape", () => {
  const today = "2026-12-27";

  it("averages the last 30 days and compares with the previous 30", () => {
    const activities = [
      run("2026-11-10", 8_000, 2_600, 150),
      run("2026-12-10", 8_000, 2_500, 150),
      run("2026-12-20", 10_000, 2_950, 150),
      { ...run("2026-12-21", 10_000, 2_950, 150), type: "Ride" },
      { ...run("2026-12-22", 10_000, 2_950, 150), limited: true },
    ];
    const estimates = buildVo2maxEstimates(activities, { maxHeartRate: 185 });
    expect(estimates).toHaveLength(3);
    expect(estimates.every((item) => item.vo2max > 40 && item.vo2max < 70)).toBe(true);

    const shape = buildVo2maxShape(activities, { maxHeartRate: 185, today });
    expect(shape.current).not.toBeNull();
    expect(shape.previous).not.toBeNull();
    expect(shape.last30Count).toBe(2);
    expect(shape.change).not.toBeNull();
    expect(shape.points.length).toBe(3);
    expect(shape.points[shape.points.length - 1]!.trend).toBeCloseTo(shape.current!, 6);
  });

  it("uses the Runalyze weekly and long-run targets", () => {
    expect(marathonShapeWeeklyTarget(50)).toBeCloseTo(50 ** 1.135, 6);
    expect(marathonShapeWeeklyTarget(10)).toBeCloseTo(25 ** 1.135, 6);
    expect(marathonShapeLongRunTarget(50)).toBeCloseTo(Math.log(50 / 4) * 12, 6);
  });

  it("computes marathon shape from weekly volume and long runs", () => {
    // 50^1.135 ≈ 84.8 km/week and ln(50/4)*12 ≈ 30.3 km long run target.
    const activities: ActivitySummary[] = [];
    for (let index = 0; index < 10; index += 1) {
      const day = new Date(Date.UTC(2026, 11, 27 - index * 7));
      const key = day.toISOString().slice(0, 10);
      activities.push(run(key, 10_000, 3_000, 145));
      if (index < 8) {
        const longDay = new Date(Date.UTC(2026, 11, 24 - index * 7));
        activities.push(
          run(longDay.toISOString().slice(0, 10), 30_000, 10_000, 145),
        );
      }
    }
    const shape = computeMarathonShape(activities, 50, today);
    expect(shape.percent).toBeGreaterThan(40);
    expect(shape.percent).toBeLessThan(160);
    expect(shape.weeklyTargetKm).toBeCloseTo(50 ** 1.135, 4);
    expect(shape.runsInWindow).toBeGreaterThan(10);
    expect(shape.weeklyScore).toBeGreaterThan(0);
    expect(shape.longRunScore).toBeGreaterThan(0);
  });
});

describe("race prognosis", () => {
  it("reduces VO2max for longer races when shape is low", () => {
    expect(shapeAdjustmentForDistance(5, 100)).toBe(1);
    // A marathon build target is about 42.195^1.23 ≈ 99.8 shape points.
    expect(shapeAdjustmentForDistance(42.195, 100)).toBeCloseTo(1, 5);
    expect(shapeAdjustmentForDistance(42.195, 50)).toBeLessThan(1);
    expect(shapeAdjustmentForDistance(42.195, 60)).toBeGreaterThan(
      shapeAdjustmentForDistance(42.195, 50),
    );
    expect(shapeAdjustmentForDistance(100, 0)).toBeCloseTo(0.6, 3);
  });

  it("builds a shape-adjusted prognosis table", () => {
    const rows = buildPrognosisTable(52, 60);
    expect(rows.map((row) => row.id)).toEqual([
      "3k",
      "5k",
      "10k",
      "10mi",
      "half",
      "marathon",
      "50k",
    ]);
    const marathon = rows.find((row) => row.id === "marathon")!;
    expect(marathon.timeSeconds).toBeGreaterThan(marathon.flatTimeSeconds);
    expect(marathon.requiredShape).toBeCloseTo(42.195 ** 1.23, 4);
    const fiveK = rows.find((row) => row.id === "5k")!;
    expect(fiveK.shapeAdjustmentPercent).toBeLessThan(marathon.shapeAdjustmentPercent);
  });

  it("implements the Riegel, Cameron, Steffny, and Bock models", () => {
    // Riegel: 10 km in 40:00 -> marathon = 2400 * 4.2195^1.06.
    expect(predictRiegel(10_000, 2_400, 42_195)).toBeCloseTo(
      2_400 * Math.pow(4.2195, 1.06),
      3,
    );
    const cameron = predictCameron(10_000, 2_400, 42_195)!;
    expect(cameron).toBeGreaterThan(8_000);
    expect(cameron).toBeLessThan(12_000);

    const steffny10 = predictSteffny(10, 2_400, 10)!;
    expect(steffny10).toBeCloseTo(2_400, 6);
    // Steffny: 5K -> 10K is ×2 + 60 s.
    expect(predictSteffny(5, 1_200, 10)!).toBeCloseTo(2_460, 4);
    // 10K -> half is ×2.21, half -> marathon ×2.11.
    expect(predictSteffny(10, 2_400, 21.0975)!).toBeCloseTo(2_400 * 2.21, 4);
    expect(predictSteffny(21.0975, 5_304, 42.195)!).toBeCloseTo(5_304 * 2.11, 4);

    const bock = predictBock(10, 2_400, 21.0975, 5_304, 42.195);
    expect(bock).not.toBeNull();
    expect(bock!).toBeGreaterThan(9_000);
    expect(bock!).toBeLessThan(13_000);
    expect(predictBock(10, 2_400, 10, 2_400, 42.195)).toBeNull();
  });

  it("compares all models from one race result", () => {
    const rows = compareModelsFromResult(10, 2_400);
    expect(rows).toHaveLength(4);
    for (const row of rows) {
      expect(row.vo2max).toBeGreaterThan(0);
      expect(row.riegel).toBeGreaterThan(0);
      expect(row.cameron).toBeGreaterThan(0);
      expect(row.steffny).toBeGreaterThan(0);
    }
    const tenK = rows.find((row) => row.id === "10k")!;
    expect(tenK.vo2max!).toBeCloseTo(2_400, 0);
  });
});

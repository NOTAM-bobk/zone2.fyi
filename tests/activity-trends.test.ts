import { describe, expect, it } from "vitest";
import {
  activityTrendRange,
  buildActivityTrendPoints,
  describeTrend,
  feelLabel,
  formatRpe,
  formatSigned,
  formatTrendAxisTick,
  formatTrendValue,
  formFromLoad,
  normalizeIntensityPercent,
  trendMetricUnit,
} from "@/lib/activity-trends";
import type { ActivitySummary } from "@/lib/intervals/types";

function activity(
  overrides: Partial<ActivitySummary> & { id: string },
): ActivitySummary {
  return {
    name: "Session",
    startDateLocal: "2026-12-01T07:00:00",
    startDate: "2026-12-01T07:00:00Z",
    type: "Run",
    distanceMeters: 5_000,
    movingTimeSeconds: 1_800,
    elevationGainMeters: 50,
    averageSpeedMps: 3,
    averageHeartRate: 140,
    averageWatts: null,
    trainingLoad: 40,
    limited: false,
    ...overrides,
  };
}

describe("effort formatting helpers", () => {
  it("maps feel and RPE values and rejects unset values", () => {
    expect(feelLabel(1)).toBe("Strong");
    expect(feelLabel(2)).toBe("Good");
    expect(feelLabel(3)).toBe("Normal");
    expect(feelLabel(4)).toBe("Poor");
    expect(feelLabel(5)).toBe("Weak");
    expect(feelLabel(0)).toBeNull();
    expect(feelLabel(6)).toBeNull();
    expect(formatRpe(7)).toBe("7/10");
    expect(formatRpe(0)).toBeNull();
    expect(formatRpe(11)).toBeNull();
  });

  it("calculates form and signed formatting", () => {
    expect(formFromLoad(62.4, 60.1)).toBe(2.3);
    expect(formFromLoad(40, 55.5)).toBe(-15.5);
    expect(formFromLoad(null, 50)).toBeNull();
    expect(formFromLoad(50, 0)).toBeNull();
    expect(formatSigned(2.3)).toBe("+2.3");
    expect(formatSigned(-5)).toBe("-5.0");
    expect(formatSigned(0)).toBe("0.0");
  });

  it("normalizes intensity percentages", () => {
    expect(normalizeIntensityPercent(0.87)).toBeCloseTo(87);
    expect(normalizeIntensityPercent(87.4)).toBe(87.4);
    expect(normalizeIntensityPercent(0)).toBeNull();
    expect(normalizeIntensityPercent(null)).toBeNull();
  });
});

describe("trend metric values and units", () => {
  it("formats each metric for the stat graph", () => {
    expect(formatTrendValue("rpe", 7, "metric", "run")).toBe("7/10");
    expect(formatTrendValue("feel", 2, "metric", "run")).toBe("Good");
    expect(formatTrendValue("form", 2.3, "metric", "run")).toBe("+2.3");
    expect(formatTrendValue("fitness", 62.4, "metric", "run")).toBe("62.4");
    expect(formatTrendValue("carbsUsed", 240, "metric", "run")).toBe("240 g");
    expect(formatTrendValue("heartRate", 141, "metric", "run")).toBe("141 bpm");
    expect(formatTrendValue("speed", 3, "metric", "run")).toBe("5:33 /km");
    expect(formatTrendValue("speed", 3, "metric", "ride")).toBe("10.8 km/h");
    expect(formatTrendAxisTick("feel", 2, "metric", "run")).toBe("Good");
    expect(formatTrendAxisTick("intensity", 87.4, "metric", "run")).toBe("87%");
  });

  it("labels units by sport and unit system", () => {
    expect(trendMetricUnit("speed", "metric", "run")).toBe("min/km");
    expect(trendMetricUnit("speed", "imperial", "run")).toBe("min/mi");
    expect(trendMetricUnit("speed", "metric", "ride")).toBe("km/h");
    expect(trendMetricUnit("distance", "imperial", "run")).toBe("mi");
    expect(trendMetricUnit("elevation", "imperial", "run")).toBe("ft");
    expect(trendMetricUnit("feel", "metric", "run")).toBe("1–5");
  });
});

describe("buildActivityTrendPoints", () => {
  it("merges history with the current activity and sorts by time", () => {
    const first = activity({
      id: "a1",
      name: "Easy",
      startDateLocal: "2026-12-01T07:00:00",
      rpe: 4,
    });
    const earlier = activity({
      id: "a2",
      name: "Intervals",
      startDateLocal: "2026-12-10T18:00:00",
      rpe: 8,
    });
    const staleCurrent = activity({
      id: "a3",
      name: "Old name",
      startDateLocal: "2026-12-15T07:00:00",
      rpe: 5,
    });
    const current = activity({
      ...staleCurrent,
      name: "Threshold",
      rpe: 7,
    });

    const points = buildActivityTrendPoints(
      "rpe",
      [earlier, first, staleCurrent],
      current,
      "metric",
      "run",
    );
    expect(points.map((point) => [point.activityId, point.value, point.isCurrent])).toEqual([
      ["a1", 4, false],
      ["a2", 8, false],
      ["a3", 7, true],
    ]);
    expect(points[0]?.formatted).toBe("4/10");
    expect(points[0]?.dateKey).toBe("2026-12-01");
    expect(points[0]?.activityName).toBe("Easy");
  });

  it("derives form from fitness and fatigue and skips missing values", () => {
    const history = [
      activity({
        id: "f1",
        startDateLocal: "2026-12-01T07:00:00",
        fitness: 60,
        fatigue: 65,
      }),
      activity({
        id: "f2",
        startDateLocal: "2026-12-02T07:00:00",
        fitness: null,
        fatigue: 50,
      }),
    ];
    const current = activity({
      id: "f3",
      startDateLocal: "2026-12-03T07:00:00",
      fitness: 64,
      fatigue: 58,
    });
    const points = buildActivityTrendPoints(
      "form",
      history,
      current,
      "metric",
      "run",
    );
    expect(points.map((point) => [point.activityId, point.value])).toEqual([
      ["f1", -5],
      ["f3", 6],
    ]);
    expect(points[1]?.formatted).toBe("+6.0");

    const carbs = buildActivityTrendPoints(
      "carbsIngested",
      [activity({ id: "c1", carbsIngestedGrams: 90 })],
      activity({ id: "c2", carbsIngestedGrams: null }),
      "metric",
      "run",
    );
    expect(carbs.map((point) => point.formatted)).toEqual(["90 g"]);
  });

  it("builds ranges for each window option and clamps early dates", () => {
    expect(activityTrendRange("2026-12-26")).toEqual({
      from: "2026-09-28",
      to: "2026-12-26",
    });
    expect(activityTrendRange("2026-12-26", 7)).toEqual({
      from: "2026-12-20",
      to: "2026-12-26",
    });
    expect(activityTrendRange("2026-12-26", 30).from).toBe("2026-11-27");
    expect(activityTrendRange("2026-12-26", 365).from).toBe("2025-12-27");
    expect(activityTrendRange("2000-01-10").from).toBe("2000-01-01");
  });

  it("drops history points outside the chosen window", () => {
    const old = activity({
      id: "old",
      startDateLocal: "2026-12-01T07:00:00",
      rpe: 4,
    });
    const recent = activity({
      id: "recent",
      startDateLocal: "2026-12-12T07:00:00",
      rpe: 6,
    });
    const current = activity({
      id: "current",
      startDateLocal: "2026-12-15T07:00:00",
      rpe: 8,
    });
    const points = buildActivityTrendPoints(
      "rpe",
      [old, recent],
      current,
      "metric",
      "run",
      7,
    );
    expect(points.map((point) => point.activityId)).toEqual([
      "recent",
      "current",
    ]);
  });

  it("describes a trend for screen readers", () => {
    const points = buildActivityTrendPoints(
      "rpe",
      [activity({ id: "a1", rpe: 4 })],
      activity({ id: "a2", startDateLocal: "2026-12-18T07:00:00", rpe: 7 }),
      "metric",
      "run",
    );
    const text = describeTrend("RPE", points);
    expect(text).toContain("RPE trend across 2 activities");
    expect(text).toContain("4/10");
    expect(text).toContain("7/10");
    expect(describeTrend("RPE", [])).toBe("RPE has no values in this range.");
  });
});

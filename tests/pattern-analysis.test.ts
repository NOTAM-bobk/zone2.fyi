import { describe, expect, it } from "vitest";
import {
  buildPatternGroups,
  buildPatternHistogram,
  buildPatternRows,
  buildPatternTrend,
  describePatternInsights,
  formatPatternValue,
  getPatternValue,
  quantile,
  summarizeBoxPlot,
} from "@/lib/pattern-analysis";
import type { ActivitySummary } from "@/lib/intervals/types";

function activity(overrides: Partial<ActivitySummary> & { id: string }): ActivitySummary {
  return {
    name: "Run",
    startDateLocal: "2026-12-01T07:00:00",
    startDate: "2026-12-01T06:00:00Z",
    type: "Run",
    distanceMeters: 10_000,
    movingTimeSeconds: 3_000,
    elevationGainMeters: 50,
    averageSpeedMps: 3.33,
    averageHeartRate: 150,
    averageWatts: null,
    trainingLoad: 60,
    averageCadence: 180,
    calories: 650,
    limited: false,
    ...overrides,
  };
}

describe("pattern statistics", () => {
  it("computes quantiles and Tukey box plot summaries", () => {
    expect(quantile([1, 2, 3, 4], 0.5)).toBe(2.5);
    expect(quantile([1, 2, 3, 4], 0)).toBe(1);
    expect(quantile([1, 2, 3, 4], 1)).toBe(4);
    const summary = summarizeBoxPlot([10, 12, 13, 14, 15, 16, 40])!;
    expect(summary.count).toBe(7);
    expect(summary.median).toBe(14);
    expect(summary.q1).toBe(12.5);
    expect(summary.q3).toBe(15.5);
    expect(summary.outliers).toEqual([40]);
    expect(summary.upperWhisker).toBe(16);
    expect(summary.mean).toBeCloseTo(120 / 7, 5);
    expect(summarizeBoxPlot([])).toBeNull();
  });

  it("builds histograms with clean bin widths", () => {
    const values = Array.from({ length: 100 }, (_, index) => index + 1);
    const histogram = buildPatternHistogram(values)!;
    expect(histogram.bins.reduce((sum, bin) => sum + bin.count, 0)).toBe(100);
    expect(histogram.bins.length).toBeGreaterThanOrEqual(3);
    expect(histogram.bins.length).toBeLessThanOrEqual(14);
    expect(histogram.maxCount).toBeGreaterThan(0);
    const single = buildPatternHistogram([5.2, 5.2, 5.2])!;
    expect(single.bins.reduce((sum, bin) => sum + bin.count, 0)).toBe(3);
    expect(buildPatternHistogram([])).toBeNull();
  });
});

describe("pattern grouping", () => {
  const unitSystem = "metric" as const;
  const activities: ActivitySummary[] = [
    activity({ id: "mon-1", startDateLocal: "2026-12-07T07:00:00", movingTimeSeconds: 3_000 }), // Monday, 5:00/km
    activity({ id: "mon-2", startDateLocal: "2026-12-14T07:00:00", movingTimeSeconds: 2_900 }),
    activity({ id: "sat-1", startDateLocal: "2026-12-05T07:00:00", movingTimeSeconds: 2_700 }), // Saturday, 4:30/km
    activity({
      id: "ride-1",
      type: "Ride",
      startDateLocal: "2026-12-06T09:00:00",
      distanceMeters: 40_000,
      movingTimeSeconds: 4_800,
      averageHeartRate: 135,
      averageCadence: 90,
      trainingLoad: 90,
    }),
  ];

  it("reads metric values by sport and unit system", () => {
    expect(getPatternValue("pace", activities[0]!, unitSystem)).toBeCloseTo(300, 5);
    expect(
      getPatternValue("pace", activities[0]!, "imperial"),
    ).toBeCloseTo(300 * 1.609344, 3);
    expect(getPatternValue("pace", activities[3]!, unitSystem)).toBeNull();
    expect(getPatternValue("distance", activities[3]!, unitSystem)).toBe(40);
    expect(getPatternValue("distance", activities[3]!, "imperial")).toBeCloseTo(24.85, 1);
    expect(getPatternValue("duration", activities[3]!, unitSystem)).toBe(80);
    expect(getPatternValue("load", activities[3]!, unitSystem)).toBe(90);
    expect(getPatternValue("heartRate", activities[3]!, unitSystem)).toBe(135);
    expect(
      getPatternValue("elevation", activities[0]!, "imperial"),
    ).toBeCloseTo(164.04, 1);
  });

  it("groups by weekday, month, sport, and distance band", () => {
    const rows = buildPatternRows(activities, "pace", unitSystem);
    expect(rows).toHaveLength(3);
    const weekdays = buildPatternGroups(rows, "weekday", unitSystem);
    expect(weekdays.map((group) => group.label)).toEqual(["Mon", "Sat"]);
    expect(weekdays[0]!.summary.median).toBeCloseTo(295, 5);

    const months = buildPatternGroups(rows, "month", unitSystem);
    expect(months.map((group) => group.label)).toEqual(["Dec 26"]);

    const loadRows = buildPatternRows(activities, "load", unitSystem);
    const sports = buildPatternGroups(loadRows, "sport", unitSystem);
    expect(sports.map((group) => group.label)).toEqual(["Run", "Ride"]);

    const bands = buildPatternGroups(
      buildPatternRows(activities, "heartRate", unitSystem),
      "distance",
      unitSystem,
    );
    expect(bands.map((group) => group.label)).toEqual(["10–21.1 km", "21.1–42.2 km"]);
  });

  it("builds a trend with a moving average and reads insights", () => {
    const rows = buildPatternRows(activities, "pace", unitSystem);
    const trend = buildPatternTrend(rows);
    expect(trend).toHaveLength(3);
    expect(trend[0]!.movingAverage).toBeCloseTo(trend[0]!.value, 5);
    expect(trend[2]!.movingAverage).toBeCloseTo(
      (rows[0]!.value + rows[1]!.value + rows[2]!.value) / 3,
      5,
    );
    const groups = buildPatternGroups(rows, "weekday", unitSystem);
    const insights = describePatternInsights(groups, "pace", "weekday", unitSystem);
    expect(insights.length).toBeGreaterThan(0);
    expect(insights[0]).toContain("Sat");
    expect(insights[0]).toContain("fastest");
    expect(formatPatternValue("pace", 300, "metric")).toBe("5:00 /km");
    expect(formatPatternValue("heartRate", 150, "metric")).toBe("150 bpm");
    // Elevation values are stored in display units, so formatting converts once.
    expect(
      formatPatternValue(
        "elevation",
        getPatternValue("elevation", activities[0]!, "imperial")!,
        "imperial",
      ),
    ).toBe("164 ft");
    expect(formatPatternValue("elevation", 50, "metric")).toBe("50 m");
  });
});

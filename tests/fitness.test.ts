import { describe, expect, it } from "vitest";
import {
  aggregateZoneSets,
  buildPmcChartRows,
  buildPmcProjection,
  buildPmcSeries,
  buildVolumeSeries,
  buildWeeklyLoadProgress,
  buildWeeklyLoadTargets,
  buildWorkloadRatioSeries,
  collectPlannedLoads,
  describeForm,
  describeRampRate,
  describeWorkloadRatio,
  formatSigned,
  getPmcAnchor,
  getProjectionRaces,
  PMC_MAX_PROJECTION_DAYS,
  shouldDrawPmcFormBars,
  formatVolumeAxisTick,
  formatVolumeValue,
  getFitnessRange,
  getLatestPmc,
  getWellnessFetchRange,
  hasWellnessLoad,
  needsUploadedFitness,
  resolveFitnessSource,
  toVolumeChartRows,
} from "@/lib/fitness";
import { addDays, dateKeyToUtcMs } from "@/lib/date-keys";
import type {
  ActivitySummary,
  ActivityZoneSummary,
  CalendarEventSummary,
  WellnessDay,
} from "@/lib/intervals/types";

function wellness(
  date: string,
  patch: Partial<WellnessDay> = {},
): WellnessDay {
  return {
    date,
    restingHeartRate: null,
    hrv: null,
    sleepSeconds: null,
    sleepScore: null,
    steps: null,
    weightKg: null,
    ctl: null,
    atl: null,
    rampRate: null,
    readiness: null,
    ...patch,
  };
}

function activity(
  id: string,
  date: string,
  type: string,
  patch: Partial<ActivitySummary> = {},
): ActivitySummary {
  return {
    id,
    name: id,
    startDateLocal: `${date}T07:00:00`,
    startDate: `${date}T12:00:00Z`,
    type,
    distanceMeters: null,
    movingTimeSeconds: null,
    elevationGainMeters: null,
    averageSpeedMps: null,
    averageHeartRate: null,
    averageWatts: null,
    trainingLoad: null,
    limited: false,
    ...patch,
  };
}

describe("fitness ranges", () => {
  it("builds inclusive presets from today", () => {
    const today = "2026-12-18";
    expect(getFitnessRange("6w", today)).toEqual({
      from: "2026-11-07",
      to: today,
    });
    expect(getFitnessRange("3m", today)).toEqual({
      from: "2026-09-18",
      to: today,
    });
    expect(getFitnessRange("6m", today)).toEqual({
      from: "2026-06-18",
      to: today,
    });
    expect(getFitnessRange("1y", today)).toEqual({
      from: "2025-12-18",
      to: today,
    });
    expect(getFitnessRange("all", today)).toEqual({
      from: "2000-01-01",
      to: today,
    });
  });

  it("adds a 6-day wellness lookback and clamps at the minimum date", () => {
    expect(
      getWellnessFetchRange({ from: "2026-11-07", to: "2026-12-18" }),
    ).toEqual({ from: "2026-11-01", to: "2026-12-18" });
    expect(
      getWellnessFetchRange({ from: "2000-01-01", to: "2026-12-18" }),
    ).toEqual({ from: "2000-01-01", to: "2026-12-18" });
  });
});

describe("buildPmcSeries", () => {
  it("sorts records, computes form, and skips empty or out-of-range days", () => {
    const points = buildPmcSeries(
      [
        wellness("2026-12-18", { ctl: 62.44, atl: 58.11 }),
        wellness("2026-12-16", { ctl: 60 }),
        wellness("2026-12-17", { atl: 55 }),
        wellness("2026-12-15", { ctl: 59, atl: 54 }),
        wellness("2026-12-14"),
        wellness("2026-09-01", { ctl: 40, atl: 40 }),
      ],
      { from: "2026-12-15", to: "2026-12-18" },
    );

    expect(points.map((point) => point.date)).toEqual([
      "2026-12-15",
      "2026-12-16",
      "2026-12-17",
      "2026-12-18",
    ]);
    expect(points[0]).toMatchObject({ ctl: 59, atl: 54, form: 5 });
    expect(points[1]).toMatchObject({ ctl: 60, atl: null, form: null });
    expect(points[2]).toMatchObject({ ctl: null, atl: 55, form: null });
    expect(points[3]).toMatchObject({ ctl: 62.44, atl: 58.11, form: 4.3 });
  });

  it("downsamples very long series while keeping the endpoints", () => {
    const records: WellnessDay[] = [];
    const start = Date.UTC(2024, 0, 1);
    for (let index = 0; index < 900; index += 1) {
      const date = new Date(start + index * 86_400_000)
        .toISOString()
        .slice(0, 10);
      records.push(wellness(date, { ctl: 50 + index / 100, atl: 45 }));
    }
    const points = buildPmcSeries(records, {
      from: "2024-01-01",
      to: "2026-06-18",
    });
    expect(points.length).toBeLessThanOrEqual(600);
    expect(points[0]?.date).toBe("2024-01-01");
    expect(points[points.length - 1]?.date).toBe("2026-06-18");
  });
});

describe("getLatestPmc", () => {
  it("uses the latest values up to today and keeps the API ramp rate", () => {
    const summary = getLatestPmc(
      [
        wellness("2026-12-17", { ctl: 60, atl: 55, rampRate: 1.5 }),
        wellness("2026-12-18", { ctl: 62.4, atl: 58.1, rampRate: 2.4 }),
        wellness("2026-12-19", { ctl: 99, atl: 99, rampRate: 9 }),
      ],
      "2026-12-18",
    );
    expect(summary).toEqual({
      date: "2026-12-18",
      ctl: 62.4,
      atl: 58.1,
      form: 4.3,
      rampRate: 2.4,
    });
  });

  it("falls back to the weekly CTL change when ramp rate is missing", () => {
    const summary = getLatestPmc(
      [
        wellness("2026-12-04", { ctl: 58, atl: 50 }),
        wellness("2026-12-11", { ctl: 60, atl: 52 }),
        wellness("2026-12-18", { ctl: 62, atl: 55 }),
      ],
      "2026-12-18",
    );
    expect(summary?.rampRate).toBe(2);

    const scaled = getLatestPmc(
      [
        wellness("2026-12-04", { ctl: 60, atl: 50 }),
        wellness("2026-12-18", { ctl: 64, atl: 55 }),
      ],
      "2026-12-18",
    );
    expect(scaled?.rampRate).toBe(2);
  });

  it("returns null when there are no fitness values", () => {
    expect(
      getLatestPmc([wellness("2026-12-18", { hrv: 70 })], "2026-12-18"),
    ).toBeNull();
    expect(getLatestPmc([], "2026-12-18")).toBeNull();
  });

  it("detects whether wellness days carry fitness or fatigue", () => {
    expect(hasWellnessLoad([])).toBe(false);
    expect(hasWellnessLoad([wellness("2026-12-18", { hrv: 70 })])).toBe(false);
    expect(hasWellnessLoad([wellness("2026-12-18", { ctl: 0, atl: 0 })])).toBe(
      true,
    );
    expect(hasWellnessLoad([wellness("2026-12-18", { atl: 42 })])).toBe(true);
  });
});

describe("fitness PMC source", () => {
  it("keeps provider CTL/ATL first when the provider has load", () => {
    expect(
      needsUploadedFitness({
        filesOnly: false,
        providerHasLoad: true,
        providerPending: false,
        providerFailed: false,
      }),
    ).toBe(false);
    expect(
      resolveFitnessSource({
        filesOnly: false,
        wantsUploaded: false,
        providerPending: false,
        providerFailed: false,
        uploadsPending: true,
        uploadsFailed: false,
        uploadCount: 30,
      }),
    ).toEqual({ usingUploaded: false, pending: false, errorSource: null });
  });

  it("waits for provider data and keeps provider errors first", () => {
    expect(
      needsUploadedFitness({
        filesOnly: false,
        providerHasLoad: false,
        providerPending: true,
        providerFailed: false,
      }),
    ).toBe(false);
    expect(
      resolveFitnessSource({
        filesOnly: false,
        wantsUploaded: false,
        providerPending: true,
        providerFailed: false,
        uploadsPending: false,
        uploadsFailed: false,
        uploadCount: 0,
      }),
    ).toEqual({ usingUploaded: false, pending: true, errorSource: null });
    expect(
      needsUploadedFitness({
        filesOnly: false,
        providerHasLoad: false,
        providerPending: false,
        providerFailed: true,
      }),
    ).toBe(false);
    expect(
      resolveFitnessSource({
        filesOnly: false,
        wantsUploaded: false,
        providerPending: false,
        providerFailed: true,
        uploadsPending: false,
        uploadsFailed: true,
        uploadCount: 0,
      }),
    ).toEqual({ usingUploaded: false, pending: false, errorSource: "provider" });
  });

  it("falls back to uploaded files when provider wellness has no CTL/ATL", () => {
    expect(
      needsUploadedFitness({
        filesOnly: false,
        providerHasLoad: false,
        providerPending: false,
        providerFailed: false,
      }),
    ).toBe(true);
    expect(
      resolveFitnessSource({
        filesOnly: false,
        wantsUploaded: true,
        providerPending: false,
        providerFailed: false,
        uploadsPending: true,
        uploadsFailed: false,
        uploadCount: 0,
      }),
    ).toEqual({ usingUploaded: false, pending: true, errorSource: null });
    expect(
      resolveFitnessSource({
        filesOnly: false,
        wantsUploaded: true,
        providerPending: false,
        providerFailed: false,
        uploadsPending: false,
        uploadsFailed: false,
        uploadCount: 30,
      }),
    ).toEqual({ usingUploaded: true, pending: false, errorSource: null });
    expect(
      resolveFitnessSource({
        filesOnly: false,
        wantsUploaded: true,
        providerPending: false,
        providerFailed: false,
        uploadsPending: false,
        uploadsFailed: false,
        uploadCount: 0,
      }),
    ).toEqual({ usingUploaded: false, pending: false, errorSource: null });
    expect(
      resolveFitnessSource({
        filesOnly: false,
        wantsUploaded: true,
        providerPending: false,
        providerFailed: false,
        uploadsPending: false,
        uploadsFailed: true,
        uploadCount: 0,
      }),
    ).toEqual({ usingUploaded: false, pending: false, errorSource: "files" });
  });

  it("uses uploaded files for accounts with no wearable connection", () => {
    expect(
      needsUploadedFitness({
        filesOnly: true,
        providerHasLoad: false,
        providerPending: true,
        providerFailed: false,
      }),
    ).toBe(true);
    expect(
      resolveFitnessSource({
        filesOnly: true,
        wantsUploaded: true,
        providerPending: true,
        providerFailed: false,
        uploadsPending: true,
        uploadsFailed: false,
        uploadCount: 0,
      }),
    ).toEqual({ usingUploaded: false, pending: true, errorSource: null });
    expect(
      resolveFitnessSource({
        filesOnly: true,
        wantsUploaded: true,
        providerPending: true,
        providerFailed: false,
        uploadsPending: false,
        uploadsFailed: false,
        uploadCount: 12,
      }),
    ).toEqual({ usingUploaded: true, pending: false, errorSource: null });
    expect(
      resolveFitnessSource({
        filesOnly: true,
        wantsUploaded: true,
        providerPending: true,
        providerFailed: false,
        uploadsPending: false,
        uploadsFailed: true,
        uploadCount: 0,
      }),
    ).toEqual({ usingUploaded: false, pending: false, errorSource: "files" });
  });
});

describe("form and ramp descriptions", () => {
  it("labels form states at the thresholds", () => {
    expect(describeForm(6)).toEqual({ label: "Fresh", tone: "fresh" });
    expect(describeForm(5)).toEqual({ label: "Neutral", tone: "neutral" });
    expect(describeForm(-10)).toEqual({ label: "Neutral", tone: "neutral" });
    expect(describeForm(-11)).toEqual({ label: "Working", tone: "working" });
    expect(describeForm(-30)).toEqual({ label: "Working", tone: "working" });
    expect(describeForm(-31)).toEqual({
      label: "Overloaded",
      tone: "overloaded",
    });
    expect(describeForm(null)).toBeNull();
  });

  it("labels ramp rate states at the thresholds", () => {
    expect(describeRampRate(9)).toEqual({
      label: "Rising fast",
      tone: "fast",
    });
    expect(describeRampRate(2)).toEqual({
      label: "Building",
      tone: "building",
    });
    expect(describeRampRate(0)).toEqual({ label: "Steady", tone: "steady" });
    expect(describeRampRate(-2)).toEqual({ label: "Steady", tone: "steady" });
    expect(describeRampRate(-3)).toEqual({ label: "Easing", tone: "easing" });
    expect(describeRampRate(null)).toBeNull();
  });

  it("uses form bars up to the bar limit and a line above it", () => {
    expect(shouldDrawPmcFormBars(0)).toBe(true);
    expect(shouldDrawPmcFormBars(180)).toBe(true);
    expect(shouldDrawPmcFormBars(181)).toBe(false);
  });

  it("formats signed values", () => {
    expect(formatSigned(4.26)).toBe("+4.3");
    expect(formatSigned(-2.14)).toBe("-2.1");
    expect(formatSigned(0)).toBe("0.0");
    expect(formatSigned(12.4, 0)).toBe("+12");
  });
});

describe("buildVolumeSeries", () => {
  const activities = [
    activity("run-1", "2026-12-01", "Run", {
      movingTimeSeconds: 3600,
      distanceMeters: 10000,
      elevationGainMeters: 120,
      trainingLoad: 60,
    }),
    activity("ride-1", "2026-12-02", "Ride", {
      movingTimeSeconds: 7200,
      distanceMeters: 30000,
      elevationGainMeters: 450,
      trainingLoad: 100,
    }),
    activity("strava", "2026-12-03", "Run", {
      movingTimeSeconds: 9999,
      distanceMeters: 99999,
      elevationGainMeters: 9999,
      trainingLoad: 999,
      limited: true,
    }),
    activity("strength-1", "2026-12-09", "WeightTraining", {
      movingTimeSeconds: 1800,
      distanceMeters: 0,
      elevationGainMeters: 0,
      trainingLoad: 25,
    }),
    activity("old", "2026-11-20", "Run", {
      movingTimeSeconds: 3000,
      distanceMeters: 8000,
      elevationGainMeters: 80,
      trainingLoad: 50,
    }),
  ];
  const range = { from: "2026-12-01", to: "2026-12-14" };

  it("stacks weekly time by sport and skips limited entries", () => {
    const series = buildVolumeSeries(activities, range, "week", 1, "time");
    expect(series.granularity).toBe("week");
    expect(series.autoMonthly).toBe(false);
    expect(series.buckets.map((bucket) => bucket.key)).toEqual([
      "2026-11-30",
      "2026-12-07",
      "2026-12-14",
    ]);
    expect(series.buckets[0]?.values).toMatchObject({
      run: 3600,
      ride: 7200,
      strength: 0,
    });
    expect(series.buckets[0]?.total).toBe(10800);
    expect(series.buckets[1]?.values.strength).toBe(1800);
    expect(series.buckets[1]?.total).toBe(1800);
    expect(series.buckets[2]?.total).toBe(0);
    expect(series.groups).toEqual(["run", "ride", "strength"]);
    expect(series.total).toBe(12600);
    expect(series.maxValue).toBe(10800);
    expect(series.buckets[0]?.fullLabel).toBe("Week of Nov 30 – Dec 6, 2026");
  });

  it("supports distance and load metrics and monthly buckets", () => {
    const distance = buildVolumeSeries(
      activities,
      range,
      "month",
      1,
      "distance",
    );
    expect(distance.buckets).toHaveLength(1);
    expect(distance.buckets[0]?.key).toBe("2026-12-01");
    expect(distance.buckets[0]?.values).toMatchObject({
      run: 10000,
      ride: 30000,
      strength: 0,
    });
    expect(distance.groups).toEqual(["run", "ride"]);
    expect(distance.total).toBe(40000);

    const load = buildVolumeSeries(activities, range, "week", 1, "load");
    expect(load.total).toBe(185);
    expect(load.groups).toEqual(["run", "ride", "strength"]);

    const elevation = buildVolumeSeries(
      activities,
      range,
      "week",
      1,
      "elevation",
    );
    expect(elevation.total).toBe(570);
    expect(elevation.buckets[0]?.values).toMatchObject({
      run: 120,
      ride: 450,
      strength: 0,
    });
    expect(elevation.buckets).toHaveLength(3);
  });

  it("starts all-time buckets at the earliest activity with data", () => {
    const series = buildVolumeSeries(
      [
        activity("old-run", "2024-03-06", "Run", {
          movingTimeSeconds: 1800,
          trainingLoad: 30,
        }),
        activity("new-run", "2026-12-01", "Run", {
          movingTimeSeconds: 3600,
          trainingLoad: 60,
        }),
      ],
      { from: "2000-01-01", to: "2026-12-18" },
      "month",
      1,
      "time",
    );
    expect(series.buckets[0]?.key).toBe("2024-03-01");
    expect(series.buckets[series.buckets.length - 1]?.key).toBe("2026-12-01");
    expect(series.total).toBe(5400);
  });

  it("switches very long weekly ranges to monthly buckets", () => {
    const series = buildVolumeSeries(
      [
        activity("old-run", "2020-01-15", "Run", {
          movingTimeSeconds: 1800,
          trainingLoad: 30,
        }),
      ],
      { from: "2020-01-01", to: "2026-12-18" },
      "week",
      1,
      "time",
    );
    expect(series.granularity).toBe("month");
    expect(series.autoMonthly).toBe(true);
    expect(series.buckets[0]?.key).toBe("2020-01-01");
  });

  it("returns an empty series when nothing matches", () => {
    const series = buildVolumeSeries(
      activities,
      { from: "2026-01-01", to: "2026-01-31" },
      "week",
      1,
      "time",
    );
    expect(series.total).toBe(0);
    expect(series.groups).toEqual([]);
    expect(series.buckets).toHaveLength(5);
  });

  it("flattens buckets into chart rows", () => {
    const series = buildVolumeSeries(activities, range, "week", 1, "time");
    const rows = toVolumeChartRows(series.buckets);
    expect(rows[0]).toMatchObject({
      key: "2026-11-30",
      run: 3600,
      ride: 7200,
      total: 10800,
    });
  });

  it("formats volume values and axis ticks", () => {
    expect(formatVolumeValue("time", 5400, "metric")).toBe("1h 30m");
    expect(formatVolumeValue("distance", 10000, "metric")).toBe("10 km");
    expect(formatVolumeValue("distance", 1609.344, "imperial")).toBe("1 mi");
    expect(formatVolumeValue("load", 1234.6, "metric")).toBe("1,235");
    expect(formatVolumeAxisTick("time", 7200, "metric")).toBe("2h");
    expect(formatVolumeAxisTick("time", 1800, "metric")).toBe("0.5h");
    expect(formatVolumeAxisTick("distance", 10000, "metric")).toBe("10");
    expect(formatVolumeAxisTick("distance", 500, "metric")).toBe("0.5");
    expect(formatVolumeAxisTick("load", 1200, "metric")).toBe("1,200");
    expect(formatVolumeValue("elevation", 570, "metric")).toBe("570 m");
    expect(formatVolumeValue("elevation", 1609.344, "imperial")).toBe(
      "5,280 ft",
    );
    expect(formatVolumeAxisTick("elevation", 850, "metric")).toBe("850");
    expect(formatVolumeAxisTick("elevation", 1200, "metric")).toBe("1.2k");
    expect(formatVolumeAxisTick("elevation", 12000, "metric")).toBe("12k");
    expect(formatVolumeAxisTick("elevation", 1609.344, "imperial")).toBe(
      "5.3k",
    );
  });
});

describe("workload ratio", () => {
  it("labels ratios against the 0.8 to 1.3 target range", () => {
    expect(describeWorkloadRatio(0.79)).toEqual({
      label: "Below target",
      tone: "neutral",
    });
    expect(describeWorkloadRatio(0.8)).toEqual({
      label: "In target range",
      tone: "good",
    });
    expect(describeWorkloadRatio(1.3)).toEqual({
      label: "In target range",
      tone: "good",
    });
    expect(describeWorkloadRatio(1.31)).toEqual({
      label: "Above target",
      tone: "watch",
    });
    expect(describeWorkloadRatio(null)).toBeNull();
  });

  it("stays near 1.0 for steady daily load", () => {
    const activities: ActivitySummary[] = [];
    for (let day = 1; day <= 32; day += 1) {
      const date = new Date(Date.UTC(2026, 10, 16 + day))
        .toISOString()
        .slice(0, 10);
      activities.push(activity(`day-${day}`, date, "Run", { trainingLoad: 10 }));
    }
    const points = buildWorkloadRatioSeries(activities, {
      from: "2026-12-15",
      to: "2026-12-18",
    });
    expect(points.map((point) => point.date)).toEqual([
      "2026-12-15",
      "2026-12-16",
      "2026-12-17",
      "2026-12-18",
    ]);
    for (const point of points) {
      expect(point.ratio).toBe(1);
      expect(point.acuteLoad).toBe(70);
      expect(point.chronicWeeklyLoad).toBe(70);
    }
    expect(points[0]?.timeMs).toBe(dateKeyToUtcMs("2026-12-15"));
  });

  it("uses the 27 lookback days and ignores load outside the window", () => {
    const points = buildWorkloadRatioSeries(
      [
        activity("today", "2026-12-15", "Run", { trainingLoad: 100 }),
        activity("lookback", "2026-11-19", "Run", { trainingLoad: 100 }),
        activity("too-old", "2026-11-16", "Run", { trainingLoad: 5000 }),
        activity("future", "2026-12-19", "Run", { trainingLoad: 900 }),
      ],
      { from: "2026-12-15", to: "2026-12-15" },
    );
    expect(points).toHaveLength(1);
    expect(points[0]).toMatchObject({
      date: "2026-12-15",
      acuteLoad: 100,
      chronicWeeklyLoad: 50,
      ratio: 2,
    });
  });

  it("starts all-time at the first activity and skips limited or zero load", () => {
    const points = buildWorkloadRatioSeries(
      [
        activity("a1", "2026-12-10", "Run", { trainingLoad: 100 }),
        activity("limited", "2026-12-11", "Run", {
          trainingLoad: 500,
          limited: true,
        }),
        activity("zero", "2026-12-12", "Run", { trainingLoad: 0 }),
        activity("a2", "2026-12-14", "Run", { trainingLoad: 100 }),
      ],
      { from: "2000-01-01", to: "2026-12-18" },
    );
    expect(points[0]?.date).toBe("2026-12-10");
    expect(points[points.length - 1]?.date).toBe("2026-12-18");
    const byDate = new Map(points.map((point) => [point.date, point]));
    expect(byDate.get("2026-12-11")).toMatchObject({
      acuteLoad: 100,
      chronicWeeklyLoad: 25,
      ratio: 4,
    });
    expect(byDate.get("2026-12-14")).toMatchObject({
      acuteLoad: 200,
      chronicWeeklyLoad: 50,
      ratio: 4,
    });
  });

  it("returns no points without usable load", () => {
    expect(
      buildWorkloadRatioSeries([], { from: "2026-12-15", to: "2026-12-18" }),
    ).toEqual([]);
    expect(
      buildWorkloadRatioSeries(
        [
          activity("limited", "2026-12-15", "Run", {
            trainingLoad: 100,
            limited: true,
          }),
        ],
        { from: "2026-12-15", to: "2026-12-18" },
      ),
    ).toEqual([]);
  });
});

describe("aggregateZoneSets", () => {
  const summaries: ActivityZoneSummary[] = [
    {
      id: "a1",
      date: "2026-12-01",
      type: "Ride",
      zoneSets: [
        {
          kind: "heartRate",
          totalSeconds: 1800,
          buckets: [
            { zone: 1, seconds: 600, lower: null, upper: 140 },
            { zone: 2, seconds: 1200, lower: 141, upper: 160 },
            { zone: 3, seconds: 0, lower: 161, upper: 999 },
          ],
        },
        {
          kind: "power",
          totalSeconds: 1200,
          buckets: [
            { zone: 1, seconds: 300, lower: null, upper: 138 },
            { zone: 2, seconds: 900, lower: 138, upper: 188 },
          ],
        },
      ],
    },
    {
      id: "a2",
      date: "2026-12-05",
      type: "Run",
      zoneSets: [
        {
          kind: "heartRate",
          totalSeconds: 1800,
          buckets: [
            { zone: 1, seconds: 300, lower: null, upper: 145 },
            { zone: 2, seconds: 900, lower: 146, upper: 165 },
            { zone: 3, seconds: 600, lower: 166, upper: 999 },
          ],
        },
        {
          kind: "pace",
          totalSeconds: 2100,
          basis: "gap",
          buckets: [
            { zone: 1, seconds: 100, lower: null, upper: 2.8 },
            { zone: 2, seconds: 200, lower: 2.8, upper: 3.15 },
            { zone: 3, seconds: 300, lower: 3.15, upper: 3.325 },
            { zone: 4, seconds: 400, lower: 3.325, upper: 3.675 },
            { zone: 5, seconds: 500, lower: 3.675, upper: 4.025 },
            { zone: 6, seconds: 600, lower: 4.025, upper: null },
          ],
        },
      ],
    },
    {
      id: "outside",
      date: "2026-11-01",
      type: "Ride",
      zoneSets: [
        {
          kind: "heartRate",
          totalSeconds: 100,
          buckets: [{ zone: 1, seconds: 100, lower: null, upper: 130 }],
        },
      ],
    },
  ];

  it("sums zone time by zone number and keeps the latest bounds", () => {
    const sets = aggregateZoneSets(summaries, {
      from: "2026-12-01",
      to: "2026-12-18",
    });
    expect(sets.map((set) => set.kind)).toEqual(["heartRate", "power", "pace"]);

    const heartRate = sets[0]!;
    expect(heartRate.totalSeconds).toBe(3600);
    expect(heartRate.buckets).toEqual([
      { zone: 1, seconds: 900, lower: null, upper: 145 },
      { zone: 2, seconds: 2100, lower: 146, upper: 165 },
      { zone: 3, seconds: 600, lower: 166, upper: 999 },
    ]);

    const power = sets[1]!;
    expect(power.totalSeconds).toBe(1200);
    expect(power.buckets).toEqual([
      { zone: 1, seconds: 300, lower: null, upper: 138 },
      { zone: 2, seconds: 900, lower: 138, upper: 188 },
    ]);

    const pace = sets[2]!;
    expect(pace.totalSeconds).toBe(2100);
    expect(pace.basis).toBe("gap");
    expect(pace.paceUnit).toBe("distance");
    expect(pace.buckets).toHaveLength(6);
  });

  it("keeps swim pace zones separate from other pace zones", () => {
    const sets = aggregateZoneSets(
      [
        {
          id: "swim-1",
          date: "2026-12-02",
          type: "Swim",
          zoneSets: [
            {
              kind: "pace",
              totalSeconds: 600,
              basis: "pace",
              buckets: [
                { zone: 1, seconds: 200, lower: null, upper: 1.25 },
                { zone: 2, seconds: 400, lower: 1.25, upper: 1.5 },
              ],
            },
          ],
        },
        {
          id: "run-1",
          date: "2026-12-03",
          type: "Run",
          zoneSets: [
            {
              kind: "pace",
              totalSeconds: 300,
              basis: "gap",
              buckets: [{ zone: 1, seconds: 300, lower: 3, upper: 3.5 }],
            },
          ],
        },
      ],
      { from: "2026-12-01", to: "2026-12-18" },
    );
    const pace = sets.filter((set) => set.kind === "pace");
    expect(pace).toHaveLength(2);
    expect(pace[0]).toMatchObject({ paceUnit: "distance", basis: "gap" });
    expect(pace[1]).toMatchObject({ paceUnit: "swim", basis: "pace" });
    expect(pace[1]!.totalSeconds).toBe(600);
    expect(pace[1]!.buckets[1]).toEqual({
      zone: 2,
      seconds: 400,
      lower: 1.25,
      upper: 1.5,
    });
  });

  it("returns an empty list when no activities fall in the range", () => {
    expect(
      aggregateZoneSets(summaries, { from: "2026-01-01", to: "2026-01-31" }),
    ).toEqual([]);
  });
});

function event(
  id: string,
  date: string,
  patch: Partial<CalendarEventSummary> = {},
): CalendarEventSummary {
  return {
    id,
    startDateLocal: `${date}T07:00:00`,
    endDateLocal: null,
    category: "WORKOUT",
    type: "Run",
    name: id,
    description: null,
    plannedTimeSeconds: 3600,
    plannedDistanceMeters: 10000,
    plannedLoad: 50,
    ...patch,
  };
}

describe("weekly load targets", () => {
  it("sums planned load by week and counts a multi-day race once per week", () => {
    const targets = buildWeeklyLoadTargets(
      [
        event("e1", "2026-12-16", { plannedLoad: 50 }),
        event("e2", "2026-12-18", { plannedLoad: 30 }),
        event("note", "2026-12-17", { category: "NOTE", plannedLoad: 100 }),
        event("empty", "2026-12-19", { plannedLoad: null }),
        event("race", "2026-12-20", {
          category: "RACE_A",
          endDateLocal: "2026-12-23T00:00:00",
          plannedLoad: 20,
        }),
      ],
      1,
    );
    expect(targets.get("2026-12-14")).toEqual({
      weekStart: "2026-12-14",
      weekEnd: "2026-12-20",
      plannedLoad: 100,
      plannedCount: 3,
    });
    expect(targets.get("2026-12-21")).toEqual({
      weekStart: "2026-12-21",
      weekEnd: "2026-12-27",
      plannedLoad: 20,
      plannedCount: 1,
    });
  });

  it("ignores weeks outside an optional range", () => {
    const targets = buildWeeklyLoadTargets(
      [
        event("e1", "2026-12-16", { plannedLoad: 50 }),
        event("e2", "2026-12-23", { plannedLoad: 40 }),
      ],
      1,
      { from: "2026-12-14", to: "2026-12-20" },
    );
    expect([...targets.keys()]).toEqual(["2026-12-14"]);
  });

  it("compares actual load with the target and the plans already due", () => {
    const events = [
      event("e1", "2026-12-16", { plannedLoad: 50 }),
      event("e2", "2026-12-18", { plannedLoad: 50 }),
    ];
    const onTrack = buildWeeklyLoadProgress(
      events,
      [
        activity("a1", "2026-12-15", "Run", { trainingLoad: 45 }),
        activity("a2", "2026-12-17", "Run", { trainingLoad: 10 }),
        activity("limited", "2026-12-17", "Run", {
          trainingLoad: 100,
          limited: true,
        }),
      ],
      "2026-12-14",
      "2026-12-17",
      1,
    );
    expect(onTrack).toMatchObject({
      plannedLoad: 100,
      plannedCount: 2,
      dueLoad: 50,
      actualLoad: 55,
      percent: 55,
      tone: "on-track",
    });

    const behind = buildWeeklyLoadProgress(
      events,
      [activity("a1", "2026-12-15", "Run", { trainingLoad: 20 })],
      "2026-12-14",
      "2026-12-17",
      1,
    );
    expect(behind.tone).toBe("behind");

    const met = buildWeeklyLoadProgress(
      events,
      [activity("a1", "2026-12-15", "Run", { trainingLoad: 100 })],
      "2026-12-14",
      "2026-12-17",
      1,
    );
    expect(met.tone).toBe("met");
    expect(met.percent).toBe(100);
  });

  it("reports no target when no event has planned load", () => {
    const progress = buildWeeklyLoadProgress(
      [event("note", "2026-12-16", { category: "NOTE" })],
      [],
      "2026-12-14",
      "2026-12-17",
      1,
    );
    expect(progress).toMatchObject({
      plannedLoad: null,
      plannedCount: 0,
      percent: null,
      tone: "none",
    });
  });

  it("sets next week's target before any of it is due", () => {
    const progress = buildWeeklyLoadProgress(
      [event("e1", "2026-12-23", { plannedLoad: 60 })],
      [],
      "2026-12-21",
      "2026-12-17",
      1,
    );
    expect(progress).toMatchObject({
      plannedLoad: 60,
      plannedCount: 1,
      dueLoad: 0,
      actualLoad: 0,
      tone: "on-track",
    });
  });
});

describe("ramp rate series", () => {
  it("keeps stored ramp rates and derives missing ones from CTL history", () => {
    const points = buildPmcSeries(
      [
        wellness("2026-12-10", { ctl: 55, atl: 50 }),
        wellness("2026-12-11", { ctl: 56, atl: 50 }),
        wellness("2026-12-17", { ctl: 60, atl: 52, rampRate: 2.4 }),
        wellness("2026-12-18", { ctl: 61, atl: 53 }),
      ],
      { from: "2026-12-10", to: "2026-12-18" },
    );
    expect(points.map((point) => point.rampRate)).toEqual([
      null,
      null,
      2.4,
      5,
    ]);
  });
});

describe("getPmcAnchor", () => {
  it("uses the latest day with both fitness and fatigue up to today", () => {
    expect(
      getPmcAnchor(
        [
          wellness("2026-12-17", { ctl: 60, atl: 55 }),
          wellness("2026-12-18", { ctl: 62, atl: null }),
          wellness("2026-12-19", { ctl: 99, atl: 99 }),
          wellness("2026-12-16", { hrv: 70 }),
        ],
        "2026-12-18",
      ),
    ).toEqual({ date: "2026-12-17", ctl: 60, atl: 55 });
    expect(
      getPmcAnchor([wellness("2026-12-18", { ctl: 62 })], "2026-12-18"),
    ).toBeNull();
    expect(getPmcAnchor([], "2026-12-18")).toBeNull();
  });
});

describe("collectPlannedLoads", () => {
  it("sums load by start day and counts events without a load target", () => {
    const collected = collectPlannedLoads(
      [
        event("run", "2026-12-20", { plannedLoad: 60 }),
        event("ride", "2026-12-20", { plannedLoad: 40 }),
        event("race", "2026-12-22", {
          category: "RACE_A",
          endDateLocal: "2026-12-24T00:00:00",
          plannedLoad: 200,
        }),
        event("note", "2026-12-20", { category: "NOTE", plannedLoad: 500 }),
        event("noload", "2026-12-21", { plannedLoad: null }),
        event("late", "2026-12-25", { plannedLoad: 80 }),
        event("early", "2026-12-18", { plannedLoad: 30 }),
      ],
      "2026-12-19",
      "2026-12-24",
    );
    expect(collected.sessionsWithLoad).toBe(3);
    expect(collected.sessionsWithoutLoad).toBe(1);
    expect(collected.totalLoad).toBe(300);
    expect(collected.days.get("2026-12-20")).toEqual({
      date: "2026-12-20",
      load: 100,
      count: 2,
    });
    expect(collected.days.get("2026-12-22")?.load).toBe(200);
    expect(collected.days.has("2026-12-23")).toBe(false);
    expect(collected.days.has("2026-12-24")).toBe(false);
    expect(collected.days.size).toBe(2);
  });

  it("returns an empty window for a reversed range", () => {
    const collected = collectPlannedLoads(
      [event("run", "2026-12-20", { plannedLoad: 60 })],
      "2026-12-21",
      "2026-12-20",
    );
    expect(collected.days.size).toBe(0);
    expect(collected.sessionsWithLoad).toBe(0);
  });
});

describe("getProjectionRaces", () => {
  it("sorts upcoming races by date and priority inside the lookahead", () => {
    const races = getProjectionRaces(
      [
        event("today-b", "2026-12-18", {
          category: "RACE_B",
          name: "Club 10K",
        }),
        event("today-a", "2026-12-18", {
          category: "RACE_A",
          name: "Goal marathon",
        }),
        event("soon", "2026-12-22", { category: "RACE_C", name: "Parkrun" }),
        event("past", "2026-12-17", {
          category: "RACE_A",
          name: "Old race",
        }),
        event("far", "2027-08-01", {
          category: "RACE_A",
          name: "Next year",
        }),
        event("workout", "2026-12-20", { category: "WORKOUT" }),
      ],
      "2026-12-18",
    );
    expect(races.map((race) => race.id)).toEqual([
      "today-a",
      "today-b",
      "soon",
    ]);
    expect(races[0]).toMatchObject({
      category: "RACE_A",
      date: "2026-12-18",
      daysAway: 0,
    });
    expect(races[2]?.daysAway).toBe(4);
  });
});

describe("buildPmcProjection", () => {
  const wellnessHistory = [
    wellness("2026-12-12", { ctl: 57, atl: 49 }),
    wellness("2026-12-18", { ctl: 60, atl: 50 }),
  ];
  const events = [
    event("run", "2026-12-20", { plannedLoad: 100 }),
    event("ride", "2026-12-21", { plannedLoad: 50 }),
    event("race", "2026-12-22", { category: "RACE_A", plannedLoad: 200 }),
    event("noload", "2026-12-19", { plannedLoad: null }),
    event("after", "2026-12-23", { plannedLoad: 80 }),
  ];
  const anchor = { date: "2026-12-18", ctl: 60, atl: 50 };

  it("projects fitness and fatigue and leaves out race-day load", () => {
    const projection = buildPmcProjection({
      anchor,
      wellness: wellnessHistory,
      events,
      horizonEnd: "2026-12-22",
      includeHorizonLoad: false,
    });
    expect(projection?.points.map((point) => point.date)).toEqual([
      "2026-12-19",
      "2026-12-20",
      "2026-12-21",
      "2026-12-22",
    ]);
    expect(projection?.points[0]).toMatchObject({
      ctl: 58.6,
      atl: 43.3,
      form: 15.2,
      rampRate: 1.6,
      plannedLoad: 0,
      projected: true,
    });
    expect(projection?.points[1]).toMatchObject({
      ctl: 59.6,
      atl: 50.9,
      form: 8.7,
      rampRate: 2.2,
      plannedLoad: 100,
    });
    expect(projection?.points[2]).toMatchObject({
      ctl: 59.3,
      atl: 50.8,
      form: 8.6,
      plannedLoad: 50,
    });
    expect(projection?.points[3]).toMatchObject({
      ctl: 57.9,
      atl: 44,
      form: 13.9,
      plannedLoad: 0,
    });
    expect(projection).toMatchObject({
      anchorDate: "2026-12-18",
      horizonEnd: "2026-12-22",
      sessionsWithLoad: 2,
      sessionsWithoutLoad: 1,
      totalPlannedLoad: 150,
      includesHorizonLoad: false,
    });
  });

  it("adds horizon load when asked so heavy load raises fitness", () => {
    const withRaceLoad = buildPmcProjection({
      anchor,
      wellness: wellnessHistory,
      events,
      horizonEnd: "2026-12-22",
      includeHorizonLoad: true,
    });
    const raceDay =
      withRaceLoad?.points[withRaceLoad.points.length - 1];
    expect(raceDay?.date).toBe("2026-12-22");
    expect(raceDay?.plannedLoad).toBe(200);
    expect(withRaceLoad?.sessionsWithLoad).toBe(3);
    expect(withRaceLoad?.totalPlannedLoad).toBe(350);
    expect(raceDay?.ctl).toBeGreaterThan(57.9);
    expect(raceDay?.atl).toBeGreaterThan(44);
  });

  it("caps long horizons, handles a race today, and rejects bad anchors", () => {
    const capped = buildPmcProjection({
      anchor,
      wellness: wellnessHistory,
      events,
      horizonEnd: "2028-12-31",
    });
    expect(capped?.points).toHaveLength(PMC_MAX_PROJECTION_DAYS);
    expect(capped?.horizonEnd).toBe(
      addDays("2026-12-18", PMC_MAX_PROJECTION_DAYS),
    );

    const raceToday = buildPmcProjection({
      anchor,
      wellness: wellnessHistory,
      events,
      horizonEnd: "2026-12-18",
      includeHorizonLoad: false,
    });
    expect(raceToday?.points).toEqual([]);
    expect(raceToday?.totalPlannedLoad).toBe(0);

    expect(
      buildPmcProjection({
        anchor: null,
        wellness: wellnessHistory,
        events,
        horizonEnd: "2026-12-22",
      }),
    ).toBeNull();
    expect(
      buildPmcProjection({
        anchor,
        wellness: wellnessHistory,
        events,
        horizonEnd: "2026-12-17",
      }),
    ).toBeNull();
  });
});

describe("buildPmcChartRows", () => {
  const points = buildPmcSeries(
    [
      wellness("2026-12-17", { ctl: 59, atl: 52 }),
      wellness("2026-12-18", { ctl: 60, atl: 50 }),
    ],
    { from: "2026-12-17", to: "2026-12-18" },
  );
  const projection = buildPmcProjection({
    anchor: { date: "2026-12-18", ctl: 60, atl: 50 },
    wellness: [],
    events: [event("run", "2026-12-19", { plannedLoad: 80 })],
    horizonEnd: "2026-12-20",
  });

  it("bridges the projection from the last historical point", () => {
    const rows = buildPmcChartRows(points, projection);
    expect(rows.map((row) => row.date)).toEqual([
      "2026-12-17",
      "2026-12-18",
      "2026-12-19",
      "2026-12-20",
    ]);
    expect(rows[1]).toMatchObject({
      ctl: 60,
      atl: 50,
      projected: false,
      projectedCtl: 60,
      projectedAtl: 50,
    });
    expect(rows[2]).toMatchObject({
      ctl: null,
      atl: null,
      form: null,
      projected: true,
      plannedLoad: 80,
    });
    expect(rows[2]?.projectedCtl).toBeGreaterThan(60);
    expect(rows[3]).toMatchObject({ projected: true, plannedLoad: 0 });
  });

  it("returns plain historical rows without a projection", () => {
    const rows = buildPmcChartRows(points, null);
    expect(rows).toHaveLength(2);
    expect(
      rows.every((row) => !row.projected && row.projectedCtl === null),
    ).toBe(true);
  });
});

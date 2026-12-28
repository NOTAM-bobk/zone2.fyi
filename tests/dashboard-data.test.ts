import { describe, expect, it } from "vitest";
import {
  buildFeelLoadSeries,
  buildPlannedActualSeries,
  buildRaceReports,
  buildRecoverySeries,
} from "@/lib/dashboard-data";
import { addDays, eachDayKey, MIN_DATE_KEY } from "@/lib/date-keys";
import type {
  ActivitySummary,
  CalendarEventSummary,
  WellnessDay,
} from "@/lib/intervals/types";

function activity(overrides: Partial<ActivitySummary>): ActivitySummary {
  return {
    id: "a1",
    name: "Session",
    startDateLocal: "2026-12-08T07:00:00",
    startDate: null,
    type: "Run",
    distanceMeters: null,
    movingTimeSeconds: null,
    elevationGainMeters: null,
    averageSpeedMps: null,
    averageHeartRate: null,
    averageWatts: null,
    trainingLoad: null,
    limited: false,
    ...overrides,
  };
}

function event(overrides: Partial<CalendarEventSummary>): CalendarEventSummary {
  return {
    id: "e1",
    startDateLocal: "2026-12-10T07:00:00",
    endDateLocal: null,
    category: "WORKOUT",
    type: "Run",
    name: "Tempo",
    description: null,
    plannedTimeSeconds: null,
    plannedDistanceMeters: null,
    plannedLoad: null,
    ...overrides,
  };
}

function wellness(overrides: Partial<WellnessDay> & { date: string }): WellnessDay {
  return {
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
    ...overrides,
  };
}

describe("planned vs completed series", () => {
  const activities = [
    activity({
      id: "a1",
      startDateLocal: "2026-12-08T07:00:00",
      trainingLoad: 50,
      movingTimeSeconds: 3_600,
      distanceMeters: 10_000,
    }),
    activity({
      id: "limited",
      startDateLocal: "2026-12-09T07:00:00",
      trainingLoad: 999,
      movingTimeSeconds: 9_000,
      limited: true,
    }),
  ];
  const events = [
    event({
      id: "e1",
      startDateLocal: "2026-12-10T07:00:00",
      plannedLoad: 80,
      plannedTimeSeconds: 5_400,
      plannedDistanceMeters: 12_000,
    }),
    event({ id: "note", category: "NOTE", startDateLocal: "2026-12-11T07:00:00", plannedLoad: 500 }),
    event({
      id: "e2",
      startDateLocal: "2026-12-22T07:00:00",
      plannedLoad: 60,
    }),
  ];

  it("buckets completed and planned load by week", () => {
    const series = buildPlannedActualSeries({
      activities,
      events,
      range: { from: "2026-12-07", to: "2026-12-27" },
      metric: "load",
      weekStartsOn: 1,
    });
    expect(series.granularity).toBe("week");
    expect(series.buckets.map((bucket) => bucket.key)).toEqual([
      "2026-12-07",
      "2026-12-14",
      "2026-12-21",
    ]);
    expect(series.buckets.map((bucket) => bucket.completed)).toEqual([50, 0, 0]);
    expect(series.buckets.map((bucket) => bucket.planned)).toEqual([80, 0, 60]);
    expect(series.totalCompleted).toBe(50);
    expect(series.totalPlanned).toBe(140);
    expect(series.hasPlanned).toBe(true);
    expect(series.hasCompleted).toBe(true);
    expect(series.buckets[0]?.label).toBe("Dec 7");
    expect(series.buckets[0]?.fullLabel).toContain("Dec 7");
  });

  it("supports duration and distance metrics", () => {
    const duration = buildPlannedActualSeries({
      activities,
      events,
      range: { from: "2026-12-07", to: "2026-12-27" },
      metric: "duration",
      weekStartsOn: 1,
    });
    expect(duration.totalCompleted).toBe(3_600);
    expect(duration.totalPlanned).toBe(5_400);
    const distance = buildPlannedActualSeries({
      activities,
      events,
      range: { from: "2026-12-07", to: "2026-12-27" },
      metric: "distance",
      weekStartsOn: 1,
    });
    expect(distance.totalCompleted).toBe(10_000);
    expect(distance.totalPlanned).toBe(12_000);
  });

  it("reports no planned work when events have no targets", () => {
    const series = buildPlannedActualSeries({
      activities,
      events: [event({ id: "e1", startDateLocal: "2026-12-10T07:00:00" })],
      range: { from: "2026-12-07", to: "2026-12-27" },
      metric: "load",
      weekStartsOn: 1,
    });
    expect(series.hasPlanned).toBe(false);
    expect(series.hasCompleted).toBe(true);
  });

  it("returns empty buckets when nothing falls in the range", () => {
    const series = buildPlannedActualSeries({
      activities: [],
      events: [],
      range: { from: "2026-12-07", to: "2026-12-27" },
      metric: "load",
      weekStartsOn: 1,
    });
    expect(series.buckets).toEqual([]);
    expect(series.hasPlanned).toBe(false);
    expect(series.hasCompleted).toBe(false);
  });

  it("trims leading empty weeks for an all-time range", () => {
    const series = buildPlannedActualSeries({
      activities,
      events,
      range: { from: MIN_DATE_KEY, to: "2026-12-27" },
      metric: "load",
      weekStartsOn: 1,
    });
    expect(series.buckets.map((bucket) => bucket.key)).toEqual([
      "2026-12-07",
      "2026-12-14",
      "2026-12-21",
    ]);
  });

  it("switches to monthly buckets for ranges over two years", () => {
    const series = buildPlannedActualSeries({
      activities: [
        activity({
          id: "old",
          startDateLocal: "2024-01-15T07:00:00",
          trainingLoad: 30,
        }),
      ],
      events: [],
      range: { from: "2024-01-01", to: "2026-12-31" },
      metric: "load",
      weekStartsOn: 1,
    });
    expect(series.granularity).toBe("month");
    expect(series.buckets).toHaveLength(36);
    expect(series.buckets[0]).toMatchObject({ key: "2024-01-01", completed: 30 });
    expect(series.totalCompleted).toBe(30);
  });
});

describe("7-day RPE, feel, and intensity", () => {
  const activities = [
    // Same day mean: RPE 7, feel 3, intensity 90.
    activity({
      id: "a1",
      startDateLocal: "2026-12-21T07:00:00",
      rpe: 6,
      feel: 2,
      intensityPercent: 0.8,
    }),
    activity({
      id: "a2",
      startDateLocal: "2026-12-21T17:00:00",
      rpe: 8,
      feel: 4,
      intensityPercent: 1,
    }),
    activity({
      id: "a3",
      startDateLocal: "2026-12-25T07:00:00",
      rpe: 4,
      feel: 2,
      intensityPercent: 60,
    }),
    // Invalid values and limited activities are ignored.
    activity({
      id: "bad",
      startDateLocal: "2026-12-23T07:00:00",
      rpe: 12,
      feel: 0,
      intensityPercent: 0,
    }),
    activity({
      id: "stub",
      startDateLocal: "2026-12-23T07:00:00",
      rpe: 10,
      limited: true,
    }),
  ];

  it("averages activities per day and rolls them over 7 days", () => {
    const series = buildFeelLoadSeries({
      activities,
      range: { from: "2026-12-20", to: "2026-12-26" },
    });
    expect(series.windowDays).toBe(7);
    expect(series.points[0]?.date).toBe("2026-12-21");
    expect(series.points[0]).toMatchObject({
      rpe: 7,
      feel: 3,
      intensity: 90,
      rpeIndex: 70,
      feelIndex: 60,
      intensityIndex: 90,
    });
    const last = series.points[series.points.length - 1]!;
    expect(last.date).toBe("2026-12-26");
    expect(last).toMatchObject({
      rpe: 5.5,
      feel: 2.5,
      intensity: 75,
      rpeIndex: 55,
      feelIndex: 70,
      intensityIndex: 75,
    });
    expect(series.summary).toMatchObject({
      rpe: 5.5,
      feel: 2.5,
      feelLabel: "Normal",
      intensity: 75,
      count: 3,
    });
  });

  it("drops days outside the trailing window", () => {
    const series = buildFeelLoadSeries({
      activities,
      range: { from: "2026-12-24", to: "2026-12-28" },
      windowDays: 3,
    });
    expect(series.points.map((point) => point.date)).toEqual([
      "2026-12-25",
      "2026-12-26",
      "2026-12-27",
    ]);
    // By the 28th the 21st has fallen out of the 3-day window.
    expect(series.points.every((point) => point.rpe === 4)).toBe(true);
  });

  it("returns no points or summary without effort data", () => {
    const empty = buildFeelLoadSeries({
      activities: [activity({ id: "plain" })],
      range: { from: "2026-12-20", to: "2026-12-26" },
    });
    expect(empty.points).toEqual([]);
    expect(empty.summary).toBeNull();
  });
});

describe("recovery series", () => {
  const last = "2026-12-26";
  const days = eachDayKey(addDays(last, -39), last);
  const wellnessDays: WellnessDay[] = days.map((date, index) =>
    wellness({
      date,
      hrv: 60 + index,
      restingHeartRate: 50,
      sleepSeconds: 7 * 3_600,
    }),
  );

  it("rolls up 7-day averages and compares with the prior 4 weeks", () => {
    const series = buildRecoverySeries({
      wellness: wellnessDays,
      range: { from: "2026-12-01", to: last },
    });
    expect(series.hasData).toBe(true);
    expect(series.points).toHaveLength(26);
    const point = series.points[series.points.length - 1]!;
    expect(point.date).toBe(last);
    // Last 7 days: indices 33-39, mean 96.
    expect(point.hrv).toBe(96);
    expect(point.restingHr).toBe(50);
    expect(point.sleepHours).toBe(7);
    // Baseline: the 28 days before the last 7-day window, mean 78.5.
    expect(series.summary).toEqual({
      hrv: { average: 96, baseline: 78.5 },
      restingHr: { average: 50, baseline: 50 },
      sleepHours: { average: 7, baseline: 7 },
    });
  });

  it("returns null baseline when there is not enough history", () => {
    const series = buildRecoverySeries({
      wellness: wellnessDays.slice(-3),
      range: { from: "2026-12-24", to: last },
    });
    // Only three days exist, so the last 7-day mean uses those three days.
    expect(series.summary?.hrv.average).toBe(98);
    expect(series.summary?.hrv.baseline).toBeNull();
    expect(series.summary?.sleepHours.average).toBe(7);
  });

  it("does not treat missing values as zero", () => {
    const series = buildRecoverySeries({
      wellness: [
        wellness({ date: "2026-12-20", hrv: 60, restingHeartRate: null }),
        wellness({ date: "2026-12-21", hrv: null, restingHeartRate: null }),
        wellness({ date: "2026-12-22", hrv: 80, restingHeartRate: 48 }),
      ],
      range: { from: "2026-12-20", to: "2026-12-26" },
    });
    expect(series.points).toHaveLength(3);
    // The 21st keeps the rolling average but has no resting HR of its own.
    expect(series.points[1]).toMatchObject({ hrv: 60, restingHr: null, sleepHours: null });
    expect(series.points[2]?.hrv).toBe(70);
    expect(series.points[2]?.restingHr).toBe(48);
    expect(series.points[2]?.sleepHours).toBeNull();
  });

  it("reports no data without wellness days", () => {
    const series = buildRecoverySeries({
      wellness: [],
      range: { from: "2026-12-01", to: last },
    });
    expect(series.hasData).toBe(false);
    expect(series.points).toEqual([]);
    expect(series.summary).toBeNull();
  });
});

describe("race reports", () => {
  const today = "2026-12-28";
  const events = [
    event({
      id: "e1",
      category: "RACE_A",
      name: "City Marathon",
      startDateLocal: "2026-12-06T08:00:00",
      plannedDistanceMeters: 42_195,
      plannedTimeSeconds: 14_400,
      plannedLoad: 300,
    }),
    event({
      id: "e2",
      category: "RACE_B",
      name: "Spring Half",
      startDateLocal: "2027-01-10T08:00:00",
      plannedDistanceMeters: 21_097.5,
    }),
    event({
      id: "e3",
      category: "RACE_C",
      name: "Old 10K",
      startDateLocal: "2026-11-01T09:00:00",
    }),
    event({
      id: "e4",
      category: "RACE_A",
      name: "Parkrun",
      startDateLocal: "2026-12-19T09:00:00",
    }),
    event({ id: "w1", category: "WORKOUT", name: "Tempo", startDateLocal: "2026-12-15T07:00:00" }),
  ];
  const activities = [
    activity({
      id: "run-1",
      name: "City Marathon",
      startDateLocal: "2026-12-06T08:05:00",
      pairedEventId: "e1",
      distanceMeters: 42_200,
      movingTimeSeconds: 14_000,
      trainingLoad: 320,
      averageHeartRate: 165,
    }),
    // Matched by name on the same day (case-insensitive).
    activity({
      id: "run-2",
      name: "parkrun",
      startDateLocal: "2026-12-19T09:00:00",
      movingTimeSeconds: 1_500,
      trainingLoad: 60,
    }),
  ];
  const wellnessDays = [wellness({ date: "2026-12-06", ctl: 70, atl: 60 })];

  it("lists races with status, form, and completion", () => {
    const reports = buildRaceReports({
      events,
      activities,
      wellness: wellnessDays,
      range: { from: "2026-11-01", to: "2027-01-10" },
      today,
    });
    expect(reports.map((report) => report.name)).toEqual([
      "Old 10K",
      "City Marathon",
      "Parkrun",
      "Spring Half",
    ]);
    const old = reports[0]!;
    expect(old.status).toBe("missed");
    expect(old.daysAway).toBe(-57);
    expect(old.activityId).toBeNull();
    expect(old.form).toBeNull();

    const marathon = reports[1]!;
    expect(marathon).toMatchObject({
      status: "completed",
      activityId: "run-1",
      activityName: "City Marathon",
      actualDistanceMeters: 42_200,
      actualTimeSeconds: 14_000,
      actualLoad: 320,
      averageHeartRate: 165,
      form: 10,
      completionPercent: 100,
      daysAway: -22,
    });

    const parkrun = reports[2]!;
    expect(parkrun.status).toBe("completed");
    expect(parkrun.activityId).toBe("run-2");
    // No distance target, no time target: no completion estimate.
    expect(parkrun.completionPercent).toBeNull();
    expect(parkrun.form).toBeNull();

    const half = reports[3]!;
    expect(half.status).toBe("upcoming");
    expect(half.daysAway).toBe(13);
    expect(half.plannedDistanceMeters).toBeCloseTo(21_097.5, 1);
  });

  it("uses time when a race has no distance target", () => {
    const reports = buildRaceReports({
      events: [
        event({
          id: "e9",
          category: "RACE_A",
          name: "Timed race",
          startDateLocal: "2026-12-06T08:00:00",
          plannedTimeSeconds: 14_400,
        }),
      ],
      activities: [{ ...activities[0]!, pairedEventId: "e9" }],
      wellness: [],
      range: { from: "2026-12-01", to: "2026-12-31" },
      today,
    });
    expect(reports[0]?.completionPercent).toBe(97);
  });

  it("only includes races in the range", () => {
    const reports = buildRaceReports({
      events,
      activities,
      wellness: wellnessDays,
      range: { from: "2026-12-01", to: "2026-12-31" },
      today,
    });
    expect(reports.map((report) => report.name)).toEqual([
      "City Marathon",
      "Parkrun",
    ]);
  });
});

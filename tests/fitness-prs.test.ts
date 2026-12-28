import { describe, expect, it } from "vitest";
import {
  buildPersonalRecords,
  estimateTimeForDistance,
  formatPersonalRecordTime,
  PR_SEASON_IDS,
  PR_SEASON_OPTIONS,
  prSeasonStart,
} from "@/lib/fitness-prs";
import type { ActivitySummary } from "@/lib/intervals/types";

function activity(overrides: Partial<ActivitySummary>): ActivitySummary {
  return {
    id: "a1",
    name: "Session",
    startDateLocal: "2026-12-01T07:00:00",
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

describe("activity personal records", () => {
  it("estimates scaled times only when the session reaches the distance", () => {
    expect(estimateTimeForDistance(3600, 10_000, 5_000)).toBe(1800);
    expect(estimateTimeForDistance(3600, 5_000, 10_000)).toBeNull();
    expect(estimateTimeForDistance(3600, 0, 1_000)).toBeNull();
    expect(estimateTimeForDistance(null, 10_000, 5_000)).toBeNull();
    expect(estimateTimeForDistance(3600, 10_000, 0)).toBeNull();
  });

  it("formats record times as a clock", () => {
    expect(formatPersonalRecordTime(1334)).toBe("22:14");
    expect(formatPersonalRecordTime(3600 + 45 * 60 + 30)).toBe("1:45:30");
    expect(formatPersonalRecordTime(59.6)).toBe("1:00");
  });

  it("picks the fastest estimated time for each running distance", () => {
    const records = buildPersonalRecords([
      activity({
        id: "ten-k",
        name: "Fast ten",
        distanceMeters: 10_000,
        movingTimeSeconds: 3000, // 25:00 for 5K
      }),
      activity({
        id: "five-k",
        name: "Parkrun",
        distanceMeters: 5_000,
        movingTimeSeconds: 1620, // 27:00
      }),
      activity({
        id: "half",
        name: "Half race",
        distanceMeters: 21_097.5,
        movingTimeSeconds: 7200, // 1:42:39 for half
      }),
      activity({
        id: "marathon",
        name: "Marathon race",
        distanceMeters: 42_195,
        movingTimeSeconds: 15_600,
      }),
    ]);

    expect(records).toHaveLength(1);
    const run = records[0]!;
    expect(run.group).toBe("run");
    expect(run.label).toBe("Running");
    const byDistance = Object.fromEntries(
      run.records.map((record) => [record.label, record]),
    );
    expect(byDistance["1K"]?.activity.id).toBe("ten-k");
    expect(byDistance["1K"]?.timeSeconds).toBe(300);
    expect(byDistance["5K"]?.activity.id).toBe("ten-k");
    expect(byDistance["5K"]?.timeSeconds).toBe(1500);
    expect(byDistance["10K"]?.activity.id).toBe("ten-k");
    expect(byDistance["10K"]?.timeSeconds).toBe(3000);
    expect(byDistance["Half marathon"]?.activity.id).toBe("half");
    expect(byDistance["Marathon"]?.activity.id).toBe("marathon");
    expect(byDistance["Marathon"]?.timeSeconds).toBe(15_600);
    expect(run.records.map((record) => record.label)).toEqual([
      "1K",
      "5K",
      "10K",
      "Half marathon",
      "Marathon",
    ]);
  });

  it("adds cycling and swimming records only for sports with enough distance", () => {
    const records = buildPersonalRecords([
      activity({
        id: "swim",
        name: "Pool set",
        type: "Swim",
        distanceMeters: 2_000,
        movingTimeSeconds: 2400, // 20:00 for 1500 m, 2:00 for 100 m
      }),
      activity({
        id: "ride",
        name: "Long ride",
        type: "Ride",
        distanceMeters: 50_000,
        movingTimeSeconds: 6000, // 2:00 for 10K, 12:00 for 100K pace
      }),
      activity({
        id: "short-swim",
        name: "Splash",
        type: "Swim",
        distanceMeters: 50,
        movingTimeSeconds: 60,
      }),
      activity({
        id: "strength",
        name: "Gym",
        type: "WeightTraining",
        distanceMeters: 0,
        movingTimeSeconds: 3600,
      }),
    ]);

    expect(records.map((sport) => sport.group)).toEqual(["ride", "swim"]);
    const ride = records[0]!;
    // The 50 km ride is too short for 80K and 100K records.
    expect(ride.records.map((record) => record.label)).toEqual([
      "10K",
      "25K",
      "40K",
    ]);
    expect(ride.records[0]?.timeSeconds).toBe(1200);
    expect(ride.records[0]?.activity.id).toBe("ride");
    const swim = records[1]!;
    expect(swim.records.map((record) => record.label)).toEqual([
      "100 m",
      "400 m",
      "1500 m",
    ]);
    expect(swim.records[2]?.activity.id).toBe("swim");
    expect(swim.records[2]?.timeSeconds).toBe(1800);
  });

  it("skips limited activities and records dates from the session", () => {
    const records = buildPersonalRecords([
      activity({
        id: "stub",
        type: "Run",
        distanceMeters: 10_000,
        movingTimeSeconds: 1800,
        limited: true,
        startDateLocal: "2026-11-01T07:00:00",
      }),
      activity({
        id: "real",
        type: "TrailRun",
        distanceMeters: 6_000,
        movingTimeSeconds: 1800,
        startDateLocal: "2026-12-05T08:30:00",
      }),
    ]);
    expect(records).toHaveLength(1);
    expect(records[0]?.records[0]?.activity.id).toBe("real");
    expect(records[0]?.records[0]?.date).toBe("2026-12-05");
  });

  it("filters records to the season window", () => {
    const list = [
      activity({
        id: "old",
        type: "Run",
        distanceMeters: 10_000,
        movingTimeSeconds: 2400,
        startDateLocal: "2024-06-01T07:00:00",
      }),
      activity({
        id: "this-year",
        type: "Run",
        distanceMeters: 10_000,
        movingTimeSeconds: 3000,
        startDateLocal: "2026-03-01T07:00:00",
      }),
      activity({
        id: "recent",
        type: "Run",
        distanceMeters: 5_000,
        movingTimeSeconds: 1500,
        startDateLocal: "2026-12-05T07:00:00",
      }),
    ];
    const all = buildPersonalRecords(list);
    expect(all[0]?.records[2]?.activity.id).toBe("old");

    const year = buildPersonalRecords(list, {
      from: prSeasonStart("year", "2026-12-28"),
      to: "2026-12-28",
    });
    expect(year[0]?.records.find((r) => r.label === "10K")?.activity.id).toBe(
      "this-year",
    );
    expect(year[0]?.records[0]?.activity.id).toBe("this-year");

    const recent = buildPersonalRecords(list, {
      from: prSeasonStart("90d", "2026-12-28"),
      to: "2026-12-28",
    });
    // Within 90 days the 5K is the longest session, so no 10K record exists.
    expect(recent[0]?.records.every((r) => r.activity.id === "recent")).toBe(true);
    expect(recent[0]?.records.map((r) => r.label)).toEqual(["1K", "5K"]);
    expect(recent[0]?.records.find((r) => r.label === "5K")?.timeSeconds).toBe(
      1500,
    );

    expect(
      buildPersonalRecords(list, { from: "2027-01-01", to: "2027-12-31" }),
    ).toEqual([]);
  });

  it("exposes season options and start dates", () => {
    expect(PR_SEASON_IDS).toEqual(["all", "year", "90d"]);
    expect(PR_SEASON_OPTIONS.map((option) => option.label)).toEqual([
      "All time",
      "This year",
      "Last 90 days",
    ]);
    expect(prSeasonStart("all", "2026-12-28")).toBeNull();
    expect(prSeasonStart("year", "2026-12-28")).toBe("2026-01-01");
    expect(prSeasonStart("90d", "2026-12-28")).toBe("2026-09-30");
  });
});

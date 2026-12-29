import { describe, expect, it } from "vitest";
import { getActivityCardStats } from "@/lib/calendar-card-stats";
import type { ActivitySummary } from "@/lib/intervals/types";

function activity(overrides: Partial<ActivitySummary> = {}): ActivitySummary {
  return {
    id: "a1",
    name: "Easy run",
    startDateLocal: "2026-12-20T07:00:00",
    startDate: null,
    type: "Run",
    distanceMeters: 10_000,
    movingTimeSeconds: 3_000,
    elevationGainMeters: 80,
    averageSpeedMps: 10_000 / 3_000,
    averageHeartRate: 142.4,
    averageWatts: null,
    trainingLoad: 55.6,
    limited: false,
    ...overrides,
  };
}

describe("getActivityCardStats", () => {
  it("lists only the stats the activity has", () => {
    expect(getActivityCardStats(activity(), "metric")).toEqual([
      { label: "Time", value: "50m" },
      { label: "Distance", value: "10 km" },
      { label: "Pace", value: "5:00 /km" },
      { label: "Avg HR", value: "142 bpm" },
      { label: "Climb", value: "80 m" },
      { label: "Load", value: "56" },
    ]);
  });

  it("uses speed for rides and nothing for limited activities", () => {
    const ride = getActivityCardStats(
      activity({ type: "Ride", averageSpeedMps: 10, averageWatts: 210 }),
      "metric",
    );
    expect(ride).toContainEqual({ label: "Speed", value: "36.0 km/h" });
    expect(ride).toContainEqual({ label: "Power", value: "210 W" });
    expect(getActivityCardStats(activity({ limited: true }), "metric")).toEqual(
      [],
    );
  });
});

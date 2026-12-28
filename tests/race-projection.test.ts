import { describe, expect, it } from "vitest";
import { buildPersonalRecords } from "@/lib/fitness-prs";
import type { ActivitySummary } from "@/lib/intervals/types";
import {
  RACE_FORM_FASTER_CAP,
  RACE_FORM_SLOWER_CAP,
  RACE_PROJECTION_DEFAULT_TARGET,
  projectRaceTime,
  raceFormAdjustmentPercent,
  raceProjectionDefaults,
  raceProjectionTarget,
  scaleRaceTime,
} from "@/lib/race-projection";
import { trainingProfileSchema } from "@/lib/training-profile";

const TODAY = "2026-12-28";

function activity(overrides: Partial<ActivitySummary>): ActivitySummary {
  return {
    id: "a1",
    name: "Session",
    startDateLocal: "2026-12-18T07:00:00",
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

const activities = [
  activity({
    id: "recent",
    name: "Tempo 10K",
    startDateLocal: "2026-12-18T07:00:00",
    distanceMeters: 10_000,
    movingTimeSeconds: 2400,
  }),
  activity({
    id: "old",
    name: "Spring 10K",
    startDateLocal: "2026-04-01T07:00:00",
    distanceMeters: 10_000,
    movingTimeSeconds: 2310,
  }),
];

const recentRecords = buildPersonalRecords(activities, {
  from: "2026-09-30",
  to: TODAY,
});
const allTimeRecords = buildPersonalRecords(activities, { to: TODAY });

describe("race time projection", () => {
  it("scales a time with the Riegel formula and rejects bad input", () => {
    const scaled = scaleRaceTime(2400, 10_000, 5_000);
    expect(scaled).toBeCloseTo(2400 * Math.pow(0.5, 1.06), 6);
    expect(scaleRaceTime(0, 10_000, 5_000)).toBeNull();
    expect(scaleRaceTime(2400, 0, 5_000)).toBeNull();
    expect(scaleRaceTime(Number.NaN, 10_000, 5_000)).toBeNull();
  });

  it("turns projected race-day form into a capped time adjustment", () => {
    expect(raceFormAdjustmentPercent(null)).toBe(0);
    expect(raceFormAdjustmentPercent(0)).toBe(0);
    // Fresh legs (positive TSB) make the time faster.
    expect(raceFormAdjustmentPercent(10)).toBe(-1);
    expect(raceFormAdjustmentPercent(RACE_FORM_FASTER_CAP)).toBe(-2);
    expect(raceFormAdjustmentPercent(80)).toBe(-2);
    // Heavy fatigue (negative TSB) makes the time slower.
    expect(raceFormAdjustmentPercent(-7.5)).toBe(1.25);
    expect(raceFormAdjustmentPercent(-RACE_FORM_SLOWER_CAP)).toBe(2.5);
    expect(raceFormAdjustmentPercent(-80)).toBe(2.5);
  });

  it("projects an exact-distance race from the recent best and form", () => {
    const target = raceProjectionTarget("run", "run-10k");
    const projection = projectRaceTime({
      sport: "run",
      target,
      recent: recentRecords,
      allTime: allTimeRecords,
      raceDayForm: 10,
    });
    expect(projection).not.toBeNull();
    expect(projection!.anchor.source).toBe("recent");
    expect(projection!.anchor.timeSeconds).toBe(2400);
    expect(projection!.anchor.activityName).toBe("Tempo 10K");
    expect(projection!.exactDistance).toBe(true);
    expect(projection!.scaledSeconds).toBe(2400);
    expect(projection!.formAdjustmentPercent).toBe(-1);
    expect(projection!.projectedSeconds).toBe(2376);
    expect(projection!.paceSecondsPerKm).toBeCloseTo(237.6, 5);
  });

  it("scales from the closest distance when the race is not logged", () => {
    const target = raceProjectionTarget("run", "run-half");
    const projection = projectRaceTime({
      sport: "run",
      target,
      recent: recentRecords,
      allTime: allTimeRecords,
      raceDayForm: 0,
    });
    expect(projection).not.toBeNull();
    expect(projection!.exactDistance).toBe(false);
    expect(projection!.anchor.timeSeconds).toBe(2400);
    const scaled = scaleRaceTime(2400, 10_000, target.distanceMeters)!;
    expect(projection!.scaledSeconds).toBe(Math.round(scaled));
    expect(projection!.projectedSeconds).toBe(Math.round(scaled));
  });

  it("falls back to the all-time best when the last 90 days are empty", () => {
    const target = raceProjectionTarget("run", "run-10k");
    const projection = projectRaceTime({
      sport: "run",
      target,
      recent: [],
      allTime: allTimeRecords,
      raceDayForm: null,
    });
    expect(projection).not.toBeNull();
    expect(projection!.anchor.source).toBe("allTime");
    expect(projection!.anchor.timeSeconds).toBe(2310);
    expect(projection!.formValue).toBeNull();
    expect(projection!.formAdjustmentPercent).toBe(0);
    expect(projection!.projectedSeconds).toBe(2310);
  });

  it("returns null when the athlete has no session for the sport", () => {
    const projection = projectRaceTime({
      sport: "swim",
      target: raceProjectionTarget("swim", "swim-1500m"),
      recent: recentRecords,
      allTime: allTimeRecords,
      raceDayForm: 0,
    });
    expect(projection).toBeNull();
  });

  it("picks the default sport and distance from the training profile", () => {
    expect(raceProjectionDefaults(null)).toEqual({
      sport: "run",
      distanceId: RACE_PROJECTION_DEFAULT_TARGET.run,
    });
    expect(
      raceProjectionDefaults(
        trainingProfileSchema.parse({
          mainSport: "run",
          goal: "race",
          raceTemplateId: "marathon",
        }),
      ),
    ).toEqual({ sport: "run", distanceId: "run-marathon" });
    expect(
      raceProjectionDefaults(
        trainingProfileSchema.parse({ mainSport: "ride", goal: "fitness" }),
      ),
    ).toEqual({ sport: "ride", distanceId: "ride-40k" });
    expect(
      raceProjectionDefaults(
        trainingProfileSchema.parse({ mainSport: "swim", goal: "fitness" }),
      ),
    ).toEqual({ sport: "swim", distanceId: "swim-1500m" });
  });

  it("falls back to the sport default for an unknown distance", () => {
    expect(raceProjectionTarget("ride", "ride-unknown").id).toBe("ride-40k");
    expect(raceProjectionTarget("ride", "ride-100k").id).toBe("ride-100k");
  });
});

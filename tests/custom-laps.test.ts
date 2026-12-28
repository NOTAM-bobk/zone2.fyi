import { describe, expect, it } from "vitest";
import {
  acceptDetectedSegment,
  ACTIVITY_LAPS_STORAGE_KEY,
  addCustomLap,
  buildDetectedSegments,
  buildLapOverlay,
  compareLaps,
  computeLapStats,
  createCustomLapId,
  createEmptyLapsState,
  formatLapDistance,
  formatLapDrift,
  formatLapPace,
  formatLapRange,
  lapDriftPercent,
  lapRangeFromTimes,
  parseActivityLapsStore,
  removeCustomLap,
  removeDetectedSegment,
  restoreDetectedSegments,
  serializeActivityLapsStore,
} from "@/lib/custom-laps";
import type { Climb } from "@/lib/climb-score";
import type { ActivityInterval, ActivityStreams } from "@/lib/intervals/types";

/**
 * 13 samples, 10 s apart (0–120 s). Power is steady at 200 W; heart rate
 * climbs 2 bpm per sample (140 → 164); speed 3 m/s; cadence 90.
 */
function steadyStreams(): ActivityStreams {
  const count = 13;
  return {
    originalLength: count,
    time: Array.from({ length: count }, (_, index) => index * 10),
    distance: Array.from({ length: count }, (_, index) => index * 30),
    watts: Array.from({ length: count }, () => 200),
    heartrate: Array.from({ length: count }, (_, index) => 140 + index * 2),
    speed: Array.from({ length: count }, () => 3),
    cadence: Array.from({ length: count }, () => 90),
    altitude: Array.from({ length: count }, (_, index) => 100 + index * 2),
    temp: Array.from({ length: count }, () => 20),
    latitude: Array.from({ length: count }, () => null),
    longitude: Array.from({ length: count }, () => null),
  };
}

/** Heart rate steady at 150 bpm: no drift. */
function flatHeartRateStreams(): ActivityStreams {
  const base = steadyStreams();
  return {
    ...base,
    heartrate: base.heartrate.map(() => 150),
  };
}

function interval(
  overrides: Partial<ActivityInterval> = {},
): ActivityInterval {
  return {
    id: "auto-1",
    type: "WORK",
    label: "Workout",
    startIndex: 0,
    endIndex: 6,
    startTimeSeconds: 0,
    endTimeSeconds: 60,
    movingTimeSeconds: 60,
    elapsedTimeSeconds: 60,
    distanceMeters: 180,
    averageSpeedMps: 3,
    averageWatts: 200,
    weightedAverageWatts: 200,
    averageHeartRate: 145,
    maxHeartRate: 152,
    averageCadence: 90,
    ...overrides,
  };
}

function climb(overrides: Partial<Climb> = {}): Climb {
  return {
    startIndex: 6,
    endIndex: 12,
    startTimeSeconds: 60,
    endTimeSeconds: 120,
    durationSeconds: 60,
    startDistanceMeters: 180,
    endDistanceMeters: 360,
    distanceMeters: 180,
    elevationGainMeters: 42,
    altitudeTopMeters: 140,
    averageGradientPercent: 5.2,
    maxGradientPercent: 8,
    fiets: 60,
    category: null,
    countsForScore: true,
    ...overrides,
  };
}

describe("detected segments", () => {
  it("collects work intervals and scored climbs with clear labels", () => {
    const streams = steadyStreams();
    const result = buildDetectedSegments(
      [
        interval(),
        interval({
          id: "auto-2",
          label: "Warm up",
          startIndex: 0,
          endIndex: 3,
          endTimeSeconds: 30,
        }),
      ],
      [climb(), climb({ startIndex: 0, endIndex: 3, countsForScore: false })],
      streams,
    );
    expect(result.segments.map((segment) => segment.kind)).toEqual([
      "interval",
      "climb",
    ]);
    expect(result.segments[0]).toMatchObject({
      id: "auto-1",
      label: "Work interval 1",
      startIndex: 0,
      endIndex: 6,
      durationSeconds: 60,
      averageWatts: 200,
      averageHeartRate: 145,
    });
    expect(result.segments[1]).toMatchObject({
      id: "climb-6-12",
      label: "Climb 1",
      startIndex: 6,
      endIndex: 12,
      elevationGainMeters: 42,
      averageGradientPercent: 5.2,
    });
    // Warm up and the non-scoring climb are left out.
    expect(result.skipped).toBe(2);
  });

  it("sorts segments by start and removes duplicate ranges", () => {
    const streams = steadyStreams();
    const result = buildDetectedSegments(
      [
        interval({
          id: "late",
          startIndex: 6,
          endIndex: 12,
          startTimeSeconds: 60,
          endTimeSeconds: 120,
        }),
        interval({ id: "work-2" }),
        interval({ id: "work-3" }),
      ],
      [],
      streams,
    );
    expect(result.segments).toHaveLength(2);
    expect(result.segments.map((segment) => segment.id)).toEqual([
      "work-2",
      "late",
    ]);
    expect(result.segments[0]?.label).toBe("Work interval 1");
    expect(result.segments[1]?.label).toBe("Work interval 2");
  });

  it("returns nothing without streams", () => {
    expect(buildDetectedSegments([interval()], [climb()], null)).toEqual({
      segments: [],
      skipped: 0,
    });
  });
});

describe("laps state and storage", () => {
  it("accepts, removes, and restores detected segments", () => {
    const start = createEmptyLapsState();
    const accepted = acceptDetectedSegment(start, "auto-1");
    expect(accepted.accepted).toEqual(["auto-1"]);
    const removed = removeDetectedSegment(accepted, "auto-1");
    expect(removed.accepted).toEqual([]);
    expect(removed.removed).toEqual(["auto-1"]);
    const reAccepted = acceptDetectedSegment(removed, "auto-1");
    expect(reAccepted.accepted).toEqual(["auto-1"]);
    expect(reAccepted.removed).toEqual([]);
    expect(restoreDetectedSegments(removed).removed).toEqual([]);
    expect(start.accepted).toEqual([]);
  });

  it("adds custom laps with clean labels and rejects bad ranges", () => {
    const start = createEmptyLapsState();
    const added = addCustomLap(start, {
      id: "lap-1",
      label: "  Climb lap  ",
      startIndex: 2,
      endIndex: 8,
    });
    expect(added.custom).toEqual([
      { id: "lap-1", label: "Climb lap", startIndex: 2, endIndex: 8 },
    ]);
    const blank = addCustomLap(added, {
      id: "lap-2",
      label: "   ",
      startIndex: 0,
      endIndex: 1,
    });
    expect(blank.custom[1]?.label).toBe("Lap 2");
    // Empty or reversed ranges and duplicate ids do nothing.
    expect(
      addCustomLap(added, { id: "lap-3", label: "X", startIndex: 5, endIndex: 5 })
        .custom,
    ).toHaveLength(1);
    expect(
      addCustomLap(added, { id: "lap-3", label: "X", startIndex: 9, endIndex: 2 })
        .custom,
    ).toHaveLength(1);
    expect(
      addCustomLap(added, { id: "lap-1", label: "X", startIndex: 0, endIndex: 2 })
        .custom,
    ).toHaveLength(1);
    expect(removeCustomLap(added, "lap-1").custom).toEqual([]);
    expect(removeCustomLap(added, "missing").custom).toHaveLength(1);
  });

  it("creates unique custom lap ids", () => {
    const existing: string[] = [];
    for (let index = 0; index < 5; index += 1) {
      const id = createCustomLapId(existing);
      expect(id).toMatch(/^lap-/);
      expect(existing).not.toContain(id);
      existing.push(id);
    }
    expect(ACTIVITY_LAPS_STORAGE_KEY).toBe("splitline:activity-laps:v1");
  });

  it("round-trips the per-activity store and drops bad entries", () => {
    const store = {
      a1: {
        accepted: ["auto-1"],
        removed: ["climb-6-12"],
        custom: [{ id: "lap-1", label: "Lap", startIndex: 0, endIndex: 6 }],
      },
      empty: createEmptyLapsState(),
    };
    const raw = serializeActivityLapsStore(store);
    expect(parseActivityLapsStore(raw)).toEqual({ a1: store.a1 });
    expect(parseActivityLapsStore(null)).toEqual({});
    expect(parseActivityLapsStore("{bad")).toEqual({});
    expect(
      parseActivityLapsStore(
        JSON.stringify({
          a1: { accepted: "nope" },
          a2: {
            accepted: ["x", "x"],
            custom: [
              { id: "ok", label: "Valid", startIndex: 0, endIndex: 4 },
              { id: "bad", label: "Reversed", startIndex: 4, endIndex: 4 },
            ],
          },
        }),
      ),
    ).toEqual({
      a2: {
        accepted: ["x"],
        removed: [],
        custom: [{ id: "ok", label: "Valid", startIndex: 0, endIndex: 4 }],
      },
    });
  });
});

describe("lap drift and stats", () => {
  it("measures efficiency drop from the first half to the second half", () => {
    const drift = lapDriftPercent(steadyStreams(), 0, 12);
    expect(drift).not.toBeNull();
    expect(drift!).toBeGreaterThan(4);
    expect(drift!).toBeLessThan(10);
    expect(lapDriftPercent(flatHeartRateStreams(), 0, 12)).toBe(0);
  });

  it("returns null when the lap is too short or lacks heart rate", () => {
    const streams = steadyStreams();
    expect(lapDriftPercent({ ...streams, time: [0, 10, 20] }, 0, 2)).toBeNull();
    expect(lapDriftPercent({ ...streams, time: [0, 50, 60] }, 0, 1)).toBeNull();
    expect(
      lapDriftPercent(
        { ...streams, heartrate: streams.heartrate.map(() => null) },
        0,
        12,
      ),
    ).toBeNull();
  });

  it("uses speed when there is no power", () => {
    const base = flatHeartRateStreams();
    const run = {
      ...base,
      watts: base.watts.map(() => null),
      speed: base.speed.map((_, index) => 4 - index * 0.05),
    };
    const drift = lapDriftPercent(run, 0, 12);
    expect(drift).not.toBeNull();
    expect(drift!).toBeGreaterThan(0);
  });

  it("computes time-weighted lap stats", () => {
    const stats = computeLapStats(steadyStreams(), { startIndex: 0, endIndex: 6 });
    expect(stats).toEqual({
      durationSeconds: 60,
      distanceMeters: 180,
      averageWatts: 200,
      averageHeartRate: 145,
      maxHeartRate: 152,
      averageCadence: 90,
      averageSpeedMps: 3,
      elevationGainMeters: 12,
      driftPercent: expect.any(Number),
    });
    expect(computeLapStats(steadyStreams(), { startIndex: 4, endIndex: 4 })).toBeNull();
    const noSpeed = computeLapStats(
      {
        ...steadyStreams(),
        speed: Array.from({ length: 13 }, () => null),
      },
      { startIndex: 0, endIndex: 6 },
    );
    // Falls back to distance over time.
    expect(noSpeed?.averageSpeedMps).toBe(3);
  });

  it("compares laps against the first lap", () => {
    const streams = steadyStreams();
    const rows = compareLaps(streams, [
      { id: "a", label: "Lap 1", startIndex: 0, endIndex: 6 },
      { id: "b", label: "Lap 2", startIndex: 6, endIndex: 12 },
    ]);
    expect(rows).toHaveLength(2);
    expect(rows[0]?.delta).toEqual({
      durationSeconds: null,
      averageWatts: null,
      averageHeartRate: null,
      driftPercent: null,
    });
    expect(rows[1]?.stats.averageHeartRate).toBe(157);
    expect(rows[1]?.delta.durationSeconds).toBe(0);
    expect(rows[1]?.delta.averageWatts).toBe(0);
    expect(rows[1]?.delta.averageHeartRate).toBe(12);
    expect(rows[1]?.delta.driftPercent).toEqual(expect.any(Number));
    expect(compareLaps(null, [{ id: "a", label: "A", startIndex: 0, endIndex: 6 }])).toEqual(
      [],
    );
    // A range with no duration is skipped.
    expect(
      compareLaps(streams, [{ id: "z", label: "Bad", startIndex: 3, endIndex: 3 }]),
    ).toEqual([]);
  });
});

describe("lap range from clock times", () => {
  it("maps minute marks to stream indices", () => {
    const streams = steadyStreams();
    // Times are 0, 10, ..., 120 s. 20–60 s covers indices 2 through 6.
    expect(lapRangeFromTimes(streams, 20, 60)).toEqual({
      startIndex: 2,
      endIndex: 6,
    });
    // Reversed inputs are accepted.
    expect(lapRangeFromTimes(streams, 60, 20)).toEqual({
      startIndex: 2,
      endIndex: 6,
    });
    // Partial overlap snaps to the nearest sample inside the range.
    expect(lapRangeFromTimes(streams, 15, 55)).toEqual({
      startIndex: 2,
      endIndex: 5,
    });
  });

  it("rejects short, invalid, or out-of-range laps", () => {
    const streams = steadyStreams();
    expect(lapRangeFromTimes(streams, 10, 14)).toBeNull();
    expect(lapRangeFromTimes(streams, Number.NaN, 60)).toBeNull();
    expect(lapRangeFromTimes(streams, 130, 200)).toBeNull();
    expect(lapRangeFromTimes(streams, -60, -10)).toBeNull();
    const oneSample = { ...streams, time: [0] };
    expect(lapRangeFromTimes(oneSample, 0, 30)).toBeNull();
  });
});

describe("lap overlay and formatting", () => {
  it("resamples laps onto a shared 0–100% axis", () => {
    const overlay = buildLapOverlay(
      steadyStreams(),
      [
        { id: "a", label: "Lap 1", startIndex: 0, endIndex: 6 },
        { id: "b", label: "Lap 2", startIndex: 6, endIndex: 12 },
      ],
      "heartrate",
      5,
    );
    expect(overlay).not.toBeNull();
    expect(overlay!.percent).toEqual([0, 25, 50, 75, 100]);
    expect(overlay!.series).toHaveLength(2);
    // Samples are held until the next recorded point.
    expect(overlay!.series[0]?.values).toEqual([140, 142, 146, 148, 152]);
    expect(overlay!.series[1]?.values).toEqual([152, 154, 158, 160, 164]);
    expect(overlay!.series[0]?.values).toHaveLength(5);
  });

  it("returns null when the metric has no data", () => {
    const streams = steadyStreams();
    const noCadence = { ...streams, cadence: streams.cadence.map(() => null) };
    expect(
      buildLapOverlay(noCadence, [{ id: "a", label: "A", startIndex: 0, endIndex: 6 }], "cadence"),
    ).toBeNull();
    expect(
      buildLapOverlay(streams, [], "watts"),
    ).toBeNull();
    expect(
      buildLapOverlay(streams, [{ id: "a", label: "A", startIndex: 2, endIndex: 2 }], "watts"),
    ).toBeNull();
    expect(
      buildLapOverlay(
        { ...streams, watts: Array.from({ length: 13 }, () => 200) },
        [{ id: "a", label: "A", startIndex: 0, endIndex: 6 }],
        "watts",
        1,
      ),
    ).toBeNull();
  });

  it("formats ranges, pace, distance, and drift", () => {
    const streams = steadyStreams();
    expect(formatLapRange(streams, { startIndex: 0, endIndex: 6 })).toBe(
      "0:00–1:00",
    );
    expect(formatLapPace(3, "run", "metric")).toBe("5:33 /km");
    expect(formatLapPace(3, "run", "imperial")).toBe("8:56 /mi");
    expect(formatLapPace(3, "ride", "metric")).toBe("10.8 km/h");
    expect(formatLapPace(3, "ride", "imperial")).toBe("6.7 mph");
    expect(formatLapPace(null, "run", "metric")).toBeNull();
    expect(formatLapDistance(null, "metric")).toBe("—");
    expect(formatLapDistance(1500, "metric")).not.toBe("—");
    expect(formatLapDrift(3.24)).toBe("+3.2%");
    expect(formatLapDrift(-1)).toBe("-1.0%");
    expect(formatLapDrift(null)).toBe("—");
  });
});

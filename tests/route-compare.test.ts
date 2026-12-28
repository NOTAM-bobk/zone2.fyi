import { describe, expect, it } from "vitest";
import { addDays } from "@/lib/date-keys";
import { demoActivities, demoActivityStreams } from "@/lib/demo/data";
import type { ActivityStreams } from "@/lib/intervals/types";
import {
  buildRouteEfforts,
  describeHeartRateDelta,
  describePaceDelta,
  extractRouteSignature,
  groupRoutes,
  isRouteCandidate,
  previousMonthKey,
  routesMatch,
  summarizeRoute,
  summarizeRouteMonths,
  type RouteActivityInput,
  type RouteEffort,
  type RouteSignature,
} from "@/lib/route-compare";
import {
  DEFAULT_ROUTE_OVERRIDES,
  applyRouteOverrides,
  mergeRoutesInOverrides,
  parseRouteOverrides,
  removeActivityFromOverrides,
  renameRouteInOverrides,
} from "@/lib/route-overrides";

type GpsStream = Pick<ActivityStreams, "latitude" | "longitude">;

/** A closed loop around a centre point. */
function loopStream(
  centerLat: number,
  centerLng: number,
  radiusLat = 0.006,
  radiusLng = 0.009,
  jitter = 0,
): GpsStream {
  const count = 160;
  const latitude: (number | null)[] = [];
  const longitude: (number | null)[] = [];
  for (let index = 0; index < count; index += 1) {
    const angle = (index / (count - 1)) * Math.PI * 2;
    const wobble = Math.sin(angle * 3) * radiusLat * 0.15;
    latitude.push(
      centerLat +
        Math.sin(angle) * radiusLat +
        wobble +
        Math.sin(index * 0.7) * jitter,
    );
    longitude.push(
      centerLng +
        Math.cos(angle) * radiusLng +
        Math.cos(index * 0.9) * jitter,
    );
  }
  return { latitude, longitude };
}

/** A straight out-and-back path between two points. */
function outAndBackStream(
  startLat: number,
  startLng: number,
  endLat: number,
  endLng: number,
): GpsStream {
  const latitude: (number | null)[] = [];
  const longitude: (number | null)[] = [];
  const steps = 60;
  for (let index = 0; index <= steps; index += 1) {
    const t = index / steps;
    latitude.push(startLat + (endLat - startLat) * t);
    longitude.push(startLng + (endLng - startLng) * t);
  }
  for (let index = steps; index >= 0; index -= 1) {
    const t = index / steps;
    latitude.push(startLat + (endLat - startLat) * t);
    longitude.push(startLng + (endLng - startLng) * t);
  }
  return { latitude, longitude };
}

function activity(
  overrides: Partial<RouteActivityInput> & { id: string },
): RouteActivityInput {
  return {
    name: "Morning Run",
    type: "Run",
    distanceMeters: 5_000,
    movingTimeSeconds: 1_500,
    averageHeartRate: 148,
    startDateLocal: "2026-06-01T07:00:00",
    ...overrides,
  };
}

describe("route candidate filtering", () => {
  it("keeps outdoor runs and rides and drops treadmill, virtual, short, and other sports", () => {
    expect(isRouteCandidate(activity({ id: "run" }))).toBe(true);
    expect(
      isRouteCandidate(activity({ id: "ride", type: "Ride", distanceMeters: 30_000 })),
    ).toBe(true);
    expect(
      isRouteCandidate(activity({ id: "tread", name: "Treadmill Run" })),
    ).toBe(false);
    expect(
      isRouteCandidate(activity({ id: "tread-type", type: "TreadmillRun" })),
    ).toBe(false);
    expect(
      isRouteCandidate(activity({ id: "virtual", type: "VirtualRide" })),
    ).toBe(false);
    expect(isRouteCandidate(activity({ id: "indoor", name: "Indoor ride" }))).toBe(
      false,
    );
    expect(isRouteCandidate(activity({ id: "short", distanceMeters: 400 }))).toBe(
      false,
    );
    expect(
      isRouteCandidate(activity({ id: "no-time", movingTimeSeconds: null })),
    ).toBe(false);
    expect(isRouteCandidate(activity({ id: "swim", type: "Swim" }))).toBe(false);
  });

  it("returns no signature for GPS-less streams", () => {
    const gpsless: GpsStream = {
      latitude: Array.from({ length: 40 }, () => null),
      longitude: Array.from({ length: 40 }, () => null),
    };
    expect(extractRouteSignature(activity({ id: "a" }), gpsless)).toBeNull();
    expect(extractRouteSignature(activity({ id: "b" }), null)).toBeNull();
  });

  it("extracts start, end, and resampled points from a GPS loop", () => {
    const signature = extractRouteSignature(
      activity({ id: "loop" }),
      loopStream(47.37, 8.54),
    );
    expect(signature).not.toBeNull();
    expect(signature!.points).toHaveLength(32);
    expect(signature!.start.lat).toBeCloseTo(47.37, 3);
    // A closed loop starts and ends at the same place.
    expect(Math.abs(signature!.end.lat - signature!.start.lat)).toBeLessThan(
      0.0005,
    );
  });
});

describe("route matching", () => {
  const baseLoop = (id: string, distanceMeters = 5_000, extra: Partial<RouteActivityInput> = {}) =>
    extractRouteSignature(
      activity({ id, distanceMeters, ...extra }),
      loopStream(47.37, 8.54, 0.006, 0.009, 0.00003),
    )!;

  it("matches repeated efforts on the same loop within distance and GPS noise", () => {
    const first = baseLoop("a", 5_000);
    const second = baseLoop("b", 5_120);
    expect(routesMatch(first, second)).toBe(true);
  });

  it("does not match routes that only share a general area", () => {
    const first = baseLoop("a");
    const shifted = extractRouteSignature(
      activity({ id: "shifted" }),
      loopStream(47.379, 8.545),
    )!;
    expect(routesMatch(first, shifted)).toBe(false);

    const otherShape = extractRouteSignature(
      activity({ id: "oval" }),
      loopStream(47.37, 8.54, 0.002, 0.003),
    )!;
    expect(routesMatch(first, otherShape)).toBe(false);
  });

  it("rejects a distance that differs by more than a few percent", () => {
    const first = baseLoop("a", 5_000);
    const longer = baseLoop("b", 6_000);
    expect(routesMatch(first, longer)).toBe(false);
  });

  it("matches an out-and-back and a reversed point-to-point route", () => {
    const out = extractRouteSignature(
      activity({ id: "out", distanceMeters: 4_000 }),
      outAndBackStream(47.37, 8.54, 47.387, 8.54),
    )!;
    // A second session from the same start follows the same retraced path.
    const stream = outAndBackStream(47.37, 8.54, 47.387, 8.54);
    const back = extractRouteSignature(
      activity({ id: "back", distanceMeters: 4_010 }),
      stream,
    )!;
    expect(routesMatch(out, back)).toBe(true);

    const line = {
      latitude: Array.from({ length: 61 }, (_, index) => 47.37 + index * 0.00028),
      longitude: Array.from({ length: 61 }, () => 8.54),
    };
    const pointToPoint = extractRouteSignature(
      activity({ id: "p2p", distanceMeters: 3_000 }),
      line,
    )!;
    const reversed = extractRouteSignature(
      activity({ id: "rev", distanceMeters: 3_000 }),
      {
        latitude: [...line.latitude].reverse(),
        longitude: [...line.longitude].reverse(),
      },
    )!;
    expect(routesMatch(pointToPoint, reversed)).toBe(true);
  });

  it("keeps runs and rides apart even on the same path", () => {
    const run = baseLoop("run");
    const ride = baseLoop("ride", 5_000, { type: "Ride" });
    expect(routesMatch(run, ride)).toBe(false);
  });
});

describe("route grouping", () => {
  it("groups matching activities and names the route from shared activity names", () => {
    const signatures: RouteSignature[] = [
      extractRouteSignature(
        activity({ id: "c", name: "Evening Run", startDateLocal: "2026-06-03T18:15:00" }),
        loopStream(47.37, 8.54, 0.006, 0.009, 0.00002),
      )!,
      extractRouteSignature(
        activity({ id: "a", name: "Evening Run", startDateLocal: "2026-06-01T18:15:00" }),
        loopStream(47.37, 8.54, 0.006, 0.009, 0.00004),
      )!,
      extractRouteSignature(
        activity({ id: "b", name: "Evening Run", startDateLocal: "2026-06-02T18:15:00", distanceMeters: 5_050 }),
        loopStream(47.37, 8.54, 0.006, 0.009),
      )!,
      extractRouteSignature(
        activity({ id: "d", name: "Track session" }),
        loopStream(47.39, 8.57, 0.002, 0.003),
      )!,
    ];
    const groups = groupRoutes(signatures);
    expect(groups).toHaveLength(2);
    const loop = groups.find((group) => group.effortIds.includes("a"))!;
    expect(loop.id).toBe("a");
    expect(loop.effortIds).toEqual(["a", "b", "c"]);
    expect(loop.name).toBe("Evening Run");
    expect(loop.distanceMeters).toBe(5_000);
    const single = groups.find((group) => group.effortIds.includes("d"))!;
    expect(single.effortIds).toEqual(["d"]);
    expect(single.name).toBe("Track session");
  });

  it("keeps a single effort as its own route", () => {
    const groups = groupRoutes([
      extractRouteSignature(activity({ id: "only", name: "Solo Run" }), loopStream(47.37, 8.54))!,
    ]);
    expect(groups).toHaveLength(1);
    expect(groups[0]?.effortIds).toEqual(["only"]);
  });
});

function effort(
  overrides: Partial<RouteEffort> & { activityId: string; date: string },
): RouteEffort {
  return {
    name: "Evening Run",
    startDateLocal: `${overrides.date}T18:15:00`,
    distanceMeters: 5_000,
    movingTimeSeconds: 1_500,
    paceSecondsPerKm: 300,
    averageHeartRate: 148,
    type: "Run",
    ...overrides,
  };
}

describe("route efforts and month-over-month summary", () => {
  it("builds efforts newest first and ignores missing distance or time", () => {
    const efforts = buildRouteEfforts(
      [
        activity({ id: "a", distanceMeters: 5_000, movingTimeSeconds: 1_500, startDateLocal: "2026-05-01T18:00:00" }),
        activity({ id: "b", distanceMeters: 5_000, movingTimeSeconds: 1_450, startDateLocal: "2026-06-05T18:00:00" }),
        activity({ id: "c", distanceMeters: null, startDateLocal: "2026-06-06T18:00:00" }),
        activity({ id: "d", distanceMeters: 5_000, movingTimeSeconds: 1_500, startDateLocal: "2026-06-07T18:00:00" }),
      ],
      ["a", "b", "c"],
    );
    expect(efforts.map((entry) => entry.activityId)).toEqual(["b", "a"]);
    expect(efforts[0]?.paceSecondsPerKm).toBeCloseTo(290, 5);
  });

  it("averages pace and heart rate by month, oldest first", () => {
    const months = summarizeRouteMonths([
      effort({ activityId: "1", date: "2026-04-10", paceSecondsPerKm: 320, averageHeartRate: 152 }),
      effort({ activityId: "2", date: "2026-04-20", paceSecondsPerKm: 310, averageHeartRate: 150 }),
      effort({ activityId: "3", date: "2026-05-08", paceSecondsPerKm: 305, averageHeartRate: 149 }),
      effort({ activityId: "4", date: "2026-06-12", paceSecondsPerKm: 295, averageHeartRate: 146 }),
      effort({ activityId: "5", date: "2026-06-26", paceSecondsPerKm: 285, averageHeartRate: 144, }),
    ]);
    expect(months.map((month) => month.month)).toEqual([
      "2026-04",
      "2026-05",
      "2026-06",
    ]);
    expect(months[0]).toMatchObject({
      label: "Apr 2026",
      shortLabel: "Apr",
      effortCount: 2,
      averageHeartRate: 151,
    });
    expect(months[0]?.averagePaceSecondsPerKm).toBeCloseTo(315, 5);
    expect(months[0]?.bestPaceSecondsPerKm).toBe(310);
    expect(months[2]?.averagePaceSecondsPerKm).toBeCloseTo(290, 5);
  });

  it("reports best, latest, and the change versus the previous month", () => {
    const efforts = [
      effort({ activityId: "may", date: "2026-05-10", paceSecondsPerKm: 310, averageHeartRate: 150 }),
      effort({ activityId: "jun1", date: "2026-06-05", paceSecondsPerKm: 300, averageHeartRate: 148 }),
      effort({ activityId: "jun2", date: "2026-06-19", paceSecondsPerKm: 290, averageHeartRate: 146 }),
      effort({ activityId: "apr", date: "2026-04-12", paceSecondsPerKm: 320, averageHeartRate: 152 }),
    ];
    const summary = summarizeRoute(efforts);
    expect(summary.best?.activityId).toBe("jun2");
    expect(summary.latest?.activityId).toBe("jun2");
    expect(summary.comparison?.previousMonth.month).toBe("2026-05");
    expect(summary.comparison?.latestMonth.month).toBe("2026-06");
    // June average 295 vs May 310: 15 seconds faster.
    expect(summary.comparison?.paceDeltaSecondsPerKm).toBeCloseTo(-15, 5);
    expect(summary.comparison?.heartRateDelta).toBeCloseTo(-3, 5);
    expect(describePaceDelta(-15, "metric")).toBe("15 s/km faster");
    expect(describePaceDelta(8, "metric")).toBe("8 s/km slower");
    expect(describePaceDelta(-16, "imperial")).toBe("26 s/mi faster");
    expect(describePaceDelta(0.2, "metric")).toBe("Same pace");
    expect(describeHeartRateDelta(-3)).toBe("3 bpm lower");
    expect(describeHeartRateDelta(2)).toBe("2 bpm higher");
  });

  it("handles a single effort and a missing previous month gracefully", () => {
    const single = summarizeRoute([
      effort({ activityId: "only", date: "2026-06-19" }),
    ]);
    expect(single.best?.activityId).toBe("only");
    expect(single.latest?.activityId).toBe("only");
    expect(single.comparison).toBeNull();

    const gap = summarizeRoute([
      effort({ activityId: "apr", date: "2026-04-10", paceSecondsPerKm: 320 }),
      effort({ activityId: "jun", date: "2026-06-10", paceSecondsPerKm: 300 }),
    ]);
    expect(gap.comparison).toBeNull();
    expect(previousMonthKey("2026-01")).toBe("2025-12");
    expect(previousMonthKey("2026-06")).toBe("2026-05");
  });
});

describe("route overrides", () => {
  const rawGroups = [
    {
      id: "a",
      name: "Evening run",
      sport: "run" as const,
      effortIds: ["a", "b"],
      distanceMeters: 5_000,
    },
    {
      id: "c",
      name: "Loop",
      sport: "run" as const,
      effortIds: ["c", "d"],
      distanceMeters: 5_100,
    },
  ];

  it("parses saved overrides and drops bad data", () => {
    expect(parseRouteOverrides(null)).toEqual(DEFAULT_ROUTE_OVERRIDES);
    expect(parseRouteOverrides("{nope")).toEqual(DEFAULT_ROUTE_OVERRIDES);
    const parsed = parseRouteOverrides(
      JSON.stringify({
        renames: { a: "Riverside loop" },
        merges: { c: "a", self: "self" },
        removed: ["x", "x"],
      }),
    );
    expect(parsed.renames).toEqual({ a: "Riverside loop" });
    expect(parsed.merges).toEqual({ c: "a" });
    expect(parsed.removed).toEqual(["x"]);
  });

  it("renames, merges, and removes activities from routes", () => {
    let overrides = renameRouteInOverrides(
      DEFAULT_ROUTE_OVERRIDES,
      "a",
      "  Riverside loop ",
    );
    expect(overrides.renames.a).toBe("Riverside loop");

    overrides = mergeRoutesInOverrides(overrides, "c", "a");
    const merged = applyRouteOverrides(rawGroups, overrides);
    expect(merged).toHaveLength(1);
    expect(merged[0]).toMatchObject({
      id: "a",
      customName: "Riverside loop",
      displayName: "Riverside loop",
    });
    expect(merged[0]?.effortIds).toEqual(["a", "b", "c", "d"]);

    overrides = removeActivityFromOverrides(overrides, "d");
    const trimmed = applyRouteOverrides(rawGroups, overrides);
    expect(trimmed[0]?.effortIds).toEqual(["a", "b", "c"]);

    // Removing every effort drops the route.
    const removedAll = removeActivityFromOverrides(
      removeActivityFromOverrides(
        removeActivityFromOverrides(overrides, "a"),
        "b",
      ),
      "c",
    );
    expect(applyRouteOverrides(rawGroups, removedAll)).toEqual([]);

    // Clearing a rename goes back to the suggested name.
    const cleared = renameRouteInOverrides(overrides, "a", "");
    const clearedGroups = applyRouteOverrides(rawGroups, cleared);
    expect(clearedGroups[0]?.customName).toBeUndefined();
    expect(clearedGroups[0]?.displayName).toBe("Evening run");
  });
});

describe("demo repeat routes", () => {
  const TODAY = "2026-12-19";

  it("groups the Friday Evening Run into one route across several months", () => {
    const activities = demoActivities(addDays(TODAY, -364), TODAY, TODAY);
    const signatures = activities
      .map((entry) => {
        const streams = demoActivityStreams(entry.id, TODAY);
        return extractRouteSignature(entry, streams);
      })
      .filter((signature): signature is RouteSignature => signature !== null);
    expect(signatures.length).toBeGreaterThan(20);

    const groups = groupRoutes(signatures);
    const loop = groups.find((group) => group.name === "Evening Run");
    expect(loop).toBeDefined();
    expect(loop!.effortIds.length).toBeGreaterThanOrEqual(8);
    expect(loop!.distanceMeters).toBe(5_000);

    const track = groups.find((group) => group.name === "Intervals");
    expect(track).toBeDefined();
    expect(track!.effortIds.length).toBeGreaterThanOrEqual(8);

    // Effort ids only include the matching activities.
    const ids = new Set(loop!.effortIds);
    expect(
      activities.filter((entry) => ids.has(entry.id)).every(
        (entry) => entry.name === "Evening Run",
      ),
    ).toBe(true);

    // Month-over-month pace shows progress.
    const efforts = buildRouteEfforts(activities, loop!.effortIds);
    const summary = summarizeRoute(efforts);
    expect(summary.months.length).toBeGreaterThanOrEqual(3);
    expect(summary.comparison).not.toBeNull();
    expect(summary.comparison!.paceDeltaSecondsPerKm).toBeLessThan(0);
  });
});

import { describe, expect, it } from "vitest";
import {
  buildTestSeries,
  detectSteadyEfforts,
  formatEfficiency,
  formatTestDuration,
  formatTestOutput,
  isFatigueTestCandidate,
  type SteadyEffort,
} from "@/lib/fatigue-tests";
import type { ActivityStreams, ActivitySummary } from "@/lib/intervals/types";

type Streams = Pick<
  ActivityStreams,
  "time" | "watts" | "speed" | "heartrate"
>;

function buildStreams(
  totalSeconds: number,
  stepSeconds: number,
  sample: (
    time: number,
  ) => {
    watts?: number | null;
    speed?: number | null;
    heartrate?: number | null;
  },
): Streams {
  const time: number[] = [];
  const watts: (number | null)[] = [];
  const speed: (number | null)[] = [];
  const heartrate: (number | null)[] = [];
  for (let t = 0; t <= totalSeconds; t += stepSeconds) {
    const values = sample(t);
    time.push(t);
    watts.push(values.watts ?? null);
    speed.push(values.speed ?? null);
    heartrate.push(values.heartrate ?? null);
  }
  return { time, watts, speed, heartrate };
}

function steadyRideStreams(): Streams {
  // 10 min warm-up, 20 min at 250 W, 10 min cool-down with a clear HR drop.
  return buildStreams(2_400, 5, (t) => {
    if (t < 600) {
      return {
        watts: 141 + 22 * Math.sin(t / 20),
        heartrate: 132 + (t / 600) * 8,
      };
    }
    if (t <= 1_800) {
      const fraction = (t - 600) / 1_200;
      const jitter = Math.sin(t) * 2;
      return {
        watts: 250 + jitter,
        heartrate: 150 + fraction * 12,
      };
    }
    const after = t - 1_800;
    if (after <= 60) return { watts: 110 + (after / 60) * 20, heartrate: 130 };
    if (after < 120) return { watts: 110, heartrate: 112 };
    return { watts: 115 + Math.sin(t / 15) * 10, heartrate: 110 };
  });
}

function rideActivity(overrides: Record<string, unknown> = {}) {
  return {
    id: "i1",
    name: "Tuesday tempo",
    type: "Ride",
    startDateLocal: "2026-12-01T07:00:00",
    startDate: "2026-12-01T07:00:00Z",
    rpe: 6,
    ...overrides,
  };
}

function makeEffort(overrides: Partial<SteadyEffort> = {}): SteadyEffort {
  const avgHeartRate = overrides.avgHeartRate ?? 150;
  const avgPowerWatts = overrides.avgPowerWatts ?? 250;
  return {
    activityId: "i1",
    activityName: "Tempo",
    date: "2026-12-01",
    startDateLocal: "2026-12-01T07:00:00",
    sport: "ride",
    metric: "power",
    durationMinutes: 20,
    durationSeconds: 1_200,
    avgPowerWatts,
    avgSpeedMps: null,
    paceSecondsPerKm: null,
    coefficientOfVariationPercent: 1.2,
    avgHeartRate,
    firstHalfHeartRate: avgHeartRate - 1,
    secondHalfHeartRate: avgHeartRate + 1,
    hrDriftPercent: 2,
    efficiency: avgPowerWatts / avgHeartRate,
    hrRecovery60: 30,
    hrRecovery120: 45,
    rpe: 5,
    ...overrides,
  };
}

describe("detectSteadyEfforts", () => {
  it("finds the steady 20 minute block in a ride and ignores warm-up and cool-down", () => {
    const efforts = detectSteadyEfforts(
      rideActivity(),
      steadyRideStreams(),
    );
    const twenty = efforts.find((effort) => effort.durationMinutes === 20);
    expect(twenty).toBeDefined();
    expect(twenty!.metric).toBe("power");
    expect(twenty!.avgPowerWatts).toBeGreaterThan(248);
    expect(twenty!.avgPowerWatts).toBeLessThan(252);
    expect(twenty!.coefficientOfVariationPercent).toBeLessThan(1.5);
    expect(twenty!.avgHeartRate).toBeGreaterThan(153);
    expect(twenty!.avgHeartRate).toBeLessThan(159);
    // Heart rate rises about 12 bpm across the block; first half is about
    // 153, second half about 159, so drift is roughly +4%.
    expect(twenty!.hrDriftPercent).toBeGreaterThan(2.5);
    expect(twenty!.hrDriftPercent).toBeLessThan(5.5);
    expect(twenty!.hrRecovery60).not.toBeNull();
    expect(twenty!.hrRecovery60!).toBeGreaterThan(25);
    expect(twenty!.hrRecovery60!).toBeLessThan(40);
    expect(twenty!.hrRecovery120).not.toBeNull();
    expect(twenty!.hrRecovery120!).toBeGreaterThan(twenty!.hrRecovery60!);
    expect(twenty!.rpe).toBe(6);
    expect(twenty!.date).toBe("2026-12-01");
    expect(twenty!.efficiency).toBeCloseTo(
      twenty!.avgPowerWatts! / twenty!.avgHeartRate,
      2,
    );
    expect(twenty!.paceSecondsPerKm).toBeNull();
  });

  it("returns no effort for alternating interval power", () => {
    const streams = buildStreams(2_400, 5, (t) => ({
      watts: Math.floor(t / 60) % 2 === 0 ? 320 : 120,
      heartrate: 150 + Math.sin(t / 30),
    }));
    const efforts = detectSteadyEfforts(rideActivity(), streams);
    expect(efforts).toEqual([]);
  });

  it("uses pace or speed for runs and reports pace in seconds per km", () => {
    const streams = buildStreams(2_100, 5, (t) => {
      if (t < 300) {
        return {
          speed: 2.7 + 0.15 * Math.sin(t / 10),
          heartrate: 140 + (t / 300) * 10,
        };
      }
      if (t <= 1_500) {
        return {
          speed: 3.33 + Math.sin(t) * 0.01,
          heartrate: 152 - ((t - 300) / 1_200) * 2,
        };
      }
      return {
        speed: 2.4 + 0.1 * Math.sin(t / 12),
        heartrate: 128,
      };
    });
    const efforts = detectSteadyEfforts(
      rideActivity({ type: "Run", name: "Steady run" }),
      streams,
    );
    const twenty = efforts.find((effort) => effort.durationMinutes === 20);
    expect(twenty).toBeDefined();
    expect(twenty!.metric).toBe("speed");
    expect(twenty!.avgPowerWatts).toBeNull();
    expect(twenty!.avgSpeedMps).toBeCloseTo(3.33, 1);
    expect(twenty!.paceSecondsPerKm).toBeCloseTo(300, 0);
    expect(twenty!.sport).toBe("run");
    expect(twenty!.hrDriftPercent).toBeLessThan(0);
  });

  it("leaves heart-rate recovery empty when the effort ends with the stream", () => {
    const streams = buildStreams(1_200, 5, () => ({
      watts: 250,
      heartrate: 155,
    }));
    const efforts = detectSteadyEfforts(rideActivity(), streams);
    const twenty = efforts.find((effort) => effort.durationMinutes === 20);
    expect(twenty).toBeDefined();
    expect(twenty!.hrRecovery60).toBeNull();
    expect(twenty!.hrRecovery120).toBeNull();
  });

  it("skips windows without enough heart-rate coverage", () => {
    const streams = buildStreams(1_200, 5, (t) => ({
      watts: 250,
      heartrate: Math.floor(t / 5) % 3 === 0 ? 150 : null,
    }));
    const efforts = detectSteadyEfforts(rideActivity(), streams);
    expect(efforts).toEqual([]);
  });

  it("handles missing streams and unsupported sports", () => {
    expect(detectSteadyEfforts(rideActivity(), null)).toEqual([]);
    expect(
      detectSteadyEfforts(
        rideActivity({ type: "Swim" }),
        steadyRideStreams(),
      ),
    ).toEqual([]);
  });
});

describe("buildTestSeries", () => {
  it("groups similar efforts into a series and flags fatigue at the latest test", () => {
    const efforts: SteadyEffort[] = [
      makeEffort({ activityId: "a1", date: "2026-11-03", avgHeartRate: 150 }),
      makeEffort({ activityId: "a2", date: "2026-11-10", avgHeartRate: 152 }),
      makeEffort({ activityId: "a3", date: "2026-11-17", avgHeartRate: 155, rpe: 6 }),
      makeEffort({
        activityId: "a4",
        date: "2026-11-24",
        avgHeartRate: 158,
        rpe: 7,
        hrDriftPercent: 3.5,
        hrRecovery60: 24,
      }),
      // An outlier at a much lower power starts its own cluster and is dropped.
      makeEffort({
        activityId: "a5",
        date: "2026-11-25",
        avgPowerWatts: 200,
        avgHeartRate: 140,
      }),
    ];
    const series = buildTestSeries(efforts);
    expect(series).toHaveLength(1);
    const ride = series[0]!;
    expect(ride.label).toBe("Ride · 20 min power");
    expect(ride.efforts.map((effort) => effort.activityId)).toEqual([
      "a1",
      "a2",
      "a3",
      "a4",
    ]);
    expect(ride.baseline.effortCount).toBe(2);
    expect(ride.baseline.avgHeartRate).toBe(151);
    expect(ride.efforts[0]!.signal).toBe("baseline");
    expect(ride.efforts[1]!.signal).toBe("baseline");
    expect(ride.efforts[2]!.signal).toBe("fatigue");
    const latest = ride.latest;
    expect(latest.activityId).toBe("a4");
    expect(latest.signal).toBe("fatigue");
    expect(latest.hrDelta).toBe(7);
    expect(latest.rpeDelta).toBe(2);
    expect(latest.recoveryDelta).toBe(-6);
    expect(latest.reasons.some((reason) => reason.includes("7 bpm"))).toBe(true);
    expect(latest.reasons.some((reason) => reason.includes("RPE"))).toBe(true);
    expect(latest.reasons.some((reason) => reason.includes("fewer beats"))).toBe(true);
    expect(ride.status).toBe("fatigue");
    expect(ride.statusLabel).toBe("Fatigue is showing");
    expect(ride.summary).toContain("7 bpm higher than baseline");
    expect(ride.summary).toContain("RPE is +2");
    expect(ride.recommendation).toContain("easy");
  });

  it("treats tests with lower heart rate and higher efficiency as improving fitness", () => {
    const efforts = [
      makeEffort({ activityId: "b1", date: "2026-10-01", avgHeartRate: 152, rpe: 6 }),
      makeEffort({ activityId: "b2", date: "2026-10-15", avgHeartRate: 148, rpe: 5 }),
      makeEffort({ activityId: "b3", date: "2026-11-01", avgHeartRate: 145, rpe: 5 }),
    ];
    const [ride] = buildTestSeries(efforts);
    expect(ride).toBeDefined();
    expect(ride!.baseline.effortCount).toBe(1);
    expect(ride!.latest.signal).toBe("fitness");
    expect(ride!.latest.hrDelta).toBe(-7);
    expect(ride!.latest.efficiencyDeltaPercent).toBeGreaterThan(3);
    expect(ride!.status).toBe("improving");
    expect(ride!.statusLabel).toBe("Fitness is improving");
    expect(ride!.summary).toContain("Efficiency");
    expect(ride!.recommendation).toContain("Repeat the test");
  });

  it("flags fatigue when RPE climbs even if heart rate holds steady", () => {
    const efforts = [
      makeEffort({ activityId: "c1", date: "2026-10-01", avgHeartRate: 150, rpe: 5, hrDriftPercent: 2 }),
      makeEffort({ activityId: "c2", date: "2026-10-10", avgHeartRate: 150, rpe: 5, hrDriftPercent: 2 }),
      makeEffort({ activityId: "c3", date: "2026-10-20", avgHeartRate: 150, rpe: 8, hrDriftPercent: 2 }),
    ];
    const [ride] = buildTestSeries(efforts);
    expect(ride!.latest.signal).toBe("fatigue");
    expect(ride!.latest.reasons.some((reason) => reason.includes("RPE"))).toBe(true);
    expect(ride!.status).toBe("fatigue");
  });

  it("flags fatigue when heart-rate drift grows and recovery slows", () => {
    const efforts = [
      makeEffort({ activityId: "d1", date: "2026-10-01", avgHeartRate: 150, hrDriftPercent: 2, hrRecovery60: 30 }),
      makeEffort({ activityId: "d2", date: "2026-10-10", avgHeartRate: 150, hrDriftPercent: 2, hrRecovery60: 30 }),
      makeEffort({ activityId: "d3", date: "2026-10-20", avgHeartRate: 150, hrDriftPercent: 5.5, hrRecovery60: 22 }),
    ];
    const [ride] = buildTestSeries(efforts);
    expect(ride!.latest.signal).toBe("fatigue");
    expect(ride!.latest.driftDelta).toBe(3.5);
    expect(ride!.latest.recoveryDelta).toBe(-8);
    expect(ride!.summary).toContain("drift");
  });

  it("reports a steady series when everything matches baseline", () => {
    const efforts = [
      makeEffort({ activityId: "e1", date: "2026-10-01" }),
      makeEffort({ activityId: "e2", date: "2026-10-10" }),
      makeEffort({ activityId: "e3", date: "2026-10-20" }),
    ];
    const [ride] = buildTestSeries(efforts);
    expect(ride!.latest.signal).toBe("steady");
    expect(ride!.status).toBe("steady");
    expect(ride!.statusLabel).toBe("Holding steady");
    expect(ride!.latest.reasons[0]).toContain("within normal range");
  });

  it("keeps sports, lengths, and metrics apart and needs two efforts per series", () => {
    const efforts = [
      makeEffort({ activityId: "f1", date: "2026-10-01" }),
      makeEffort({ activityId: "f2", date: "2026-10-05" }),
      makeEffort({ activityId: "f3", date: "2026-10-02", sport: "run", metric: "speed", avgPowerWatts: null, avgSpeedMps: 3.3, paceSecondsPerKm: 303, efficiency: 3.3 * 60 / 150 }),
      makeEffort({ activityId: "f4", date: "2026-10-06", sport: "run", metric: "speed", avgPowerWatts: null, avgSpeedMps: 3.32, paceSecondsPerKm: 301, efficiency: 3.32 * 60 / 150 }),
      makeEffort({ activityId: "f5", date: "2026-10-03", durationMinutes: 30, durationSeconds: 1_800 }),
      makeEffort({ activityId: "f6", date: "2026-10-07", avgPowerWatts: 220 }),
    ];
    const series = buildTestSeries(efforts);
    expect(series.map((item) => item.label).sort()).toEqual([
      "Ride · 20 min power",
      "Run · 20 min pace",
    ]);
    const ride = series.find((item) => item.sport === "ride")!;
    expect(ride.efforts.map((effort) => effort.activityId)).toEqual(["f1", "f2"]);
    const run = series.find((item) => item.sport === "run")!;
    expect(run.efforts.map((effort) => effort.activityId)).toEqual(["f3", "f4"]);
  });

  it("ignores efforts with missing heart rate or zero output", () => {
    expect(
      buildTestSeries([
        makeEffort({ activityId: "g1", avgHeartRate: 0, efficiency: 0 }),
        makeEffort({ activityId: "g2", avgHeartRate: 0, efficiency: 0 }),
      ]),
    ).toEqual([]);
  });
});

describe("isFatigueTestCandidate", () => {
  const base: ActivitySummary = {
    id: "i1",
    name: "Ride",
    startDateLocal: "2026-12-01T07:00:00",
    startDate: "2026-12-01T07:00:00Z",
    type: "Ride",
    distanceMeters: 30_000,
    movingTimeSeconds: 3_600,
    elevationGainMeters: 100,
    averageSpeedMps: 8.3,
    averageHeartRate: 140,
    averageWatts: 200,
    trainingLoad: 80,
    limited: false,
  };

  it("accepts runs and rides of at least ten minutes and rejects the rest", () => {
    expect(isFatigueTestCandidate(base)).toBe(true);
    expect(isFatigueTestCandidate({ ...base, type: "Run", movingTimeSeconds: 600 })).toBe(true);
    expect(isFatigueTestCandidate({ ...base, type: "Treadmill", movingTimeSeconds: 1_500 })).toBe(true);
    expect(isFatigueTestCandidate({ ...base, type: "Swim" })).toBe(false);
    expect(isFatigueTestCandidate({ ...base, movingTimeSeconds: 599 })).toBe(false);
    expect(isFatigueTestCandidate({ ...base, movingTimeSeconds: null })).toBe(false);
    expect(isFatigueTestCandidate({ ...base, limited: true })).toBe(false);
    expect(isFatigueTestCandidate({ ...base, startDateLocal: null, startDate: null })).toBe(false);
  });
});

describe("formatting helpers", () => {
  it("formats power, pace, speed, efficiency, and duration", () => {
    const power = makeEffort({ avgPowerWatts: 250, avgHeartRate: 150 });
    expect(formatTestOutput(power, "metric", "ride")).toBe("250 W");
    expect(formatEfficiency(power)).toBe("1.67 W/bpm");
    const runPace = makeEffort({
      metric: "speed",
      avgPowerWatts: null,
      avgSpeedMps: 3.333,
      paceSecondsPerKm: 300,
      avgHeartRate: 150,
      efficiency: (3.333 * 60) / 150,
    });
    expect(formatTestOutput(runPace, "metric", "run")).toBe("5:00 /km");
    expect(formatTestOutput(runPace, "imperial", "run")).toBe("8:03 /mi");
    expect(formatEfficiency(runPace)).toBe("1.33 m/beat");
    const rideSpeed = makeEffort({
      metric: "speed",
      avgPowerWatts: null,
      avgSpeedMps: 10,
      paceSecondsPerKm: 100,
      efficiency: 4,
    });
    expect(formatTestOutput(rideSpeed, "metric", "ride")).toBe("36.0 km/h");
    expect(formatTestDuration(20)).toBe("20 min");
  });
});

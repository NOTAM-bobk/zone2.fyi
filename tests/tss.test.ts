import { describe, expect, it, vi } from "vitest";
import {
  loadAthleteTssThresholds,
  thresholdsFromSportSettings,
} from "@/lib/activity-files/thresholds";
import type { SportZoneGroup } from "@/lib/intervals/types";
import {
  DEFAULT_RUN_THRESHOLD_PACE_MPS,
  DEFAULT_TSS_THRESHOLDS,
  estimateSessionTss,
  hrTss,
  normalizedPaceFromStreams,
  normalizedPowerFromStreams,
  paceRtss,
  powerTss,
  resolveTssThresholds,
  tssFromIntensity,
} from "@/lib/tss";

const connectionMocks = vi.hoisted(() => ({
  loadStoredConnectionKeys: vi.fn(),
  intervalsGet: vi.fn(),
}));

vi.mock("@/lib/account/connections", () => ({
  loadStoredConnectionKeys: connectionMocks.loadStoredConnectionKeys,
}));

vi.mock("@/lib/intervals/server", () => ({
  intervalsGet: connectionMocks.intervalsGet,
}));

function timesFor(seconds: number): number[] {
  return Array.from({ length: seconds + 1 }, (_, index) => index);
}

function sportGroup(overrides: Partial<SportZoneGroup>): SportZoneGroup {
  return {
    id: "group-1",
    label: "Run",
    types: ["Run"],
    other: false,
    ftpWatts: null,
    indoorFtpWatts: null,
    lthr: null,
    maxHeartRate: null,
    thresholdPaceMps: null,
    heartRateZones: [],
    powerZones: [],
    paceZones: [],
    ...overrides,
  };
}

describe("TSS formulas", () => {
  it("scores one hour at threshold as 100 and scales with intensity squared", () => {
    expect(tssFromIntensity(3_600, 1)).toBe(100);
    expect(tssFromIntensity(3_600, 0.8)).toBe(64);
    expect(tssFromIntensity(1_800, 1.2)).toBe(72);
    expect(tssFromIntensity(0, 1)).toBeNull();
    expect(tssFromIntensity(3_600, 0)).toBeNull();
    expect(tssFromIntensity(Number.NaN, 1)).toBeNull();
    // Scores that round to zero are treated as no measurable load.
    expect(tssFromIntensity(5, 0.01)).toBeNull();
  });

  it("calculates power TSS from normalized power and FTP", () => {
    expect(
      powerTss({
        durationSeconds: 3_600,
        normalizedPowerWatts: 250,
        ftpWatts: 250,
      }),
    ).toEqual({ tss: 100, intensityFactor: 1 });
    expect(
      powerTss({
        durationSeconds: 3_600,
        normalizedPowerWatts: 200,
        ftpWatts: 250,
      }),
    ).toEqual({ tss: 64, intensityFactor: 0.8 });
    expect(
      powerTss({
        durationSeconds: 1_800,
        normalizedPowerWatts: 300,
        ftpWatts: 250,
      }),
    ).toEqual({ tss: 72, intensityFactor: 1.2 });
    expect(
      powerTss({
        durationSeconds: 3_600,
        normalizedPowerWatts: null,
        ftpWatts: 250,
      }),
    ).toBeNull();
    expect(
      powerTss({
        durationSeconds: 3_600,
        normalizedPowerWatts: 250,
        ftpWatts: 0,
      }),
    ).toBeNull();
  });

  it("calculates rTSS from normalized pace and threshold pace", () => {
    expect(
      paceRtss({
        durationSeconds: 3_600,
        normalizedPaceMps: 4,
        thresholdPaceMps: 4,
      }),
    ).toEqual({ tss: 100, intensityFactor: 1 });
    expect(
      paceRtss({
        durationSeconds: 1_800,
        normalizedPaceMps: 3.2,
        thresholdPaceMps: 4,
      }),
    ).toEqual({ tss: 32, intensityFactor: 0.8 });
    expect(
      paceRtss({
        durationSeconds: 3_600,
        normalizedPaceMps: 4,
        thresholdPaceMps: null,
      }),
    ).toBeNull();
    expect(
      paceRtss({
        durationSeconds: 3_600,
        normalizedPaceMps: 0,
        thresholdPaceMps: 4,
      }),
    ).toBeNull();
  });

  it("calculates hrTSS from average heart rate and LTHR", () => {
    const result = hrTss({
      durationSeconds: 3_600,
      averageHeartRate: 150,
      lthr: 160,
    });
    expect(result?.tss).toBe(87.9);
    expect(result?.intensityFactor).toBeCloseTo(0.9375, 4);
    expect(
      hrTss({ durationSeconds: 3_600, averageHeartRate: 55, lthr: 160 }),
    ).toBeNull();
    expect(
      hrTss({ durationSeconds: 3_600, averageHeartRate: 150, lthr: null }),
    ).toBeNull();
  });
});

describe("TSS thresholds", () => {
  it("uses defaults per sport and applies overrides", () => {
    expect(resolveTssThresholds("Run")).toEqual(
      DEFAULT_TSS_THRESHOLDS.run,
    );
    expect(resolveTssThresholds("Ride").thresholdPaceMps).toBeNull();
    expect(
      resolveTssThresholds("Ride", {
        ride: { ftpWatts: 320, lthr: 170 },
      }),
    ).toEqual({ ftpWatts: 320, lthr: 170, thresholdPaceMps: null });
    expect(
      resolveTssThresholds("TrailRun", {
        run: { thresholdPaceMps: 3.5 },
      }).thresholdPaceMps,
    ).toBe(3.5);
  });

  it("keeps power thresholds with their sport and shares heart-rate thresholds", () => {
    const overrides = {
      run: { lthr: 172, thresholdPaceMps: 3.75 },
      ride: { ftpWatts: 310, lthr: 165 },
    };
    expect(resolveTssThresholds("Ride", overrides)).toEqual({
      ftpWatts: 310,
      lthr: 165,
      thresholdPaceMps: null,
    });
    expect(resolveTssThresholds("WeightTraining", overrides)).toEqual({
      ftpWatts: null,
      lthr: 172,
      thresholdPaceMps: null,
    });
    // A bike FTP must not set the power threshold for runs or swims.
    expect(resolveTssThresholds("Run", overrides).ftpWatts).toBe(
      DEFAULT_TSS_THRESHOLDS.run.ftpWatts,
    );
    expect(resolveTssThresholds("Swim", overrides)).toMatchObject({
      ftpWatts: DEFAULT_TSS_THRESHOLDS.swim.ftpWatts,
      thresholdPaceMps: DEFAULT_TSS_THRESHOLDS.swim.thresholdPaceMps,
    });
  });

  it("reads per-sport thresholds from intervals.icu sport settings", () => {
    const overrides = thresholdsFromSportSettings([
      sportGroup({
        types: ["Ride", "VirtualRide"],
        ftpWatts: 280,
        indoorFtpWatts: 275,
        lthr: 165,
      }),
      sportGroup({
        types: ["Run", "TrailRun"],
        ftpWatts: 300,
        lthr: 172,
        thresholdPaceMps: 3.75,
      }),
      sportGroup({ types: ["Swim"], lthr: 158, thresholdPaceMps: 1.1 }),
      sportGroup({ types: ["Other"], other: true, lthr: 160 }),
      sportGroup({ types: ["WeightTraining"] }),
    ]);
    expect(overrides).toEqual({
      ride: { ftpWatts: 280, lthr: 165 },
      run: { ftpWatts: 300, lthr: 172, thresholdPaceMps: 3.75 },
      swim: { lthr: 158, thresholdPaceMps: 1.1 },
      other: { lthr: 160 },
    });
    // Weight training uses the athlete's "Other" heart-rate threshold first.
    expect(resolveTssThresholds("WeightTraining", overrides)).toMatchObject({
      ftpWatts: null,
      lthr: 160,
    });
  });

  it("keeps unset sport settings unset and handles empty input", () => {
    expect(thresholdsFromSportSettings([])).toBeNull();
    expect(
      thresholdsFromSportSettings([sportGroup({ types: ["WeightTraining"] })]),
    ).toBeNull();
    expect(
      thresholdsFromSportSettings([
        sportGroup({
          types: ["Ride"],
          ftpWatts: null,
          indoorFtpWatts: 260,
        }),
      ]),
    ).toEqual({ ride: { ftpWatts: 260 } });
  });
});

describe("session TSS estimate", () => {
  it("prefers power over pace and heart rate", () => {
    expect(
      estimateSessionTss({
        sport: "Run",
        durationSeconds: 3_600,
        powerWatts: 300,
        paceMps: 4,
        averageHeartRate: 150,
        thresholds: { run: { ftpWatts: 250, thresholdPaceMps: 4, lthr: 150 } },
      }),
    ).toMatchObject({ load: 144, source: "power" });
  });

  it("uses rTSS for runs and swims without power", () => {
    expect(
      estimateSessionTss({
        sport: "Run",
        durationSeconds: 3_600,
        powerWatts: null,
        paceMps: 3.75,
        averageHeartRate: 150,
        thresholds: { run: { thresholdPaceMps: 3.75 } },
      }),
    ).toMatchObject({ load: 100, source: "pace" });
    expect(
      estimateSessionTss({
        sport: "Swim",
        durationSeconds: 1_800,
        powerWatts: null,
        paceMps: 1.1,
        averageHeartRate: 150,
        thresholds: { swim: { thresholdPaceMps: 1.1 } },
      }),
    ).toMatchObject({ load: 50, source: "pace" });
  });

  it("uses hrTSS when power and pace are not available", () => {
    expect(
      estimateSessionTss({
        sport: "Ride",
        durationSeconds: 3_600,
        powerWatts: null,
        paceMps: 10,
        averageHeartRate: 160,
      }),
    ).toMatchObject({ load: 100, source: "heart_rate" });
    expect(
      estimateSessionTss({
        sport: "Run",
        durationSeconds: 3_600,
        powerWatts: null,
        paceMps: null,
        averageHeartRate: 150,
        thresholds: { run: { lthr: 150 } },
      }),
    ).toMatchObject({ load: 100, source: "heart_rate" });
  });

  it("does not use speed-based rTSS for rides, walks, or strength work", () => {
    for (const sport of ["Ride", "Walk", "Hike", "WeightTraining", "Other"]) {
      expect(
        estimateSessionTss({
          sport,
          durationSeconds: 3_600,
          powerWatts: null,
          paceMps: 5,
          averageHeartRate: null,
        }),
      ).toBeNull();
    }
    expect(
      estimateSessionTss({
        sport: "Run",
        durationSeconds: 3_600,
        powerWatts: null,
        paceMps: 5,
        averageHeartRate: null,
      }),
    ).toMatchObject({ source: "pace" });
  });

  it("returns null when there is no usable signal or duration", () => {
    expect(
      estimateSessionTss({
        sport: "Run",
        durationSeconds: 0,
        powerWatts: 250,
        paceMps: 4,
        averageHeartRate: 150,
      }),
    ).toBeNull();
    expect(
      estimateSessionTss({
        sport: "Run",
        durationSeconds: 3_600,
        powerWatts: null,
        paceMps: null,
        averageHeartRate: null,
      }),
    ).toBeNull();
  });
});

describe("normalized power and pace from streams", () => {
  it("returns a constant power stream unchanged", () => {
    const watts = new Array<number>(61).fill(200);
    expect(normalizedPowerFromStreams(watts, timesFor(60))).toBe(200);
  });

  it("weights surges through the fourth power like normalized power", () => {
    const watts = Array.from({ length: 61 }, (_, index) =>
      index < 30 ? 100 : 300,
    );
    const expected =
      (Array.from({ length: 31 }, (_, k) => (100 + (200 * k) / 30) ** 4).reduce(
        (sum, value) => sum + value,
        0,
      ) /
        31) **
      0.25;
    const normalized = normalizedPowerFromStreams(watts, timesFor(60));
    expect(normalized).toBeCloseTo(Math.round(expected * 10) / 10, 1);
    expect(normalized).toBeGreaterThan(200);
    expect(normalized).toBeLessThan(300);
  });

  it("holds across missing readings and needs at least 30 seconds", () => {
    const watts: (number | null)[] = new Array(61).fill(200);
    watts[10] = null;
    watts[11] = null;
    expect(normalizedPowerFromStreams(watts, timesFor(60))).toBe(200);
    expect(
      normalizedPowerFromStreams(new Array(20).fill(250), timesFor(20)),
    ).toBeNull();
    expect(
      normalizedPowerFromStreams(new Array(61).fill(null), timesFor(60)),
    ).toBeNull();
  });

  it("keeps normalized pace moving and ignores stops", () => {
    const speed: number[] = [];
    const times: number[] = [];
    for (let second = 0; second <= 90; second += 1) {
      times.push(second);
      speed.push(second < 30 ? 0 : 4);
    }
    expect(normalizedPaceFromStreams(speed, times)).toBe(4);

    const shortMoving = new Array<number>(20).fill(4);
    expect(
      normalizedPaceFromStreams(shortMoving, timesFor(20)),
    ).toBeNull();
  });

  it("raises normalized pace above average pace on surge patterns", () => {
    const speed = Array.from({ length: 61 }, (_, index) =>
      index < 30 ? 3 : 5,
    );
    const normalized = normalizedPaceFromStreams(speed, timesFor(60));
    expect(normalized).toBeGreaterThan(4);
    expect(normalized).toBeLessThan(5);
  });

  it("falls back to the run threshold pace constant when none is set", () => {
    expect(
      estimateSessionTss({
        sport: "Run",
        durationSeconds: 3_600,
        powerWatts: null,
        paceMps: DEFAULT_RUN_THRESHOLD_PACE_MPS,
        averageHeartRate: null,
      }),
    ).toMatchObject({ load: 100, source: "pace" });
  });

  it("stops holding a reading after a long sensor gap", () => {
    const times = Array.from({ length: 142 }, (_, index) => index);
    const watts: (number | null)[] = times.map((second) => {
      if (second <= 60) return 100;
      if (second <= 80) return null;
      return 400;
    });
    // The 20-second gap contributes 10 held seconds at 100 W, then nothing
    // until the sensor returns at 400 W. A dead sensor cannot hold its last
    // value for the rest of the file. Compare with 71 seconds at 100 W and
    // 60 seconds at 400 W run through the same 30-second rolling fourth power.
    const series = [
      ...new Array<number>(71).fill(100),
      ...new Array<number>(60).fill(400),
    ];
    let fourthTotal = 0;
    let windows = 0;
    for (let start = 0; start + 30 <= series.length; start += 1) {
      const window = series.slice(start, start + 30);
      const average = window.reduce((sum, value) => sum + value, 0) / 30;
      fourthTotal += average ** 4;
      windows += 1;
    }
    const expected = (fourthTotal / windows) ** 0.25;
    expect(normalizedPowerFromStreams(watts, times)).toBeCloseTo(
      Math.round(expected * 10) / 10,
      1,
    );
  });
});

describe("athlete threshold lookup", () => {
  it("loads thresholds from intervals.icu sport settings", async () => {
    connectionMocks.loadStoredConnectionKeys.mockResolvedValueOnce({
      apiKey: "key-123",
      athleteId: "i42",
    });
    connectionMocks.intervalsGet.mockResolvedValueOnce([
      {
        id: "1",
        types: ["Ride", "VirtualRide"],
        ftp: 300,
        indoor_ftp: 290,
        lthr: 165,
        power_zones: [50, 75],
        power_zone_names: ["Z1", "Z2"],
      },
      {
        id: "2",
        types: ["Run"],
        lthr: 172,
        threshold_pace: 3.9,
        pace_zones: [80, 95],
        pace_zone_names: ["Z1", "Z2"],
      },
    ]);
    await expect(loadAthleteTssThresholds("acct-1")).resolves.toEqual({
      ride: { ftpWatts: 300, lthr: 165 },
      run: { lthr: 172, thresholdPaceMps: 3.9 },
    });
    expect(connectionMocks.intervalsGet).toHaveBeenCalledWith(
      "/athlete/i42/sport-settings",
      "key-123",
      { timeoutMs: 8_000 },
    );
  });

  it("returns null when keys are missing or the lookup fails", async () => {
    connectionMocks.loadStoredConnectionKeys.mockResolvedValueOnce(null);
    await expect(loadAthleteTssThresholds("acct-1")).resolves.toBeNull();
    connectionMocks.loadStoredConnectionKeys.mockResolvedValueOnce({
      apiKey: "key-123",
      athleteId: "i42",
    });
    connectionMocks.intervalsGet.mockRejectedValueOnce(new Error("timeout"));
    await expect(loadAthleteTssThresholds("acct-1")).resolves.toBeNull();
    connectionMocks.loadStoredConnectionKeys.mockRejectedValueOnce(
      new Error("store down"),
    );
    await expect(loadAthleteTssThresholds("acct-1")).resolves.toBeNull();
  });
});

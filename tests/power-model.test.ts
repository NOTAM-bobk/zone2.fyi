import { describe, expect, it } from "vitest";
import {
  buildModeledCurve,
  cleanPowerCurve,
  dfrcAtTime,
  estimateDfrc,
  fitPowerModel,
  formatTte,
  modeledPowerAt,
  powerAtDuration,
  singleWorkoutPowerCurve,
} from "@/lib/power-model";
import type { ActivityStreams, CurvePoint } from "@/lib/intervals/types";

function point(x: number, y: number): CurvePoint {
  return { x, y, activityId: null };
}

function streams(
  count: number,
  overrides: Partial<ActivityStreams> = {},
): ActivityStreams {
  const time = Array.from({ length: count }, (_, index) => index);
  const empty = (value: number | null) =>
    Array.from({ length: count }, () => value);
  return {
    originalLength: count,
    time,
    distance: empty(null),
    watts: empty(null),
    heartrate: empty(null),
    speed: empty(null),
    cadence: empty(null),
    altitude: empty(null),
    temp: empty(null),
    latitude: empty(null),
    longitude: empty(null),
    ...overrides,
  };
}

describe("power curve lookup", () => {
  it("cleans, sorts, and drops empty points", () => {
    const cleaned = cleanPowerCurve([
      point(300, 350),
      point(0, 900),
      point(60, Number.NaN),
      point(5, 800),
    ]);
    expect(cleaned.map((item) => item.x)).toEqual([5, 300]);
  });

  it("returns exact points and interpolates in log-duration", () => {
    const curve = [point(60, 400), point(600, 300)];
    expect(powerAtDuration(curve, 60)).toBe(400);
    expect(powerAtDuration(curve, 600)).toBe(300);
    const mid = powerAtDuration(curve, Math.sqrt(60 * 600));
    expect(mid).toBeCloseTo(350, 5);
    // Near the ends the nearest value is accepted; far outside is null.
    expect(powerAtDuration(curve, 70)).not.toBeNull();
    expect(powerAtDuration(curve, 10)).toBeNull();
    expect(powerAtDuration(curve, 5_000)).toBeNull();
    expect(powerAtDuration([], 60)).toBeNull();
    expect(powerAtDuration(curve, 0)).toBeNull();
  });
});

describe("fitPowerModel", () => {
  it("fits critical power and W' from the 5 and 20 minute points", () => {
    const model = fitPowerModel([
      point(5, 800),
      point(60, 550),
      point(300, 350),
      point(1_200, 320),
      point(3_600, 300),
    ]);
    expect(model).not.toBeNull();
    // CP = (320 × 1200 − 350 × 300) / 900 = 310 W; W' = (350 − 310) × 300 = 12 kJ.
    expect(model!.method).toBe("two-point");
    expect(model!.mFtpWatts).toBe(310);
    expect(model!.frcKj).toBe(12);
    expect(model!.pmaxWatts).toBe(800);
    expect(model!.tteSeconds).toBeGreaterThanOrEqual(1_200);
    expect(model!.tteSeconds).toBeLessThanOrEqual(7_200);
  });

  it("falls back to FTP when the curve cannot give two points", () => {
    const flat = fitPowerModel([point(300, 300), point(1_200, 300)], {
      ftpWatts: 280,
    });
    expect(flat?.method).toBe("ftp-fallback");
    expect(flat?.mFtpWatts).toBe(280);
    expect(flat?.frcKj).toBeGreaterThan(0);
    expect(flat?.pmaxWatts).toBeGreaterThan(280);

    const empty = fitPowerModel([], { ftpWatts: 250, ftpSource: "settings" });
    expect(empty).not.toBeNull();
    expect(empty?.mFtpWatts).toBe(250);
    expect(empty?.method).toBe("ftp-fallback");
  });

  it("returns null when there is no curve and no FTP", () => {
    expect(fitPowerModel([])).toBeNull();
    expect(fitPowerModel([point(300, 300)])).toBeNull();
    expect(fitPowerModel([point(300, 300)], { ftpWatts: 0 })).toBeNull();
  });

  it("models power at a duration and builds a curve", () => {
    const model = fitPowerModel([point(5, 800), point(300, 350), point(1_200, 320)])!;
    expect(modeledPowerAt(model, 10)).toBeCloseTo(310 + 12_000 / 10, 5);
    expect(modeledPowerAt(model, 0)).toBeNull();
    const curve = buildModeledCurve(model, 600);
    expect(curve.length).toBeGreaterThan(0);
    expect(curve.every((item) => item.x <= 600 && item.activityId === null)).toBe(
      true,
    );
    expect(buildModeledCurve(model, 0)).toEqual([]);
  });

  it("builds one workout curve from a constant power stream", () => {
    const data = streams(301, {
      watts: Array.from({ length: 301 }, () => 250),
    });
    const curve = singleWorkoutPowerCurve(data);
    const at60 = curve.find((item) => item.x === 60);
    const at300 = curve.find((item) => item.x === 300);
    expect(at60?.y).toBeCloseTo(250, 0);
    expect(at300?.y).toBeCloseTo(250, 0);
    expect(singleWorkoutPowerCurve(null)).toEqual([]);
  });

  it("formats TTE for short and long durations", () => {
    expect(formatTte(600)).toBe("10 min");
    expect(formatTte(3_360)).toBe("56 min");
    expect(formatTte(3_600)).toBe("1 h");
    expect(formatTte(5_400)).toBe("1 h 30 min");
  });
});

describe("anaerobic battery (dFRC)", () => {
  it("drains above CP and recharges below it", () => {
    // 0-40 s at 300 W (above CP 250), then 40-80 s at 200 W (below CP).
    const time = Array.from({ length: 9 }, (_, index) => index * 10);
    const watts = [300, 300, 300, 300, 300, 200, 200, 200, 200];
    const result = estimateDfrc(streams(9, { time, watts }), {
      cpWatts: 250,
      frcJoules: 10_000,
    });
    expect(result).not.toBeNull();
    // Drain: 50 J/s × 40 s = 2 kJ. Recharge: 50 J/s × 0.5 × 40 s = 1 kJ.
    expect(result!.expendedKj).toBe(2);
    expect(result!.minKj).toBe(8);
    expect(result!.minTimeSeconds).toBe(40);
    expect(result!.endKj).toBe(9);
    expect(result!.endPercent).toBe(90);
    expect(result!.frcKj).toBe(10);
    expect(result!.points[0]).toMatchObject({ timeSeconds: 0, dfrcKj: 10 });
  });

  it("never goes below zero or above the reserve", () => {
    const time = [0, 10, 20, 30, 40, 50];
    const watts = [900, 900, 900, 0, 0, 0];
    const drained = estimateDfrc(streams(6, { time, watts }), {
      cpWatts: 250,
      frcJoules: 5_000,
    })!;
    expect(drained.minKj).toBe(0);
    expect(drained.minPercent).toBe(0);
    expect(drained.endKj).toBeLessThanOrEqual(5);
    expect(drained.endKj).toBeGreaterThan(0);
  });

  it("holds the level across missing samples and skips bad time", () => {
    const time = [0, 10, 10, 5, 20];
    const watts = [300, null, 300, 300, 300];
    const result = estimateDfrc(streams(5, { time, watts }), {
      cpWatts: 250,
      frcJoules: 10_000,
    })!;
    expect(result.points.map((item) => item.timeSeconds)).toEqual([0, 10, 20]);
    // Two 10 s steps at 50 J over CP.
    expect(result.expendedKj).toBe(1);
    expect(result.endKj).toBe(9);
  });

  it("downsamples long workouts but keeps the low point", () => {
    const count = 2_000;
    const time = Array.from({ length: count }, (_, index) => index);
    const watts = Array.from({ length: count }, (_, index) =>
      index === 1_500 ? 700 : index > 1_490 && index < 1_510 ? 400 : 220,
    );
    const result = estimateDfrc(streams(count, { time, watts }), {
      cpWatts: 250,
      frcJoules: 20_000,
    })!;
    expect(result.points.length).toBeLessThanOrEqual(603);
    expect(result.points.some((item) => item.timeSeconds === result.minTimeSeconds)).toBe(
      true,
    );
    // Points stay sorted by time.
    for (let index = 1; index < result.points.length; index += 1) {
      expect(result.points[index]!.timeSeconds).toBeGreaterThan(
        result.points[index - 1]!.timeSeconds,
      );
    }
  });

  it("returns null without power data or valid reserve", () => {
    const data = streams(10, { watts: Array.from({ length: 10 }, () => 250) });
    expect(estimateDfrc(null, { cpWatts: 250, frcJoules: 10_000 })).toBeNull();
    expect(estimateDfrc(data, { cpWatts: 0, frcJoules: 10_000 })).toBeNull();
    expect(estimateDfrc(data, { cpWatts: 250, frcJoules: 0 })).toBeNull();
    expect(estimateDfrc(streams(1), { cpWatts: 250, frcJoules: 10_000 })).toBeNull();
    expect(estimateDfrc(streams(4), { cpWatts: 250, frcJoules: 10_000 })).toBeNull();
  });

  it("reads the battery level at a chosen time", () => {
    const time = [0, 10, 20, 30];
    const result = estimateDfrc(
      streams(4, { time, watts: [300, 300, 200, 200] }),
      { cpWatts: 250, frcJoules: 10_000 },
    );
    expect(dfrcAtTime(result, 15)?.timeSeconds).toBe(10);
    expect(dfrcAtTime(result, 0)?.timeSeconds).toBe(0);
    expect(dfrcAtTime(result, -1)).toBeNull();
    expect(dfrcAtTime(null, 10)).toBeNull();
  });
});

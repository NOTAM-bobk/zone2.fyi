import { describe, expect, it } from "vitest";
import {
  availableScatterPairs,
  buildChannelDistributions,
  buildPeakRows,
  buildRawGrid,
  buildScatterSeries,
  channelSeriesFor,
  findBestMeanWindow,
  formatChannelValue,
  missingCoreChannels,
  optionalChannelsFor,
  resolveTorqueSeries,
  SCATTER_PAIRS,
} from "@/lib/activity-channels";
import type { ActivityStreams } from "@/lib/intervals/types";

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

describe("optional channels", () => {
  it("estimates torque for rides from power and cadence", () => {
    const data = streams(6, {
      watts: [100, 100, 100, 100, 100, 100],
      cadence: [60, 60, 60, 0, 5, 90],
    });
    const torque = resolveTorqueSeries(data, "ride");
    expect(torque?.estimated).toBe(true);
    // 100 W at 60 rpm = 100 / (2π) ≈ 15.9 N·m.
    expect(torque?.values[0]).toBeCloseTo(15.9, 1);
    // Zero, low, and missing cadence give no torque.
    expect(torque?.values[3]).toBeNull();
    expect(torque?.values[4]).toBeNull();
    expect(resolveTorqueSeries(data, "run")).toBeNull();
  });

  it("prefers a recorded torque stream and does not mark it estimated", () => {
    const data = streams(3, {
      watts: [200, 200, 200],
      cadence: [80, 80, 80],
      torque: [24, 25, null],
    });
    const torque = resolveTorqueSeries(data, "ride");
    expect(torque).toEqual({ values: [24, 25, null], estimated: false });
  });

  it("lists optional channels that exist for the activity", () => {
    const ride = streams(4, {
      watts: [200, 200, 200, 200],
      cadence: [80, 80, 80, 80],
    });
    expect(optionalChannelsFor(ride, "ride")).toEqual([
      { id: "torque", estimated: true },
    ]);
    const run = streams(4, {
      speed: [3, 3, 3, 3],
      coreTemp: [37.2, 37.4, 37.6, 37.8],
    });
    expect(optionalChannelsFor(run, "run")).toEqual([
      { id: "coreTemp", estimated: false },
    ]);
    expect(optionalChannelsFor(null, "ride")).toEqual([]);
    expect(optionalChannelsFor(streams(1), "ride")).toEqual([]);
  });

  it("reports which CORE sensor channels are missing", () => {
    expect(missingCoreChannels(null)).toEqual([
      "Core temperature",
      "Skin temperature",
      "Heat strain index",
    ]);
    const partial = streams(2, { coreTemp: [37, 37.5], skinTemp: [null, null] });
    expect(missingCoreChannels(partial)).toEqual([
      "Skin temperature",
      "Heat strain index",
    ]);
    expect(missingCoreChannels(streams(2, { heatStrain: [1, 2] }))).toHaveLength(2);
  });

  it("returns null for channels with no recorded values", () => {
    expect(channelSeriesFor(streams(3), "power", "ride")).toBeNull();
    expect(channelSeriesFor(streams(3), "coreTemp", "run")).toBeNull();
    expect(
      channelSeriesFor(streams(3, { heatStrain: [1, null, 3] }), "heatStrain", "run")
        ?.values,
    ).toEqual([1, null, 3]);
  });

  it("formats channel values in the athlete's units", () => {
    expect(formatChannelValue("power", 201.6, "ride", "metric")).toBe("202 W");
    expect(formatChannelValue("heartrate", 141.4, "run", "metric")).toBe("141 bpm");
    expect(formatChannelValue("torque", 15.94, "ride", "metric")).toBe("15.9 N·m");
    expect(formatChannelValue("cadence", 90, "run", "metric")).toBe("180 spm");
    expect(formatChannelValue("cadence", 90, "ride", "metric")).toBe("90 rpm");
    expect(formatChannelValue("speed", 4, "run", "metric")).toContain("4:10");
    expect(formatChannelValue("speed", 10, "ride", "metric")).toContain("36.0");
    expect(formatChannelValue("coreTemp", 38.4, "run", "metric")).toContain("38");
    expect(formatChannelValue("heatStrain", 7.25, "run", "metric")).toBe("7.3");
    expect(formatChannelValue("power", null, "ride", "metric")).toBe("—");
  });
});

describe("channel distributions", () => {
  it("builds eight time-weighted bins that add up to the recorded time", () => {
    const count = 121;
    const data = streams(count, {
      watts: Array.from({ length: count }, (_, index) => 100 + (index % 6) * 50),
      heartrate: Array.from({ length: count }, (_, index) => 130 + (index % 10)),
      speed: Array.from({ length: count }, () => 4),
    });
    const result = buildChannelDistributions(data, "run", "metric");
    expect(result.map((item) => item.id)).toEqual(["power", "heartrate", "speed"]);
    const power = result[0]!;
    expect(power.unit).toBe("W");
    expect(power.bins).toHaveLength(8);
    expect(power.totalSeconds).toBe(120);
    const percentSum = power.bins.reduce((sum, bin) => sum + bin.percent, 0);
    expect(percentSum).toBeGreaterThan(99);
    expect(percentSum).toBeLessThan(101);
    expect(power.bins.some((bin) => bin.label.includes("–"))).toBe(true);
    const pace = result[2]!;
    expect(pace.label).toBe("Pace");
    expect(pace.unit).toContain("min/km");
    // Single-value channels still get a usable range.
    expect(pace.bins).toHaveLength(8);
  });

  it("skips channels with too few samples and long pauses", () => {
    const data = streams(1, { watts: [200] });
    expect(buildChannelDistributions(data, "ride", "metric")).toEqual([]);
    const gappy = streams(5, {
      time: [0, 1, 100, 101, 102],
      watts: [100, 100, 100, 100, 100],
    });
    const result = buildChannelDistributions(gappy, "ride", "metric");
    // Gaps over 30 s are capped, so the total stays realistic.
    expect(result[0]?.totalSeconds).toBe(33);
  });
});

describe("peak windows and rows", () => {
  it("finds the best mean over a window and rejects short streams", () => {
    const time = Array.from({ length: 61 }, (_, index) => index);
    const values = time.map(() => 200);
    expect(findBestMeanWindow(values, time, 60)).toBe(200);
    expect(findBestMeanWindow(values, time, 61)).toBeNull();
    expect(findBestMeanWindow(values, time, 0)).toBeNull();
    // Sample-and-hold: the last 10 s window holds the value at t = 50.
    const rising = time.map((second) => second * 10);
    expect(findBestMeanWindow(rising, time, 10)).toBe(545);
  });

  it("builds power, heart rate, and distance peak rows", () => {
    const count = 301;
    const data = streams(count, {
      distance: Array.from({ length: count }, (_, index) => index * 4),
      watts: Array.from({ length: count }, () => 200),
      heartrate: Array.from({ length: count }, () => 150),
      speed: Array.from({ length: count }, () => 4),
    });
    const rows = buildPeakRows(data, "run", "metric", 70);
    const power = rows.find((row) => row.id === "power-5");
    expect(power).toMatchObject({
      group: "Power",
      label: "5 sec",
      value: "200 W",
      detail: "2.9 W/kg",
    });
    expect(rows.find((row) => row.id === "hr-60")?.value).toBe("150 bpm");
    const oneK = rows.find((row) => row.id === "distance-1000");
    expect(oneK).toMatchObject({
      group: "Pace",
      label: "Fastest 1 km",
      value: "4:10",
    });
    expect(oneK?.detail).toContain("4:10");
    // A stream shorter than the 20-minute window leaves no 20-minute row.
    expect(rows.some((row) => row.id === "power-1200")).toBe(false);
    expect(buildPeakRows(null, "run", "metric")).toEqual([]);
  });

  it("returns no weight detail when weight is missing", () => {
    const data = streams(11, { watts: Array.from({ length: 11 }, () => 250) });
    const rows = buildPeakRows(data, "ride", "metric");
    expect(rows).toHaveLength(1);
    expect(rows[0]?.detail).toBeNull();
  });
});

describe("scatter graphs", () => {
  it("offers pairs only when both channels exist", () => {
    const data = streams(10, {
      watts: Array.from({ length: 10 }, (_, index) => 150 + index * 10),
      heartrate: Array.from({ length: 10 }, (_, index) => 120 + index),
      cadence: Array.from({ length: 10 }, (_, index) => 80 + index),
    });
    const ids = availableScatterPairs(data, "ride").map((pair) => pair.id);
    expect(ids).toContain("power-hr");
    expect(ids).toContain("power-cadence");
    expect(ids).not.toContain("core-hr");
    expect(ids).not.toContain("pace-hr");
    expect(SCATTER_PAIRS.length).toBeGreaterThanOrEqual(8);
    const withCore = streams(10, {
      heartrate: Array.from({ length: 10 }, () => 150),
      coreTemp: Array.from({ length: 10 }, (_, index) => 37 + index * 0.1),
    });
    expect(availableScatterPairs(withCore, "run").map((pair) => pair.id)).toContain(
      "core-hr",
    );
  });

  it("samples x/y points and limits density", () => {
    const count = 1200;
    const data = streams(count, {
      watts: Array.from({ length: count }, (_, index) => 100 + (index % 200)),
      heartrate: Array.from({ length: count }, (_, index) => 120 + (index % 40)),
    });
    const pair = SCATTER_PAIRS.find((item) => item.id === "power-hr")!;
    const scatter = buildScatterSeries(data, pair, "ride", "metric", 100);
    expect(scatter).not.toBeNull();
    expect(scatter!.xLabel).toBe("Power");
    expect(scatter!.yLabel).toBe("Heart rate");
    expect(scatter!.points.length).toBeGreaterThan(20);
    expect(scatter!.points.length).toBeLessThanOrEqual(100);
    const tiny = streams(4, {
      watts: [1, 2, 3, 4],
      heartrate: [100, 110, 120, 130],
    });
    expect(buildScatterSeries(tiny, pair, "ride", "metric")).toBeNull();
  });
});

describe("raw data grid", () => {
  it("pages rows with every recorded channel", () => {
    const count = 301;
    const data = streams(count, {
      distance: Array.from({ length: count }, (_, index) => index * 4),
      watts: Array.from({ length: count }, () => 200),
      heartrate: Array.from({ length: count }, () => 150),
      speed: Array.from({ length: count }, () => 4),
      cadence: Array.from({ length: count }, () => 85),
      coreTemp: Array.from({ length: count }, () => 38),
    });
    const first = buildRawGrid(data, "run", "metric", 0, 10);
    expect(first.total).toBe(301);
    expect(first.hasMore).toBe(true);
    expect(first.rows).toHaveLength(10);
    expect(first.columns.map((column) => column.label)).toEqual([
      "Time",
      "Power",
      "HR",
      "Pace",
      "Cadence",
      "Core",
    ]);
    expect(first.rows[0]).toEqual({
      index: 0,
      time: "0:00",
      cells: ["200 W", "150 bpm", "4:10 /km", "170 spm", expect.stringContaining("38")],
    });
    const last = buildRawGrid(data, "run", "metric", 295, 60);
    expect(last.rows).toHaveLength(6);
    expect(last.hasMore).toBe(false);
    expect(last.rows[0]?.index).toBe(295);
    expect(buildRawGrid(null, "run", "metric")).toEqual({
      columns: [],
      rows: [],
      total: 0,
      hasMore: false,
    });
  });
});

import { describe, expect, it } from "vitest";
import {
  buildColoredRoute,
  formatColoredRouteBucket,
  hasRouteColorData,
} from "@/lib/activity-route";
import type { ActivityStreams } from "@/lib/intervals/types";

function routeStreams(): ActivityStreams {
  const count = 21;
  const time: number[] = [];
  const distance: number[] = [];
  const speed: number[] = [];
  const heartrate: number[] = [];
  const altitude: number[] = [];
  const latitude: number[] = [];
  const longitude: number[] = [];
  for (let index = 0; index < count; index += 1) {
    time.push(index * 10);
    distance.push(index * 50);
    speed.push(2.5 + index * 0.05);
    heartrate.push(120 + index * 2);
    altitude.push(400 + index * 1.5);
    latitude.push(47.37 + index * 0.0002);
    longitude.push(8.54 + index * 0.0002);
  }
  return {
    originalLength: count,
    time,
    distance,
    watts: time.map((_, index) => 180 + index),
    heartrate,
    speed,
    cadence: time.map((_, index) => 160 + Math.floor(index / 2)),
    altitude,
    temp: time.map(() => 12),
    latitude,
    longitude,
  };
}

describe("colored route tracks", () => {
  it("returns null for the single-color mode and missing streams", () => {
    expect(buildColoredRoute(routeStreams(), "none", "metric")).toBeNull();
    expect(buildColoredRoute(null, "pace", "metric")).toBeNull();
  });

  it("splits the route into bucket runs for each metric", () => {
    const streams = routeStreams();
    const pace = buildColoredRoute(streams, "pace", "metric")!;
    expect(pace).not.toBeNull();
    expect(pace.runs.length).toBeGreaterThanOrEqual(1);
    expect(pace.buckets).toHaveLength(6);
    expect(pace.segmentCount).toBe(20);
    // Rebuild the route geometry: every segment endpoint must be present.
    const pointCount = pace.runs.reduce((sum, run) => sum + run.points.length - 1, 0);
    expect(pointCount).toBe(20);
    for (const run of pace.runs) {
      expect(run.bucket).toBeGreaterThanOrEqual(0);
      expect(run.bucket).toBeLessThan(6);
      expect(run.points.length).toBeGreaterThanOrEqual(2);
    }

    const gradient = buildColoredRoute(streams, "gradient", "metric")!;
    expect(gradient.segmentCount).toBe(20);
    expect(gradient.runs[0]!.points.length).toBeGreaterThan(2);

    const heartrate = buildColoredRoute(streams, "heartrate", "metric")!;
    expect(heartrate.min).toBeGreaterThanOrEqual(120);
    expect(heartrate.max).toBeLessThanOrEqual(170);

    expect(hasRouteColorData(streams, "cadence", "metric")).toBe(true);
    expect(hasRouteColorData(streams, "power", "metric")).toBe(true);
    expect(hasRouteColorData(streams, "elevation", "imperial")).toBe(true);
  });

  it("ignores missing data and stops", () => {
    const streams = routeStreams();
    const broken: ActivityStreams = {
      ...streams,
      heartrate: streams.heartrate.map(() => null),
      watts: streams.watts.map(() => null),
    };
    expect(buildColoredRoute(broken, "heartrate", "metric")).toBeNull();
    expect(buildColoredRoute(broken, "power", "metric")).toBeNull();
    expect(buildColoredRoute(broken, "pace", "metric")).not.toBeNull();
  });

  it("uses one bucket for a constant metric", () => {
    const streams = routeStreams();
    const steady: ActivityStreams = {
      ...streams,
      heartrate: streams.heartrate.map(() => 150),
    };
    const colored = buildColoredRoute(steady, "heartrate", "metric")!;
    expect(colored.buckets).toHaveLength(1);
    expect(colored.runs.every((run) => run.bucket === 0)).toBe(true);
    expect(
      formatColoredRouteBucket("heartrate", colored.buckets[0]!, "metric"),
    ).toBe("150 bpm");
  });

  it("formats bucket legend ranges with open end buckets", () => {
    expect(
      formatColoredRouteBucket(
        "pace",
        { bucket: 1, from: 300, to: 310 },
        "metric",
      ),
    ).toBe("5:00–5:10 /km");
    // Outliers are clamped into the first and last bucket.
    expect(
      formatColoredRouteBucket(
        "pace",
        { bucket: 0, from: 290, to: 300 },
        "metric",
      ),
    ).toBe("≤ 5:00 /km");
    expect(
      formatColoredRouteBucket(
        "pace",
        { bucket: 5, from: 340, to: 350 },
        "imperial",
      ),
    ).toBe("≥ 5:40 /mi");
    expect(
      formatColoredRouteBucket(
        "heartrate",
        { bucket: 1, from: 120, to: 130 },
        "metric",
      ),
    ).toBe("120–130 bpm");
    expect(
      formatColoredRouteBucket(
        "gradient",
        { bucket: 1, from: -1, to: 1 },
        "metric",
      ),
    ).toBe("-1.0%–1.0%");
    expect(
      formatColoredRouteBucket(
        "gradient",
        { bucket: 0, from: -3, to: -1 },
        "metric",
      ),
    ).toBe("≤ -1.0%");
  });
});

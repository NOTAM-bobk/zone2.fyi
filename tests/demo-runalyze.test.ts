import { describe, expect, it } from "vitest";
import { getRoutePoints } from "@/lib/activity-analysis";
import { getActivityDateKey } from "@/lib/calendar";
import { analyzeClimbs } from "@/lib/climb-score";
import { addDays } from "@/lib/date-keys";
import {
  demoActivities,
  demoActivityStreams,
} from "@/lib/demo/data";
import {
  buildExplorerStats,
  collectVisitedTiles,
} from "@/lib/explorer-tiles";
import {
  buildPrognosisTable,
  buildVo2maxEstimates,
  buildVo2maxShape,
  computeMarathonShape,
} from "@/lib/prognosis";

const TODAY = "2026-12-19";

describe("demo data feeds the new Runalyze features", () => {
  const activities = demoActivities(addDays(TODAY, -200), TODAY, TODAY);

  it("gives effective VO2max estimates, shape, marathon shape, and a prognosis", () => {
    const estimates = buildVo2maxEstimates(activities, { maxHeartRate: 185 });
    expect(estimates.length).toBeGreaterThan(10);

    const shape = buildVo2maxShape(activities, {
      maxHeartRate: 185,
      today: TODAY,
    });
    expect(shape.current).not.toBeNull();
    expect(shape.current!).toBeGreaterThan(30);
    expect(shape.current!).toBeLessThan(80);
    expect(shape.last30Count).toBeGreaterThanOrEqual(3);
    expect(shape.points.length).toBeGreaterThan(3);

    const marathon = computeMarathonShape(
      activities,
      Math.round(shape.current!),
      TODAY,
    );
    expect(marathon.percent).toBeGreaterThan(0);
    expect(marathon.weeklyAvgKm).toBeGreaterThan(5);

    const table = buildPrognosisTable(shape.current!, marathon.percent);
    expect(table).toHaveLength(7);
    for (let index = 1; index < table.length; index += 1) {
      expect(table[index]!.timeSeconds).toBeGreaterThan(
        table[index - 1]!.timeSeconds,
      );
    }
  });

  it("finds climbs with a climb score on demo runs", () => {
    const run = activities.find(
      (activity) =>
        activity.type === "Run" && (activity.distanceMeters ?? 0) >= 6_000,
    );
    expect(run).toBeDefined();
    const streams = demoActivityStreams(run!.id, TODAY);
    expect(streams).not.toBeNull();
    const analysis = analyzeClimbs(streams);
    expect(analysis).not.toBeNull();
    expect(analysis!.score).toBeGreaterThan(0.5);
    expect(analysis!.climbs.some((climb) => climb.countsForScore)).toBe(true);
  });

  it("spreads demo routes across more than one tile and month", () => {
    const routes = activities
      .map((activity) => {
        const streams = demoActivityStreams(activity.id, TODAY);
        return {
          date: getActivityDateKey(activity),
          points: getRoutePoints(streams),
        };
      })
      .filter((route) => route.points.length >= 2);
    expect(routes.length).toBeGreaterThan(10);
    const tiles = collectVisitedTiles(routes);
    expect(tiles.length).toBeGreaterThan(10);
    const stats = buildExplorerStats(tiles, TODAY);
    expect(stats.total).toBe(tiles.length);
    expect(stats.maxConnected).toBeGreaterThanOrEqual(1);
    expect(stats.maxSquare.size).toBeGreaterThanOrEqual(1);
    expect(stats.recentCount).toBeGreaterThan(0);
    expect(stats.overTime.length).toBeGreaterThanOrEqual(2);
  });
});

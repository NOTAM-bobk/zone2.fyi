import { describe, expect, it } from "vitest";
import {
  buildMonotonySummary,
  describeMonotony,
  monotonyStatus,
} from "@/lib/load-balance";
import type { ActivitySummary } from "@/lib/intervals/types";

function session(date: string, load: number | null, id = date): ActivitySummary {
  return {
    id,
    name: "Run",
    startDateLocal: `${date}T07:00:00`,
    startDate: `${date}T06:00:00Z`,
    type: "Run",
    distanceMeters: 10_000,
    movingTimeSeconds: 3_000,
    elevationGainMeters: 40,
    averageSpeedMps: 3.33,
    averageHeartRate: 150,
    averageWatts: null,
    trainingLoad: load,
    limited: false,
  };
}

describe("monotony and training strain", () => {
  const today = "2026-12-27";

  it("computes monotony and strain with rest days as zero", () => {
    // Last 7 days: Mon 100, Tue 0, Wed 50, Thu 0, Fri 100, Sat 0, Sun 0.
    const activities = [
      session("2026-12-21", 100),
      session("2026-12-23", 50),
      session("2026-12-25", 100),
    ];
    const summary = buildMonotonySummary(activities, today);
    expect(summary.days).toHaveLength(7);
    expect(summary.days[0]!.date).toBe("2026-12-21");
    expect(summary.days[6]!.date).toBe(today);
    expect(summary.weeklyLoad).toBe(250);
    const mean = 250 / 7;
    const variance =
      ((100 - mean) ** 2 * 2 + (50 - mean) ** 2 + (0 - mean) ** 2 * 4) / 7;
    expect(summary.monotony).toBeCloseTo(mean / Math.sqrt(variance), 6);
    expect(summary.strain).toBeCloseTo(250 * (mean / Math.sqrt(variance)), 5);
    expect(summary.status).toBe("varied");
    expect(summary.sessions).toBe(3);
  });

  it("flags very uniform weeks as high monotony", () => {
    const activities = Array.from({ length: 7 }, (_, index) =>
      session(`2026-12-${String(21 + index).padStart(2, "0")}`, 60),
    );
    const summary = buildMonotonySummary(activities, today);
    expect(summary.monotony).toBe(10);
    expect(summary.strain).toBe(4_200);
    expect(summary.status).toBe("high");
    expect(describeMonotony(summary)).toContain("same load");
  });

  it("handles empty weeks and status thresholds", () => {
    const empty = buildMonotonySummary([], today);
    expect(empty.monotony).toBeNull();
    expect(empty.strain).toBeNull();
    expect(empty.status).toBe("none");
    expect(monotonyStatus(1.49)).toBe("varied");
    expect(monotonyStatus(1.5)).toBe("watch");
    expect(monotonyStatus(2)).toBe("high");
  });

  it("compares the 7-day average with the 28-day average", () => {
    const activities = [
      session("2026-12-21", 100),
      session("2026-12-23", 50),
      session("2026-12-25", 100),
      session("2026-12-05", 200),
      session("2026-12-10", 200),
      session("2026-12-15", 200),
    ];
    const summary = buildMonotonySummary(activities, today);
    const chronic = 850 / 28;
    expect(summary.chronicDailyLoad).toBeCloseTo(chronic, 6);
    expect(summary.acuteChronicChangePercent).toBeCloseTo(
      ((250 / 7 - chronic) / chronic) * 100,
      5,
    );
  });
});

import { describe, expect, it } from "vitest";
import {
  addDashboardChart,
  createDefaultDashboardConfig,
  DASHBOARD_CHART_CATALOG,
  DASHBOARD_CHART_TYPES,
  DASHBOARD_MAX_CHARTS,
  DASHBOARD_STORAGE_KEY,
  dashboardCurveSpec,
  formatDashboardRangeLabel,
  moveDashboardChart,
  parseDashboardConfig,
  previousPeriodRange,
  removeDashboardChart,
  resolveDashboardRange,
  serializeDashboardConfig,
  setDashboardChartSize,
} from "@/lib/dashboard";
import { MIN_DATE_KEY } from "@/lib/date-keys";

const TODAY = "2026-12-28";

describe("dashboard chart catalogue", () => {
  it("has eleven unique chart types with short sentence-case titles", () => {
    expect(DASHBOARD_CHART_TYPES).toHaveLength(11);
    expect(DASHBOARD_CHART_CATALOG).toHaveLength(11);
    expect(new Set(DASHBOARD_CHART_TYPES).size).toBe(11);
    expect(DASHBOARD_CHART_CATALOG.map((item) => item.type)).toEqual([
      ...DASHBOARD_CHART_TYPES,
    ]);
    for (const item of DASHBOARD_CHART_CATALOG) {
      expect(item.title.length).toBeGreaterThan(3);
      expect(item.title).not.toBe(item.title.toUpperCase());
      expect(item.description.length).toBeGreaterThan(10);
      expect(["half", "full"]).toContain(item.defaultSize);
    }
  });

  it("defaults to a focused dashboard", () => {
    const config = createDefaultDashboardConfig();
    expect(config.charts.length).toBeGreaterThanOrEqual(4);
    expect(new Set(config.charts.map((chart) => chart.type)).size).toBe(
      config.charts.length,
    );
    expect(config.charts[0]?.type).toBe("fitness-form");
  });
});

describe("dashboard config storage", () => {
  it("parses saved configs, cleaning bad charts and duplicates", () => {
    const raw = JSON.stringify({
      charts: [
        { id: "a", type: "recovery", size: "half" },
        { id: "b", type: "recovery", size: "full" },
        { id: "a", type: "feel-load", size: "half" },
        { id: "c", type: "nope", size: "half" },
        { id: "bad id!", type: "race-reports", size: "half" },
        { id: "d", type: "race-reports", size: "giant" },
        { id: "e", type: "race-reports" },
      ],
    });
    expect(parseDashboardConfig(raw)).toEqual({
      charts: [
        { id: "a", type: "recovery", size: "half" },
        { id: "d", type: "race-reports", size: "half" },
      ],
    });
  });

  it("falls back to defaults for corrupt data but keeps an empty dashboard", () => {
    expect(parseDashboardConfig(null)).toEqual(createDefaultDashboardConfig());
    expect(parseDashboardConfig("{oops")).toEqual(createDefaultDashboardConfig());
    expect(parseDashboardConfig(JSON.stringify({ charts: "none" }))).toEqual(
      createDefaultDashboardConfig(),
    );
    expect(parseDashboardConfig(JSON.stringify({ charts: [] }))).toEqual({
      charts: [],
    });
  });

  it("adds each chart type once and stops at the limit", () => {
    let config = { charts: [] as ReturnType<typeof createDefaultDashboardConfig>["charts"] };
    for (const type of DASHBOARD_CHART_TYPES) {
      config = addDashboardChart(config, type);
    }
    expect(config.charts).toHaveLength(DASHBOARD_CHART_TYPES.length);
    expect(DASHBOARD_MAX_CHARTS).toBeGreaterThanOrEqual(DASHBOARD_CHART_TYPES.length);
    expect(addDashboardChart(config, "recovery")).toBe(config);
    const ids = config.charts.map((chart) => chart.id);
    expect(new Set(ids).size).toBe(ids.length);
    const serialized = serializeDashboardConfig(config);
    expect(parseDashboardConfig(serialized)).toEqual(config);
    expect(DASHBOARD_STORAGE_KEY).toBe("splitline:dashboard:v1");
  });

  it("uses the catalogue default size when adding a chart", () => {
    const config = addDashboardChart({ charts: [] }, "power-profile");
    expect(config.charts[0]?.size).toBe("full");
    const half = addDashboardChart({ charts: [] }, "recovery");
    expect(half.charts[0]?.size).toBe("half");
  });

  it("removes, moves, and resizes charts with safe edges", () => {
    const config = createDefaultDashboardConfig();
    const first = config.charts[0]!;
    const second = config.charts[1]!;
    expect(moveDashboardChart(config, first.id, -1)).toBe(config);
    const moved = moveDashboardChart(config, second.id, -1);
    expect(moved.charts[0]?.id).toBe(second.id);
    expect(moved.charts[1]?.id).toBe(first.id);
    expect(moveDashboardChart(config, "missing", 1)).toBe(config);
    const last = config.charts[config.charts.length - 1]!;
    expect(moveDashboardChart(config, last.id, 1)).toBe(config);

    const resized = setDashboardChartSize(config, first.id, "half");
    expect(resized.charts[0]?.size).toBe("half");
    expect(config.charts[0]?.size).toBe("full");

    const removed = removeDashboardChart(config, first.id);
    expect(removed.charts.some((chart) => chart.id === first.id)).toBe(false);
    expect(removeDashboardChart(config, "missing").charts).toHaveLength(
      config.charts.length,
    );
  });
});

describe("dashboard ranges", () => {
  it("resolves presets to inclusive ranges ending today", () => {
    expect(resolveDashboardRange({ preset: "30d" }, TODAY)).toEqual({
      from: "2026-11-29",
      to: TODAY,
    });
    expect(resolveDashboardRange({ preset: "90d" }, TODAY)).toEqual({
      from: "2026-09-30",
      to: TODAY,
    });
    expect(resolveDashboardRange({ preset: "6m" }, TODAY)).toEqual({
      from: "2026-06-28",
      to: TODAY,
    });
    expect(resolveDashboardRange({ preset: "1y" }, TODAY)).toEqual({
      from: "2025-12-28",
      to: TODAY,
    });
    expect(resolveDashboardRange({ preset: "all" }, TODAY)).toEqual({
      from: MIN_DATE_KEY,
      to: TODAY,
    });
  });

  it("clamps, swaps, and validates custom ranges", () => {
    expect(
      resolveDashboardRange(
        { preset: "custom", from: "2026-11-01", to: "2026-11-30" },
        TODAY,
      ),
    ).toEqual({ from: "2026-11-01", to: "2026-11-30" });
    // Future end dates clamp to today; reversed dates swap.
    expect(
      resolveDashboardRange(
        { preset: "custom", from: "2026-12-01", to: "2027-06-01" },
        TODAY,
      ),
    ).toEqual({ from: "2026-12-01", to: TODAY });
    expect(
      resolveDashboardRange(
        { preset: "custom", from: "2026-12-20", to: "2026-12-01" },
        TODAY,
      ),
    ).toEqual({ from: "2026-12-01", to: "2026-12-20" });
    // Missing or bad dates fall back to 90 days.
    const fallback = resolveDashboardRange({ preset: "custom" }, TODAY);
    expect(fallback).toEqual({ from: "2026-09-30", to: TODAY });
    expect(
      resolveDashboardRange(
        { preset: "custom", from: "2026-02-30", to: "2026-12-01" },
        TODAY,
      ),
    ).toEqual(fallback);
    // A range fully in the future clamps to today.
    expect(
      resolveDashboardRange(
        { preset: "custom", from: "2027-01-01", to: "2027-02-01" },
        TODAY,
      ),
    ).toEqual({ from: TODAY, to: TODAY });
  });

  it("builds the previous period of equal length", () => {
    expect(
      previousPeriodRange({ from: "2026-12-01", to: "2026-12-10" }),
    ).toEqual({ from: "2026-11-21", to: "2026-11-30" });
    expect(
      previousPeriodRange({ from: MIN_DATE_KEY, to: "2026-12-10" }),
    ).toBeNull();
    expect(
      previousPeriodRange({ from: "2000-01-01", to: "2000-01-10" }),
    ).toBeNull();
  });

  it("builds curve specs and range labels", () => {
    expect(dashboardCurveSpec({ from: "2026-10-01", to: "2026-12-28" })).toBe(
      "r.2026-10-01.2026-12-28",
    );
    expect(dashboardCurveSpec({ from: MIN_DATE_KEY, to: TODAY })).toBe("all");
    expect(
      formatDashboardRangeLabel({ from: MIN_DATE_KEY, to: TODAY }),
    ).toContain("All time");
    expect(
      formatDashboardRangeLabel({ from: "2026-12-01", to: "2026-12-28" }),
    ).toBe("Dec 1 – 28, 2026");
  });
});

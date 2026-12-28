import { describe, expect, it } from "vitest";
import {
  CHART_PANEL_IDS,
  DEFAULT_ACTIVITY_LAYOUT,
  MAX_CUSTOM_PANELS,
  applyChartLayout,
  applyStatLayout,
  chartPanelPixelHeight,
  chartSportForGroup,
  moveChartPanelInLayout,
  resetSportChartLayout,
  resolveSportChartLayout,
  setChartLayoutHeightInLayout,
  toggleChartPanelHiddenInLayout,
  buildSparklinePath,
  createCustomPanelId,
  downsampleSeries,
  moveStatInOrder,
  orderStatLabels,
  parseActivityLayout,
  removePanelFromLayout,
  summaryStatValueClass,
  summaryStatsClass,
  toggleStatHiddenInLayout,
  upsertPanelInLayout,
  type ActivityLayout,
  type CustomPanel,
} from "@/lib/activity-layout";

const stats = [
  { label: "Distance", value: "10.00 km" },
  { label: "Moving time", value: "50:00" },
  { label: "Avg HR", value: "140 bpm" },
];

function statsPanel(id: string, fields = ["distance"]): CustomPanel {
  return {
    id,
    title: `Panel ${id}`,
    tab: "analysis",
    kind: "stats",
    text: "",
    fields,
    stream: null,
  };
}

describe("parseActivityLayout", () => {
  it("returns defaults for empty, bad, or invalid data", () => {
    expect(parseActivityLayout(null)).toEqual(DEFAULT_ACTIVITY_LAYOUT);
    expect(parseActivityLayout("not json")).toEqual(DEFAULT_ACTIVITY_LAYOUT);
    expect(parseActivityLayout(JSON.stringify({ summaryStyle: "weird" }))).toEqual(
      DEFAULT_ACTIVITY_LAYOUT,
    );
    expect(parseActivityLayout(JSON.stringify({ extra: true }))).toEqual(
      DEFAULT_ACTIVITY_LAYOUT,
    );
  });

  it("fills missing fields with defaults and drops duplicate labels", () => {
    const parsed = parseActivityLayout(JSON.stringify({ summaryStyle: "grid" }));
    expect(parsed).toEqual({
      summaryStyle: "grid",
      hiddenStats: [],
      statOrder: [],
      panels: [],
      charts: {},
    });

    const deduped = parseActivityLayout(
      JSON.stringify({
        summaryStyle: "compact",
        hiddenStats: ["Avg HR", "Avg HR"],
        statOrder: ["Moving time", "Moving time"],
      }),
    );
    expect(deduped.hiddenStats).toEqual(["Avg HR"]);
    expect(deduped.statOrder).toEqual(["Moving time"]);
  });

  it("drops empty panels and keeps at most eight unique panels", () => {
    const panels = [
      statsPanel("empty", []),
      { ...statsPanel("stream"), kind: "stream", fields: [], stream: null },
      statsPanel("ok"),
      statsPanel("ok"),
      ...Array.from({ length: 10 }, (_, index) => statsPanel(`p${index}`)),
    ];
    const parsed = parseActivityLayout(JSON.stringify({ panels }));
    expect(parsed.panels.some((panel) => panel.id === "empty")).toBe(false);
    expect(parsed.panels.some((panel) => panel.id === "stream")).toBe(false);
    expect(parsed.panels.length).toBe(MAX_CUSTOM_PANELS);
    expect(new Set(parsed.panels.map((panel) => panel.id)).size).toBe(
      parsed.panels.length,
    );
  });

  it("keeps valid per-sport chart layouts and drops bad ones without losing the rest", () => {
    const parsed = parseActivityLayout(
      JSON.stringify({
        summaryStyle: "compact",
        charts: {
          ride: {
            order: ["torque", "power", "nope", "power"],
            hidden: ["temp", "bogus"],
            height: "tall",
          },
          run: { order: "bad" },
          bogus: { order: [] },
        },
      }),
    );
    expect(parsed.summaryStyle).toBe("compact");
    expect(parsed.charts.ride).toEqual({
      order: ["torque", "power"],
      hidden: ["temp"],
      height: "tall",
    });
    expect(parsed.charts.run).toBeUndefined();
    expect(Object.keys(parsed.charts)).toEqual(["ride"]);

    const badCharts = parseActivityLayout(
      JSON.stringify({ summaryStyle: "grid", charts: "nope" }),
    );
    expect(badCharts.summaryStyle).toBe("grid");
    expect(badCharts.charts).toEqual({});
  });

  it("filters unknown field ids and keeps known ones", () => {
    const parsed = parseActivityLayout(
      JSON.stringify({
        panels: [{ ...statsPanel("a"), fields: ["distance", "nope", "distance"] }],
      }),
    );
    expect(parsed.panels[0]?.fields).toEqual(["distance"]);
  });
});

describe("summary layout helpers", () => {
  it("orders labels by saved order and keeps unknown labels at the end", () => {
    expect(
      orderStatLabels(["Distance", "Moving time", "Avg HR"], ["Avg HR"]),
    ).toEqual(["Avg HR", "Distance", "Moving time"]);
    expect(
      orderStatLabels(["Distance", "Moving time", "Avg HR"], ["Gone", "Avg HR"]),
    ).toEqual(["Avg HR", "Distance", "Moving time"]);
    expect(orderStatLabels(["Distance"], [])).toEqual(["Distance"]);
  });

  it("applies order and hides saved labels", () => {
    const layout = {
      hiddenStats: ["Avg HR"],
      statOrder: ["Moving time", "Distance", "Avg HR"],
    };
    expect(applyStatLayout(stats, layout)).toEqual([
      { label: "Moving time", value: "50:00" },
      { label: "Distance", value: "10.00 km" },
    ]);
    expect(
      applyStatLayout(stats, { hiddenStats: ["Distance", "Moving time", "Avg HR"], statOrder: [] }),
    ).toEqual([]);
  });

  it("moves a stat up and down with safe edges", () => {
    expect(moveStatInOrder(["Distance", "Moving time"], [], "Moving time", -1)).toEqual([
      "Moving time",
      "Distance",
    ]);
    expect(moveStatInOrder(["Distance", "Moving time"], [], "Distance", -1)).toEqual([
      "Distance",
      "Moving time",
    ]);
    expect(moveStatInOrder(["Distance", "Moving time"], [], "Moving time", 1)).toEqual([
      "Distance",
      "Moving time",
    ]);
    expect(moveStatInOrder(["Distance", "Moving time"], [], "Missing", 1)).toEqual([
      "Distance",
      "Moving time",
    ]);
  });

  it("toggles hidden labels on and off", () => {
    const base: ActivityLayout = { ...DEFAULT_ACTIVITY_LAYOUT };
    const hidden = toggleStatHiddenInLayout(base, "Avg HR");
    expect(hidden.hiddenStats).toEqual(["Avg HR"]);
    expect(toggleStatHiddenInLayout(hidden, "Avg HR").hiddenStats).toEqual([]);
    expect(base.hiddenStats).toEqual([]);
  });

  it("returns style classes for each layout", () => {
    for (const style of ["row", "grid", "compact"] as const) {
      expect(summaryStatsClass(style)).toMatch(/flex|grid/);
      expect(summaryStatValueClass(style)).toMatch(/text-/);
    }
    expect(summaryStatsClass("grid")).toContain("grid-cols-2");
    expect(summaryStatsClass("row")).toContain("sm:gap-x-10");
    expect(summaryStatValueClass("compact")).not.toEqual(
      summaryStatValueClass("row"),
    );
  });
});

describe("custom panel changes", () => {
  it("adds, edits, and removes panels", () => {
    const start: ActivityLayout = { ...DEFAULT_ACTIVITY_LAYOUT, panels: [] };
    const added = upsertPanelInLayout(start, statsPanel("a"));
    expect(added.panels.map((panel) => panel.id)).toEqual(["a"]);

    const edited = upsertPanelInLayout(
      added,
      { ...statsPanel("a"), title: "Renamed", fields: ["distance", "rpe"] },
      "a",
    );
    expect(edited.panels).toHaveLength(1);
    expect(edited.panels[0]?.title).toBe("Renamed");

    const replaced = upsertPanelInLayout(
      edited,
      { ...statsPanel("b"), title: "Other" },
      "a",
    );
    expect(replaced.panels).toHaveLength(1);
    expect(replaced.panels[0]?.id).toBe("b");

    expect(removePanelFromLayout(replaced, "b").panels).toEqual([]);
    expect(removePanelFromLayout(replaced, "missing").panels).toHaveLength(1);
  });

  it("rejects invalid panels and stops at the panel limit", () => {
    const start: ActivityLayout = { ...DEFAULT_ACTIVITY_LAYOUT };
    // A blank title fails the schema, so the layout is returned untouched.
    const invalid = upsertPanelInLayout(start, {
      ...statsPanel("bad"),
      title: "   ",
    });
    expect(invalid).toBe(start);
    // A stat panel with no fields is dropped after saving.
    expect(
      upsertPanelInLayout(start, statsPanel("empty", [])).panels,
    ).toEqual([]);

    let layout = start;
    for (let index = 0; index < MAX_CUSTOM_PANELS; index += 1) {
      layout = upsertPanelInLayout(layout, statsPanel(`p${index}`));
    }
    expect(layout.panels).toHaveLength(MAX_CUSTOM_PANELS);
    const extra = upsertPanelInLayout(layout, statsPanel("overflow"));
    expect(extra).toBe(layout);

    // Editing an existing panel still works when the list is full.
    const updated = upsertPanelInLayout(
      layout,
      { ...statsPanel("p0"), title: "Edited" },
      "p0",
    );
    expect(updated.panels).toHaveLength(MAX_CUSTOM_PANELS);
    expect(updated.panels.find((panel) => panel.id === "p0")?.title).toBe(
      "Edited",
    );
  });

  it("creates unique panel ids", () => {
    const existing = ["id1", "id2"];
    const id = createCustomPanelId(existing);
    expect(id).toMatch(/^panel-[a-z0-9-]+$/);
    expect(existing).not.toContain(id);
  });
});

describe("sparkline helpers", () => {
  it("downsamples series and keeps the first and last samples", () => {
    const series = Array.from({ length: 100 }, (_, index) => index);
    const thinned = downsampleSeries(series, 10);
    expect(thinned).toHaveLength(10);
    expect(thinned[0]).toBe(0);
    expect(thinned[9]).toBe(99);
    expect(downsampleSeries([1, null, 3], 10)).toEqual([1, null, 3]);
  });

  it("builds a path with breaks for null samples", () => {
    expect(buildSparklinePath([1], 100, 50)).toBeNull();
    expect(buildSparklinePath([null, null], 100, 50)).toBeNull();
    expect(buildSparklinePath([1, 2, 3], 0, 50)).toBeNull();

    const flat = buildSparklinePath([5, 5, 5], 100, 50);
    expect(flat).not.toBeNull();
    expect(flat?.startsWith("M0 ")).toBe(true);
    expect(flat?.match(/\bL/g)).toHaveLength(2);

    const broken = buildSparklinePath([1, 2, null, 4, 5], 100, 50);
    expect(broken?.match(/\bM/g)).toHaveLength(2);
    expect(broken?.match(/\bL/g)).toHaveLength(2);
  });
});

describe("per-sport chart layouts", () => {
  const panels = CHART_PANEL_IDS.map((id) => ({ id }));

  it("maps sport groups onto run, ride, swim, and other", () => {
    expect(chartSportForGroup("run")).toBe("run");
    expect(chartSportForGroup("ride")).toBe("ride");
    expect(chartSportForGroup("swim")).toBe("swim");
    expect(chartSportForGroup("walk")).toBe("other");
    expect(chartSportForGroup("strength")).toBe("other");
    expect(chartSportForGroup("other")).toBe("other");
  });

  it("resolves defaults with every channel in order", () => {
    const layout = resolveSportChartLayout(DEFAULT_ACTIVITY_LAYOUT, "ride");
    expect(layout).toEqual({
      order: [...CHART_PANEL_IDS],
      hidden: [],
      height: "regular",
    });
    const partial = resolveSportChartLayout(
      {
        charts: {
          ride: { order: ["power"], hidden: [], height: "compact" },
        },
      },
      "ride",
    );
    expect(partial.order[0]).toBe("power");
    expect(partial.order).toHaveLength(CHART_PANEL_IDS.length);
    expect(new Set(partial.order).size).toBe(CHART_PANEL_IDS.length);
    expect(partial.height).toBe("compact");
  });

  it("applies order and hidden channels and keeps unknown panels last", () => {
    const reordered = applyChartLayout(panels, {
      order: ["heartrate", "power"],
      hidden: ["temp"],
    });
    expect(reordered[0]?.id).toBe("heartrate");
    expect(reordered[1]?.id).toBe("power");
    expect(reordered.some((panel) => panel.id === "temp")).toBe(false);
    expect(reordered).toHaveLength(CHART_PANEL_IDS.length - 1);
  });

  it("moves, hides, resizes, and resets one sport without touching another", () => {
    const base: ActivityLayout = { ...DEFAULT_ACTIVITY_LAYOUT };
    const moved = moveChartPanelInLayout(base, "ride", "heartrate", -1);
    const ride = resolveSportChartLayout(moved, "ride");
    expect(ride.order.indexOf("heartrate")).toBe(
      ride.order.indexOf("power") - 1,
    );
    // Edges and unknown panels do nothing.
    expect(moveChartPanelInLayout(moved, "ride", "heartrate", -1)).toBe(moved);
    const top = moveChartPanelInLayout(moved, "ride", "power", -1);
    expect(resolveSportChartLayout(top, "ride").order[0]).toBe("power");
    expect(moveChartPanelInLayout(top, "ride", "power", -1)).toBe(top);
    expect(moveChartPanelInLayout(moved, "ride", "heatStrain", 1)).toBe(moved);
    // Running keeps its own order.
    expect(resolveSportChartLayout(moved, "run").order).toEqual([
      ...CHART_PANEL_IDS,
    ]);

    const hidden = toggleChartPanelHiddenInLayout(moved, "ride", "power");
    expect(resolveSportChartLayout(hidden, "ride").hidden).toEqual(["power"]);
    expect(
      toggleChartPanelHiddenInLayout(hidden, "ride", "power").charts.ride?.hidden,
    ).toEqual([]);

    const tall = setChartLayoutHeightInLayout(moved, "run", "tall");
    expect(resolveSportChartLayout(tall, "run").height).toBe("tall");
    expect(resolveSportChartLayout(tall, "ride").height).toBe("regular");

    const reset = resetSportChartLayout(tall, "ride");
    expect(reset.charts.ride).toBeUndefined();
    expect(resolveSportChartLayout(reset, "ride").height).toBe("regular");
    expect(resetSportChartLayout(base, "swim")).toBe(base);
  });

  it("returns pixel heights for each size preset", () => {
    expect(chartPanelPixelHeight("compact", true)).toBeLessThan(
      chartPanelPixelHeight("regular", true),
    );
    expect(chartPanelPixelHeight("regular", false)).toBeLessThan(
      chartPanelPixelHeight("tall", false),
    );
    expect(chartPanelPixelHeight("regular", true)).toBe(112);
    expect(chartPanelPixelHeight("regular", false)).toBe(132);
  });

  it("round-trips saved chart layouts through storage", () => {
    const layout = setChartLayoutHeightInLayout(
      toggleChartPanelHiddenInLayout(
        moveChartPanelInLayout(DEFAULT_ACTIVITY_LAYOUT, "swim", "speed", -1),
        "swim",
        "torque",
      ),
      "swim",
      "compact",
    );
    const parsed = parseActivityLayout(JSON.stringify(layout));
    expect(parsed.charts.swim).toEqual(layout.charts.swim);
    expect(resolveSportChartLayout(parsed, "swim")).toMatchObject({
      height: "compact",
      hidden: ["torque"],
    });
    expect(resolveSportChartLayout(parsed, "swim").order.slice(0, 2)).toEqual([
      "power",
      "speed",
    ]);
  });
});

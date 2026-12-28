import { describe, expect, it } from "vitest";
import {
  DEFAULT_ACTIVITY_LAYOUT,
  MAX_CUSTOM_PANELS,
  applyStatLayout,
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

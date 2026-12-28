import { describe, expect, it } from "vitest";
import {
  buildRouteEfforts,
  isCommuteLikeEffort,
  looksLikeCommuteRoute,
  type RouteEffort,
} from "@/lib/route-compare";
import {
  DEFAULT_ROUTE_OVERRIDES,
  displayActivityName,
  parseRouteOverrides,
  renameActivitiesInOverrides,
  setRouteCommuteInOverrides,
} from "@/lib/route-overrides";
import {
  ROUTE_RULES_MAX_ACTIVITIES,
  buildRouteRulePatch,
  hasRouteRuleChange,
  routeRulesApplySchema,
} from "@/lib/route-rules";

function effort(overrides: Partial<RouteEffort> = {}): RouteEffort {
  return {
    activityId: "i1",
    name: "Morning ride",
    date: "2026-01-05",
    startDateLocal: "2026-01-05T07:30:00",
    distanceMeters: 9_000,
    movingTimeSeconds: 1_500,
    paceSecondsPerKm: 167,
    averageHeartRate: 135,
    type: "Ride",
    ...overrides,
  };
}

describe("commute suggestion", () => {
  it("accepts weekday morning and evening efforts in the short trip range", () => {
    expect(isCommuteLikeEffort(effort())).toBe(true);
    expect(
      isCommuteLikeEffort(
        effort({ startDateLocal: "2026-01-06T17:45:00", distanceMeters: 12_000 }),
      ),
    ).toBe(true);
    expect(
      isCommuteLikeEffort(
        effort({ startDateLocal: "2026-01-07T09:30:00", type: "Run", distanceMeters: 8_000 }),
      ),
    ).toBe(true);
  });

  it("rejects weekends, odd hours, long efforts, and bad input", () => {
    // 2026-01-03 is a Saturday, 2026-01-04 a Sunday.
    expect(isCommuteLikeEffort(effort({ startDateLocal: "2026-01-03T07:30:00" }))).toBe(false);
    expect(isCommuteLikeEffort(effort({ startDateLocal: "2026-01-04T17:30:00" }))).toBe(false);
    expect(isCommuteLikeEffort(effort({ startDateLocal: "2026-01-05T12:00:00" }))).toBe(false);
    expect(isCommuteLikeEffort(effort({ startDateLocal: "2026-01-05T20:00:00" }))).toBe(false);
    expect(isCommuteLikeEffort(effort({ distanceMeters: 60_000 }))).toBe(false);
    expect(
      isCommuteLikeEffort(
        effort({ type: "Run", distanceMeters: 25_000 }),
      ),
    ).toBe(false);
    expect(isCommuteLikeEffort(effort({ startDateLocal: null }))).toBe(false);
    expect(isCommuteLikeEffort(effort({ startDateLocal: "bad" }))).toBe(false);
    expect(isCommuteLikeEffort(effort({ distanceMeters: 0 }))).toBe(false);
  });

  it("suggests a commute route only when most efforts look like commutes", () => {
    expect(looksLikeCommuteRoute([])).toBe(false);
    expect(looksLikeCommuteRoute([effort()])).toBe(false);
    expect(looksLikeCommuteRoute([effort(), effort({ activityId: "i2" })])).toBe(true);
    expect(
      looksLikeCommuteRoute([
        effort(),
        effort({ activityId: "i2", startDateLocal: "2026-01-10T10:00:00" }),
        effort({ activityId: "i3", startDateLocal: "2026-01-11T10:00:00" }),
      ]),
    ).toBe(false);
  });
});

describe("route overrides for rules", () => {
  it("adds defaults when old saved data has no rule fields", () => {
    const parsed = parseRouteOverrides(
      JSON.stringify({ renames: { r1: "Loop" }, merges: {}, removed: [] }),
    );
    expect(parsed.renames).toEqual({ r1: "Loop" });
    expect(parsed.commuteRoutes).toEqual([]);
    expect(parsed.activityNames).toEqual({});
  });

  it("parses saved commute routes and activity names", () => {
    const parsed = parseRouteOverrides(
      JSON.stringify({
        renames: {},
        merges: {},
        removed: [],
        commuteRoutes: ["r1", "r1", "r2"],
        activityNames: { i1: "  Morning commute  " },
      }),
    );
    expect(parsed.commuteRoutes).toEqual(["r1", "r2"]);
    expect(parsed.activityNames).toEqual({ i1: "Morning commute" });
  });

  it("falls back to defaults for invalid data", () => {
    const parsed = parseRouteOverrides(
      JSON.stringify({ renames: {}, merges: {}, removed: [], commuteRoutes: "r1" }),
    );
    expect(parsed).toEqual(DEFAULT_ROUTE_OVERRIDES);
    expect(parseRouteOverrides(null)).toEqual(DEFAULT_ROUTE_OVERRIDES);
  });

  it("marks and unmarks commute routes without duplicates", () => {
    const on = setRouteCommuteInOverrides(DEFAULT_ROUTE_OVERRIDES, "r1", true);
    expect(on.commuteRoutes).toEqual(["r1"]);
    expect(setRouteCommuteInOverrides(on, "r1", true)).toBe(on);
    const again = setRouteCommuteInOverrides(on, "r2", true);
    expect(again.commuteRoutes).toEqual(["r1", "r2"]);
    expect(setRouteCommuteInOverrides(again, "r1", false).commuteRoutes).toEqual([
      "r2",
    ]);
    expect(setRouteCommuteInOverrides(again, "missing", false)).toBe(again);
  });

  it("stores renamed activity names and falls back to the provider name", () => {
    const renamed = renameActivitiesInOverrides(
      DEFAULT_ROUTE_OVERRIDES,
      ["i1", "i2"],
      "  Morning commute  ",
    );
    expect(displayActivityName(renamed, "i1", "Old")).toBe("Morning commute");
    expect(displayActivityName(renamed, "i3", "Old")).toBe("Old");
    expect(
      renameActivitiesInOverrides(renamed, ["i1"], "   ").activityNames,
    ).toEqual(renamed.activityNames);
    expect(
      renameActivitiesInOverrides(renamed, [], "New name"),
    ).toBe(renamed);
  });
});

describe("route rules request", () => {
  const ids = ["i1", "i2"];

  it("accepts a rename, a commute flag, or both", () => {
    expect(routeRulesApplySchema.safeParse({ activityIds: ids, name: "Commute" }).success).toBe(true);
    expect(routeRulesApplySchema.safeParse({ activityIds: ids, commute: true }).success).toBe(true);
    expect(
      routeRulesApplySchema.safeParse({ activityIds: ids, name: "Commute", commute: true }).success,
    ).toBe(true);
  });

  it("rejects empty requests, blank names, extra keys, and too many ids", () => {
    expect(routeRulesApplySchema.safeParse({ activityIds: ids }).success).toBe(false);
    expect(routeRulesApplySchema.safeParse({ activityIds: ids, commute: false }).success).toBe(false);
    expect(routeRulesApplySchema.safeParse({ activityIds: ids, name: "   " }).success).toBe(false);
    expect(routeRulesApplySchema.safeParse({ activityIds: ids, name: "x", extra: 1 }).success).toBe(false);
    expect(routeRulesApplySchema.safeParse({ activityIds: [], name: "x" }).success).toBe(false);
    const tooMany = Array.from({ length: ROUTE_RULES_MAX_ACTIVITIES + 1 }, (_, index) => `i${index}`);
    expect(routeRulesApplySchema.safeParse({ activityIds: tooMany, name: "x" }).success).toBe(false);
    expect(
      routeRulesApplySchema.safeParse({
        activityIds: tooMany.slice(0, ROUTE_RULES_MAX_ACTIVITIES),
        name: "x",
      }).success,
    ).toBe(true);
  });

  it("builds a partial patch with only the requested changes", () => {
    expect(buildRouteRulePatch({ name: "  Tempo  " })).toEqual({ name: "Tempo" });
    expect(buildRouteRulePatch({ commute: true })).toEqual({ commute: true });
    expect(buildRouteRulePatch({ name: "Both", commute: true })).toEqual({
      name: "Both",
      commute: true,
    });
    expect(buildRouteRulePatch({ commute: false })).toEqual({});
    expect(hasRouteRuleChange({})).toBe(false);
    expect(hasRouteRuleChange({ commute: true })).toBe(true);
    expect(hasRouteRuleChange({ name: "Tempo" })).toBe(true);
  });
});

describe("route effort names", () => {
  it("builds efforts used by route rules from activity rows", () => {
    const efforts = buildRouteEfforts(
      [
        {
          id: "a1",
          name: "Ride",
          startDateLocal: "2026-01-05T07:30:00",
          startDate: "2026-01-05T06:30:00Z",
          distanceMeters: 10_000,
          movingTimeSeconds: 1_800,
          averageHeartRate: 140,
          type: "Ride",
        },
      ],
      ["a1"],
    );
    expect(efforts).toHaveLength(1);
    expect(isCommuteLikeEffort(efforts[0]!)).toBe(true);
  });
});

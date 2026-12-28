import { z } from "zod";
import type { RawRouteGroup, RouteGroup } from "@/lib/route-compare";

/**
 * Athlete changes to suggested routes: renamed routes, merged routes, and
 * activities removed from matching. Saved in this browser.
 */
export const ROUTE_OVERRIDES_STORAGE_KEY = "mytempo:route-overrides:v1";
export const ROUTE_OVERRIDES_CHANGE_EVENT = "mytempo:route-overrides-changed";

export type RouteOverrides = {
  /** Route id -> custom name. */
  renames: Record<string, string>;
  /** Source route id -> route id it was merged into. */
  merges: Record<string, string>;
  /** Activity ids that never join a route. */
  removed: string[];
  /** Route ids marked as commute routes. */
  commuteRoutes: string[];
  /** Activity id -> local name override set when efforts are renamed. */
  activityNames: Record<string, string>;
};

export const DEFAULT_ROUTE_OVERRIDES: RouteOverrides = {
  renames: {},
  merges: {},
  removed: [],
  commuteRoutes: [],
  activityNames: {},
};

export const routeOverridesSchema = z.object({
  renames: z.record(z.string().max(64), z.string().trim().min(1).max(80)),
  merges: z.record(z.string().max(64), z.string().max(64)),
  removed: z.array(z.string().min(1).max(128)).max(3_000),
  commuteRoutes: z.array(z.string().min(1).max(64)).max(500).optional(),
  activityNames: z
    .record(z.string().min(1).max(128), z.string().trim().min(1).max(120))
    .optional(),
});

const EMPTY_OVERRIDES: RouteOverrides = {
  renames: {},
  merges: {},
  removed: [],
  commuteRoutes: [],
  activityNames: {},
};

/** Parse saved overrides; bad data is dropped and never thrown. */
export function parseRouteOverrides(raw: string | null): RouteOverrides {
  if (!raw) return EMPTY_OVERRIDES;
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return EMPTY_OVERRIDES;
  }
  const result = routeOverridesSchema.safeParse(parsed);
  if (!result.success) return EMPTY_OVERRIDES;
  const { renames, merges, removed, commuteRoutes, activityNames } =
    result.data;
  const cleanMerges: Record<string, string> = {};
  for (const [from, into] of Object.entries(merges).slice(0, 500)) {
    if (from !== into) cleanMerges[from] = into;
  }
  return {
    renames: renames ?? {},
    merges: cleanMerges,
    removed: [...new Set(removed)],
    commuteRoutes: [...new Set(commuteRoutes ?? [])],
    activityNames: Object.fromEntries(
      Object.entries(activityNames ?? {}).slice(0, 3_000),
    ),
  };
}

function resolveTarget(
  id: string,
  merges: Readonly<Record<string, string>>,
  known: ReadonlySet<string>,
): string {
  let current = id;
  for (let step = 0; step < 10; step += 1) {
    const next = merges[current];
    if (!next || next === current || !known.has(next)) break;
    current = next;
  }
  return current;
}

/**
 * Apply renames, merges, and removals to the suggested route groups. Merged
 * routes combine their efforts under the target route's id; removed
 * activities are dropped from every route.
 */
export function applyRouteOverrides(
  groups: readonly RawRouteGroup[],
  overrides: RouteOverrides,
): RouteGroup[] {
  const removed = new Set(overrides.removed);
  const known = new Set(groups.map((group) => group.id));
  const byTarget = new Map<
    string,
    {
      target: RawRouteGroup;
      sources: RawRouteGroup[];
      effortIds: Set<string>;
      distances: number[];
    }
  >();

  for (const group of groups) {
    const targetId = resolveTarget(group.id, overrides.merges, known);
    const targetGroup = groups.find((entry) => entry.id === targetId) ?? group;
    const effortIds = group.effortIds.filter((id) => !removed.has(id));
    if (effortIds.length === 0 && targetGroup.id !== group.id) continue;
    let bucket = byTarget.get(targetId);
    if (!bucket) {
      bucket = {
        target: targetGroup,
        sources: [],
        effortIds: new Set(),
        distances: [],
      };
      byTarget.set(targetId, bucket);
    }
    if (group.id !== targetId) bucket.sources.push(group);
    for (const id of effortIds) bucket.effortIds.add(id);
    const distance = Math.round(group.distanceMeters);
    for (let index = 0; index < effortIds.length; index += 1) {
      bucket.distances.push(distance);
    }
  }

  const result: RouteGroup[] = [];
  for (const [id, bucket] of byTarget) {
    const effortIds = [...bucket.effortIds].sort();
    if (effortIds.length === 0) continue;
    const sortedSources = [...bucket.sources].sort((a, b) =>
      a.id.localeCompare(b.id),
    );
    const customName =
      overrides.renames[id] ??
      sortedSources
        .map((source) => overrides.renames[source.id])
        .find((name): name is string => Boolean(name));
    const distanceMeters =
      bucket.distances.length > 0
        ? Math.round(
            bucket.distances.reduce((sum, value) => sum + value, 0) /
              bucket.distances.length,
          )
        : bucket.target.distanceMeters;
    const mergedName = customName ?? bucket.target.name;
    result.push({
      id,
      name: bucket.target.name,
      sport: bucket.target.sport,
      effortIds,
      distanceMeters,
      ...(customName ? { customName } : {}),
      displayName: mergedName,
    });
  }
  return result.sort(
    (a, b) =>
      b.effortIds.length - a.effortIds.length ||
      a.displayName.localeCompare(b.displayName) ||
      a.id.localeCompare(b.id),
  );
}

export function renameRouteInOverrides(
  overrides: RouteOverrides,
  routeId: string,
  name: string,
): RouteOverrides {
  const trimmed = name.trim().slice(0, 80);
  const renames = { ...overrides.renames };
  if (trimmed === "") delete renames[routeId];
  else renames[routeId] = trimmed;
  return { ...overrides, renames };
}

export function mergeRoutesInOverrides(
  overrides: RouteOverrides,
  fromId: string,
  intoId: string,
): RouteOverrides {
  if (fromId === intoId) return overrides;
  const merges = { ...overrides.merges };
  // If the target was itself merged, point at the final target.
  for (const [key, value] of Object.entries(merges)) {
    if (value === fromId) merges[key] = intoId;
  }
  delete merges[intoId];
  merges[fromId] = intoId;
  return { ...overrides, merges };
}

export function removeActivityFromOverrides(
  overrides: RouteOverrides,
  activityId: string,
): RouteOverrides {
  if (overrides.removed.includes(activityId)) return overrides;
  return { ...overrides, removed: [...overrides.removed, activityId] };
}

/** Mark or unmark a route as a commute route. */
export function setRouteCommuteInOverrides(
  overrides: RouteOverrides,
  routeId: string,
  commute: boolean,
): RouteOverrides {
  const existing = overrides.commuteRoutes.includes(routeId);
  if (existing === commute) return overrides;
  return {
    ...overrides,
    commuteRoutes: commute
      ? [...overrides.commuteRoutes, routeId].slice(-500)
      : overrides.commuteRoutes.filter((id) => id !== routeId),
  };
}

/** Store the new name for activities renamed on the provider. */
export function renameActivitiesInOverrides(
  overrides: RouteOverrides,
  activityIds: readonly string[],
  name: string,
): RouteOverrides {
  const trimmed = name.trim().slice(0, 120);
  if (trimmed === "" || activityIds.length === 0) return overrides;
  const activityNames = { ...overrides.activityNames };
  for (const activityId of activityIds) {
    if (activityId) activityNames[activityId] = trimmed;
  }
  return {
    ...overrides,
    activityNames: Object.fromEntries(
      Object.entries(activityNames).slice(-3_000),
    ),
  };
}

/** Name to show for an effort: the local rename, else the provider name. */
export function displayActivityName(
  overrides: RouteOverrides,
  activityId: string,
  fallback: string,
): string {
  return overrides.activityNames[activityId] ?? fallback;
}

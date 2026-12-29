/**
 * Activity dedupe for imported wearable workouts. A run recorded on both a
 * watch and a ring must count once, so a new activity is skipped when another
 * provider already stored the same sport around the same start time.
 */

export type DedupeActivity = {
  startsAt: string | null;
  activityType: string | null;
  provider?: string;
  externalId?: string;
};

/** Default start-time window within which two same-sport sessions are one. */
export const DUPLICATE_WINDOW_MS = 5 * 60 * 1_000;

const TYPE_FAMILIES: Record<string, string> = {
  run: "run",
  trailrun: "run",
  virtualrun: "run",
  treadmillrun: "run",
  indoorrun: "run",
  jog: "run",
  ride: "ride",
  cycling: "ride",
  bike: "ride",
  gravelride: "ride",
  mountainbikeride: "ride",
  virtualride: "ride",
  ebikeride: "ride",
  emtbride: "ride",
  indoorcycling: "ride",
  spin: "ride",
  swim: "swim",
  openwaterswim: "swim",
  poolswim: "swim",
  swimming: "swim",
  walk: "walk",
  walking: "walk",
  hike: "hike",
  hiking: "hike",
  weighttraining: "strength",
  strengthtraining: "strength",
  strength: "strength",
  workout: "strength",
  yoga: "yoga",
  pilates: "pilates",
  row: "row",
  rowing: "row",
  virtualrow: "row",
  elliptigo: "other",
  climbing: "climb",
  ski: "ski",
  snowboard: "ski",
  nordicski: "ski",
  backcountryski: "ski",
};

/** Coarse sport family used to compare two activities from different apps. */
export function activityFamily(type: string | null | undefined): string {
  const key = (type ?? "")
    .trim()
    .toLowerCase()
    .replace(/[\s_-]+/g, "");
  if (!key) return "other";
  return TYPE_FAMILIES[key] ?? key;
}

function startMs(value: string | null | undefined): number | null {
  if (!value) return null;
  const parsed = Date.parse(value);
  return Number.isFinite(parsed) ? parsed : null;
}

/**
 * True when `candidate` describes the same session as an existing stored
 * activity from another provider: same sport family and a start time within
 * the window. The same provider's own row is not treated as a duplicate here
 * because storage upserts by provider and external id.
 */
export function isDuplicateActivity(
  candidate: DedupeActivity,
  existing: DedupeActivity,
  windowMs: number = DUPLICATE_WINDOW_MS,
): boolean {
  if (
    candidate.provider &&
    existing.provider &&
    candidate.provider === existing.provider
  ) {
    return false;
  }
  const left = startMs(candidate.startsAt);
  const right = startMs(existing.startsAt);
  if (left === null || right === null) return false;
  if (Math.abs(left - right) > windowMs) return false;
  return activityFamily(candidate.activityType) === activityFamily(existing.activityType);
}

/** Split new activities into unique and duplicate lists against stored rows. */
export function filterDuplicateActivities<T extends DedupeActivity>(
  candidates: readonly T[],
  existing: readonly DedupeActivity[],
  windowMs: number = DUPLICATE_WINDOW_MS,
): { unique: T[]; duplicates: T[] } {
  const unique: T[] = [];
  const duplicates: T[] = [];
  const kept: DedupeActivity[] = [];
  for (const candidate of candidates) {
    const duplicate =
      existing.some((row) => isDuplicateActivity(candidate, row, windowMs)) ||
      kept.some((row) => isDuplicateActivity(candidate, row, windowMs));
    if (duplicate) {
      duplicates.push(candidate);
    } else {
      unique.push(candidate);
      kept.push(candidate);
    }
  }
  return { unique, duplicates };
}

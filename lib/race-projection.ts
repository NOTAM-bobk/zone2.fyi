import type { DateKey } from "@/lib/date-keys";
import type {
  PersonalRecord,
  PrSportGroup,
  SportPersonalRecords,
} from "@/lib/fitness-prs";
import type { RaceTemplateId, TrainingProfile } from "@/lib/training-profile";

/**
 * Race time projection for the Fitness race-day card. It starts from the
 * athlete's best recent result at a standard distance, scales it to the race
 * distance with the Riegel endurance formula, then applies a small adjustment
 * from the projected race-day form (TSB). Every number comes from the
 * athlete's own sessions and the planned-load projection; nothing is invented.
 */

export type RaceProjectionSport = PrSportGroup;

export const RACE_PROJECTION_SPORTS: readonly RaceProjectionSport[] = [
  "run",
  "ride",
  "swim",
];

export const RACE_PROJECTION_SPORT_LABELS: Record<RaceProjectionSport, string> = {
  run: "Running",
  ride: "Cycling",
  swim: "Swimming",
};

export type RaceProjectionTarget = {
  id: string;
  label: string;
  distanceMeters: number;
};

export const RACE_PROJECTION_TARGETS: Record<
  RaceProjectionSport,
  readonly RaceProjectionTarget[]
> = {
  run: [
    { id: "run-5k", label: "5K", distanceMeters: 5_000 },
    { id: "run-10k", label: "10K", distanceMeters: 10_000 },
    { id: "run-half", label: "Half marathon", distanceMeters: 21_097.5 },
    { id: "run-marathon", label: "Marathon", distanceMeters: 42_195 },
  ],
  ride: [
    { id: "ride-10k", label: "10K", distanceMeters: 10_000 },
    { id: "ride-25k", label: "25K", distanceMeters: 25_000 },
    { id: "ride-40k", label: "40K", distanceMeters: 40_000 },
    { id: "ride-100k", label: "100K", distanceMeters: 100_000 },
    { id: "ride-100mi", label: "100 mi", distanceMeters: 160_934.4 },
  ],
  swim: [
    { id: "swim-400m", label: "400 m", distanceMeters: 400 },
    { id: "swim-1500m", label: "1500 m", distanceMeters: 1_500 },
    { id: "swim-5k", label: "5K", distanceMeters: 5_000 },
  ],
};

export const RACE_PROJECTION_DEFAULT_TARGET: Record<RaceProjectionSport, string> =
  {
    run: "run-10k",
    ride: "ride-40k",
    swim: "swim-1500m",
  };

/** Recent results come from this many days back before falling back to all time. */
export const RACE_RECENT_WINDOW_DAYS = 90;

const TEMPLATE_DEFAULTS: Partial<
  Record<RaceTemplateId, { sport: RaceProjectionSport; distanceId: string }>
> = {
  "5k": { sport: "run", distanceId: "run-5k" },
  "10k": { sport: "run", distanceId: "run-10k" },
  half: { sport: "run", distanceId: "run-half" },
  marathon: { sport: "run", distanceId: "run-marathon" },
  cycling: { sport: "ride", distanceId: "ride-100k" },
  century: { sport: "ride", distanceId: "ride-100mi" },
  swimming: { sport: "swim", distanceId: "swim-1500m" },
  "5k-swim": { sport: "swim", distanceId: "swim-5k" },
};

/** First choice for the sport and distance pickers, from onboarding answers. */
export function raceProjectionDefaults(
  profile: TrainingProfile | null | undefined,
): { sport: RaceProjectionSport; distanceId: string } {
  if (profile?.goal === "race" && profile.raceTemplateId) {
    const match = TEMPLATE_DEFAULTS[profile.raceTemplateId];
    if (match) return match;
  }
  if (profile?.mainSport === "ride") {
    return {
      sport: "ride",
      distanceId: RACE_PROJECTION_DEFAULT_TARGET.ride,
    };
  }
  if (profile?.mainSport === "swim") {
    return {
      sport: "swim",
      distanceId: RACE_PROJECTION_DEFAULT_TARGET.swim,
    };
  }
  return { sport: "run", distanceId: RACE_PROJECTION_DEFAULT_TARGET.run };
}

/** One target distance for a sport, falling back to its default distance. */
export function raceProjectionTarget(
  sport: RaceProjectionSport,
  distanceId: string | null | undefined,
): RaceProjectionTarget {
  const targets = RACE_PROJECTION_TARGETS[sport];
  return (
    targets.find((target) => target.id === distanceId) ??
    targets.find(
      (target) => target.id === RACE_PROJECTION_DEFAULT_TARGET[sport],
    ) ??
    targets[0]!
  );
}

export const RIEGEL_EXPONENT = 1.06;

/** Riegel race-time equivalence: T2 = T1 × (D2 / D1) ^ 1.06. */
export function scaleRaceTime(
  anchorSeconds: number,
  anchorMeters: number,
  targetMeters: number,
): number | null {
  if (
    !Number.isFinite(anchorSeconds) ||
    !Number.isFinite(anchorMeters) ||
    !Number.isFinite(targetMeters) ||
    anchorSeconds <= 0 ||
    anchorMeters <= 0 ||
    targetMeters <= 0
  ) {
    return null;
  }
  return anchorSeconds * Math.pow(targetMeters / anchorMeters, RIEGEL_EXPONENT);
}

export const RACE_FORM_MAX_FASTER_PERCENT = 2;
export const RACE_FORM_MAX_SLOWER_PERCENT = 2.5;
export const RACE_FORM_FASTER_CAP = 20;
export const RACE_FORM_SLOWER_CAP = 15;

/**
 * Race-day form (TSB) moves the estimate a little. Fresh legs (positive TSB)
 * make it up to 2% faster; heavy fatigue (negative TSB) makes it up to 2.5%
 * slower. The adjustment stays capped outside +20 and −15. The result is the
 * percent change in finish time, so negative values mean a faster time.
 */
export function raceFormAdjustmentPercent(
  form: number | null | undefined,
): number {
  if (typeof form !== "number" || !Number.isFinite(form) || form === 0) {
    return 0;
  }
  if (form > 0) {
    return (
      -(Math.min(form, RACE_FORM_FASTER_CAP) / RACE_FORM_FASTER_CAP) *
      RACE_FORM_MAX_FASTER_PERCENT
    );
  }
  return (
    (Math.min(-form, RACE_FORM_SLOWER_CAP) / RACE_FORM_SLOWER_CAP) *
    RACE_FORM_MAX_SLOWER_PERCENT
  );
}

export type RaceProjectionAnchor = {
  /** Recent means the best within RACE_RECENT_WINDOW_DAYS days. */
  source: "recent" | "allTime";
  label: string;
  distanceMeters: number;
  timeSeconds: number;
  date: DateKey | null;
  activityName: string;
};

export type RaceTimeProjection = {
  sport: RaceProjectionSport;
  target: RaceProjectionTarget;
  anchor: RaceProjectionAnchor;
  /** Anchor time after Riegel scaling to the target distance. */
  scaledSeconds: number;
  /** True when the anchor already sits at the target distance. */
  exactDistance: boolean;
  formValue: number | null;
  /** Percent change in finish time from race-day form. Negative is faster. */
  formAdjustmentPercent: number;
  projectedSeconds: number;
  paceSecondsPerKm: number;
};

function recordsForSport(
  sports: readonly SportPersonalRecords[],
  sport: RaceProjectionSport,
): PersonalRecord[] {
  return sports.find((item) => item.group === sport)?.records ?? [];
}

function pickAnchor(
  records: readonly PersonalRecord[],
  targetMeters: number,
): PersonalRecord | null {
  const usable = records.filter(
    (record) =>
      Number.isFinite(record.timeSeconds) &&
      record.timeSeconds > 0 &&
      Number.isFinite(record.distanceMeters) &&
      record.distanceMeters > 0,
  );
  if (usable.length === 0) return null;
  const tolerance = Math.max(1, targetMeters * 0.005);
  const exact = usable.find(
    (record) => Math.abs(record.distanceMeters - targetMeters) <= tolerance,
  );
  if (exact) return exact;
  // Otherwise use the closest standard distance, so scaling stays short.
  return [...usable].sort((a, b) => {
    const distance =
      Math.abs(Math.log(a.distanceMeters / targetMeters)) -
      Math.abs(Math.log(b.distanceMeters / targetMeters));
    if (distance !== 0) return distance;
    if (a.distanceMeters !== b.distanceMeters) {
      return b.distanceMeters - a.distanceMeters;
    }
    return a.timeSeconds - b.timeSeconds;
  })[0]!;
}

/**
 * Project a race finish time for one sport and distance. Uses the best recent
 * record (last 90 days), falls back to the all-time best, scales with Riegel,
 * then applies the race-day form adjustment from the PMC projection.
 */
export function projectRaceTime(input: {
  sport: RaceProjectionSport;
  target: RaceProjectionTarget;
  recent: readonly SportPersonalRecords[];
  allTime: readonly SportPersonalRecords[];
  raceDayForm: number | null | undefined;
}): RaceTimeProjection | null {
  const { sport, target } = input;
  let source: RaceProjectionAnchor["source"] = "recent";
  let record = pickAnchor(
    recordsForSport(input.recent, sport),
    target.distanceMeters,
  );
  if (!record) {
    source = "allTime";
    record = pickAnchor(
      recordsForSport(input.allTime, sport),
      target.distanceMeters,
    );
  }
  if (!record) return null;

  const scaled = scaleRaceTime(
    record.timeSeconds,
    record.distanceMeters,
    target.distanceMeters,
  );
  if (scaled === null) return null;

  const exactDistance =
    Math.abs(record.distanceMeters - target.distanceMeters) <=
    Math.max(1, target.distanceMeters * 0.005);
  const formValue =
    typeof input.raceDayForm === "number" && Number.isFinite(input.raceDayForm)
      ? input.raceDayForm
      : null;
  const formAdjustmentPercent = raceFormAdjustmentPercent(formValue);
  const projectedSeconds = Math.max(
    1,
    Math.round(scaled * (1 + formAdjustmentPercent / 100)),
  );

  return {
    sport,
    target,
    anchor: {
      source,
      label: record.label,
      distanceMeters: record.distanceMeters,
      timeSeconds: record.timeSeconds,
      date: record.date,
      activityName: record.activity.name,
    },
    scaledSeconds: Math.round(scaled),
    exactDistance,
    formValue,
    formAdjustmentPercent,
    projectedSeconds,
    paceSecondsPerKm: projectedSeconds / (target.distanceMeters / 1_000),
  };
}

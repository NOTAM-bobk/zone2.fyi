import { z } from "zod";
import { isValidDateKey } from "@/lib/date-keys";
import type { ActivityZoneKind } from "@/lib/intervals/types";
import {
  PEER_AGE_BANDS,
  PEER_AGE_BAND_LABELS,
  PEER_GENDER_ANSWERS,
  PEER_GENDER_LABELS,
  PEER_HEIGHT_BAND_LABELS,
  PEER_HEIGHT_MAX_CM,
  PEER_HEIGHT_MIN_CM,
  peerHeightBandForCm,
  type PeerAgeBand,
  type PeerGenderAnswer,
} from "@/lib/peer/compare";
import type { PlanLevel, PlanTemplateFamily, PlanTemplateId } from "@/lib/plan-templates";
import type { SportGroupId } from "@/lib/sports";

/**
 * Athlete answers from onboarding. They personalize the first plan, default
 * charts, zone order, the race countdown, and how much tips explain.
 * Every answer is optional so older preferences stay valid and someone can
 * leave onboarding halfway without losing what they already picked.
 */

export const TRAINING_SPORTS = ["run", "ride", "swim", "tri", "mix"] as const;
export type TrainingSport = (typeof TRAINING_SPORTS)[number];

export const TRAINING_GOALS = ["race", "fitness"] as const;
export type TrainingGoal = (typeof TRAINING_GOALS)[number];

export const TRAINING_EXPERIENCE_LEVELS = [
  "new",
  "experienced",
  "competitive",
] as const;
export type TrainingExperience = (typeof TRAINING_EXPERIENCE_LEVELS)[number];

export const EFFORT_TRACKERS = ["heartRate", "pace", "power", "unsure"] as const;
export type EffortTracker = (typeof EFFORT_TRACKERS)[number];

export const WEEKLY_TRAINING_MODES = ["sessions", "hours"] as const;
export type WeeklyTrainingMode = (typeof WEEKLY_TRAINING_MODES)[number];

/** Plan templates that can be picked as a race distance in onboarding. */
export const RACE_TEMPLATE_IDS = [
  "5k",
  "10k",
  "half",
  "marathon",
  "cycling",
  "century",
  "swimming",
  "5k-swim",
  "triathlon",
  "olympic",
  "half-iron",
] as const satisfies readonly PlanTemplateId[];
export type RaceTemplateId = (typeof RACE_TEMPLATE_IDS)[number];

export const TRAINING_SPORT_LABELS: Record<TrainingSport, string> = {
  run: "Run",
  ride: "Ride",
  swim: "Swim",
  tri: "Triathlon",
  mix: "Mix",
};

export const TRAINING_GOAL_LABELS: Record<TrainingGoal, string> = {
  race: "Race",
  fitness: "General fitness",
};

export const TRAINING_EXPERIENCE_LABELS: Record<TrainingExperience, string> = {
  new: "New to structured training",
  experienced: "A few years of training",
  competitive: "Racing to win",
};

export const TRAINING_EXPERIENCE_HINTS: Record<TrainingExperience, string> = {
  new: "Tips will explain the numbers and terms as you go.",
  experienced: "Tips will stay short and practical.",
  competitive: "Tips will stay brief and focused on performance.",
};

export const EFFORT_TRACKER_LABELS: Record<EffortTracker, string> = {
  heartRate: "Heart rate",
  pace: "Pace",
  power: "Power",
  unsure: "Not sure yet",
};

export const WEEKLY_MODE_LABELS: Record<WeeklyTrainingMode, string> = {
  sessions: "Sessions per week",
  hours: "Hours per week",
};

export const RACE_DISTANCE_OPTIONS: Record<
  TrainingSport,
  readonly { templateId: RaceTemplateId; label: string }[]
> = {
  run: [
    { templateId: "5k", label: "5K" },
    { templateId: "10k", label: "10K" },
    { templateId: "half", label: "Half marathon" },
    { templateId: "marathon", label: "Marathon" },
  ],
  ride: [
    { templateId: "cycling", label: "100 km ride" },
    { templateId: "century", label: "100 mile ride" },
  ],
  swim: [
    { templateId: "swimming", label: "1.5 km swim" },
    { templateId: "5k-swim", label: "5 km swim" },
  ],
  tri: [
    { templateId: "triathlon", label: "Sprint triathlon" },
    { templateId: "olympic", label: "Olympic triathlon" },
    { templateId: "half-iron", label: "Half Ironman 70.3" },
  ],
  mix: [
    { templateId: "10k", label: "10K run" },
    { templateId: "half", label: "Half marathon" },
    { templateId: "marathon", label: "Marathon" },
    { templateId: "cycling", label: "100 km ride" },
    { templateId: "olympic", label: "Olympic triathlon" },
  ],
};

export const SESSIONS_PER_WEEK_CHOICES = [3, 4, 5, 6] as const;
export const HOURS_PER_WEEK_CHOICES = [2, 3, 4, 5, 6, 8, 10, 12, 15] as const;

export const trainingProfileSchema = z
  .object({
    mainSport: z.enum(TRAINING_SPORTS).nullable().default(null),
    goal: z.enum(TRAINING_GOALS).nullable().default(null),
    /** Local race date (YYYY-MM-DD) when the goal is a race. */
    raceDate: z
      .string()
      .refine((value) => isValidDateKey(value), "Choose a valid race date.")
      .nullable()
      .default(null),
    /** Plan template for the chosen race distance. */
    raceTemplateId: z.enum(RACE_TEMPLATE_IDS).nullable().default(null),
    weeklyMode: z.enum(WEEKLY_TRAINING_MODES).nullable().default(null),
    /** Sessions per week or hours per week, depending on weeklyMode. */
    weeklyValue: z
      .number()
      .min(1, "Use at least 1 per week.")
      .max(40, "Keep weekly training to 40 or less.")
      .nullable()
      .default(null),
    experience: z.enum(TRAINING_EXPERIENCE_LEVELS).nullable().default(null),
    effortTracking: z.enum(EFFORT_TRACKERS).nullable().default(null),
    /** Age group for peer comparison. Null when skipped. */
    ageBand: z.enum(PEER_AGE_BANDS).nullable().default(null),
    /** Gender group for peer comparison, or "prefer-not-to-say". */
    gender: z.enum(PEER_GENDER_ANSWERS).nullable().default(null),
    /** Height in centimetres, used for the peer comparison height band. */
    heightCm: z
      .number()
      .min(PEER_HEIGHT_MIN_CM, "Enter a height from 100 to 250 cm.")
      .max(PEER_HEIGHT_MAX_CM, "Enter a height from 100 to 250 cm.")
      .nullable()
      .default(null),
    /** True only when the athlete chose to join peer comparison. */
    peerComparison: z.boolean().nullable().default(null),
  })
  .strict();

export type TrainingProfile = z.infer<typeof trainingProfileSchema>;

export function defaultTrainingProfile(): TrainingProfile {
  return {
    mainSport: null,
    goal: null,
    raceDate: null,
    raceTemplateId: null,
    weeklyMode: null,
    weeklyValue: null,
    experience: null,
    effortTracking: null,
    ageBand: null,
    gender: null,
    heightCm: null,
    peerComparison: null,
  };
}

export function isRaceTemplateId(value: unknown): value is RaceTemplateId {
  return (
    typeof value === "string" &&
    (RACE_TEMPLATE_IDS as readonly string[]).includes(value)
  );
}

export function raceDistanceLabel(templateId: RaceTemplateId | null): string | null {
  if (!templateId) return null;
  for (const options of Object.values(RACE_DISTANCE_OPTIONS)) {
    const match = options.find((option) => option.templateId === templateId);
    if (match) return match.label;
  }
  return null;
}

/** Effort trackers that make sense for one main sport. */
export function effortTrackersForSport(
  sport: TrainingSport | null,
): readonly EffortTracker[] {
  if (sport === "swim") return ["heartRate", "pace", "power", "unsure"].filter(
    (item) => item !== "power",
  ) as EffortTracker[];
  return [...EFFORT_TRACKERS];
}

/** Default plan template for a main sport when no race distance is picked. */
export function planTemplateForSport(sport: TrainingSport | null): PlanTemplateId {
  switch (sport) {
    case "ride":
      return "cycling";
    case "swim":
      return "swimming";
    case "tri":
      return "olympic";
    case "mix":
      return "olympic";
    case "run":
    default:
      return "10k";
  }
}

export function planTemplateForProfile(
  profile: TrainingProfile | null | undefined,
): PlanTemplateId {
  if (profile?.goal === "race" && profile.raceTemplateId) {
    return profile.raceTemplateId;
  }
  return planTemplateForSport(profile?.mainSport ?? null);
}

export function planLevelForExperience(
  experience: TrainingExperience | null | undefined,
): PlanLevel {
  if (experience === "new") return "beginner";
  if (experience === "competitive") return "advanced";
  return "intermediate";
}

/** Days per week for a plan, kept inside the 3 to 6 day plan builder range. */
export function planDaysPerWeek(
  mode: WeeklyTrainingMode | null | undefined,
  value: number | null | undefined,
): number | null {
  if (mode === "sessions" && typeof value === "number" && Number.isFinite(value)) {
    return Math.min(6, Math.max(3, Math.round(value)));
  }
  if (mode === "hours" && typeof value === "number" && Number.isFinite(value)) {
    if (value <= 3.5) return 3;
    if (value <= 5.5) return 4;
    if (value <= 7.5) return 5;
    return 6;
  }
  return null;
}

/** Realistic weekly distance in kilometres for an hours-per-week answer. */
export function weeklyDistanceKmForHours(
  family: PlanTemplateFamily,
  hours: number,
): number {
  const safeHours = Math.min(40, Math.max(0.5, hours));
  const speedKmh: Record<PlanTemplateFamily, number> = {
    run: 9.5,
    ride: 27,
    swim: 2.7,
    tri: 20,
  };
  return Math.max(1, Math.round(safeHours * speedKmh[family] * 10) / 10);
}

/** Sport group used to pick the default sport chart, when there is one. */
export function mainSportGroup(
  sport: TrainingSport | null | undefined,
): SportGroupId | null {
  if (sport === "run" || sport === "ride" || sport === "swim") return sport;
  return null;
}

/** Zone kinds in the order they should show first for one effort tracker. */
export function zoneKindOrder(
  tracker: EffortTracker | null | undefined,
): ActivityZoneKind[] {
  const order: ActivityZoneKind[] = ["heartRate", "power", "pace"];
  if (tracker === "power") return ["power", "heartRate", "pace"];
  if (tracker === "pace") return ["pace", "heartRate", "power"];
  // Heart rate and "not sure yet" both put heart-rate zones first.
  return order;
}

/** Stable sort that moves the tracked zone kind to the front. */
export function orderZoneSetsByEffort<T extends { kind: ActivityZoneKind }>(
  sets: readonly T[],
  tracker: EffortTracker | null | undefined,
): T[] {
  const order = zoneKindOrder(tracker);
  return [...sets].sort(
    (a, b) => order.indexOf(a.kind) - order.indexOf(b.kind),
  );
}

/**
 * Zone groups in display order, with the main sport first. Groups without a
 * match for the main sport keep their original order after it.
 */
export function orderZoneGroupsBySport<T extends { id: string; label: string; other: boolean }>(
  groups: readonly T[],
  sport: TrainingSport | null | undefined,
  groupOf: (group: T) => SportGroupId,
): T[] {
  const preferred = mainSportGroup(sport);
  if (!preferred) return [...groups];
  const first = groups.find((group) => !group.other && groupOf(group) === preferred);
  if (!first) return [...groups];
  return [first, ...groups.filter((group) => group !== first)];
}

/** Days until race day, or null when there is no usable race date. */
export function daysToRace(
  raceDate: string | null | undefined,
  today: string,
): number | null {
  if (!raceDate || !isValidDateKey(raceDate) || !isValidDateKey(today)) {
    return null;
  }
  const target = Date.UTC(
    Number(raceDate.slice(0, 4)),
    Number(raceDate.slice(5, 7)) - 1,
    Number(raceDate.slice(8, 10)),
  );
  const start = Date.UTC(
    Number(today.slice(0, 4)),
    Number(today.slice(5, 7)) - 1,
    Number(today.slice(8, 10)),
  );
  return Math.round((target - start) / 86_400_000);
}

/** Countdown line for the planning page, or null when no race is ahead. */
export function raceCountdownText(
  raceDate: string | null | undefined,
  today: string,
): string | null {
  const days = daysToRace(raceDate, today);
  if (days === null || days < 0) return null;
  if (days === 0) return "Race day is today";
  if (days === 1) return "1 day to race day";
  return `${days} days to race day`;
}

export function trainingProfileSummary(
  profile: TrainingProfile | null | undefined,
): {
  sport: string | null;
  goal: string | null;
  weekly: string | null;
  experience: string | null;
  effort: string | null;
  ageBand: string | null;
  gender: string | null;
  heightBand: string | null;
  peerComparison: boolean | null;
} {
  if (!profile) {
    return {
      sport: null,
      goal: null,
      weekly: null,
      experience: null,
      effort: null,
      ageBand: null,
      gender: null,
      heightBand: null,
      peerComparison: null,
    };
  }
  const heightBand = peerHeightBandForCm(profile.heightCm);
  let goal: string | null = null;
  if (profile.goal === "race") {
    const distance = raceDistanceLabel(profile.raceTemplateId);
    goal = distance ? `Race · ${distance}` : "Race";
  } else if (profile.goal === "fitness") {
    goal = TRAINING_GOAL_LABELS.fitness;
  }
  let weekly: string | null = null;
  if (profile.weeklyMode && profile.weeklyValue) {
    weekly =
      profile.weeklyMode === "hours"
        ? `${profile.weeklyValue} h per week`
        : `${profile.weeklyValue} ${profile.weeklyValue === 1 ? "session" : "sessions"} per week`;
  }
  return {
    sport: profile.mainSport ? TRAINING_SPORT_LABELS[profile.mainSport] : null,
    goal,
    weekly,
    experience: profile.experience
      ? TRAINING_EXPERIENCE_LABELS[profile.experience]
      : null,
    effort: profile.effortTracking
      ? EFFORT_TRACKER_LABELS[profile.effortTracking]
      : null,
    ageBand: profile.ageBand
      ? PEER_AGE_BAND_LABELS[profile.ageBand as PeerAgeBand]
      : null,
    gender: profile.gender
      ? PEER_GENDER_LABELS[profile.gender as PeerGenderAnswer]
      : null,
    heightBand: heightBand ? PEER_HEIGHT_BAND_LABELS[heightBand] : null,
    peerComparison: profile.peerComparison ?? null,
  };
}

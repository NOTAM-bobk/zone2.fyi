import { z } from "zod";
import {
  addDays,
  diffDays,
  isValidDateKey,
  startOfWeekKey,
  type DateKey,
} from "@/lib/date-keys";
import {
  PLAN_LEVELS,
  type PlanLevel,
  type PlanPhase,
  type PlanSessionType,
  type PlanSport,
  type PlanWeek,
} from "@/lib/plan-templates";

/**
 * Annual training plan builder: goal events across the season drive
 * generated weekly targets (time, distance, load), periodized sessions,
 * multi-sport allocation, and drag-and-drop moves.
 *
 * Everything here is pure and deterministic. The UI keeps the draft input and
 * an ordered list of session moves in localStorage and rebuilds the same plan
 * from them.
 */

export const ANNUAL_PLAN_STORAGE_KEY = "splitline:annual-plan:v1";
export const ANNUAL_PLAN_CHANGE_EVENT = "splitline:annual-plan-changed";
export const ANNUAL_PLAN_MAX_WEEKS = 53;
export const ANNUAL_EVENT_LIMIT = 12;
export const ANNUAL_MOVE_LIMIT = 500;

/** Monday-first weekdays using JavaScript numbering (0 = Sunday). */
export const ANNUAL_WEEK_ORDER = [1, 2, 3, 4, 5, 6, 0] as const;
export const WEEKDAY_SHORT: Record<number, string> = {
  0: "Sun",
  1: "Mon",
  2: "Tue",
  3: "Wed",
  4: "Thu",
  5: "Fri",
  6: "Sat",
};
export const WEEKDAY_LONG: Record<number, string> = {
  0: "Sunday",
  1: "Monday",
  2: "Tuesday",
  3: "Wednesday",
  4: "Thursday",
  5: "Friday",
  6: "Saturday",
};

export const EVENT_PRIORITIES = ["A", "B", "C"] as const;
export type EventPriority = (typeof EVENT_PRIORITIES)[number];

export const ANNUAL_EVENT_SPORTS = [
  "run",
  "ride",
  "swim",
  "triathlon",
  "other",
] as const;
export type AnnualEventSport = (typeof ANNUAL_EVENT_SPORTS)[number];

export const EVENT_PRIORITY_LABELS: Record<EventPriority, string> = {
  A: "A · main goal",
  B: "B · important",
  C: "C · tune-up",
};

export const EVENT_SPORT_LABELS: Record<AnnualEventSport, string> = {
  run: "Run",
  ride: "Ride",
  swim: "Swim",
  triathlon: "Triathlon",
  other: "Other",
};

export type AnnualGoalEvent = {
  id: string;
  name: string;
  date: DateKey;
  priority: EventPriority;
  sport: AnnualEventSport;
  distanceMeters: number;
  /** Target finish time in seconds, when the athlete gives one. */
  targetTimeSeconds: number | null;
  /** Target training load for race day, when the athlete gives one. */
  targetLoad: number | null;
};

export type AnnualPlanInput = {
  seasonStart: DateKey;
  events: AnnualGoalEvent[];
  level: PlanLevel;
  weeklyHours: number;
  /** Training weekdays (0 = Sunday ... 6 = Saturday). */
  trainingDays: number[];
  /** Preferred long-session weekday. */
  longDay: number;
};

export type AnnualPlanSport =
  | "run"
  | "ride"
  | "swim"
  | "strength"
  | "other"
  | "triathlon";

export type AnnualPhase =
  | "base"
  | "build"
  | "peak"
  | "taper"
  | "race"
  | "recovery";

export const ANNUAL_PHASE_LABELS: Record<AnnualPhase, string> = {
  base: "Base",
  build: "Build",
  peak: "Peak",
  taper: "Taper",
  race: "Race week",
  recovery: "Recovery",
};

export type AnnualSession = {
  /** Stable id: week number, date, sport, and a per-day counter. */
  id: string;
  date: DateKey;
  sport: AnnualPlanSport;
  type: PlanSessionType;
  name: string;
  description: string;
  durationMinutes: number;
  distanceMeters: number | null;
  /** Generated training load target for the session. */
  load: number;
  phase: AnnualPhase;
  /** Key sessions carry the main stimulus of the week. */
  key: boolean;
  eventId: string | null;
};

export type AnnualWeek = {
  weekNumber: number;
  startDate: DateKey;
  endDate: DateKey;
  phase: AnnualPhase;
  focus: string;
  isRecovery: boolean;
  targetTimeMinutes: number;
  targetDistanceMeters: number;
  targetLoad: number;
  sessions: AnnualSession[];
  eventIds: string[];
  eventLabels: string[];
};

export type AnnualPlanSummary = {
  totalWeeks: number;
  totalTimeMinutes: number;
  totalDistanceMeters: number;
  totalLoad: number;
  sessionCount: number;
  bySport: Record<
    AnnualPlanSport,
    { timeMinutes: number; distanceMeters: number; load: number; sessions: number }
  >;
};

export type AnnualPlan = {
  title: string;
  seasonStart: DateKey;
  seasonEnd: DateKey;
  startWeek: DateKey;
  endWeek: DateKey;
  events: AnnualGoalEvent[];
  weeks: AnnualWeek[];
  summary: AnnualPlanSummary;
  notes: string[];
};

export type AnnualPlanErrorKey =
  | "seasonStart"
  | "events"
  | "level"
  | "weeklyHours"
  | "trainingDays"
  | "longDay";

export type AnnualPlanErrors = Partial<Record<AnnualPlanErrorKey, string>>;

export type AnnualPlanBuildResult =
  | { ok: true; plan: AnnualPlan }
  | { ok: false; errors: AnnualPlanErrors };

export type AnnualPlanMove = { sessionId: string; date: DateKey };

/* -------------------------------------------------------------------------- */
/* Small helpers                                                              */
/* -------------------------------------------------------------------------- */

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

function round5(minutes: number, minimum: number): number {
  return Math.max(minimum, Math.round(minutes / 5) * 5);
}

function round1(value: number): number {
  return Math.round(value * 10) / 10;
}

/** Monday-based offset (0 = Monday ... 6 = Sunday) for a weekday number. */
function mondayOffset(weekday: number): number {
  return (weekday + 6) % 7;
}

function dateInWeek(weekStart: DateKey, weekday: number): DateKey {
  return addDays(weekStart, mondayOffset(weekday));
}

/** Take up to `count` items spread evenly through the list, in order. */
function pickEvenly<T>(items: readonly T[], count: number): T[] {
  if (count <= 0) return [];
  if (count >= items.length) return [...items];
  const picked: T[] = [];
  const used = new Set<number>();
  for (let index = 0; index < count; index += 1) {
    let position = Math.round(
      ((index + 0.5) * items.length) / count - 0.5,
    );
    position = clamp(position, 0, items.length - 1);
    while (used.has(position)) {
      position = (position + 1) % items.length;
    }
    used.add(position);
    picked.push(items[position]!);
  }
  return picked;
}

/* -------------------------------------------------------------------------- */
/* Input parsing helpers                                                      */
/* -------------------------------------------------------------------------- */

export type AnnualEventTimeResult =
  | { ok: true; seconds: number | null }
  | { ok: false; message: string };

/** Parse a goal time entered as hours:minutes or hours:minutes:seconds. */
export function parseAnnualEventTime(value: string): AnnualEventTimeResult {
  const trimmed = value.trim();
  if (!trimmed) return { ok: true, seconds: null };
  const parts = trimmed.split(":");
  if (
    parts.length < 2 ||
    parts.length > 3 ||
    parts.some((part) => !/^\d{1,2}$/.test(part))
  ) {
    return {
      ok: false,
      message: "Enter a target time as hours:minutes, like 3:45 or 0:42:30.",
    };
  }
  const numbers = parts.map(Number);
  const hours = numbers[0]!;
  const minutes = numbers[1]!;
  const seconds = parts.length === 3 ? numbers[2]! : 0;
  if (minutes > 59 || seconds > 59) {
    return {
      ok: false,
      message: "Minutes and seconds must be under 60. Use hours:minutes.",
    };
  }
  const total = hours * 3_600 + minutes * 60 + seconds;
  if (total < 5 * 60 || total > 72 * 3_600) {
    return {
      ok: false,
      message: "Enter a target time between 5 minutes and 72 hours.",
    };
  }
  return { ok: true, seconds: total };
}

export function formatAnnualEventTime(seconds: number | null): string {
  if (seconds === null || !Number.isFinite(seconds)) return "";
  const total = Math.max(0, Math.round(seconds));
  const hours = Math.floor(total / 3_600);
  const minutes = Math.floor((total % 3_600) / 60);
  const secs = total % 60;
  if (secs > 0) {
    return `${hours}:${String(minutes).padStart(2, "0")}:${String(secs).padStart(2, "0")}`;
  }
  return `${hours}:${String(minutes).padStart(2, "0")}`;
}

const EVENT_SPEED_KMH: Record<AnnualEventSport, number> = {
  run: 10.5,
  ride: 27,
  swim: 2.8,
  triathlon: 19,
  other: 16,
};

/** Race duration in minutes: the target time when given, otherwise an estimate. */
export function estimateEventDurationMinutes(
  event: Pick<AnnualGoalEvent, "sport" | "distanceMeters" | "targetTimeSeconds">,
): number {
  if (event.targetTimeSeconds !== null && event.targetTimeSeconds > 0) {
    return Math.max(10, Math.round(event.targetTimeSeconds / 60));
  }
  const km = event.distanceMeters / 1_000;
  return Math.max(10, Math.round((km / EVENT_SPEED_KMH[event.sport]) * 60));
}

/** Starting goal event for the builder form. */
export function createGoalEvent(
  id: string,
  date: DateKey,
  sport: AnnualEventSport = "run",
): AnnualGoalEvent {
  const distanceMeters =
    sport === "ride"
      ? 100_000
      : sport === "swim"
        ? 1_900
        : sport === "triathlon"
          ? 51_500
          : sport === "other"
            ? 20_000
            : 10_000;
  return {
    id,
    name: "",
    date,
    priority: "A",
    sport,
    distanceMeters,
    targetTimeSeconds: null,
    targetLoad: null,
  };
}

/** Reasonable first season: starts this week and ends 16 weeks out. */
export function defaultAnnualPlanInput(
  today: DateKey,
  options: { events?: AnnualGoalEvent[] } = {},
): {
  seasonStart: DateKey;
  events: AnnualGoalEvent[];
  level: PlanLevel;
  weeklyHours: number;
  trainingDays: number[];
  longDay: number;
} {
  const start = startOfWeekKey(today, 1);
  const eventDate = addDays(start, 16 * 7 - 1);
  return {
    seasonStart: isValidDateKey(today) ? start : today,
    events: options.events ?? [
      { ...createGoalEvent("event-1", eventDate, "run"), name: "Goal race" },
    ],
    level: "intermediate",
    weeklyHours: 6,
    trainingDays: [1, 3, 5, 6],
    longDay: 6,
  };
}

/* -------------------------------------------------------------------------- */
/* Generation constants                                                       */
/* -------------------------------------------------------------------------- */

const LEVEL_FACTOR: Record<PlanLevel, number> = {
  beginner: 0.85,
  intermediate: 1,
  advanced: 1.12,
};

const LEVEL_GROWTH: Record<PlanLevel, number> = {
  beginner: 0.16,
  intermediate: 0.24,
  advanced: 0.32,
};

const PHASE_VOLUME: Record<
  Exclude<AnnualPhase, "taper" | "race" | "recovery">,
  number
> = {
  base: 0.88,
  build: 0.98,
  peak: 1.06,
};

const RECOVERY_VOLUME = 0.62;
const RACE_WEEK_VOLUME = 0.42;

const SESSION_IF: Record<PlanSessionType, number> = {
  easy: 0.64,
  long: 0.68,
  tempo: 0.84,
  intervals: 0.92,
  cross: 0.55,
  rest: 0,
  race: 0.9,
  strength: 0.5,
  brick: 0.8,
};

type DistSpeed = Partial<Record<PlanSessionType, number>>;

const DISTANCE_SPEED_KMH: Record<AnnualPlanSport, DistSpeed> = {
  run: {
    easy: 9.8,
    long: 10.3,
    tempo: 12.4,
    intervals: 12.2,
    race: 11.2,
    brick: 10.2,
  },
  ride: { easy: 26, long: 27.5, tempo: 33, intervals: 31, race: 29, brick: 29 },
  swim: { easy: 2.5, long: 2.6, tempo: 3.0, intervals: 2.9, race: 2.8 },
  strength: {},
  other: { easy: 15, long: 15, tempo: 17, intervals: 17, race: 16, cross: 14 },
  triathlon: {},
};

const SINGLE_SPORT_LONG_SHARE: Record<"run" | "ride" | "swim" | "other", number> = {
  run: 0.38,
  ride: 0.46,
  swim: 0.34,
  other: 0.35,
};

const TRI_LONG_RIDE_SHARE: Record<number, number> = {
  1: 1,
  2: 0.5,
  3: 0.45,
  4: 0.36,
  5: 0.32,
  6: 0.29,
  7: 0.27,
};

type TriRole =
  | "swim"
  | "runLong"
  | "rideQuality"
  | "runQuality"
  | "strength"
  | "cross";

const TRI_ROLES: Record<number, ReadonlyArray<{ role: TriRole; share: number }>> = {
  1: [],
  2: [
    { role: "swim", share: 0.2 },
    { role: "runLong", share: 0.3 },
  ],
  3: [
    { role: "swim", share: 0.2 },
    { role: "runLong", share: 0.35 },
  ],
  4: [
    { role: "swim", share: 0.16 },
    { role: "runLong", share: 0.24 },
    { role: "runQuality", share: 0.24 },
  ],
  5: [
    { role: "swim", share: 0.14 },
    { role: "runLong", share: 0.2 },
    { role: "rideQuality", share: 0.19 },
    { role: "runQuality", share: 0.15 },
  ],
  6: [
    { role: "swim", share: 0.13 },
    { role: "runLong", share: 0.18 },
    { role: "rideQuality", share: 0.17 },
    { role: "runQuality", share: 0.13 },
    { role: "strength", share: 0.1 },
  ],
  7: [
    { role: "swim", share: 0.12 },
    { role: "runLong", share: 0.17 },
    { role: "rideQuality", share: 0.16 },
    { role: "runQuality", share: 0.12 },
    { role: "strength", share: 0.09 },
    { role: "cross", share: 0.07 },
  ],
};

/* -------------------------------------------------------------------------- */
/* Zod schemas                                                                */
/* -------------------------------------------------------------------------- */

const dateKeySchema = z
  .string()
  .refine((value) => isValidDateKey(value), "Pick a valid date.");

export const annualGoalEventSchema = z
  .object({
    id: z.string().trim().min(1).max(64),
    name: z.string().trim().min(1).max(80),
    date: dateKeySchema,
    priority: z.enum(EVENT_PRIORITIES),
    sport: z.enum(ANNUAL_EVENT_SPORTS),
    distanceMeters: z.number().finite().positive().max(1_000_000),
    targetTimeSeconds: z
      .number()
      .int()
      .positive()
      .max(72 * 3_600)
      .nullable(),
    targetLoad: z.number().int().positive().max(5_000).nullable(),
  })
  .strict();

export const annualPlanInputSchema = z
  .object({
    seasonStart: dateKeySchema,
    events: z
      .array(annualGoalEventSchema)
      .min(1, "Add at least one goal event.")
      .max(ANNUAL_EVENT_LIMIT, `Add up to ${ANNUAL_EVENT_LIMIT} goal events.`),
    level: z.enum(PLAN_LEVELS),
    weeklyHours: z.number().finite().min(1).max(30),
    trainingDays: z
      .array(z.number().int().min(0).max(6))
      .min(3, "Choose at least 3 training days.")
      .max(7),
    longDay: z.number().int().min(0).max(6),
  })
  .strict();

export const annualPlanMoveSchema = z
  .object({
    sessionId: z.string().min(1).max(120),
    date: dateKeySchema,
  })
  .strict();

export const annualPlanDraftSchema = z
  .object({
    input: annualPlanInputSchema,
    moves: z.array(annualPlanMoveSchema).max(ANNUAL_MOVE_LIMIT),
  })
  .strict();

export type AnnualPlanDraft = z.infer<typeof annualPlanDraftSchema>;

/** Parse a saved draft. Bad or old data returns null and never throws. */
export function parseAnnualPlanDraft(raw: string | null): AnnualPlanDraft | null {
  if (!raw) return null;
  try {
    const parsed = annualPlanDraftSchema.safeParse(JSON.parse(raw) as unknown);
    if (!parsed.success) return null;
    return parsed.data;
  } catch {
    return null;
  }
}

export function serializeAnnualPlanDraft(draft: AnnualPlanDraft): string {
  return JSON.stringify({
    input: draft.input,
    moves: draft.moves.slice(-ANNUAL_MOVE_LIMIT),
  });
}

/* -------------------------------------------------------------------------- */
/* Plan generation                                                            */
/* -------------------------------------------------------------------------- */

type DraftSession = {
  date: DateKey;
  sport: AnnualPlanSport;
  type: PlanSessionType;
  name: string;
  description: string;
  durationMinutes: number;
  distanceMeters: number | null;
  load: number;
  key: boolean;
  eventId: string | null;
};

type WeekDraft = {
  phase: AnnualPhase | null;
  multiplier: number;
};

function sessionLoad(type: PlanSessionType, minutes: number): number {
  return Math.max(0, Math.round((minutes / 60) * 100 * SESSION_IF[type] ** 2));
}

function sessionDistance(
  sport: AnnualPlanSport,
  type: PlanSessionType,
  minutes: number,
): number | null {
  const speed = DISTANCE_SPEED_KMH[sport][type];
  if (!speed) return null;
  return Math.round(speed * (minutes / 60) * 1_000);
}

function eventPlanSport(sport: AnnualEventSport): AnnualPlanSport {
  if (sport === "triathlon") return "triathlon";
  return sport;
}

function focusSportForEvent(event: AnnualGoalEvent): "run" | "ride" | "swim" | "other" {
  if (event.sport === "triathlon") return "other";
  return event.sport;
}

function singleSportDescription(
  sport: "run" | "ride" | "swim" | "other",
  type: PlanSessionType,
  phase: AnnualPhase,
): string {
  if (sport === "run") {
    switch (type) {
      case "long":
        return "Steady long run in Z2. Fuel every 35 to 40 minutes and keep the last third relaxed.";
      case "tempo":
        return "Warm up 10 min easy, then 2 × 12 min at threshold with 3 min easy between. Cool down easy.";
      case "intervals":
        return phase === "taper"
          ? "Race openers: 6 × 1 min at race effort with 2 min easy jog. Keep the whole session short and light."
          : phase === "peak"
            ? "Warm up 10 min, then 5 × 4 min at 10K effort with 2 min easy jog. Cool down easy."
            : "Warm up 10 min, then 6 × 3 min at 5K effort with 2 min easy jog. Cool down easy.";
      case "easy":
        return "Easy run at a conversational Z2 effort. Keep it relaxed and add 4 × 20 s strides at the end.";
      default:
        return "Easy running in Z2.";
    }
  }
  if (sport === "ride") {
    switch (type) {
      case "long":
        return "Steady endurance ride in Z2. Eat and drink every 20 to 30 minutes and keep power even on hills.";
      case "tempo":
        return "Warm up 10 min, then 3 × 10 min at threshold with 5 min easy spinning between. Finish easy.";
      case "intervals":
        return phase === "taper"
          ? "Race openers: 5 × 1 min at race power with 3 min easy spin. Keep it short and light."
          : phase === "peak"
            ? "Warm up 10 min, then 3 × 8 min at threshold with 5 min easy between."
            : "Warm up 10 min, then 4 × 5 min at VO2 power with 4 min easy spin between.";
      case "easy":
        return "Easy Z2 spin at a conversational effort with a relaxed, high cadence.";
      default:
        return "Easy riding in Z2.";
    }
  }
  if (sport === "swim") {
    switch (type) {
      case "long":
        return "Continuous Z2 swim with short rests every 400 m. Focus on a long, smooth stroke.";
      case "tempo":
        return "Warm up 300 m easy, then 5 × 200 m at threshold with 20 s rest. Cool down easy.";
      case "intervals":
        return phase === "taper"
          ? "Swim openers: 6 × 50 m at race pace with 20 s rest. Keep it short and smooth."
          : phase === "peak"
            ? "Warm up 300 m, then 4 × 200 m hard with 30 s rest. Cool down easy."
            : "Warm up 300 m, then 10 × 100 m hard with 20 s rest. Cool down easy.";
      case "easy":
        return "Easy technique swim in Z2. Add a few 25 m drills each length.";
      default:
        return "Easy swimming in Z2.";
    }
  }
  switch (type) {
    case "long":
      return "Long steady session at Z2 effort. Keep the pace even and stay fuelled.";
    case "tempo":
      return "Warm up, then 3 × 8 min steady hard with 3 min easy between. Cool down easy.";
    case "intervals":
      return phase === "taper"
        ? "Short openers: 5 × 1 min at race effort with 2 min easy. Keep it light."
        : "Warm up, then 6 × 2 min hard with 2 min easy between. Cool down easy.";
    case "easy":
      return "Relaxed Z2 session at a conversational effort.";
    default:
      return "Easy cross-training in Z2.";
  }
}

function singleSportName(
  sport: "run" | "ride" | "swim" | "other",
  type: PlanSessionType,
  phase: AnnualPhase,
): string {
  const noun = sport === "other" ? "cross-training" : sport;
  switch (type) {
    case "easy":
      return sport === "other" ? "Easy cross-training" : `Easy ${noun}`;
    case "long":
      return sport === "other" ? "Long session" : `Long ${noun}`;
    case "tempo":
      return sport === "other" ? "Tempo session" : `Tempo ${noun}`;
    case "intervals":
      if (phase === "taper") return "Race openers";
      return sport === "other" ? "Interval session" : `Interval ${noun}`;
    case "strength":
      return "Strength & mobility";
    default:
      return `Easy ${noun}`;
  }
}

function qualityTypesFor(
  phase: AnnualPhase,
  count: number,
  weekNumber: number,
): PlanSessionType[] {
  if (phase === "taper") return Array.from({ length: count }, () => "intervals");
  if (phase === "peak") {
    const list: PlanSessionType[] = ["intervals", "tempo"];
    return Array.from({ length: count }, (_, index) => list[index % list.length]!);
  }
  if (phase === "base") {
    return Array.from({ length: count }, () => "tempo");
  }
  if (count === 1) {
    return [weekNumber % 2 === 0 ? "tempo" : "intervals"];
  }
  const list: PlanSessionType[] = ["tempo", "intervals"];
  return Array.from({ length: count }, (_, index) => list[index % list.length]!);
}

type Slot = { date: DateKey; weekday: number };

function slotsFromDays(
  weekStart: DateKey,
  trainingDays: readonly number[],
  exclude: ReadonlySet<DateKey>,
): Slot[] {
  return trainingDays
    .map((weekday) => ({ date: dateInWeek(weekStart, weekday), weekday }))
    .filter((slot) => !exclude.has(slot.date))
    .sort((a, b) => a.date.localeCompare(b.date));
}

function buildSingleSportWeek(input: {
  slots: Slot[];
  longDay: number;
  sport: "run" | "ride" | "swim" | "other";
  phase: AnnualPhase;
  hours: number;
  weekNumber: number;
}): DraftSession[] {
  const { slots, longDay, sport, phase, hours, weekNumber } = input;
  if (slots.length === 0) return [];

  const longSlot =
    slots.find((slot) => slot.weekday === longDay) ?? slots[slots.length - 1]!;
  const others = slots.filter((slot) => slot.date !== longSlot.date);
  const sessions: DraftSession[] = [];

  const strengthAllowed =
    (phase === "base" || phase === "build" || phase === "peak" || phase === "recovery") &&
    slots.length >= 4 &&
    sport !== "other";

  let strengthSlot: Slot | null = null;
  if (strengthAllowed && others.length > 0) {
    const prefer = others.find(
      (slot) => Math.abs(mondayOffset(slot.weekday) - mondayOffset(longSlot.weekday)) >= 3,
    );
    strengthSlot = prefer ?? others[Math.floor(others.length / 2)]!;
  }
  const remaining = others.filter((slot) => slot.date !== strengthSlot?.date);

  const totalBudget = Math.max(hours * 60, 60);
  let strengthMinutes = 0;
  if (strengthSlot) {
    strengthMinutes = clamp(round5(totalBudget * 0.1, 25), 25, 40);
    sessions.push({
      date: strengthSlot.date,
      sport: "strength",
      type: "strength",
      name: "Strength & mobility",
      description:
        "Full-body strength and mobility: squat, hinge, push, pull, and core. Two sets each at an easy effort.",
      durationMinutes: strengthMinutes,
      distanceMeters: null,
      load: sessionLoad("strength", strengthMinutes),
      key: false,
      eventId: null,
    });
  }

  const budget = Math.max(totalBudget - strengthMinutes, 40);
  let longShare = SINGLE_SPORT_LONG_SHARE[sport];
  if (phase === "taper") longShare *= 0.9;
  if (phase === "recovery") longShare *= 0.92;
  const longMinutes = round5(budget * longShare, sport === "swim" ? 20 : 25);
  sessions.push({
    date: longSlot.date,
    sport,
    type: "long",
    name: singleSportName(sport, "long", phase),
    description: singleSportDescription(sport, "long", phase),
    durationMinutes: longMinutes,
    distanceMeters: sessionDistance(sport, "long", longMinutes),
    load: sessionLoad("long", longMinutes),
    key: true,
    eventId: null,
  });

  const otherBudget = Math.max(budget - longMinutes, 0);
  const desiredQuality =
    phase === "base"
      ? 1
      : phase === "build"
        ? 2
        : phase === "peak"
          ? 2
          : phase === "taper"
            ? 1
            : 0;
  const qualityCount = Math.min(desiredQuality, remaining.length);
  const qualitySlots =
    qualityCount === remaining.length
      ? remaining
      : pickEvenly(remaining, qualityCount);
  const qualityDates = new Set(qualitySlots.map((slot) => slot.date));
  const easySlots = remaining.filter((slot) => !qualityDates.has(slot.date));

  let qualityShare =
    phase === "base"
      ? 0.4
      : phase === "build"
        ? 0.46
        : phase === "peak"
          ? 0.48
          : phase === "taper"
            ? 0.35
            : 0;
  if (qualityCount === 0) qualityShare = 0;
  else if (easySlots.length === 0) qualityShare = 1;

  const qualityPool = otherBudget * qualityShare;
  const easyPool = otherBudget - qualityPool;
  const qualityTypes = qualityTypesFor(phase, qualityCount, weekNumber);

  qualitySlots.forEach((slot, index) => {
    const type = qualityTypes[index] ?? "tempo";
    const baseMinutes =
      qualityCount > 0 ? qualityPool / qualityCount : 0;
    const minutes = round5(Math.max(baseMinutes, 20), 20);
    sessions.push({
      date: slot.date,
      sport,
      type,
      name: singleSportName(sport, type, phase),
      description: singleSportDescription(sport, type, phase),
      durationMinutes: minutes,
      distanceMeters: sessionDistance(sport, type, minutes),
      load: sessionLoad(type, minutes),
      key: true,
      eventId: null,
    });
  });

  easySlots.forEach((slot) => {
    const baseMinutes = easySlots.length > 0 ? easyPool / easySlots.length : 0;
    const minutes = round5(Math.max(baseMinutes, 20), 20);
    sessions.push({
      date: slot.date,
      sport,
      type: "easy",
      name: singleSportName(sport, "easy", phase),
      description: singleSportDescription(sport, "easy", phase),
      durationMinutes: minutes,
      distanceMeters: sessionDistance(sport, "easy", minutes),
      load: sessionLoad("easy", minutes),
      key: false,
      eventId: null,
    });
  });

  return sessions;
}

function buildTriathlonWeek(input: {
  slots: Slot[];
  longDay: number;
  phase: AnnualPhase;
  hours: number;
}): DraftSession[] {
  const { slots, longDay, phase, hours } = input;
  if (slots.length === 0) return [];
  const totalBudget = Math.max(hours * 60, 75);

  const longSlot =
    slots.find((slot) => slot.weekday === longDay) ?? slots[slots.length - 1]!;
  const nonLong = slots.filter((slot) => slot.date !== longSlot.date);
  const n = slots.length;
  const tableCount = clamp(n, 1, 7);

  const sessions: DraftSession[] = [];
  const longShare = TRI_LONG_RIDE_SHARE[tableCount] ?? 0.3;
  const longMinutes = round5(totalBudget * longShare, 30);
  sessions.push({
    date: longSlot.date,
    sport: "ride",
    type: "long",
    name: "Long ride",
    description:
      "Steady endurance ride in Z2 with a relaxed position. Practise race-day fuelling every 20 to 30 minutes.",
    durationMinutes: longMinutes,
    distanceMeters: sessionDistance("ride", "long", longMinutes),
    load: sessionLoad("long", longMinutes),
    key: true,
    eventId: null,
  });

  const roles = (TRI_ROLES[tableCount] ?? []).slice(0, nonLong.length);
  roles.forEach((entry, index) => {
    const slot = nonLong[index]!;
    const rawMinutes = totalBudget * entry.share;
    if (entry.role === "swim") {
      const minutes = round5(rawMinutes, 20);
      const type: PlanSessionType =
        phase === "recovery"
          ? "easy"
          : phase === "peak" || phase === "taper"
            ? "intervals"
            : "tempo";
      sessions.push({
        date: slot.date,
        sport: "swim",
        type,
        name:
          type === "easy"
            ? "Easy swim"
            : type === "intervals"
              ? phase === "taper"
                ? "Swim openers"
                : "Interval swim"
              : "Swim set",
        description:
          type === "easy"
            ? "Easy technique swim in Z2. Keep the stroke long and relaxed."
            : type === "tempo"
              ? "Warm up 300 m easy, then 8 × 100 m at threshold with 20 s rest. Focus on rhythm."
              : phase === "taper"
                ? "Swim openers: 6 × 50 m at race pace with 20 s rest. Keep the effort light."
                : "Warm up 300 m, then 12 × 100 m at race pace with 20 s rest. Cool down easy.",
        durationMinutes: minutes,
        distanceMeters: sessionDistance("swim", type, minutes),
        load: sessionLoad(type, minutes),
        key: type !== "easy",
        eventId: null,
      });
      return;
    }
    if (entry.role === "runLong") {
      const minutes = round5(rawMinutes, 25);
      sessions.push({
        date: slot.date,
        sport: "run",
        type: "long",
        name: "Long run",
        description:
          "Steady Z2 long run with relaxed form. Finish with 4 × 20 s strides if the legs feel good.",
        durationMinutes: minutes,
        distanceMeters: sessionDistance("run", "long", minutes),
        load: sessionLoad("long", minutes),
        key: true,
        eventId: null,
      });
      return;
    }
    if (entry.role === "rideQuality") {
      const minutes = round5(rawMinutes, 30);
      const type: PlanSessionType =
        phase === "recovery"
          ? "easy"
          : phase === "build" || phase === "peak"
            ? "brick"
            : phase === "taper"
              ? "intervals"
              : "tempo";
      sessions.push({
        date: slot.date,
        sport: "ride",
        type,
        name:
          type === "brick"
            ? "Brick: ride + run"
            : type === "easy"
              ? "Easy ride"
              : type === "intervals"
                ? phase === "taper"
                  ? "Race openers"
                  : "Interval ride"
                : "Tempo ride",
        description:
          type === "brick"
            ? "Warm up, then ride 3 × 8 min at race power with 4 min easy between. Finish with 12 min easy run off the bike."
            : type === "easy"
              ? "Easy Z2 spin at a relaxed cadence."
              : type === "intervals"
                ? phase === "taper"
                  ? "Race openers: 5 × 1 min at race power with 3 min easy spin. Keep it light."
                  : "Warm up 10 min, then 4 × 5 min at VO2 power with 4 min easy spin between."
                : "Warm up 10 min, then 3 × 10 min at threshold with 5 min easy spin between.",
        durationMinutes: minutes,
        distanceMeters: sessionDistance("ride", type, minutes),
        load: sessionLoad(type, minutes),
        key: type !== "easy",
        eventId: null,
      });
      return;
    }
    if (entry.role === "runQuality") {
      const minutes = round5(rawMinutes, 25);
      const type: PlanSessionType =
        phase === "recovery"
          ? "easy"
          : phase === "peak"
            ? "intervals"
            : phase === "taper"
              ? "intervals"
              : "tempo";
      sessions.push({
        date: slot.date,
        sport: "run",
        type,
        name:
          type === "easy"
            ? "Easy run"
            : type === "intervals"
              ? phase === "taper"
                ? "Race openers"
                : "Interval run"
              : "Tempo run",
        description:
          type === "easy"
            ? "Easy run at a conversational Z2 effort."
            : type === "intervals"
              ? phase === "taper"
                ? "Race openers: 6 × 45 s at race pace with 2 min easy jog. Keep it light."
                : "Warm up 10 min, then 5 × 3 min at 10K effort with 2 min easy jog. Cool down easy."
              : "Warm up 10 min easy, then 2 × 10 min at threshold with 3 min easy between. Cool down easy.",
        durationMinutes: minutes,
        distanceMeters: sessionDistance("run", type, minutes),
        load: sessionLoad(type, minutes),
        key: type !== "easy",
        eventId: null,
      });
      return;
    }
    if (entry.role === "strength") {
      const minutes = Math.min(40, round5(rawMinutes, 25));
      const mobilityOnly = phase === "taper" || phase === "recovery";
      sessions.push({
        date: slot.date,
        sport: mobilityOnly ? "other" : "strength",
        type: mobilityOnly ? "cross" : "strength",
        name: mobilityOnly ? "Mobility & core" : "Strength & mobility",
        description: mobilityOnly
          ? "Short mobility, stretching, and core routine. Keep everything easy."
          : "Full-body strength: squat, hinge, push, pull, and core. Two sets each, plus 10 min mobility.",
        durationMinutes: minutes,
        distanceMeters: null,
        load: sessionLoad(mobilityOnly ? "cross" : "strength", minutes),
        key: false,
        eventId: null,
      });
      return;
    }
    const minutes = round5(rawMinutes, 20);
    sessions.push({
      date: slot.date,
      sport: "other",
      type: "cross",
      name: "Mobility & cross-training",
      description: "Easy mobility, stretching, and low-intensity cross-training.",
      durationMinutes: minutes,
      distanceMeters: sessionDistance("other", "cross", minutes),
      load: sessionLoad("cross", minutes),
      key: false,
      eventId: null,
    });
  });

  return sessions;
}

function raceDescription(event: AnnualGoalEvent): string {
  const time = event.targetTimeSeconds
    ? ` Target ${formatAnnualEventTime(event.targetTimeSeconds)}.`
    : "";
  const load = event.targetLoad ? ` Target load ${event.targetLoad}.` : "";
  const sportLine =
    event.sport === "triathlon"
      ? " Swim, bike, and run legs: keep each leg even and practise fast transitions."
      : " Start steady, settle into goal effort, and finish strong.";
  return `${event.priority} goal event.${time}${load}${sportLine}`;
}

function buildRaceSession(event: AnnualGoalEvent): DraftSession {
  const minutes = estimateEventDurationMinutes(event);
  const hours = minutes / 60;
  const load =
    event.targetLoad ??
    Math.max(1, Math.round(hours * 100 * SESSION_IF.race ** 2));
  return {
    date: event.date,
    sport: eventPlanSport(event.sport),
    type: "race",
    name: event.name,
    description: raceDescription(event),
    durationMinutes: minutes,
    distanceMeters: Math.round(event.distanceMeters),
    load,
    key: true,
    eventId: event.id,
  };
}

function buildRaceWeekSessions(input: {
  weekStart: DateKey;
  weekNumber: number;
  trainingDays: readonly number[];
  weekEvents: readonly AnnualGoalEvent[];
}): DraftSession[] {
  const { weekStart, trainingDays, weekEvents } = input;
  const sessions = weekEvents.map((event) => buildRaceSession(event));
  const eventDates = new Set(weekEvents.map((event) => event.date));
  const firstEvent = [...weekEvents].sort((a, b) =>
    a.date.localeCompare(b.date),
  )[0];
  if (!firstEvent) return sessions;

  const trainingBefore = trainingDays
    .map((weekday) => dateInWeek(weekStart, weekday))
    .filter((date) => !eventDates.has(date) && date < firstEvent.date)
    .sort();

  if (trainingBefore.length >= 1) {
    const shakeoutDate = trainingBefore[trainingBefore.length - 1]!;
    const shakeoutMinutes = 20;
    sessions.push({
      date: shakeoutDate,
      sport: firstEvent.sport === "triathlon" ? "ride" : eventPlanSport(firstEvent.sport),
      type: "easy",
      name: "Pre-race shakeout",
      description:
        "Easy session with 4 × 20 s light strides. Stay relaxed, check your gear, and finish feeling fresh.",
      durationMinutes: shakeoutMinutes,
      distanceMeters:
        firstEvent.sport === "swim" || firstEvent.sport === "triathlon"
          ? null
          : sessionDistance(
              eventPlanSport(firstEvent.sport),
              "easy",
              shakeoutMinutes,
            ),
      load: sessionLoad("easy", shakeoutMinutes),
      key: false,
      eventId: null,
    });
  }
  if (
    trainingBefore.length >= 2 &&
    (firstEvent.priority === "A" || firstEvent.priority === "B")
  ) {
    const openersDate = trainingBefore[trainingBefore.length - 2]!;
    const openersMinutes = 15;
    sessions.push({
      date: openersDate,
      sport:
        firstEvent.sport === "triathlon" ? "run" : eventPlanSport(firstEvent.sport),
      type: "intervals",
      name: "Race openers",
      description:
        "Short openers: 5 × 1 min at race effort with 2 min easy between. Keep the whole session light.",
      durationMinutes: openersMinutes,
      distanceMeters:
        firstEvent.sport === "swim" || firstEvent.sport === "triathlon"
          ? null
          : sessionDistance(
              eventPlanSport(firstEvent.sport),
              "intervals",
              openersMinutes,
            ),
      load: sessionLoad("intervals", openersMinutes),
      key: false,
      eventId: null,
    });
  }
  return sessions;
}

function focusText(
  phase: AnnualPhase,
  sport: "run" | "ride" | "swim" | "other",
  eventLabels: readonly string[],
): string {
  if (phase === "race") {
    return eventLabels.length > 0
      ? `Race week: ${eventLabels.join(", ")}.`
      : "Race week: rest, openers, and race day.";
  }
  if (phase === "recovery") {
    return sport === "other"
      ? "Easy swim, bike, and run sessions to absorb the work."
      : `Easy ${sport} sessions and rest to absorb the work.`;
  }
  if (phase === "taper") {
    return "Shorter sessions with a little race-pace sharpening.";
  }
  if (phase === "base") {
    if (sport === "run") return "Build an aerobic base with relaxed Z2 runs.";
    if (sport === "ride") return "Build an aerobic base with relaxed Z2 rides.";
    if (sport === "swim") return "Build technique and relaxed Z2 swims.";
    return "Build a balanced aerobic base across swim, bike, and run.";
  }
  if (phase === "build") {
    if (sport === "run") return "Add tempo and interval work while the long run grows.";
    if (sport === "ride") return "Add threshold work while the long ride grows.";
    if (sport === "swim") return "Add timed sets while the long swim grows.";
    return "Add steady volume and weekly brick work.";
  }
  if (sport === "run") return "Race-specific intervals and a strong long run.";
  if (sport === "ride") return "Peak ride volume with race-specific efforts.";
  if (sport === "swim") return "Peak swim volume with goal-pace sets.";
  return "Peak volume with sharp brick transitions.";
}

function finalizeSessions(
  drafts: DraftSession[],
  weekNumber: number,
  phase: AnnualPhase,
): AnnualSession[] {
  const sorted = [...drafts].sort(
    (a, b) =>
      a.date.localeCompare(b.date) ||
      a.sport.localeCompare(b.sport) ||
      a.name.localeCompare(b.name),
  );
  const counters = new Map<string, number>();
  return sorted.map((session) => {
    const counterKey = `${session.date}|${session.sport}`;
    const next = (counters.get(counterKey) ?? 0) + 1;
    counters.set(counterKey, next);
    return {
      id: `s:${String(weekNumber).padStart(2, "0")}:${session.date}:${session.sport}:${next}`,
      date: session.date,
      sport: session.sport,
      type: session.type,
      name: session.name,
      description: session.description,
      durationMinutes: session.durationMinutes,
      distanceMeters: session.distanceMeters,
      load: session.load,
      phase,
      key: session.key,
      eventId: session.eventId,
    };
  });
}

function summarize(weeks: readonly AnnualWeek[]): AnnualPlanSummary {
  const bySport: AnnualPlanSummary["bySport"] = {
    run: { timeMinutes: 0, distanceMeters: 0, load: 0, sessions: 0 },
    ride: { timeMinutes: 0, distanceMeters: 0, load: 0, sessions: 0 },
    swim: { timeMinutes: 0, distanceMeters: 0, load: 0, sessions: 0 },
    strength: { timeMinutes: 0, distanceMeters: 0, load: 0, sessions: 0 },
    other: { timeMinutes: 0, distanceMeters: 0, load: 0, sessions: 0 },
    triathlon: { timeMinutes: 0, distanceMeters: 0, load: 0, sessions: 0 },
  };
  let totalTimeMinutes = 0;
  let totalDistanceMeters = 0;
  let totalLoad = 0;
  let sessionCount = 0;
  for (const week of weeks) {
    for (const session of week.sessions) {
      totalTimeMinutes += session.durationMinutes;
      totalDistanceMeters += session.distanceMeters ?? 0;
      totalLoad += session.load;
      sessionCount += 1;
      const bucket = bySport[session.sport];
      bucket.timeMinutes += session.durationMinutes;
      bucket.distanceMeters += session.distanceMeters ?? 0;
      bucket.load += session.load;
      bucket.sessions += 1;
    }
  }
  return {
    totalWeeks: weeks.length,
    totalTimeMinutes,
    totalDistanceMeters,
    totalLoad,
    sessionCount,
    bySport,
  };
}

/** Validate the builder input. Returns plain messages keyed by field. */
export function validateAnnualPlanInput(
  input: AnnualPlanInput,
): AnnualPlanErrors {
  const errors: AnnualPlanErrors = {};
  if (!isValidDateKey(input.seasonStart)) {
    errors.seasonStart = "Pick a valid season start date.";
  }
  if (!Array.isArray(input.events) || input.events.length === 0) {
    errors.events = "Add at least one goal event.";
  } else if (input.events.length > ANNUAL_EVENT_LIMIT) {
    errors.events = `Add up to ${ANNUAL_EVENT_LIMIT} goal events.`;
  } else if (!errors.seasonStart) {
    const sorted = [...input.events].sort((a, b) => a.date.localeCompare(b.date));
    for (let index = 0; index < sorted.length; index += 1) {
      const event = sorted[index]!;
      const label = `Event ${index + 1}`;
      if (!event.name || event.name.trim().length === 0) {
        errors.events = `${label}: enter an event name.`;
        break;
      }
      if (event.name.trim().length > 80) {
        errors.events = `${label}: keep the name to 80 characters or fewer.`;
        break;
      }
      if (!isValidDateKey(event.date)) {
        errors.events = `${label}: pick a valid event date.`;
        break;
      }
      if (event.date < input.seasonStart) {
        errors.events = `${label}: pick a date on or after the season start.`;
        break;
      }
      if (!(event.distanceMeters > 0) || event.distanceMeters > 1_000_000) {
        errors.events = `${label}: enter a distance between 0 and 1,000 km.`;
        break;
      }
      if (!EVENT_PRIORITIES.includes(event.priority)) {
        errors.events = `${label}: choose priority A, B, or C.`;
        break;
      }
      if (!ANNUAL_EVENT_SPORTS.includes(event.sport)) {
        errors.events = `${label}: choose a sport.`;
        break;
      }
      if (
        event.targetTimeSeconds !== null &&
        (!(event.targetTimeSeconds >= 5 * 60) || event.targetTimeSeconds > 72 * 3_600)
      ) {
        errors.events = `${label}: enter a realistic target time.`;
        break;
      }
      if (
        event.targetLoad !== null &&
        (!Number.isInteger(event.targetLoad) || event.targetLoad < 1 || event.targetLoad > 5_000)
      ) {
        errors.events = `${label}: target load must be a whole number up to 5000.`;
        break;
      }
    }
    if (!errors.events) {
      const firstWeek = startOfWeekKey(input.seasonStart, 1);
      const lastWeek = startOfWeekKey(sorted[sorted.length - 1]!.date, 1);
      const weeks = Math.floor(diffDays(lastWeek, firstWeek) / 7) + 1;
      if (weeks > ANNUAL_PLAN_MAX_WEEKS) {
        errors.events = `Keep the season within ${ANNUAL_PLAN_MAX_WEEKS} weeks. Pick earlier goal events.`;
      }
    }
  }
  if (!PLAN_LEVELS.includes(input.level)) {
    errors.level = "Choose a training level.";
  }
  if (!Number.isFinite(input.weeklyHours) || input.weeklyHours < 1 || input.weeklyHours > 30) {
    errors.weeklyHours = "Enter weekly training hours between 1 and 30.";
  }
  const days = Array.isArray(input.trainingDays) ? input.trainingDays : [];
  const uniqueDays = [...new Set(days)].filter(
    (day) => Number.isInteger(day) && day >= 0 && day <= 6,
  );
  if (uniqueDays.length < 3) {
    errors.trainingDays = "Choose at least 3 training days.";
  }
  if (!Number.isInteger(input.longDay) || input.longDay < 0 || input.longDay > 6) {
    errors.longDay = "Choose a long-session day.";
  }
  return errors;
}

/**
 * Build an annual plan from goal events and training background. The result
 * is deterministic: the same input always produces the same plan.
 */
export function buildAnnualPlan(
  rawInput: AnnualPlanInput,
): AnnualPlanBuildResult {
  const errors = validateAnnualPlanInput(rawInput);
  if (Object.keys(errors).length > 0) return { ok: false, errors };

  const input: AnnualPlanInput = {
    ...rawInput,
    events: rawInput.events.map((event) => ({
      ...event,
      name: event.name.trim(),
    })),
  };
  const trainingDays = [...new Set([...input.trainingDays, input.longDay])].sort(
    (a, b) => a - b,
  );
  const sortedEvents = [...input.events].sort(
    (a, b) =>
      a.date.localeCompare(b.date) ||
      a.priority.localeCompare(b.priority) ||
      a.name.localeCompare(b.name),
  );

  const startWeek = startOfWeekKey(input.seasonStart, 1);
  const seasonEnd = sortedEvents[sortedEvents.length - 1]!.date;
  const endWeek = startOfWeekKey(seasonEnd, 1);
  const weeksCount = Math.floor(diffDays(endWeek, startWeek) / 7) + 1;

  const weekIndexOf = (date: DateKey): number =>
    Math.floor(diffDays(date, startWeek) / 7);

  const eventsByWeek = new Map<number, AnnualGoalEvent[]>();
  for (const event of sortedEvents) {
    const index = weekIndexOf(event.date);
    const list = eventsByWeek.get(index);
    if (list) list.push(event);
    else eventsByWeek.set(index, [event]);
  }

  /* Phase assignment: race weeks, tapers, recovery, then base/build/peak. */
  const drafts: WeekDraft[] = Array.from({ length: weeksCount }, () => ({
    phase: null,
    multiplier: 1,
  }));
  const aEvents = sortedEvents.filter((event) => event.priority === "A");
  const bEvents = sortedEvents.filter((event) => event.priority === "B");

  // Race weeks first so tapers never overwrite them.
  for (const event of [...aEvents, ...bEvents]) {
    const week = weekIndexOf(event.date);
    const draft = drafts[week]!;
    if (draft.phase === null) {
      draft.phase = "race";
      draft.multiplier = RACE_WEEK_VOLUME;
    }
  }

  // A-event tapers: up to three weeks, getting lighter toward race day.
  for (const event of aEvents) {
    const week = weekIndexOf(event.date);
    const count = Math.min(3, week);
    for (let k = 1; k <= count; k += 1) {
      const draft = drafts[week - k]!;
      if (draft.phase !== null) continue;
      draft.phase = "taper";
      draft.multiplier = 0.55 + (0.3 / count) * k;
    }
  }

  // One recovery week after each A event when nothing is already planned.
  for (const event of aEvents) {
    const index = weekIndexOf(event.date) + 1;
    if (index < weeksCount && drafts[index]!.phase === null) {
      drafts[index]!.phase = "recovery";
      drafts[index]!.multiplier = RECOVERY_VOLUME;
    }
  }

  // B events get a one-week taper when the week is open.
  for (const event of bEvents) {
    const index = weekIndexOf(event.date) - 1;
    if (index >= 0) {
      const draft = drafts[index]!;
      if (draft.phase === null) {
        draft.phase = "taper";
        draft.multiplier = 0.78;
      }
    }
  }

  // Fill the remaining weeks with base, build, and peak blocks.
  const nonRecoveryPhase = (phase: AnnualPhase): boolean =>
    phase === "taper" || phase === "race" || phase === "recovery";
  for (let week = 0; week < weeksCount; week += 1) {
    const draft = drafts[week]!;
    if (draft.phase !== null) continue;
    let previousAnchor = -1;
    for (let index = week - 1; index >= 0; index -= 1) {
      if (nonRecoveryPhase(drafts[index]!.phase!)) {
        previousAnchor = index;
        break;
      }
    }
    let nextAnchor = weeksCount;
    for (let index = week + 1; index < weeksCount; index += 1) {
      if (nonRecoveryPhase(drafts[index]!.phase!)) {
        nextAnchor = index;
        break;
      }
    }
    const blockStart = previousAnchor + 1;
    const ratio = clamp(
      (week - blockStart) / Math.max(1, nextAnchor - blockStart),
      0,
      1,
    );
    let phase: AnnualPhase =
      ratio < 0.45 ? "base" : ratio < 0.78 ? "build" : "peak";
    const weekNumber = week + 1;
    if (phase !== "peak" && weekNumber % 4 === 0 && week > 0) {
      phase = "recovery";
    }
    draft.phase = phase;
    draft.multiplier = phase === "recovery" ? RECOVERY_VOLUME : PHASE_VOLUME[phase];
  }

  /* Growth ramp toward the next race, reset by recovery and race weeks. */
  const growthPerLevel = LEVEL_GROWTH[input.level];
  const baseHours = input.weeklyHours * LEVEL_FACTOR[input.level];
  const growthForWeek = (week: number, phase: AnnualPhase): number => {
    if (phase === "recovery") return 1;
    if (phase === "race") return 1 + growthPerLevel;
    let blockStart = 0;
    for (let index = week; index >= 0; index -= 1) {
      const p = drafts[index]!.phase;
      if (p === "race" || p === "recovery") {
        blockStart = index;
        break;
      }
    }
    let nextRace = -1;
    for (let index = week + 1; index < weeksCount; index += 1) {
      if (drafts[index]!.phase === "race") {
        nextRace = index;
        break;
      }
    }
    const anchor = nextRace >= 0 ? nextRace : Math.max(weeksCount - 1, blockStart + 1);
    const progress = clamp((week - blockStart) / Math.max(1, anchor - blockStart), 0, 1);
    return 1 + growthPerLevel * progress;
  };

  const weeks: AnnualWeek[] = [];
  for (let week = 0; week < weeksCount; week += 1) {
    const weekNumber = week + 1;
    const weekStartDate = addDays(startWeek, week * 7);
    const weekEndDate = addDays(weekStartDate, 6);
    const phase = drafts[week]!.phase!;
    const weekEvents = eventsByWeek.get(week) ?? [];
    const eventLabels = weekEvents.map(
      (event) => `${event.name} (${event.priority})`,
    );
    const hours = baseHours * growthForWeek(week, phase) * drafts[week]!.multiplier;

    const upcoming =
      sortedEvents.find((event) => weekIndexOf(event.date) >= week) ??
      sortedEvents[sortedEvents.length - 1]!;
    const focus = focusSportForEvent(upcoming);
    const eventDates = new Set(weekEvents.map((event) => event.date));

    let sessionDrafts: DraftSession[] = [];
    if (phase === "race") {
      sessionDrafts = buildRaceWeekSessions({
        weekStart: weekStartDate,
        weekNumber,
        trainingDays,
        weekEvents,
      });
    } else {
      const slots = slotsFromDays(weekStartDate, trainingDays, eventDates);
      const raceDrafts = weekEvents.map((event) => buildRaceSession(event));
      const raceLoad = raceDrafts.reduce((sum, item) => sum + item.durationMinutes, 0);
      const standardBudgetHours =
        weekEvents.length > 0
          ? Math.max(1, (hours * 60 - raceLoad * 0.6) / 60)
          : hours;
      const standard =
        focus === "other"
          ? buildTriathlonWeek({
              slots,
              longDay: input.longDay,
              phase,
              hours: standardBudgetHours,
            })
          : buildSingleSportWeek({
              slots,
              longDay: input.longDay,
              sport: focus,
              phase,
              hours: standardBudgetHours,
              weekNumber,
            });
      sessionDrafts = [...standard, ...raceDrafts];
    }

    const sessions = finalizeSessions(sessionDrafts, weekNumber, phase);
    const targetTimeMinutes = sessions.reduce(
      (sum, session) => sum + session.durationMinutes,
      0,
    );
    const targetDistanceMeters = sessions.reduce(
      (sum, session) => sum + (session.distanceMeters ?? 0),
      0,
    );
    const targetLoad = sessions.reduce((sum, session) => sum + session.load, 0);

    weeks.push({
      weekNumber,
      startDate: weekStartDate,
      endDate: weekEndDate,
      phase,
      focus: focusText(phase, focus, eventLabels),
      isRecovery: phase === "recovery",
      targetTimeMinutes,
      targetDistanceMeters,
      targetLoad,
      sessions,
      eventIds: weekEvents.map((event) => event.id),
      eventLabels,
    });
  }

  const summary = summarize(weeks);
  const aCount = aEvents.length;
  const bCount = bEvents.length;
  const cCount = sortedEvents.length - aCount - bCount;
  const title =
    sortedEvents.length === 1
      ? `${sortedEvents[0]!.name} annual plan`
      : `Season plan · ${sortedEvents.length} goal events`;
  const notes: string[] = [
    `${weeksCount} ${weeksCount === 1 ? "week" : "weeks"} from ${input.seasonStart} to ${seasonEnd}.`,
    ...(aCount > 0
      ? [`A goals get a taper and a recovery week: ${aEvents.map((e) => e.name).join(", ")}.`]
      : []),
    ...(bCount > 0
      ? [`B goals get a one-week taper: ${bEvents.map((e) => e.name).join(", ")}.`]
      : []),
    ...(cCount > 0
      ? ["C goals are tune-up races inside the normal training week."]
      : []),
    ...(focusTriathlon(sortedEvents)
      ? ["Triathlon blocks balance swim, bike, run, bricks, and strength."]
      : []),
    "Weekly targets are the sum of the planned sessions. Move sessions to fit your week; targets update with the moves.",
  ];

  return {
    ok: true,
    plan: {
      title,
      seasonStart: input.seasonStart,
      seasonEnd,
      startWeek,
      endWeek,
      events: sortedEvents,
      weeks,
      summary,
      notes,
    },
  };
}

function focusTriathlon(events: readonly AnnualGoalEvent[]): boolean {
  return events.some((event) => event.sport === "triathlon");
}

/* -------------------------------------------------------------------------- */
/* Planned load estimate for the form                                         */
/* -------------------------------------------------------------------------- */

/** Estimated race-day load shown before the plan is built. */
export function estimateEventLoad(event: Pick<AnnualGoalEvent, "sport" | "distanceMeters" | "targetTimeSeconds" | "targetLoad">): number {
  if (event.targetLoad !== null && event.targetLoad > 0) return event.targetLoad;
  const minutes = estimateEventDurationMinutes(event);
  const hours = minutes / 60;
  const factor = SESSION_IF.race ** 2;
  const triBonus = event.sport === "triathlon" ? 1.15 : 1;
  return Math.max(1, Math.round(hours * 100 * factor * triBonus));
}

/* -------------------------------------------------------------------------- */
/* Moving sessions                                                            */
/* -------------------------------------------------------------------------- */

/**
 * Apply an ordered list of moves to a plan. Moving a session onto a day that
 * already has sessions swaps those sessions back to the source day. Applying
 * the same moves in the same order always gives the same board.
 */
export function applyAnnualPlanMoves(
  plan: AnnualPlan,
  moves: readonly AnnualPlanMove[],
): AnnualPlan {
  if (moves.length === 0) return plan;

  let flat: AnnualSession[] = plan.weeks.flatMap((week) =>
    week.sessions.map((session) => ({ ...session })),
  );
  const orderIndex = new Map(flat.map((session, index) => [session.id, index]));

  for (const move of moves) {
    const source = flat.find((session) => session.id === move.sessionId);
    if (!source) continue;
    if (!isValidDateKey(move.date)) continue;
    if (move.date < plan.seasonStart || move.date > plan.seasonEnd) continue;
    const sourceDate = source.date;
    if (move.date === sourceDate) continue;
    for (const other of flat) {
      if (other.id === source.id) continue;
      if (other.date === move.date) other.date = sourceDate;
    }
    source.date = move.date;
  }

  flat = flat.map((session) => ({ ...session }));
  const weeks: AnnualWeek[] = plan.weeks.map((week) => ({
    ...week,
    sessions: [],
    targetTimeMinutes: 0,
    targetDistanceMeters: 0,
    targetLoad: 0,
  }));

  for (const session of flat) {
    const week = weeks.find(
      (entry) => session.date >= entry.startDate && session.date <= entry.endDate,
    );
    if (!week) continue;
    week.sessions.push(session);
    week.targetTimeMinutes += session.durationMinutes;
    week.targetDistanceMeters += session.distanceMeters ?? 0;
    week.targetLoad += session.load;
  }

  for (const week of weeks) {
    week.sessions.sort(
      (a, b) =>
        a.date.localeCompare(b.date) ||
        (orderIndex.get(a.id) ?? 0) - (orderIndex.get(b.id) ?? 0),
    );
  }

  return {
    ...plan,
    weeks,
    summary: summarize(weeks),
  };
}

/** Undo the last move in a move list. */
export function undoAnnualPlanMove(
  moves: readonly AnnualPlanMove[],
): AnnualPlanMove[] {
  return moves.slice(0, -1);
}

/* -------------------------------------------------------------------------- */
/* Calendar conversion                                                        */
/* -------------------------------------------------------------------------- */

function toPlanSport(sport: AnnualPlanSport): PlanSport {
  switch (sport) {
    case "run":
      return "Run";
    case "ride":
      return "Ride";
    case "swim":
      return "Swim";
    case "strength":
      return "WeightTraining";
    case "other":
    case "triathlon":
      return "Other";
  }
}

function toPlanPhase(phase: AnnualPhase): PlanPhase {
  return phase === "recovery" ? "base" : phase;
}

/**
 * Convert an annual plan (with moves applied) into PlanWeek shapes that the
 * shared calendar action can add as planned workouts.
 */
export function annualPlanToCalendarWeeks(plan: AnnualPlan): PlanWeek[] {
  return plan.weeks.map((week) => ({
    weekNumber: week.weekNumber,
    startDate: week.startDate,
    endDate: week.endDate,
    phase: toPlanPhase(week.phase),
    focus: week.focus,
    targetDistanceMeters: week.targetDistanceMeters,
    sessions: week.sessions.map((session) => ({
      date: session.date,
      type: session.type,
      sport: toPlanSport(session.sport),
      name: session.name,
      description: `${session.description} Target ${session.durationMinutes} min${
        session.distanceMeters ? `, ${round1(session.distanceMeters / 1_000)} km` : ""
      }, load ${session.load}.`,
      durationMinutes: session.durationMinutes,
      distanceMeters: session.distanceMeters,
    })),
  }));
}

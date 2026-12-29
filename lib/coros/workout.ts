import {
  getWorkoutSportLabel,
  parsePace,
  type GarminWorkoutDuration,
  type GarminWorkoutPlan,
  type GarminWorkoutSimpleStep,
  type GarminWorkoutSport,
  type GarminWorkoutTarget,
} from "@/lib/garmin-mcp/workout-spec";

/**
 * Map a zone2.fyi workout plan (the shared Garmin workout spec) to a COROS
 * training course. COROS courses hold warmup/training/recovery/cooldown
 * sections plus repeat groups, with optional heart-rate, pace, or power
 * targets. Heart-rate zones and unsupported target streams go into the course
 * notes instead of watch alerts.
 */

export type CorosCourseSection = {
  sectionType: 1 | 2 | 3 | 4;
  targetType: 1 | 2 | 4;
  targetValue?: number;
  intensityType?: 1 | 2 | 4;
  intensityValueStart?: number;
  intensityValueEnd?: number;
};

export type CorosCourseIntervalGroup = {
  intervalGroup: true;
  repeats: number;
  sets: CorosCourseSection[];
};

export type CorosCourseEntry = CorosCourseSection | CorosCourseIntervalGroup;

export type CorosCourse = {
  sportType: 1 | 2;
  courseName: string;
  courseDescription: string;
  sections: CorosCourseEntry[];
};

export type CorosCourseResult =
  | { ok: true; course: CorosCourse; notes: string[] }
  | { ok: false; message: string };

export const COROS_SUPPORTED_SPORTS_MESSAGE =
  "COROS workout sync supports running and cycling workouts. Choose Running or Cycling to send this workout to COROS.";

const MAX_NAME_LENGTH = 100;
const MAX_DESCRIPTION_LENGTH = 1000;
const MAX_REPEATS = 20;
const MAX_WARMUP_TIME_SECONDS = 3_600;
const MAX_WARMUP_DISTANCE_METERS = 10_000;

/** COROS course sport types this app can create. */
export function corosSportTypeFor(sport: GarminWorkoutSport): 1 | 2 | null {
  if (sport === "running") return 1;
  if (sport === "cycling") return 2;
  return null;
}

/** Convert a yyyy-mm-dd date key to the yyyymmdd form COROS tools take. */
export function compactCorosDate(dateKey: string): string {
  return dateKey.replace(/-/g, "");
}

/** Earliest and latest schedule dates (UTC) accepted for COROS workouts. */
export function corosScheduleDateWindow(nowMs: number = Date.now()): {
  earliest: string;
  latest: string;
} {
  const day = 24 * 60 * 60 * 1_000;
  // Allow one day behind UTC so timezones ahead of UTC are not rejected.
  const earliest = new Date(nowMs - day).toISOString().slice(0, 10);
  const latest = new Date(nowMs + 90 * day).toISOString().slice(0, 10);
  return { earliest, latest };
}

export const COROS_SCHEDULE_WINDOW_MESSAGE =
  "Choose a date from today through 90 days ahead.";

/** Check that a schedule date is inside the COROS window. */
export function validateCorosScheduleDate(
  dateKey: string,
  nowMs: number = Date.now(),
): { ok: true; date: string } | { ok: false; message: string } {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(dateKey)) {
    return { ok: false, message: COROS_SCHEDULE_WINDOW_MESSAGE };
  }
  const parsed = new Date(`${dateKey}T00:00:00Z`);
  if (Number.isNaN(parsed.getTime()) || parsed.toISOString().slice(0, 10) !== dateKey) {
    return { ok: false, message: COROS_SCHEDULE_WINDOW_MESSAGE };
  }
  const { earliest, latest } = corosScheduleDateWindow(nowMs);
  if (dateKey < earliest || dateKey > latest) {
    return { ok: false, message: COROS_SCHEDULE_WINDOW_MESSAGE };
  }
  return { ok: true, date: compactCorosDate(dateKey) };
}

function clampInt(value: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, Math.round(value)));
}

function stepLabel(kind: string): string {
  if (kind === "warmup") return "Warm up";
  if (kind === "cooldown") return "Cool down";
  if (kind === "recovery") return "Recovery";
  if (kind === "rest") return "Rest";
  return "Interval";
}

type MappedTarget = {
  intensityType: 1 | 2 | 4;
  intensityValueStart: number;
  intensityValueEnd: number;
};

function mapTarget(
  target: GarminWorkoutTarget | undefined,
  sportType: 1 | 2,
  label: string,
  addNote: (note: string) => void,
): MappedTarget | null {
  if (!target) return null;
  if (target.type === "heart_rate_zone") {
    addNote(`${label}: HR zone ${Math.round(target.zone)}`);
    return null;
  }
  if (target.type === "pace") {
    const fastest = parsePace(target.fastest);
    const slowest = parsePace(target.slowest);
    if (fastest === null || slowest === null) return null;
    const fast = clampInt(Math.min(fastest, slowest), 120, 1_499);
    const slow = clampInt(Math.max(fastest, slowest), 120, 1_499);
    if (fast !== Math.min(fastest, slowest) || slow !== Math.max(fastest, slowest)) {
      addNote("Pace targets were adjusted to the COROS range of 2:00 to 24:59 /km");
    }
    // COROS pace targets run slow first in seconds per kilometer.
    return { intensityType: 2, intensityValueStart: slow, intensityValueEnd: fast };
  }
  const { stream } = target;
  if (stream === "heartrate") {
    const rawValues = [target.min, target.max].filter(
      (value): value is number => typeof value === "number" && Number.isFinite(value) && value > 0,
    );
    if (rawValues.length === 0) {
      addNote(`${label}: the heart-rate target had no bounds and was not sent`);
      return null;
    }
    const low = clampInt(Math.min(...rawValues), 30, 240);
    const high = clampInt(Math.max(...rawValues), 30, 240);
    if (low !== Math.min(...rawValues) || high !== Math.max(...rawValues)) {
      addNote("Heart-rate targets were adjusted to the COROS range of 30 to 240 bpm");
    }
    return { intensityType: 1, intensityValueStart: low, intensityValueEnd: Math.max(low, high) };
  }
  if (stream === "pace") {
    const rawValues = [target.min, target.max].filter(
      (value): value is number => typeof value === "number" && Number.isFinite(value) && value > 0,
    );
    if (rawValues.length === 0) {
      addNote(`${label}: the pace target had no bounds and was not sent`);
      return null;
    }
    // Saved pace bands keep the faster bound in "min", so the slower bound
    // (larger seconds per kilometer) is the band's lower speed limit.
    const fast = clampInt(Math.min(...rawValues), 120, 1_499);
    const slow = clampInt(Math.max(...rawValues), 120, 1_499);
    if (fast !== Math.min(...rawValues) || slow !== Math.max(...rawValues)) {
      addNote("Pace targets were adjusted to the COROS range of 2:00 to 24:59 /km");
    }
    return { intensityType: 2, intensityValueStart: slow, intensityValueEnd: fast };
  }
  if (stream === "watts") {
    if (sportType !== 2) {
      addNote(`${label}: power targets are only sent to COROS for cycling workouts`);
      return null;
    }
    const rawValues = [target.min, target.max].filter(
      (value): value is number => typeof value === "number" && Number.isFinite(value) && value > 0,
    );
    if (rawValues.length === 0) {
      addNote(`${label}: the power target had no bounds and was not sent`);
      return null;
    }
    const low = clampInt(Math.min(...rawValues), 10, 2_000);
    const high = clampInt(Math.max(...rawValues), 10, 2_000);
    if (low !== Math.min(...rawValues) || high !== Math.max(...rawValues)) {
      addNote("Power targets were adjusted to the COROS range of 10 to 2000 W");
    }
    return { intensityType: 4, intensityValueStart: low, intensityValueEnd: Math.max(low, high) };
  }
  addNote(`${label}: ${stream} targets are not supported by COROS courses and were not sent`);
  return null;
}

function mapDuration(duration: GarminWorkoutDuration): {
  targetType: 1 | 2 | 4;
  targetValue?: number;
} {
  if (duration.type === "time") {
    return { targetType: 2, targetValue: Math.max(1, Math.round(duration.seconds)) };
  }
  if (duration.type === "distance") {
    return { targetType: 1, targetValue: Math.max(1, Math.round(duration.meters)) };
  }
  return { targetType: 4 };
}

function mapSimpleStep(
  step: GarminWorkoutSimpleStep,
  sportType: 1 | 2,
  inGroup: boolean,
  addNote: (note: string) => void,
): CorosCourseSection {
  const label = stepLabel(step.kind);
  const duration = mapDuration(step.duration);
  let sectionType: 1 | 2 | 3 | 4 = 2;
  if (step.kind === "recovery" || step.kind === "rest") sectionType = 3;
  else if (!inGroup && step.kind === "warmup") sectionType = 1;
  else if (!inGroup && step.kind === "cooldown") sectionType = 4;

  // COROS warmup and cooldown sections are limited to 60 minutes or 10 km.
  if (sectionType === 1 || sectionType === 4) {
    const tooLong =
      (duration.targetType === 2 && (duration.targetValue ?? 0) > MAX_WARMUP_TIME_SECONDS) ||
      (duration.targetType === 1 && (duration.targetValue ?? 0) > MAX_WARMUP_DISTANCE_METERS) ||
      duration.targetType === 4;
    if (tooLong) {
      addNote(`${label} was saved as a training block to fit the COROS course limits`);
      sectionType = 2;
    }
  }

  const target =
    inGroup && step.kind === "rest"
      ? null
      : mapTarget(step.target, sportType, label, addNote);
  const section: CorosCourseSection = {
    sectionType,
    targetType: duration.targetType,
    ...(duration.targetValue !== undefined ? { targetValue: duration.targetValue } : {}),
    ...(target ?? {}),
  };
  return section;
}

/** Build the COROS course for a validated workout plan. */
export function buildCorosCourse(plan: GarminWorkoutPlan): CorosCourseResult {
  const sportType = corosSportTypeFor(plan.sport);
  if (sportType === null) {
    return { ok: false, message: COROS_SUPPORTED_SPORTS_MESSAGE };
  }
  const noteSet = new Set<string>();
  const addNote = (note: string) => {
    if (noteSet.size < 12) noteSet.add(note);
  };

  const sections: CorosCourseEntry[] = [];
  for (const step of plan.steps) {
    if (step.kind === "repeat") {
      const sets = step.steps.map((inner) => mapSimpleStep(inner, sportType, true, addNote));
      if (sets.length === 0) continue;
      sections.push({
        intervalGroup: true,
        repeats: clampInt(step.times, 1, MAX_REPEATS),
        sets,
      });
      continue;
    }
    sections.push(mapSimpleStep(step, sportType, false, addNote));
  }
  if (sections.length === 0) {
    return {
      ok: false,
      message: "Add at least one timed or distance step to send this workout to COROS.",
    };
  }

  const name = plan.name.trim().slice(0, MAX_NAME_LENGTH) || "zone2.fyi workout";
  const baseDescription =
    plan.description?.trim() ||
    `${getWorkoutSportLabel(plan.sport)} workout from zone2.fyi`;
  const notes = [...noteSet];
  let description = baseDescription;
  if (notes.length > 0) {
    const suffix = ` Targets: ${notes.join("; ")}.`;
    const room = Math.max(0, MAX_DESCRIPTION_LENGTH - suffix.length);
    description = `${baseDescription.slice(0, room).trimEnd()}${suffix}`.slice(
      0,
      MAX_DESCRIPTION_LENGTH,
    );
  }
  if (!description.trim()) description = name;

  return {
    ok: true,
    course: {
      sportType,
      courseName: name,
      courseDescription: description,
      sections,
    },
    notes,
  };
}

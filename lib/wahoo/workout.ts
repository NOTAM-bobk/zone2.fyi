import {
  getWorkoutSportLabel,
  parsePace,
  type GarminWorkoutPlan,
  type GarminWorkoutSimpleStep,
  type GarminWorkoutSport,
  type GarminWorkoutTarget,
  type GarminWorkoutStep,
} from "@/lib/garmin-mcp/workout-spec";
import type { CustomZoneTarget } from "@/lib/stream-zones";

/**
 * Map a zone2.fyi workout plan (the shared Garmin workout spec) to a Wahoo
 * plan.json file and a scheduled Wahoo workout record. The plan file format is
 * version 1.0.0 ("Public plan.json File Format" from Wahoo).
 */

export const WAHOO_PLAN_VERSION = "1.0.0";
export const WAHOO_SUPPORTED_SPORTS_MESSAGE =
  "Wahoo workout sync supports running and cycling workouts. Choose Running or Cycling to send this workout to Wahoo.";

const MAX_PLAN_NAME_LENGTH = 120;
const MAX_PLAN_DESCRIPTION_LENGTH = 5_000;
const MAX_REPEATS = 30;
const LAP_STEP_SECONDS = 120;

export type WahooPlanTargetType = "rpm" | "rpe" | "watts" | "hr" | "speed";

export type WahooPlanTarget = {
  type: WahooPlanTargetType;
  low: number;
  high: number;
};

export type WahooPlanIntensity =
  | "active"
  | "wu"
  | "tempo"
  | "lt"
  | "map"
  | "ac"
  | "nm"
  | "ftp"
  | "cd"
  | "recover"
  | "rest";

export type WahooPlanInterval = {
  name?: string;
  exit_trigger_type: "time" | "distance" | "repeat";
  exit_trigger_value: number;
  intensity_type?: WahooPlanIntensity;
  targets?: WahooPlanTarget[];
  intervals?: WahooPlanInterval[];
};

export type WahooPlanFile = {
  header: {
    name: string;
    version: string;
    description?: string;
    workout_type_family: 0 | 1;
  };
  intervals: WahooPlanInterval[];
};

export type WahooWorkoutSchedule = {
  name: string;
  workoutTypeId: number;
  /** Days since 2020-01-01, Wahoo's date without a start time. */
  dayCode: number;
  /** ISO start time on the scheduled date. */
  starts: string;
  /** Estimated duration in whole minutes (required by Wahoo). */
  minutes: number;
};

export type WahooPlanBuildResult =
  | { ok: true; planFile: WahooPlanFile; notes: string[] }
  | { ok: false; message: string };

type AddNote = (note: string) => void;

function round(value: number, digits = 0): number {
  const factor = 10 ** digits;
  return Math.round(value * factor) / factor;
}

function clamp(value: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, value));
}

/** Wahoo plan files support biking (0) and running (1) families. */
export function wahooWorkoutTypeFamily(sport: GarminWorkoutSport): 0 | 1 | null {
  if (sport === "cycling") return 0;
  if (sport === "running") return 1;
  return null;
}

/** Wahoo workout type ids used for scheduled workouts this app creates. */
export function wahooWorkoutTypeId(sport: GarminWorkoutSport): number | null {
  if (sport === "cycling") return 0; // BIKING
  if (sport === "running") return 1; // RUNNING
  return null;
}

/** Map a Wahoo workout_type_id from webhook payloads to an intervals.icu type. */
export function wahooWorkoutTypeToIntervals(typeId: number | null | undefined): string {
  switch (typeId) {
    case 0:
    case 15:
      return "Ride";
    case 1:
    case 3:
    case 5:
      return "Run";
    case 2:
    case 12:
      return "VirtualRide";
    case 4:
      return "TrailRun";
    case 6:
      return "Walk";
    case 9:
      return "Hike";
    case 13:
      return "MountainBikeRide";
    case 25:
      return "Swim";
    case 26:
      return "OpenWaterSwim";
    default:
      return "Workout";
  }
}

/** Days between 2020-01-01 (day code 0) and a YYYY-MM-DD date key. */
export function wahooDayCode(dateKey: string): number {
  const target = Date.parse(`${dateKey}T00:00:00.000Z`);
  const epoch = Date.UTC(2020, 0, 1);
  return Math.round((target - epoch) / 86_400_000);
}

/** Local date key (YYYY-MM-DD) for an instant in an IANA time zone. */
export function dateKeyInWahooTimeZone(
  instantMs: number,
  timeZone: string | null | undefined,
): string {
  if (timeZone) {
    try {
      const parts = new Intl.DateTimeFormat("en-CA", {
        timeZone,
        year: "numeric",
        month: "2-digit",
        day: "2-digit",
      }).formatToParts(new Date(instantMs));
      const year = parts.find((part) => part.type === "year")?.value;
      const month = parts.find((part) => part.type === "month")?.value;
      const day = parts.find((part) => part.type === "day")?.value;
      if (year && month && day) return `${year}-${month}-${day}`;
    } catch {
      // Fall back to UTC below when the time zone is unknown.
    }
  }
  return new Date(instantMs).toISOString().slice(0, 10);
}

export const WAHOO_SCHEDULE_WINDOW_MESSAGE =
  "Choose a date from today through one year ahead.";

/** Check that a schedule date is inside the accepted Wahoo window. */
export function validateWahooScheduleDate(
  dateKey: string,
  nowMs: number = Date.now(),
): { ok: true; date: string } | { ok: false; message: string } {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(dateKey)) {
    return { ok: false, message: WAHOO_SCHEDULE_WINDOW_MESSAGE };
  }
  const parsed = new Date(`${dateKey}T00:00:00Z`);
  if (Number.isNaN(parsed.getTime()) || parsed.toISOString().slice(0, 10) !== dateKey) {
    return { ok: false, message: WAHOO_SCHEDULE_WINDOW_MESSAGE };
  }
  const day = 86_400_000;
  // Allow one day behind UTC so timezones ahead of UTC are not rejected.
  const earliest = new Date(nowMs - day).toISOString().slice(0, 10);
  const latest = new Date(nowMs + 365 * day).toISOString().slice(0, 10);
  if (dateKey < earliest || dateKey > latest) {
    return { ok: false, message: WAHOO_SCHEDULE_WINDOW_MESSAGE };
  }
  return { ok: true, date: dateKey };
}

function stepLabel(kind: GarminWorkoutSimpleStep["kind"]): string {
  if (kind === "warmup") return "Warm up";
  if (kind === "cooldown") return "Cool down";
  if (kind === "recovery") return "Recovery";
  if (kind === "rest") return "Rest";
  return "Interval";
}

function stepIntensity(kind: GarminWorkoutSimpleStep["kind"]): WahooPlanIntensity {
  if (kind === "warmup") return "wu";
  if (kind === "cooldown") return "cd";
  if (kind === "recovery") return "recover";
  if (kind === "rest") return "rest";
  return "active";
}

function numericBounds(target: { min: number | null; max: number | null }): [number, number] | null {
  const values = [target.min, target.max].filter(
    (value): value is number => typeof value === "number" && Number.isFinite(value),
  );
  if (values.length === 0) return null;
  return [Math.min(...values), Math.max(...values)];
}

function boundedTarget(
  type: WahooPlanTargetType,
  lowRaw: number,
  highRaw: number,
  min: number,
  max: number,
  digits: number,
  label: string,
  addNote: AddNote,
  note: string,
): WahooPlanTarget {
  const low = round(clamp(lowRaw, min, max), digits);
  const high = round(clamp(highRaw, min, max), digits);
  if (low !== round(lowRaw, digits) || high !== round(highRaw, digits)) {
    addNote(`${label}: ${note}`);
  }
  return { type, low, high: Math.max(low, high) };
}

function paceBoundsToSpeed(
  fastSecondsPerKm: number,
  slowSecondsPerKm: number,
  label: string,
  addNote: AddNote,
): WahooPlanTarget {
  // Faster pace is a higher speed in meters per second.
  const lowRaw = 1_000 / Math.max(1, slowSecondsPerKm);
  const highRaw = 1_000 / Math.max(1, fastSecondsPerKm);
  return boundedTarget(
    "speed",
    lowRaw,
    highRaw,
    0.5,
    20,
    2,
    label,
    addNote,
    "pace targets were adjusted to the Wahoo range of 0.5 to 20 m/s",
  );
}

function mapCustomZoneTarget(
  target: CustomZoneTarget,
  label: string,
  addNote: AddNote,
): WahooPlanTarget | null {
  const bounds = numericBounds(target);
  if (!bounds) return null;
  const [lowRaw, highRaw] = bounds;
  if (target.stream === "watts") {
    return boundedTarget(
      "watts",
      lowRaw,
      highRaw,
      0,
      3_000,
      0,
      label,
      addNote,
      "power targets were adjusted to the Wahoo range of 0 to 3000 W",
    );
  }
  if (target.stream === "heartrate") {
    return boundedTarget(
      "hr",
      lowRaw,
      highRaw,
      30,
      240,
      0,
      label,
      addNote,
      "heart-rate targets were adjusted to the Wahoo range of 30 to 240 bpm",
    );
  }
  if (target.stream === "pace") {
    // Saved pace bands keep the faster bound in "min".
    const fast = Math.min(lowRaw, highRaw);
    const slow = Math.max(lowRaw, highRaw);
    return paceBoundsToSpeed(fast, slow, label, addNote);
  }
  if (target.stream === "speed") {
    return boundedTarget(
      "speed",
      lowRaw,
      highRaw,
      0.5,
      20,
      2,
      label,
      addNote,
      "speed targets were adjusted to the Wahoo range of 0.5 to 20 m/s",
    );
  }
  if (target.stream === "cadence") {
    return boundedTarget(
      "rpm",
      lowRaw,
      highRaw,
      20,
      200,
      0,
      label,
      addNote,
      "cadence targets were adjusted to the Wahoo range of 20 to 200 rpm",
    );
  }
  addNote(`${label}: ${target.stream} targets are not supported by Wahoo plans and were not sent`);
  return null;
}

const HEART_RATE_ZONE_RPE: Record<number, [number, number]> = {
  1: [2, 3],
  2: [3, 4],
  3: [5, 6],
  4: [7, 8],
  5: [9, 10],
};

function mapTarget(
  target: GarminWorkoutTarget | undefined,
  sport: GarminWorkoutSport,
  label: string,
  addNote: AddNote,
): WahooPlanTarget[] {
  if (!target) return [];
  if (target.type === "heart_rate_zone") {
    const band = HEART_RATE_ZONE_RPE[Math.round(target.zone)] ?? [3, 4];
    addNote(
      "Heart-rate zones were sent as effort (RPE) targets because Wahoo plans need absolute heart-rate or threshold values",
    );
    return [{ type: "rpe", low: band[0], high: band[1] }];
  }
  if (target.type === "pace") {
    const fastest = parsePace(target.fastest);
    const slowest = parsePace(target.slowest);
    if (fastest === null || slowest === null) return [];
    const fast = Math.min(fastest, slowest);
    const slow = Math.max(fastest, slowest);
    if (sport !== "running") {
      addNote(`${label}: pace targets are only sent for running workouts`);
      return [];
    }
    return [paceBoundsToSpeed(fast, slow, label, addNote)];
  }
  const mapped = mapCustomZoneTarget(target, label, addNote);
  return mapped ? [mapped] : [];
}

function mapDuration(
  step: GarminWorkoutSimpleStep,
  addNote: AddNote,
): { exit_trigger_type: "time" | "distance"; exit_trigger_value: number } | null {
  if (step.duration.type === "time") {
    return {
      exit_trigger_type: "time",
      exit_trigger_value: Math.max(1, Math.round(step.duration.seconds)),
    };
  }
  if (step.duration.type === "distance") {
    return {
      exit_trigger_type: "distance",
      exit_trigger_value: Math.max(1, Math.round(step.duration.meters)),
    };
  }
  // Wahoo plan files have no lap-button exit trigger. Use a short timed step
  // and tell the athlete in the response notes.
  addNote(
    `Lap-button steps were given a ${LAP_STEP_SECONDS / 60}-minute duration because Wahoo plan files have no lap-button trigger`,
  );
  return { exit_trigger_type: "time", exit_trigger_value: LAP_STEP_SECONDS };
}

function mapSimpleStep(
  step: GarminWorkoutSimpleStep,
  sport: GarminWorkoutSport,
  addNote: AddNote,
): WahooPlanInterval | null {
  const duration = mapDuration(step, addNote);
  if (!duration) return null;
  const label = stepLabel(step.kind);
  const targets = mapTarget(step.target, sport, label, addNote);
  return {
    name: label,
    ...duration,
    intensity_type: stepIntensity(step.kind),
    ...(targets.length > 0 ? { targets } : {}),
  };
}

/** Build a Wahoo plan.json file for a validated workout plan. */
export function buildWahooPlanFile(plan: GarminWorkoutPlan): WahooPlanBuildResult {
  const family = wahooWorkoutTypeFamily(plan.sport);
  if (family === null) {
    return { ok: false, message: WAHOO_SUPPORTED_SPORTS_MESSAGE };
  }
  const noteSet = new Set<string>();
  const addNote: AddNote = (note) => {
    if (noteSet.size < 12) noteSet.add(note);
  };

  const intervals: WahooPlanInterval[] = [];
  for (const step of plan.steps) {
    if (step.kind === "repeat") {
      const inner: WahooPlanInterval[] = [];
      for (const child of step.steps) {
        const mapped = mapSimpleStep(child, plan.sport, addNote);
        if (mapped) inner.push(mapped);
      }
      if (inner.length === 0) continue;
      const times = clamp(Math.round(step.times), 1, MAX_REPEATS);
      if (times !== Math.round(step.times)) {
        addNote(`Repeats were adjusted to the Wahoo limit of ${MAX_REPEATS}`);
      }
      intervals.push({
        name: `${step.steps.map((child) => stepLabel(child.kind)).join(" + ")} ×${times}`,
        exit_trigger_type: "repeat",
        // Wahoo repeats the subintervals AFTER the first iteration.
        exit_trigger_value: times - 1,
        intervals: inner,
      });
      continue;
    }
    const mapped = mapSimpleStep(step, plan.sport, addNote);
    if (mapped) intervals.push(mapped);
  }
  if (intervals.length === 0) {
    return {
      ok: false,
      message: "Add at least one timed or distance step to send this workout to Wahoo.",
    };
  }

  const name = plan.name.trim().slice(0, MAX_PLAN_NAME_LENGTH) || "zone2.fyi workout";
  const description = (
    plan.description?.trim() ||
    `${getWorkoutSportLabel(plan.sport)} workout from zone2.fyi`
  ).slice(0, MAX_PLAN_DESCRIPTION_LENGTH);

  return {
    ok: true,
    planFile: {
      header: {
        name,
        version: WAHOO_PLAN_VERSION,
        description,
        workout_type_family: family,
      },
      intervals,
    },
    notes: [...noteSet],
  };
}

function stepSpeedMps(step: GarminWorkoutSimpleStep, sport: GarminWorkoutSport): number {
  const target = step.target;
  if (target?.type === "pace") {
    const fastest = parsePace(target.fastest);
    const slowest = parsePace(target.slowest);
    if (fastest !== null && slowest !== null) {
      const averageSeconds = (fastest + slowest) / 2;
      if (averageSeconds > 0) return clamp(1_000 / averageSeconds, 0.5, 20);
    }
  } else if (target?.type === "custom_zone" && (target.stream === "pace" || target.stream === "speed")) {
    const bounds = numericBounds(target);
    if (bounds) {
      if (target.stream === "speed") return clamp((bounds[0] + bounds[1]) / 2, 0.5, 20);
      const averageSeconds = (bounds[0] + bounds[1]) / 2;
      if (averageSeconds > 0) return clamp(1_000 / averageSeconds, 0.5, 20);
    }
  }
  return sport === "cycling" ? 7 : 3;
}

function stepSeconds(step: GarminWorkoutSimpleStep, sport: GarminWorkoutSport): number {
  if (step.duration.type === "time") return Math.max(1, step.duration.seconds);
  if (step.duration.type === "distance") {
    return Math.max(1, step.duration.meters) / stepSpeedMps(step, sport);
  }
  return LAP_STEP_SECONDS;
}

/** Estimated duration of a workout plan in seconds, including repeats. */
export function estimateWahooPlanSeconds(plan: GarminWorkoutPlan): number {
  let total = 0;
  for (const step of plan.steps as readonly GarminWorkoutStep[]) {
    if (step.kind === "repeat") {
      const inner = step.steps.reduce(
        (sum, child) => sum + stepSeconds(child, plan.sport),
        0,
      );
      total += inner * Math.max(1, step.times);
    } else {
      total += stepSeconds(step, plan.sport);
    }
  }
  return total;
}

/** Build the scheduled Wahoo workout record fields for a plan. */
export function buildWahooWorkoutSchedule(
  plan: GarminWorkoutPlan,
  dateKey: string,
): { ok: true; workout: WahooWorkoutSchedule } | { ok: false; message: string } {
  const workoutTypeId = wahooWorkoutTypeId(plan.sport);
  if (workoutTypeId === null) {
    return { ok: false, message: WAHOO_SUPPORTED_SPORTS_MESSAGE };
  }
  const seconds = estimateWahooPlanSeconds(plan);
  const minutes = clamp(Math.ceil(seconds / 60), 1, 1_440);
  return {
    ok: true,
    workout: {
      name: plan.name.trim().slice(0, MAX_PLAN_NAME_LENGTH) || "zone2.fyi workout",
      workoutTypeId,
      dayCode: wahooDayCode(dateKey),
      starts: new Date(`${dateKey}T06:00:00.000Z`).toISOString(),
      minutes,
    },
  };
}

function bytesToBase64(bytes: Uint8Array): string {
  let binary = "";
  const chunk = 0x8000;
  for (let index = 0; index < bytes.length; index += chunk) {
    binary += String.fromCharCode(...bytes.subarray(index, index + chunk));
  }
  return btoa(binary);
}

/** URL-encoded plan upload body (Wahoo expects plan[file] as a base64 data URL). */
export function buildWahooPlanUploadBody(input: {
  planFile: WahooPlanFile;
  externalId: string;
  providerUpdatedAt: string;
}): string {
  const bytes = new TextEncoder().encode(JSON.stringify(input.planFile));
  const body = new URLSearchParams();
  body.set("plan[file]", `data:application/json;base64,${bytesToBase64(bytes)}`);
  body.set("plan[filename]", "plan.json");
  body.set("plan[external_id]", input.externalId);
  body.set("plan[provider_updated_at]", input.providerUpdatedAt);
  return body.toString();
}

/** Stable external plan id derived from the plan content. */
export async function wahooPlanExternalId(planFile: WahooPlanFile): Promise<string> {
  const digest = await crypto.subtle.digest(
    "SHA-256",
    new TextEncoder().encode(JSON.stringify(planFile)),
  );
  const hex = Array.from(new Uint8Array(digest), (byte) =>
    byte.toString(16).padStart(2, "0"),
  ).join("");
  return `zone2-${hex.slice(0, 32)}`;
}

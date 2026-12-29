import { isValidDateKey } from "@/lib/date-keys";
import {
  workoutPlanSchema,
  type GarminWorkoutDuration,
  type GarminWorkoutPlan,
  type GarminWorkoutSimpleStep,
  type GarminWorkoutSimpleStepKind,
  type GarminWorkoutSport,
  type GarminWorkoutStep,
  type GarminWorkoutTarget,
} from "@/lib/garmin-mcp/workout-spec";
import type { CalendarEventSummary } from "@/lib/intervals/types";
import type { UnitSystem } from "@/lib/units";
import { buildStoredWorkoutPlan, type WorkoutLibraryEntry } from "@/lib/workout-library";

export type CalendarWorkoutPlanResult =
  | { ok: true; plan: GarminWorkoutPlan }
  | { ok: false; message: string };

function sportFromEventType(type: string | null | undefined): GarminWorkoutSport {
  const key = (type ?? "").trim().toLowerCase();
  if (key.includes("swim")) return "swimming";
  if (key.includes("ride") || key.includes("bike") || key.includes("cycl")) {
    return "cycling";
  }
  if (key.includes("run") || key.includes("jog")) return "running";
  return "other";
}

/**
 * Find the structured intervals.icu workout text inside an event description.
 * The workout builder stores optional notes first, then step lines ("- 10m
 * Z2 HR") and repeat headers ("5x").
 */
export function extractWorkoutTextFromDescription(
  description: string | null | undefined,
): string | null {
  if (!description) return null;
  const lines = description.replace(/\r\n?/g, "\n").split("\n");
  const start = lines.findIndex((line) => {
    const trimmed = line.trim();
    return trimmed.startsWith("- ") || /^\d+\s*x$/i.test(trimmed);
  });
  if (start < 0) return null;
  const text = lines.slice(start).join("\n").trim();
  return text || null;
}

type ParsedStepLine = {
  kind: GarminWorkoutSimpleStepKind;
  duration: GarminWorkoutDuration;
  target?: GarminWorkoutTarget;
};

const STEP_CUES: ReadonlyArray<readonly [string, GarminWorkoutSimpleStepKind]> = [
  ["Warm up", "warmup"],
  ["Cool down", "cooldown"],
  ["Recovery", "recovery"],
  ["Rest", "rest"],
];

function parseBuilderDuration(token: string): GarminWorkoutDuration | null {
  const time =
    /^(?:(\d+)h)?(?:(\d+)m)?(?:(\d+)s)?$/i.exec(token) ??
    null;
  if (time && (time[1] || time[2] || time[3])) {
    const seconds =
      Number(time[1] ?? 0) * 3_600 +
      Number(time[2] ?? 0) * 60 +
      Number(time[3] ?? 0);
    if (seconds >= 5 && seconds <= 86_400) return { type: "time", seconds };
  }
  const distance = /^(\d+(?:\.\d+)?)(km|mtr|mi)$/i.exec(token);
  if (distance) {
    const value = Number(distance[1]);
    const unit = distance[2]!.toLowerCase();
    const meters =
      unit === "km" ? value * 1_000 : unit === "mi" ? value * 1_609.344 : value;
    const rounded = Math.round(meters * 10) / 10;
    if (Number.isFinite(rounded) && rounded >= 1 && rounded <= 1_000_000) {
      return { type: "distance", meters: rounded };
    }
  }
  return null;
}

function customZoneTarget(
  stream: "watts" | "cadence",
  min: number,
  max: number | null,
): GarminWorkoutTarget {
  return {
    type: "custom_zone",
    setId: "intervals-text",
    setName: "Workout target",
    stream,
    zoneIndex: 0,
    zoneName: stream === "watts" ? "Power" : "Cadence",
    zoneCount: 2,
    min,
    max: max ?? min,
  };
}

/**
 * Parse one step line produced by buildIntervalsWorkoutText, for example
 * "- Warm up 10m Z2 HR", "- 1km 4:30-4:45/km Pace", "- 10m 150-180w", or
 * "- Recovery 2m 90-95rpm". Returns null for anything outside that grammar.
 */
function parseBuilderStepLine(line: string): ParsedStepLine | null {
  let rest = line.trim().replace(/^[-*]\s*/, "").trim();
  if (!rest) return null;
  let kind: GarminWorkoutSimpleStepKind = "interval";
  for (const [cue, cueKind] of STEP_CUES) {
    if (rest.toLowerCase().startsWith(`${cue.toLowerCase()} `)) {
      kind = cueKind;
      rest = rest.slice(cue.length).trim();
      break;
    }
  }
  const tokens = rest.split(/\s+/).filter(Boolean);
  const durationToken = tokens.shift();
  if (!durationToken) return null;
  let duration = parseBuilderDuration(durationToken);
  if (!duration) return null;

  let remainder = tokens.join(" ").trim();
  let pressLap = false;
  if (/\bpress lap$/i.test(remainder)) {
    pressLap = true;
    remainder = remainder.replace(/\s*\bpress lap$/i, "").trim();
  }

  let target: GarminWorkoutTarget | undefined;
  if (remainder) {
    const hrZone = /^Z([1-5]) HR$/i.exec(remainder);
    const pace = /^(\d{1,2}:\d{2})(?:-(\d{1,2}:\d{2}))?\/km Pace$/i.exec(remainder);
    const watts = /^(\d+(?:\.\d+)?)(?:-(\d+(?:\.\d+)?))?w$/i.exec(remainder);
    const rpm = /^(\d+)(?:-(\d+))?rpm$/i.exec(remainder);
    if (hrZone) {
      target = { type: "heart_rate_zone", zone: Number(hrZone[1]) };
    } else if (pace) {
      const first = pace[1]!;
      const second = pace[2] ?? first;
      const toSeconds = (value: string) => {
        const [minutes, seconds] = value.split(":").map(Number);
        return (minutes ?? 0) * 60 + (seconds ?? 0);
      };
      target = {
        type: "pace",
        fastest: toSeconds(first) <= toSeconds(second) ? first : second,
        slowest: toSeconds(first) <= toSeconds(second) ? second : first,
      };
    } else if (watts) {
      target = customZoneTarget(
        "watts",
        Number(watts[1]),
        watts[2] !== undefined ? Number(watts[2]) : null,
      );
    } else if (rpm) {
      target = customZoneTarget(
        "cadence",
        Number(rpm[1]),
        rpm[2] !== undefined ? Number(rpm[2]) : null,
      );
    } else if (/^Zone \d+:/i.test(remainder)) {
      // Builder label for a custom stream without a native intervals.icu
      // target. Send the step without a target.
      target = undefined;
    } else {
      return null;
    }
  }

  if (pressLap) duration = { type: "lap_button" };
  return {
    kind,
    duration,
    ...(target ? { target } : {}),
  };
}

/**
 * Parse the intervals.icu workout text the workout builder saves in calendar
 * event descriptions into structured steps.
 */
export function parseStructuredWorkoutSteps(
  description: string | null | undefined,
): GarminWorkoutStep[] | null {
  const text = extractWorkoutTextFromDescription(description);
  if (!text) return null;
  const lines = text.split("\n").map((line) => line.trim());
  const steps: GarminWorkoutStep[] = [];
  let index = 0;
  while (index < lines.length) {
    const line = lines[index]!;
    index += 1;
    if (!line) continue;
    const repeat = /^(\d+)\s*x$/i.exec(line);
    if (repeat) {
      const times = Number(repeat[1]);
      const inner: GarminWorkoutSimpleStep[] = [];
      while (index < lines.length) {
        const next = lines[index]!.trim();
        if (!next) {
          index += 1;
          break;
        }
        if (/^\d+\s*x$/i.test(next)) break;
        const parsed = parseBuilderStepLine(next);
        if (!parsed) return null;
        inner.push(parsed);
        index += 1;
      }
      if (!Number.isInteger(times) || times < 1 || times > 20 || inner.length === 0) {
        return null;
      }
      steps.push({ kind: "repeat", times, steps: inner });
      continue;
    }
    const parsed = parseBuilderStepLine(line);
    if (!parsed) return null;
    steps.push(parsed);
  }
  return steps.length > 0 ? steps : null;
}

/**
 * Build a Wahoo-ready workout plan from a calendar event. Workout builder
 * events carry structured intervals.icu text and are parsed into steps;
 * readable event notes fall back to a saved workout in the local library with
 * the same name.
 */
export function workoutPlanFromCalendarEvent(
  event: Pick<
    CalendarEventSummary,
    "category" | "name" | "description" | "type" | "startDateLocal"
  >,
  library: readonly WorkoutLibraryEntry[],
  unitSystem: UnitSystem,
): CalendarWorkoutPlanResult {
  if (event.category !== "WORKOUT") {
    return {
      ok: false,
      message: "Only planned workouts can be sent to Wahoo.",
    };
  }
  const date = event.startDateLocal?.slice(0, 10) ?? "";
  if (!isValidDateKey(date)) {
    return {
      ok: false,
      message: "Add a date to this planned workout before sending it to Wahoo.",
    };
  }
  const name = event.name.trim().slice(0, 120) || "zone2.fyi workout";
  const sport = sportFromEventType(event.type);
  const steps = parseStructuredWorkoutSteps(event.description);
  if (steps) {
    const checked = workoutPlanSchema.safeParse({
      name,
      sport,
      scheduleDate: date,
      steps,
    });
    if (checked.success) {
      return { ok: true, plan: checked.data as GarminWorkoutPlan };
    }
  }

  const key = name.toLowerCase();
  const entry = library.find((item) => item.name.trim().toLowerCase() === key);
  if (entry) {
    const built = buildStoredWorkoutPlan(
      { ...entry.form, name, scheduleDate: date },
      unitSystem,
    );
    if (built.ok) {
      return {
        ok: true,
        plan: { ...built.plan, name, scheduleDate: date },
      };
    }
  }

  return {
    ok: false,
    message:
      "This planned workout has no structured steps that zone2.fyi can send to Wahoo. Rebuild it in the workout builder to send it.",
  };
}

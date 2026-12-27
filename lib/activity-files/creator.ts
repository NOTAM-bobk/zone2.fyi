import { haversineMeters } from "@/lib/activity-files/normalize";
import {
  ACTIVITY_SPORT_LABELS,
  type ExportActivity,
  type ExportPoint,
} from "@/lib/activity-files/export";
import { isValidDateKey } from "@/lib/date-keys";
import { parseDecimalInput, parseDurationInput } from "@/lib/tools";
import { displayDistanceToMeters, type UnitSystem } from "@/lib/units";

/**
 * Activity file creator logic. Turns the form values and a route drawn on the
 * map into the shared export model used by the FIT, GPX, TCX, and ICS writers.
 */

export const MAX_CREATOR_ROUTE_POINTS = 500;
export const MAX_CREATOR_DURATION_SECONDS = 7 * 86_400;
export const MAX_CREATOR_TITLE_LENGTH = 160;
export const MAX_CREATOR_NOTES_LENGTH = 1_000;
export const CREATOR_MAX_SAMPLES = 1_200;

export const CREATOR_SPORT_IDS = [
  "Run",
  "TrailRun",
  "Ride",
  "VirtualRide",
  "Swim",
  "Hike",
  "Walk",
  "WeightTraining",
  "Other",
] as const;
export type CreatorSportId = (typeof CREATOR_SPORT_IDS)[number];

export const CREATOR_SPORTS: readonly {
  id: CreatorSportId;
  label: string;
}[] = CREATOR_SPORT_IDS.map((id) => ({
  id,
  label: ACTIVITY_SPORT_LABELS[id] ?? id,
}));

export type CreatorRoutePoint = { lat: number; lon: number };

/** Round a route coordinate to about 0.1 m. */
export function roundRouteCoordinate(value: number): number {
  return Math.round(value * 1_000_000) / 1_000_000;
}

/** Total length of a route polyline in metres. */
export function routeDistanceMeters(
  route: readonly CreatorRoutePoint[],
): number {
  let total = 0;
  for (let index = 1; index < route.length; index += 1) {
    const before = route[index - 1]!;
    const after = route[index]!;
    total += haversineMeters(before.lat, before.lon, after.lat, after.lon);
  }
  return total;
}

function round(value: number, digits: number): number {
  const factor = 10 ** digits;
  return Math.round(value * factor) / factor;
}

export type CreatorActivityInput = {
  title: string;
  sport: CreatorSportId;
  startMs: number;
  /** Local wall-clock start in YYYY-MM-DDTHH:mm:ss form. */
  localStart: string;
  durationSeconds: number;
  /** Typed distance in metres, or null to use the route length. */
  distanceMeters: number | null;
  averageHeartRate: number | null;
  maxHeartRate: number | null;
  calories: number | null;
  notes: string | null;
  route: readonly CreatorRoutePoint[];
};

function routePosition(
  route: readonly CreatorRoutePoint[],
  cumulative: readonly number[],
  fraction: number,
): CreatorRoutePoint {
  const total = cumulative[cumulative.length - 1] ?? 0;
  const target = Math.min(1, Math.max(0, fraction)) * total;
  let index = 1;
  while (index < route.length - 1 && (cumulative[index] ?? 0) < target) {
    index += 1;
  }
  const before = route[index - 1]!;
  const after = route[index] ?? before;
  const segmentStart = cumulative[index - 1] ?? 0;
  const segmentEnd = cumulative[index] ?? segmentStart;
  const along =
    segmentEnd > segmentStart ? (target - segmentStart) / (segmentEnd - segmentStart) : 0;
  return {
    lat: before.lat + (after.lat - before.lat) * along,
    lon: before.lon + (after.lon - before.lon) * along,
  };
}

/**
 * Build an activity from user-entered details and a route. Samples are spaced
 * evenly over the duration so every output has a clean, steady pace: distance
 * is spread by time and the route is followed by distance fraction.
 */
export function buildCreatorActivity(
  input: CreatorActivityInput,
): ExportActivity {
  const durationSeconds = Math.max(1, Math.round(input.durationSeconds));
  const route = input.route.slice(0, MAX_CREATOR_ROUTE_POINTS);
  const routeLength = routeDistanceMeters(route);
  const hasRoute = route.length >= 2 && routeLength > 0;

  const cumulative: number[] = [0];
  if (hasRoute) {
    for (let index = 1; index < route.length; index += 1) {
      const before = route[index - 1]!;
      const after = route[index]!;
      cumulative.push(
        (cumulative[index - 1] ?? 0) +
          haversineMeters(before.lat, before.lon, after.lat, after.lon),
      );
    }
  }

  const typedDistance =
    input.distanceMeters !== null && input.distanceMeters > 0
      ? input.distanceMeters
      : null;
  const distanceMeters = typedDistance ?? (hasRoute ? routeLength : null);
  const speedMps =
    distanceMeters !== null && durationSeconds > 0
      ? round(distanceMeters / durationSeconds, 3)
      : null;
  const heartRate =
    input.averageHeartRate !== null
      ? Math.max(0, Math.min(255, Math.round(input.averageHeartRate)))
      : null;

  const step = Math.max(1, Math.ceil(durationSeconds / CREATOR_MAX_SAMPLES));
  const times: number[] = [];
  for (let second = 0; second < durationSeconds; second += step) {
    times.push(second);
  }
  times.push(durationSeconds);

  const points: ExportPoint[] = times.map((second) => {
    const fraction = second / durationSeconds;
    const position = hasRoute
      ? routePosition(route, cumulative, fraction)
      : null;
    return {
      timeMs: input.startMs + Math.round(second * 1_000),
      lat: position ? roundRouteCoordinate(position.lat) : null,
      lon: position ? roundRouteCoordinate(position.lon) : null,
      altitudeMeters: null,
      distanceMeters:
        distanceMeters !== null ? round(fraction * distanceMeters, 2) : null,
      speedMps,
      heartRate,
      cadence: null,
      powerWatts: null,
      temperatureC: null,
    };
  });

  return {
    title: input.title,
    sport: input.sport,
    startMs: input.startMs,
    localStart: input.localStart,
    durationSeconds,
    distanceMeters:
      distanceMeters !== null ? round(distanceMeters, 2) : null,
    averageHeartRate:
      input.averageHeartRate !== null ? Math.round(input.averageHeartRate) : null,
    maxHeartRate:
      input.maxHeartRate !== null ? Math.round(input.maxHeartRate) : null,
    averagePowerWatts: null,
    maxPowerWatts: null,
    calories:
      input.calories !== null && input.calories > 0
        ? Math.round(input.calories)
        : null,
    elevationGainMeters: null,
    notes: input.notes,
    points,
  };
}

/* -------------------------------------------------------------------------- */
/* Form parsing                                                               */
/* -------------------------------------------------------------------------- */

export type CreatorFormField =
  | "title"
  | "sport"
  | "date"
  | "time"
  | "duration"
  | "distance"
  | "averageHeartRate"
  | "maxHeartRate"
  | "calories"
  | "notes";

export type CreatorFormValues = {
  title: string;
  sport: string;
  dateKey: string;
  timeText: string;
  durationText: string;
  distanceText: string;
  averageHeartRateText: string;
  maxHeartRateText: string;
  caloriesText: string;
  notesText: string;
};

export type CreatorFormResult =
  | { ok: true; activity: ExportActivity; dateKey: string }
  | { ok: false; field: CreatorFormField; message: string };

/** Unix epoch ms for a local date (YYYY-MM-DD) and time (HH:mm), or null. */
export function creatorStartMs(
  dateKey: string,
  timeText: string,
): number | null {
  if (!isValidDateKey(dateKey)) return null;
  const match = /^([01]\d|2[0-3]):([0-5]\d)$/.exec(timeText.trim());
  if (!match) return null;
  const [year, month, day] = dateKey.split("-").map(Number);
  const ms = new Date(
    year!,
    month! - 1,
    day!,
    Number(match[1]),
    Number(match[2]),
    0,
    0,
  ).getTime();
  return Number.isFinite(ms) ? ms : null;
}

function parseOptionalHeartRate(value: string): number | null | "invalid" {
  const trimmed = value.trim();
  if (trimmed.length === 0) return null;
  const parsed = parseDecimalInput(trimmed);
  if (parsed === null || parsed < 30 || parsed > 250) return "invalid";
  return Math.round(parsed);
}

/** Validate the creator form and build the export activity when it is valid. */
export function buildCreatorActivityFromForm(
  values: CreatorFormValues,
  options: {
    unitSystem: UnitSystem;
    route: readonly CreatorRoutePoint[];
  },
): CreatorFormResult {
  const title = values.title.replace(/\s+/g, " ").trim();
  if (title.length === 0) {
    return { ok: false, field: "title", message: "Enter a title." };
  }
  if (title.length > MAX_CREATOR_TITLE_LENGTH) {
    return {
      ok: false,
      field: "title",
      message: `Keep the title to ${MAX_CREATOR_TITLE_LENGTH} characters or fewer.`,
    };
  }

  if (!CREATOR_SPORT_IDS.includes(values.sport as CreatorSportId)) {
    return { ok: false, field: "sport", message: "Choose a sport." };
  }
  const sport = values.sport as CreatorSportId;

  if (!isValidDateKey(values.dateKey)) {
    return { ok: false, field: "date", message: "Choose a valid date." };
  }
  const timeMatch = /^([01]\d|2[0-3]):([0-5]\d)$/.exec(values.timeText.trim());
  if (!timeMatch) {
    return {
      ok: false,
      field: "time",
      message: "Enter a start time like 07:00.",
    };
  }
  const timeText = `${timeMatch[1]}:${timeMatch[2]}`;
  const startMs = creatorStartMs(values.dateKey, timeText);
  if (startMs === null) {
    return { ok: false, field: "time", message: "Enter a valid date and time." };
  }

  const parsedDuration = parseDurationInput(values.durationText);
  if (parsedDuration === null) {
    return {
      ok: false,
      field: "duration",
      message: "Enter a duration like 45:00 or 45.",
    };
  }
  const durationSeconds = Math.round(parsedDuration);
  if (durationSeconds > MAX_CREATOR_DURATION_SECONDS) {
    return {
      ok: false,
      field: "duration",
      message: "Keep the duration to 7 days or less.",
    };
  }

  let distanceMeters: number | null = null;
  if (values.distanceText.trim().length > 0) {
    const parsedDistance = parseDecimalInput(values.distanceText);
    if (parsedDistance === null || parsedDistance <= 0) {
      return {
        ok: false,
        field: "distance",
        message: "Enter a distance greater than zero, or leave it empty.",
      };
    }
    distanceMeters = displayDistanceToMeters(parsedDistance, options.unitSystem);
  }

  const averageHeartRate = parseOptionalHeartRate(values.averageHeartRateText);
  if (averageHeartRate === "invalid") {
    return {
      ok: false,
      field: "averageHeartRate",
      message: "Enter an average heart rate from 30 to 250 bpm.",
    };
  }
  const maxHeartRate = parseOptionalHeartRate(values.maxHeartRateText);
  if (maxHeartRate === "invalid") {
    return {
      ok: false,
      field: "maxHeartRate",
      message: "Enter a max heart rate from 30 to 250 bpm.",
    };
  }
  if (
    averageHeartRate !== null &&
    maxHeartRate !== null &&
    maxHeartRate < averageHeartRate
  ) {
    return {
      ok: false,
      field: "maxHeartRate",
      message: "Max heart rate must be at least the average heart rate.",
    };
  }

  let calories: number | null = null;
  if (values.caloriesText.trim().length > 0) {
    const parsedCalories = parseDecimalInput(values.caloriesText);
    if (parsedCalories === null || parsedCalories <= 0 || parsedCalories > 20_000) {
      return {
        ok: false,
        field: "calories",
        message: "Enter calories from 1 to 20000, or leave the field empty.",
      };
    }
    calories = Math.round(parsedCalories);
  }

  const notes = values.notesText.trim();
  if (notes.length > MAX_CREATOR_NOTES_LENGTH) {
    return {
      ok: false,
      field: "notes",
      message: "Keep the notes to 1000 characters or fewer.",
    };
  }

  const route = options.route
    .filter(
      (point) =>
        Number.isFinite(point.lat) &&
        Number.isFinite(point.lon) &&
        point.lat >= -90 &&
        point.lat <= 90 &&
        point.lon >= -180 &&
        point.lon <= 180,
    )
    .slice(0, MAX_CREATOR_ROUTE_POINTS)
    .map((point) => ({
      lat: roundRouteCoordinate(point.lat),
      lon: roundRouteCoordinate(point.lon),
    }));

  const activity = buildCreatorActivity({
    title,
    sport,
    startMs,
    localStart: `${values.dateKey}T${timeText}:00`,
    durationSeconds,
    distanceMeters,
    averageHeartRate,
    maxHeartRate,
    calories,
    notes: notes.length > 0 ? notes : null,
    route,
  });

  return { ok: true, activity, dateKey: values.dateKey };
}

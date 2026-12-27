import { Encoder, Profile } from "@garmin/fitsdk";
import type { ParsedActivityFile } from "@/lib/activity-files/normalize";
import { formatDuration } from "@/lib/units";

/**
 * Browser-safe activity file export.
 *
 * One plain export model feeds four writers:
 * - FIT via Garmin's official FIT SDK encoder (for Strava, watches, apps)
 * - GPX 1.1 with Garmin TrackPointExtension (needs a GPS route)
 * - TCX TrainingCenterDatabase v2
 * - ICS calendar invite for the session
 *
 * Nothing here touches the network or Node-only APIs.
 */

export const EXPORT_FORMATS = ["fit", "gpx", "tcx"] as const;
export type ExportFormat = (typeof EXPORT_FORMATS)[number];
export const DOWNLOAD_FORMATS = ["fit", "gpx", "tcx", "ics"] as const;
export type DownloadFormat = (typeof DOWNLOAD_FORMATS)[number];

export type ExportFormatMeta = {
  label: string;
  /** Download button name for this output. */
  actionLabel: string;
  extension: string;
  mimeType: string;
};

export const EXPORT_FORMAT_META: Record<DownloadFormat, ExportFormatMeta> = {
  fit: {
    label: "FIT",
    actionLabel: "Download FIT",
    extension: "fit",
    mimeType: "application/octet-stream",
  },
  gpx: {
    label: "GPX",
    actionLabel: "Download GPX",
    extension: "gpx",
    mimeType: "application/gpx+xml",
  },
  tcx: {
    label: "TCX",
    actionLabel: "Download TCX",
    extension: "tcx",
    mimeType: "application/vnd.garmin.tcx+xml",
  },
  ics: {
    label: "Calendar",
    actionLabel: "Download calendar file",
    extension: "ics",
    mimeType: "text/calendar;charset=utf-8",
  },
};

/** App sport labels, shared by the creator form and the calendar file. */
export const ACTIVITY_SPORT_LABELS: Record<string, string> = {
  Run: "Run",
  TrailRun: "Trail run",
  Ride: "Ride",
  VirtualRide: "Virtual ride",
  Swim: "Swim",
  Hike: "Hike",
  Walk: "Walk",
  WeightTraining: "Strength",
  Other: "Other",
};

export function activitySportLabel(sport: string): string {
  return ACTIVITY_SPORT_LABELS[sport] ?? "Workout";
}

/** A problem that stops a file from being made. Messages are user-facing. */
export class ActivityExportError extends Error {
  constructor(
    readonly code: "no_gps" | "invalid_file" | "empty",
    message: string,
  ) {
    super(message);
    this.name = "ActivityExportError";
  }
}

export type ExportPoint = {
  /** Unix epoch milliseconds (UTC). */
  timeMs: number;
  lat: number | null;
  lon: number | null;
  altitudeMeters: number | null;
  distanceMeters: number | null;
  speedMps: number | null;
  heartRate: number | null;
  cadence: number | null;
  powerWatts: number | null;
  temperatureC: number | null;
};

export type ExportActivity = {
  title: string;
  /** App sport type, such as Run, TrailRun, Ride, VirtualRide, Swim. */
  sport: string;
  startMs: number;
  /** Local wall-clock start in YYYY-MM-DDTHH:mm:ss form. */
  localStart: string;
  durationSeconds: number;
  distanceMeters: number | null;
  averageHeartRate: number | null;
  maxHeartRate: number | null;
  averagePowerWatts: number | null;
  maxPowerWatts: number | null;
  calories: number | null;
  elevationGainMeters: number | null;
  notes: string | null;
  points: ExportPoint[];
};

/* -------------------------------------------------------------------------- */
/* Shared helpers                                                             */
/* -------------------------------------------------------------------------- */

function round(value: number, digits: number): number {
  const factor = 10 ** digits;
  return Math.round(value * factor) / factor;
}

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

function cleanText(value: string, maxLength: number): string {
  return value
    .replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g, "")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, maxLength);
}

function escapeXml(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&apos;");
}

function isoSeconds(ms: number): string {
  return new Date(ms).toISOString();
}

function finiteOrNull(value: number | null | undefined): number | null {
  return typeof value === "number" && Number.isFinite(value) ? value : null;
}

export function isValidExportCoordinate(
  lat: number | null | undefined,
  lon: number | null | undefined,
): boolean {
  return (
    typeof lat === "number" &&
    typeof lon === "number" &&
    Number.isFinite(lat) &&
    Number.isFinite(lon) &&
    lat >= -90 &&
    lat <= 90 &&
    lon >= -180 &&
    lon <= 180
  );
}

type WithGps<T> = T & { lat: number; lon: number };

function isGpsPoint<T extends { lat: number | null; lon: number | null }>(
  point: T,
): point is WithGps<T> {
  return isValidExportCoordinate(point.lat, point.lon);
}

/** Points that carry a valid latitude and longitude. */
export function gpsPoints<T extends { lat: number | null; lon: number | null }>(
  points: readonly T[],
): WithGps<T>[] {
  return points.filter(isGpsPoint);
}

export function countGpsPoints(
  points: readonly { lat: number | null; lon: number | null }[],
): number {
  return gpsPoints(points).length;
}

/** True when the activity has at least two points with a location. */
export function hasGpsTrack(
  activity: Pick<ExportActivity, "points">,
): boolean {
  return countGpsPoints(activity.points) >= 2;
}

function timedPoints(activity: ExportActivity): ExportPoint[] {
  const points = activity.points.filter((point) =>
    Number.isFinite(point.timeMs),
  );
  if (points.length === 0) {
    throw new ActivityExportError(
      "empty",
      "This activity has no recorded points, so there is nothing to save.",
    );
  }
  return points;
}

function positiveOrNull(value: number | null | undefined): number | null {
  const number = finiteOrNull(value);
  return number !== null && number > 0 ? number : null;
}

function averageOf(values: readonly number[]): number | null {
  return values.length > 0
    ? values.reduce((sum, value) => sum + value, 0) / values.length
    : null;
}

type FitSummary = {
  durationSeconds: number;
  endMs: number;
  distanceMeters: number | null;
  calories: number | null;
  elevationGainMeters: number | null;
  avgHeartRate: number | null;
  maxHeartRate: number | null;
  avgPowerWatts: number | null;
  maxPowerWatts: number | null;
  avgSpeedMps: number | null;
  maxSpeedMps: number | null;
};

/** Shared summary used by the FIT lap, session, and activity messages. */
function summarizeForFit(
  activity: ExportActivity,
  points: readonly ExportPoint[],
): FitSummary {
  const durationSeconds = Math.max(1, Math.round(activity.durationSeconds));
  const distanceMeters = positiveOrNull(activity.distanceMeters);
  const heartRates = points
    .map((point) => point.heartRate)
    .filter((value): value is number => finiteOrNull(value) !== null);
  const powers = points
    .map((point) => point.powerWatts)
    .filter((value): value is number => finiteOrNull(value) !== null);
  const speeds = points
    .map((point) => point.speedMps)
    .filter((value): value is number => finiteOrNull(value) !== null);
  const avgSpeedMps =
    distanceMeters !== null && durationSeconds > 0
      ? distanceMeters / durationSeconds
      : null;
  const maxSpeedMps =
    speeds.length > 0 ? Math.max(...speeds) : avgSpeedMps;
  const avgHeartRate =
    positiveOrNull(activity.averageHeartRate) ?? averageOf(heartRates);
  const maxHeartRate =
    positiveOrNull(activity.maxHeartRate) ??
    (heartRates.length > 0 ? Math.max(...heartRates) : null);
  const avgPowerWatts =
    positiveOrNull(activity.averagePowerWatts) ??
    (powers.length > 0 ? averageOf(powers) : null);
  const maxPowerWatts =
    positiveOrNull(activity.maxPowerWatts) ??
    (powers.length > 0 ? Math.max(...powers) : null);
  return {
    durationSeconds,
    endMs: activity.startMs + durationSeconds * 1_000,
    distanceMeters,
    calories: positiveOrNull(activity.calories),
    elevationGainMeters: positiveOrNull(activity.elevationGainMeters),
    avgHeartRate,
    maxHeartRate,
    avgPowerWatts,
    maxPowerWatts,
    avgSpeedMps,
    maxSpeedMps,
  };
}

/* -------------------------------------------------------------------------- */
/* GPX                                                                        */
/* -------------------------------------------------------------------------- */

const GPX_SPORT_TYPES: Record<string, string> = {
  Run: "running",
  TrailRun: "trail running",
  Ride: "cycling",
  VirtualRide: "cycling",
  Swim: "swimming",
  Hike: "hiking",
  Walk: "walking",
  WeightTraining: "strength training",
  Other: "other",
};

/** Write a GPX 1.1 track with Garmin heart-rate, cadence, and temperature extensions. */
export function writeGpxActivity(activity: ExportActivity): string {
  const points = timedPoints(activity).filter(isGpsPoint);
  if (points.length < 2) {
    throw new ActivityExportError(
      "no_gps",
      "This activity has no GPS route. GPX needs at least two points with a location. Choose FIT or TCX instead.",
    );
  }
  const title = cleanText(activity.title, 160) || "Activity";
  const sportType = GPX_SPORT_TYPES[activity.sport] ?? "other";

  const rows = points
    .map((point) => {
      const extensionParts: string[] = [];
      const trackPointExtension: string[] = [];
      if (finiteOrNull(point.heartRate) !== null) {
        trackPointExtension.push(
          `<gpxtpx:hr>${Math.round(point.heartRate!)}</gpxtpx:hr>`,
        );
      }
      if (finiteOrNull(point.cadence) !== null) {
        trackPointExtension.push(
          `<gpxtpx:cad>${Math.round(point.cadence!)}</gpxtpx:cad>`,
        );
      }
      if (finiteOrNull(point.temperatureC) !== null) {
        trackPointExtension.push(
          `<gpxtpx:atemp>${point.temperatureC!.toFixed(1)}</gpxtpx:atemp>`,
        );
      }
      if (trackPointExtension.length > 0) {
        extensionParts.push(
          `<gpxtpx:TrackPointExtension>${trackPointExtension.join("")}</gpxtpx:TrackPointExtension>`,
        );
      }
      if (finiteOrNull(point.powerWatts) !== null) {
        extensionParts.push(`<power>${Math.round(point.powerWatts!)}</power>`);
      }
      if (finiteOrNull(point.speedMps) !== null) {
        extensionParts.push(`<speed>${point.speedMps!.toFixed(3)}</speed>`);
      }

      const lines = [
        `      <trkpt lat="${point.lat.toFixed(7)}" lon="${point.lon.toFixed(7)}">`,
      ];
      if (finiteOrNull(point.altitudeMeters) !== null) {
        lines.push(`        <ele>${point.altitudeMeters!.toFixed(1)}</ele>`);
      }
      lines.push(`        <time>${isoSeconds(point.timeMs)}</time>`);
      if (extensionParts.length > 0) {
        lines.push(`        <extensions>${extensionParts.join("")}</extensions>`);
      }
      lines.push("      </trkpt>");
      return lines.join("\n");
    })
    .join("\n");

  return [
    '<?xml version="1.0" encoding="UTF-8"?>',
    '<gpx version="1.1" creator="zone2.fyi" xmlns="http://www.topografix.com/GPX/1/1" xmlns:gpxtpx="http://www.garmin.com/xmlschemas/TrackPointExtension/v1">',
    "  <metadata>",
    `    <name>${escapeXml(title)}</name>`,
    `    <time>${isoSeconds(activity.startMs)}</time>`,
    "  </metadata>",
    "  <trk>",
    `    <name>${escapeXml(title)}</name>`,
    `    <type>${escapeXml(sportType)}</type>`,
    "    <trkseg>",
    rows,
    "    </trkseg>",
    "  </trk>",
    "</gpx>",
    "",
  ].join("\n");
}

/* -------------------------------------------------------------------------- */
/* TCX                                                                        */
/* -------------------------------------------------------------------------- */

function tcxSport(sport: string): "Running" | "Biking" | "Other" {
  if (sport === "Run" || sport === "TrailRun") return "Running";
  if (sport === "Ride" || sport === "VirtualRide") return "Biking";
  return "Other";
}

function tcxNumber(value: number, digits = 2): string {
  return String(round(value, digits));
}

/** Write a TCX activity with one lap and one track. */
export function writeTcxActivity(activity: ExportActivity): string {
  const points = timedPoints(activity);
  const summary = summarizeForFit(activity, points);
  const title = cleanText(activity.title, 160) || "Activity";

  const trackpoints = points
    .map((point) => {
      const lines = ["          <Trackpoint>"];
      lines.push(`            <Time>${isoSeconds(point.timeMs)}</Time>`);
      if (isGpsPoint(point)) {
        lines.push(
          `            <Position><LatitudeDegrees>${point.lat.toFixed(7)}</LatitudeDegrees><LongitudeDegrees>${point.lon.toFixed(7)}</LongitudeDegrees></Position>`,
        );
      }
      if (finiteOrNull(point.altitudeMeters) !== null) {
        lines.push(
          `            <AltitudeMeters>${point.altitudeMeters!.toFixed(1)}</AltitudeMeters>`,
        );
      }
      if (finiteOrNull(point.distanceMeters) !== null) {
        lines.push(
          `            <DistanceMeters>${point.distanceMeters!.toFixed(2)}</DistanceMeters>`,
        );
      }
      if (finiteOrNull(point.heartRate) !== null) {
        lines.push(
          `            <HeartRateBpm><Value>${Math.round(point.heartRate!)}</Value></HeartRateBpm>`,
        );
      }
      if (finiteOrNull(point.cadence) !== null) {
        lines.push(`            <Cadence>${Math.round(point.cadence!)}</Cadence>`);
      }
      const extensionParts: string[] = [];
      if (finiteOrNull(point.speedMps) !== null) {
        extensionParts.push(
          `<Speed>${point.speedMps!.toFixed(3)}</Speed>`,
        );
      }
      if (finiteOrNull(point.powerWatts) !== null) {
        extensionParts.push(`<Watts>${Math.round(point.powerWatts!)}</Watts>`);
      }
      if (extensionParts.length > 0) {
        lines.push(
          `            <Extensions><TPX xmlns="http://www.garmin.com/xmlschemas/ActivityExtension/v2">${extensionParts.join("")}</TPX></Extensions>`,
        );
      }
      lines.push("          </Trackpoint>");
      return lines.join("\n");
    })
    .join("\n");

  const lapLines = [
    `      <Lap StartTime="${isoSeconds(activity.startMs)}">`,
    `        <TotalTimeSeconds>${tcxNumber(summary.durationSeconds, 2)}</TotalTimeSeconds>`,
  ];
  if (summary.distanceMeters !== null) {
    lapLines.push(
      `        <DistanceMeters>${tcxNumber(summary.distanceMeters, 2)}</DistanceMeters>`,
    );
  }
  if (summary.calories !== null) {
    lapLines.push(`        <Calories>${Math.round(summary.calories)}</Calories>`);
  }
  if (summary.avgHeartRate !== null) {
    lapLines.push(
      `        <AverageHeartRateBpm><Value>${Math.round(summary.avgHeartRate)}</Value></AverageHeartRateBpm>`,
    );
  }
  if (summary.maxHeartRate !== null) {
    lapLines.push(
      `        <MaximumHeartRateBpm><Value>${Math.round(summary.maxHeartRate)}</Value></MaximumHeartRateBpm>`,
    );
  }
  lapLines.push("        <Intensity>Active</Intensity>");
  lapLines.push("        <Track>");
  lapLines.push(trackpoints);
  lapLines.push("        </Track>");
  lapLines.push("      </Lap>");

  return [
    '<?xml version="1.0" encoding="UTF-8"?>',
    '<TrainingCenterDatabase xmlns="http://www.garmin.com/xmlschemas/TrainingCenterDatabase/v2">',
    "  <Activities>",
    `    <Activity Sport="${tcxSport(activity.sport)}">`,
    `      <Id>${isoSeconds(activity.startMs)}</Id>`,
    lapLines.join("\n"),
    `      <Notes>${escapeXml(title)}</Notes>`,
    "    </Activity>",
    "  </Activities>",
    "</TrainingCenterDatabase>",
    "",
  ].join("\n");
}

/* -------------------------------------------------------------------------- */
/* FIT                                                                        */
/* -------------------------------------------------------------------------- */

const FIT_EPOCH_MS = Date.UTC(1989, 11, 31);
const SEMICIRCLES_PER_DEGREE = 2 ** 31 / 180;

type FitMesg = Parameters<Encoder["writeMesg"]>[0];

function writeFitMesg(fit: Encoder, mesg: Record<string, unknown>): void {
  fit.writeMesg(mesg as unknown as FitMesg);
}

function fitSport(sport: string): { sport: string; subSport: string } {
  switch (sport) {
    case "Run":
      return { sport: "running", subSport: "generic" };
    case "TrailRun":
      return { sport: "running", subSport: "trail" };
    case "Ride":
      return { sport: "cycling", subSport: "generic" };
    case "VirtualRide":
      return { sport: "cycling", subSport: "virtualActivity" };
    case "Swim":
      return { sport: "swimming", subSport: "generic" };
    case "Hike":
      return { sport: "hiking", subSport: "generic" };
    case "Walk":
      return { sport: "walking", subSport: "generic" };
    case "WeightTraining":
      return { sport: "training", subSport: "strengthTraining" };
    default:
      return { sport: "generic", subSport: "generic" };
  }
}

/** FIT local date-time value: FIT epoch seconds from wall-clock parts read as UTC. */
function fitLocalTimestamp(localStart: string): number | null {
  const match =
    /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2}):(\d{2})$/.exec(localStart.trim());
  if (!match) return null;
  const ms = Date.UTC(
    Number(match[1]),
    Number(match[2]) - 1,
    Number(match[3]),
    Number(match[4]),
    Number(match[5]),
    Number(match[6]),
  );
  return Number.isFinite(ms) ? Math.round((ms - FIT_EPOCH_MS) / 1_000) : null;
}

/**
 * Encode a FIT activity with file_id, record, lap, session, and activity
 * messages. Uses Garmin's official FIT SDK encoder.
 */
export function writeFitActivity(activity: ExportActivity): Uint8Array {
  const points = timedPoints(activity);
  const summary = summarizeForFit(activity, points);
  const { sport, subSport } = fitSport(activity.sport);
  const start = new Date(activity.startMs);
  const end = new Date(summary.endMs);
  const localTimestamp = fitLocalTimestamp(activity.localStart);

  const hasAnyGps = points.some(isGpsPoint);
  const hasAltitude = points.some((point) => finiteOrNull(point.altitudeMeters) !== null);
  const hasDistance = points.some((point) => finiteOrNull(point.distanceMeters) !== null);
  const hasSpeed = points.some((point) => finiteOrNull(point.speedMps) !== null);
  const hasHeartRate = points.some((point) => finiteOrNull(point.heartRate) !== null);
  const hasCadence = points.some((point) => finiteOrNull(point.cadence) !== null);
  const hasPower = points.some((point) => finiteOrNull(point.powerWatts) !== null);
  const hasTemperature = points.some(
    (point) => finiteOrNull(point.temperatureC) !== null,
  );

  try {
    const fit = new Encoder();
    writeFitMesg(fit, {
      mesgNum: Profile.MesgNum.FILE_ID,
      type: "activity",
      manufacturer: "development",
      product: 1,
      timeCreated: start,
    });

    for (const point of points) {
      const record: Record<string, unknown> = {
        mesgNum: Profile.MesgNum.RECORD,
        timestamp: new Date(point.timeMs),
      };
      if (hasAnyGps) {
        record.positionLat = isGpsPoint(point)
          ? Math.round(point.lat * SEMICIRCLES_PER_DEGREE)
          : null;
        record.positionLong = isGpsPoint(point)
          ? Math.round(point.lon * SEMICIRCLES_PER_DEGREE)
          : null;
      }
      if (hasAltitude) {
        record.altitude =
          point.altitudeMeters !== null
            ? clamp(point.altitudeMeters, -500, 6_500)
            : null;
      }
      if (hasDistance) {
        record.distance =
          point.distanceMeters !== null && point.distanceMeters >= 0
            ? point.distanceMeters
            : null;
      }
      if (hasSpeed) {
        record.speed =
          point.speedMps !== null && point.speedMps >= 0
            ? clamp(point.speedMps, 0, 65.5)
            : null;
      }
      if (hasHeartRate) {
        record.heartRate =
          point.heartRate !== null
            ? clamp(Math.round(point.heartRate), 0, 255)
            : null;
      }
      if (hasCadence) {
        record.cadence =
          point.cadence !== null
            ? clamp(Math.round(point.cadence), 0, 255)
            : null;
      }
      if (hasPower) {
        record.power =
          point.powerWatts !== null
            ? clamp(Math.round(point.powerWatts), 0, 65_535)
            : null;
      }
      if (hasTemperature) {
        record.temperature =
          point.temperatureC !== null
            ? clamp(Math.round(point.temperatureC), -128, 127)
            : null;
      }
      writeFitMesg(fit, record);
    }

    const totals: Record<string, unknown> = {
      totalElapsedTime: summary.durationSeconds,
      totalTimerTime: summary.durationSeconds,
    };
    if (summary.distanceMeters !== null) {
      totals.totalDistance = summary.distanceMeters;
    }
    if (summary.calories !== null) {
      totals.totalCalories = clamp(Math.round(summary.calories), 0, 65_535);
    }
    if (summary.avgSpeedMps !== null) {
      totals.avgSpeed = clamp(summary.avgSpeedMps, 0, 65.5);
    }
    if (summary.maxSpeedMps !== null) {
      totals.maxSpeed = clamp(summary.maxSpeedMps, 0, 65.5);
    }
    if (summary.avgHeartRate !== null) {
      totals.avgHeartRate = clamp(Math.round(summary.avgHeartRate), 0, 255);
    }
    if (summary.maxHeartRate !== null) {
      totals.maxHeartRate = clamp(Math.round(summary.maxHeartRate), 0, 255);
    }
    if (summary.avgPowerWatts !== null) {
      totals.avgPower = clamp(Math.round(summary.avgPowerWatts), 0, 65_535);
    }
    if (summary.maxPowerWatts !== null) {
      totals.maxPower = clamp(Math.round(summary.maxPowerWatts), 0, 65_535);
    }
    if (summary.elevationGainMeters !== null) {
      totals.totalAscent = clamp(
        Math.round(summary.elevationGainMeters),
        0,
        65_535,
      );
    }

    writeFitMesg(fit, {
      mesgNum: Profile.MesgNum.LAP,
      event: "lap",
      eventType: "stop",
      startTime: start,
      timestamp: end,
      sport,
      subSport,
      ...totals,
    });

    writeFitMesg(fit, {
      mesgNum: Profile.MesgNum.SESSION,
      event: "session",
      eventType: "stop",
      trigger: "activityEnd",
      startTime: start,
      timestamp: end,
      sport,
      subSport,
      firstLapIndex: 0,
      numLaps: 1,
      ...totals,
    });

    const activityMessage: Record<string, unknown> = {
      mesgNum: Profile.MesgNum.ACTIVITY,
      event: "activity",
      eventType: "stop",
      timestamp: end,
      totalTimerTime: summary.durationSeconds,
      numSessions: 1,
      type: "manual",
    };
    if (localTimestamp !== null) {
      activityMessage.localTimestamp = localTimestamp;
    }
    writeFitMesg(fit, activityMessage);

    return fit.close();
  } catch (error) {
    if (error instanceof ActivityExportError) throw error;
    throw new ActivityExportError(
      "invalid_file",
      "The FIT file could not be made. Check the activity details and try again.",
    );
  }
}

/* -------------------------------------------------------------------------- */
/* ICS calendar file                                                          */
/* -------------------------------------------------------------------------- */

function icsEscape(value: string): string {
  return value
    .replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g, "")
    .replace(/\\/g, "\\\\")
    .replace(/\r\n|\r|\n/g, "\\n")
    .replace(/;/g, "\\;")
    .replace(/,/g, "\\,");
}

function icsUtc(ms: number): string {
  return new Date(ms)
    .toISOString()
    .replace(/[-:]/g, "")
    .replace(/\.\d{3}Z$/, "Z");
}

/** Fold a content line to 75 octets, continuing with a leading space. */
function foldIcsLine(line: string): string {
  const encoder = new TextEncoder();
  const parts: string[] = [];
  let current = "";
  let currentBytes = 0;
  let limit = 75;
  for (const char of line) {
    const size = encoder.encode(char).length;
    if (currentBytes + size > limit) {
      parts.push(current);
      current = char;
      currentBytes = size;
      limit = 74;
    } else {
      current += char;
      currentBytes += size;
    }
  }
  parts.push(current);
  return parts.join("\r\n ");
}

function fnv1a(value: string): number {
  let hash = 0x811c9dc5;
  for (let index = 0; index < value.length; index += 1) {
    hash ^= value.charCodeAt(index);
    hash = Math.imul(hash, 0x01000193);
  }
  return hash >>> 0;
}

function icsDistance(meters: number): string {
  if (meters < 1_000) return `${Math.round(meters)} m`;
  return `${Number((meters / 1_000).toFixed(2))} km`;
}

/** Write a one-event calendar invite for the activity. */
export function writeIcsActivity(
  activity: ExportActivity,
  now: Date = new Date(),
): string {
  const durationSeconds = Math.max(1, Math.round(activity.durationSeconds));
  const title = cleanText(activity.title, 160) || "Activity";
  const endMs = activity.startMs + durationSeconds * 1_000;
  const gps = gpsPoints(activity.points)[0];
  const uid = `activity-${activity.startMs.toString(36)}-${fnv1a(
    `${title}|${activity.startMs}|${durationSeconds}`,
  ).toString(36)}@zone2.fyi`;

  const description: string[] = [activitySportLabel(activity.sport)];
  if (finiteOrNull(activity.distanceMeters) !== null) {
    description.push(`Distance: ${icsDistance(activity.distanceMeters!)}`);
  }
  description.push(`Duration: ${formatDuration(durationSeconds)}`);
  if (finiteOrNull(activity.averageHeartRate) !== null) {
    description.push(
      `Average heart rate: ${Math.round(activity.averageHeartRate!)} bpm`,
    );
  }
  if (finiteOrNull(activity.maxHeartRate) !== null) {
    description.push(
      `Max heart rate: ${Math.round(activity.maxHeartRate!)} bpm`,
    );
  }
  if (finiteOrNull(activity.calories) !== null && activity.calories! > 0) {
    description.push(`Calories: ${Math.round(activity.calories!)}`);
  }
  const notes = activity.notes?.trim();
  if (notes) description.push(`Notes: ${notes}`);

  const lines = [
    "BEGIN:VCALENDAR",
    "VERSION:2.0",
    "PRODID:-//zone2.fyi//Activity file creator//EN",
    "CALSCALE:GREGORIAN",
    "METHOD:PUBLISH",
    "BEGIN:VEVENT",
    `UID:${uid}`,
    `DTSTAMP:${icsUtc(now.getTime())}`,
    `DTSTART:${icsUtc(activity.startMs)}`,
    `DTEND:${icsUtc(endMs)}`,
    `SUMMARY:${icsEscape(title)}`,
    `DESCRIPTION:${icsEscape(description.join("\n"))}`,
  ];
  if (gps) {
    lines.push(`GEO:${gps.lat.toFixed(6)};${gps.lon.toFixed(6)}`);
  }
  lines.push("END:VEVENT", "END:VCALENDAR");

  return `${lines.map(foldIcsLine).join("\r\n")}\r\n`;
}

/* -------------------------------------------------------------------------- */
/* File helpers                                                               */
/* -------------------------------------------------------------------------- */

/** URL-safe file base name from a title and local date, e.g. "morning-run-2026-12-27". */
export function activityFileBaseName(title: string, dateKey: string): string {
  const slug = cleanText(title, 160)
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 48)
    .replace(/-+$/g, "");
  const day = /^\d{4}-\d{2}-\d{2}$/.test(dateKey) ? `-${dateKey.trim()}` : "";
  return `${slug.length > 0 ? slug : "activity"}${day}`;
}

export function formatFileSize(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes < 0) return "0 B";
  if (bytes < 1_024) return `${Math.round(bytes)} B`;
  if (bytes < 1_048_576) {
    const kb = bytes / 1_024;
    return `${kb < 10 ? kb.toFixed(1) : Math.round(kb)} KB`;
  }
  return `${(bytes / 1_048_576).toFixed(1)} MB`;
}

/** Build the local calendar day from the activity's wall-clock start. */
function activityDateKey(activity: ExportActivity): string {
  const local = activity.localStart.slice(0, 10);
  if (/^\d{4}-\d{2}-\d{2}$/.test(local)) return local;
  return new Date(activity.startMs).toISOString().slice(0, 10);
}

export type WrittenActivityFile = {
  bytes: Uint8Array;
  fileName: string;
  mimeType: string;
  extension: string;
  label: string;
  format: DownloadFormat;
};

/** Write an activity in one of the download formats with its file name and type. */
export function writeActivityFile(
  activity: ExportActivity,
  format: DownloadFormat,
  options: { dateKey?: string; now?: Date } = {},
): WrittenActivityFile {
  const encoder = new TextEncoder();
  let bytes: Uint8Array;
  if (format === "fit") {
    bytes = writeFitActivity(activity);
  } else if (format === "gpx") {
    bytes = encoder.encode(writeGpxActivity(activity));
  } else if (format === "tcx") {
    bytes = encoder.encode(writeTcxActivity(activity));
  } else {
    bytes = encoder.encode(writeIcsActivity(activity, options.now));
  }
  const meta = EXPORT_FORMAT_META[format];
  const dateKey = options.dateKey ?? activityDateKey(activity);
  return {
    bytes,
    fileName: `${activityFileBaseName(activity.title, dateKey)}.${meta.extension}`,
    mimeType: meta.mimeType,
    extension: meta.extension,
    label: meta.label,
    format,
  };
}

/** Turn parsed activity data into the shared export model. */
export function activityFromParsedFile(
  parsed: ParsedActivityFile,
): ExportActivity {
  const startMs = Date.parse(parsed.startedAt);
  const streams = parsed.streams;
  const points: ExportPoint[] = [];
  for (let index = 0; index < streams.time.length; index += 1) {
    const time = streams.time[index];
    if (typeof time !== "number" || !Number.isFinite(time)) continue;
    points.push({
      timeMs: startMs + Math.round(time * 1_000),
      lat: streams.latitude[index] ?? null,
      lon: streams.longitude[index] ?? null,
      altitudeMeters: streams.altitude[index] ?? null,
      distanceMeters: streams.distance[index] ?? null,
      speedMps: streams.speed[index] ?? null,
      heartRate: streams.heartrate[index] ?? null,
      cadence: streams.cadence[index] ?? null,
      powerWatts: streams.watts[index] ?? null,
      temperatureC: streams.temp[index] ?? null,
    });
  }
  return {
    title: parsed.title,
    sport: parsed.sport,
    startMs,
    localStart: parsed.startedAtLocal,
    durationSeconds: parsed.durationSeconds,
    distanceMeters: parsed.distanceMeters,
    averageHeartRate: parsed.averageHeartRate,
    maxHeartRate: parsed.maxHeartRate,
    averagePowerWatts: parsed.averagePowerWatts,
    maxPowerWatts: parsed.maxPowerWatts,
    calories: parsed.calories,
    elevationGainMeters: parsed.elevationGainMeters,
    notes: null,
    points,
  };
}


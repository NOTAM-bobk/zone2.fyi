import type { ActivityStreams } from "@/lib/intervals/types";
import type { UnitSystem } from "@/lib/units";

export type RoutePoint = { latitude: number; longitude: number };

/** First GPS point in the streams, used as the place for weather. */
export function firstRoutePoint(
  streams: Pick<ActivityStreams, "latitude" | "longitude"> | null,
): RoutePoint | null {
  if (!streams) return null;
  for (let index = 0; index < streams.latitude.length; index += 1) {
    const latitude = streams.latitude[index];
    const longitude = streams.longitude[index];
    if (
      typeof latitude === "number" &&
      typeof longitude === "number" &&
      Number.isFinite(latitude) &&
      Number.isFinite(longitude) &&
      Math.abs(latitude) <= 90 &&
      Math.abs(longitude) <= 180
    ) {
      return { latitude, longitude };
    }
  }
  return null;
}

/* -------------------------------------------------------------------------- */
/* Colored route tracks                                                       */
/* -------------------------------------------------------------------------- */

export const ROUTE_COLOR_MODES = [
  "none",
  "pace",
  "heartrate",
  "elevation",
  "gradient",
  "cadence",
  "power",
] as const;
export type RouteColorMode = (typeof ROUTE_COLOR_MODES)[number];

export const ROUTE_COLOR_MODE_OPTIONS: readonly {
  value: RouteColorMode;
  label: string;
}[] = [
  { value: "none", label: "Single color" },
  { value: "pace", label: "Pace" },
  { value: "heartrate", label: "Heart rate" },
  { value: "elevation", label: "Elevation" },
  { value: "gradient", label: "Gradient" },
  { value: "cadence", label: "Cadence" },
  { value: "power", label: "Power" },
];

/** Number of color buckets; they map to `--zone-1` … `--zone-6`. */
export const ROUTE_COLOR_BUCKETS = 6;

export type ColoredRouteBucket = {
  bucket: number;
  from: number;
  to: number;
};

export type ColoredRouteRun = {
  bucket: number;
  points: [number, number][];
};

export type ColoredRoute = {
  mode: Exclude<RouteColorMode, "none">;
  /** Consecutive route segments that share a color bucket. */
  runs: ColoredRouteRun[];
  buckets: ColoredRouteBucket[];
  min: number;
  max: number;
  segmentCount: number;
};

type RawSegment = {
  index: number;
  from: [number, number];
  to: [number, number];
  value: number;
};

function validCoordinate(latitude: unknown, longitude: unknown): boolean {
  return (
    typeof latitude === "number" &&
    Number.isFinite(latitude) &&
    latitude >= -90 &&
    latitude <= 90 &&
    typeof longitude === "number" &&
    Number.isFinite(longitude) &&
    longitude >= -180 &&
    longitude <= 180
  );
}

function finiteValue(value: number | null | undefined): value is number {
  return typeof value === "number" && Number.isFinite(value);
}

/** Value used to color each sample, or null when the sample lacks data. */
function modeValue(
  mode: ColoredRoute["mode"],
  streams: ActivityStreams,
  index: number,
  previousIndex: number,
  unitSystem: UnitSystem,
): number | null {
  if (mode === "heartrate") {
    const hr = streams.heartrate[index];
    return finiteValue(hr) && hr >= 40 && hr <= 240 ? hr : null;
  }
  if (mode === "elevation") {
    const altitude = streams.altitude[index];
    return finiteValue(altitude) && altitude > -600 && altitude < 9_000
      ? unitSystem === "imperial"
        ? altitude * 3.280_84
        : altitude
      : null;
  }
  if (mode === "cadence") {
    const cadence = streams.cadence[index];
    return finiteValue(cadence) && cadence > 0 && cadence <= 260 ? cadence : null;
  }
  if (mode === "power") {
    const watts = streams.watts[index];
    return finiteValue(watts) && watts > 0 && watts <= 2_500 ? watts : null;
  }

  const timeNow = streams.time[index];
  const timeBefore = streams.time[previousIndex];
  const distanceNow = streams.distance[index];
  const distanceBefore = streams.distance[previousIndex];
  const timeDelta =
    finiteValue(timeNow) && finiteValue(timeBefore) ? timeNow - timeBefore : null;
  const distanceDelta =
    finiteValue(distanceNow) && finiteValue(distanceBefore)
      ? distanceNow - distanceBefore
      : null;

  if (mode === "gradient") {
    const altitudeNow = streams.altitude[index];
    const altitudeBefore = streams.altitude[previousIndex];
    if (
      !finiteValue(altitudeNow) ||
      !finiteValue(altitudeBefore) ||
      distanceDelta === null ||
      distanceDelta < 1
    ) {
      return null;
    }
    const gradient = ((altitudeNow - altitudeBefore) / distanceDelta) * 100;
    return Number.isFinite(gradient) && Math.abs(gradient) <= 35 ? gradient : null;
  }

  // Pace in seconds per kilometre, then converted to the display unit.
  const speed = streams.speed[index];
  let paceSecondsPerKm: number | null = null;
  if (finiteValue(speed) && speed > 0.6 && speed < 12) {
    paceSecondsPerKm = 1_000 / speed;
  } else if (distanceDelta !== null && distanceDelta > 0 && timeDelta !== null && timeDelta > 0) {
    paceSecondsPerKm = timeDelta / (distanceDelta / 1_000);
  }
  if (paceSecondsPerKm === null || paceSecondsPerKm < 150 || paceSecondsPerKm > 1_200) {
    return null;
  }
  return unitSystem === "imperial"
    ? paceSecondsPerKm * 1.609_344
    : paceSecondsPerKm;
}

/**
 * Split a GPS route into colored runs for the selected metric. Values are
 * grouped into six equal-width buckets between the 5th and 95th percentile
 * so GPS spikes do not wash out the colors. Returns null when the stream has
 * no usable data for the mode.
 */
export function buildColoredRoute(
  streams: ActivityStreams | null | undefined,
  mode: RouteColorMode,
  unitSystem: UnitSystem,
): ColoredRoute | null {
  if (!streams || mode === "none") return null;
  const count = streams.time.length;
  if (count < 2) return null;

  const segments: RawSegment[] = [];
  let previousIndex = -1;
  for (let index = 0; index < count; index += 1) {
    const latitude = streams.latitude[index];
    const longitude = streams.longitude[index];
    if (!validCoordinate(latitude, longitude)) continue;
    if (previousIndex >= 0) {
      const previousLatitude = streams.latitude[previousIndex] as number;
      const previousLongitude = streams.longitude[previousIndex] as number;
      if (latitude === previousLatitude && longitude === previousLongitude) {
        previousIndex = index;
        continue;
      }
      const value = modeValue(
        mode,
        streams,
        index,
        previousIndex,
        unitSystem,
      );
      if (value !== null) {
        segments.push({
          index,
          from: [previousLatitude, previousLongitude],
          to: [latitude as number, longitude as number],
          value,
        });
      }
    }
    previousIndex = index;
  }
  if (segments.length === 0) return null;

  const sorted = segments.map((segment) => segment.value).sort((a, b) => a - b);
  const low = sorted[Math.floor((sorted.length - 1) * 0.05)]!;
  const high = sorted[Math.ceil((sorted.length - 1) * 0.95)]!;
  const min = Math.min(low, high);
  const max = Math.max(low, high);
  const span = max - min;

  const bucketFor = (value: number): number => {
    if (!(span > 0)) return 0;
    const scaled = (value - min) / span;
    return Math.min(
      ROUTE_COLOR_BUCKETS - 1,
      Math.max(0, Math.floor(scaled * ROUTE_COLOR_BUCKETS)),
    );
  };

  const buckets: ColoredRouteBucket[] = [];
  if (span > 0) {
    for (let bucket = 0; bucket < ROUTE_COLOR_BUCKETS; bucket += 1) {
      buckets.push({
        bucket,
        from: min + (span * bucket) / ROUTE_COLOR_BUCKETS,
        to: min + (span * (bucket + 1)) / ROUTE_COLOR_BUCKETS,
      });
    }
  } else {
    // A constant metric has a single value, so show one legend entry.
    buckets.push({ bucket: 0, from: min, to: max });
  }

  const runs: ColoredRouteRun[] = [];
  let current: ColoredRouteRun | null = null;
  let previousSegmentIndex = -2;
  for (const segment of segments) {
    const bucket = bucketFor(segment.value);
    if (
      current &&
      current.bucket === bucket &&
      segment.index === previousSegmentIndex + 1
    ) {
      current.points.push(segment.to);
    } else {
      current = { bucket, points: [segment.from, segment.to] };
      runs.push(current);
    }
    previousSegmentIndex = segment.index;
  }

  return {
    mode,
    runs,
    buckets,
    min,
    max,
    segmentCount: segments.length,
  };
}

/** True when the stream has at least one usable value for the mode. */
export function hasRouteColorData(
  streams: ActivityStreams | null | undefined,
  mode: Exclude<RouteColorMode, "none">,
  unitSystem: UnitSystem,
): boolean {
  return buildColoredRoute(streams, mode, unitSystem) !== null;
}

function shortPace(seconds: number): string {
  const total = Math.max(0, Math.round(seconds));
  return `${Math.floor(total / 60)}:${String(total % 60).padStart(2, "0")}`;
}

/**
 * Label for one color bucket. The end buckets collect values below or above
 * the 5th–95th percentile range, so they read "≤" and "≥".
 */
function formatBucketRange(
  bucket: ColoredRouteBucket,
  format: (value: number) => string,
  unit = "",
): string {
  const suffix = unit ? ` ${unit}` : "";
  if (bucket.from === bucket.to) return `${format(bucket.from)}${suffix}`;
  if (bucket.bucket === 0) return `≤ ${format(bucket.to)}${suffix}`;
  if (bucket.bucket === ROUTE_COLOR_BUCKETS - 1) {
    return `≥ ${format(bucket.from)}${suffix}`;
  }
  return `${format(bucket.from)}–${format(bucket.to)}${suffix}`;
}

/** Legend range label for a color bucket, for example "5:00–5:10 /km". */
export function formatColoredRouteBucket(
  mode: ColoredRoute["mode"],
  bucket: ColoredRouteBucket,
  unitSystem: UnitSystem,
): string {
  switch (mode) {
    case "pace": {
      const suffix = ` /${unitSystem === "imperial" ? "mi" : "km"}`;
      if (bucket.from === bucket.to) return `${shortPace(bucket.from)}${suffix}`;
      if (bucket.bucket === 0) return `≤ ${shortPace(bucket.to)}${suffix}`;
      if (bucket.bucket === ROUTE_COLOR_BUCKETS - 1) {
        return `≥ ${shortPace(bucket.from)}${suffix}`;
      }
      return `${shortPace(bucket.from)}–${shortPace(bucket.to)}${suffix}`;
    }
    case "heartrate":
      return formatBucketRange(bucket, (value) => `${Math.round(value)}`, "bpm");
    case "elevation":
      return formatBucketRange(
        bucket,
        (value) => `${Math.round(value)}`,
        unitSystem === "imperial" ? "ft" : "m",
      );
    case "gradient":
      return formatBucketRange(bucket, (value) => `${value.toFixed(1)}%`);
    case "cadence":
      return formatBucketRange(bucket, (value) => `${Math.round(value)}`, "spm");
    case "power":
      return formatBucketRange(bucket, (value) => `${Math.round(value)}`, "W");
  }
}

/** Short name of the metric being colored, for the legend heading. */
export function routeColorModeLabel(mode: ColoredRoute["mode"]): string {
  return (
    ROUTE_COLOR_MODE_OPTIONS.find((option) => option.value === mode)?.label ??
    "Route"
  );
}

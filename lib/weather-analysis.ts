import { getSportGroup } from "@/lib/sports";
import {
  formatSpeed,
  formatTemperature,
  type UnitSystem,
} from "@/lib/units";
import type { ActivityWeather, HourlyForecastPoint } from "@/lib/weather";

/**
 * Pure weather analysis for outdoor training: wind components relative to a
 * route heading, heat and wind-chill stress, an outdoor suitability score,
 * best two-hour forecast windows, and a post-activity weather breakdown.
 * Nothing here fetches data, so every rule is deterministic and testable.
 */

export type OutdoorSport = "run" | "ride";
export type GeoPointLike = { latitude: number; longitude: number };

const RAD = Math.PI / 180;
const EARTH_RADIUS_METERS = 6_371_008.8;
const COMPASS_POINTS = ["N", "NE", "E", "SE", "S", "SW", "W", "NW"] as const;

/** Wind below this speed is treated as calm for wind-direction labels. */
export const CALM_WIND_MPS = 1;

export type WindComponentType = "headwind" | "tailwind" | "crosswind" | "calm";
export type CrosswindSide = "left" | "right" | "none";

export type WindComponents = {
  headwindMps: number;
  tailwindMps: number;
  /** Always positive; see crosswindSide for which side the wind comes from. */
  crosswindMps: number;
  crosswindSide: CrosswindSide;
  /** Wind-from direction minus heading, in degrees from -180 to 180. */
  relativeAngleDeg: number;
  type: WindComponentType;
};

export type RouteWindResult = {
  hasRoute: boolean;
  /** Number of route segments used. */
  samples: number;
  totalDistanceMeters: number;
  headwindPercent: number;
  tailwindPercent: number;
  crosswindPercent: number;
  calmPercent: number;
  /** Distance-weighted mean headwind across the whole route. */
  meanHeadwindMps: number;
  /** Distance-weighted mean tailwind across the whole route. */
  meanTailwindMps: number;
  meanCrosswindMps: number;
  /** Estimated time change in percent. Positive means slower. */
  estimatedImpactPercent: number;
};

export type ThermalStress =
  | "cold"
  | "cool"
  | "comfortable"
  | "warm"
  | "hot"
  | "very_hot";

export type ConditionsRating =
  | "ideal"
  | "good"
  | "marginal"
  | "poor"
  | "unsafe";

export type ConditionsInput = {
  temperatureC: number | null;
  feelsLikeC?: number | null;
  humidityPercent?: number | null;
  windSpeedMps?: number | null;
  windGustMps?: number | null;
  windDirectionDeg?: number | null;
  precipitationChancePercent?: number | null;
  precipitationMm?: number | null;
  summary?: string | null;
};

export type ConditionsAssessment = {
  score: number;
  rating: ConditionsRating;
  reasons: string[];
  summary: string;
};

export type HourlyPlanOptions = {
  nowMs?: number;
  /** IANA time zone used to group hours into local days. Defaults to UTC. */
  timeZone?: string | null;
  units?: UnitSystem;
};

export type ScoredHour = {
  time: string;
  timeMs: number;
  dateKey: string;
  hour: number;
  /** Local clock label for the start of the hour, e.g. "07:00". */
  label: string;
  temperatureC: number;
  feelsLikeC: number | null;
  windSpeedMps: number | null;
  windGustMps: number | null;
  precipitationChancePercent: number | null;
  precipitationMm: number | null;
  summary: string;
  assessment: ConditionsAssessment;
};

export type TrainingWindowOptions = {
  /** Length of the window in whole hours. Defaults to 2. */
  windowHours?: number;
  /** Earliest local start hour. Defaults to 5. */
  minHour?: number;
  /** Latest local end hour. A window must finish by this hour. Defaults to 22. */
  maxHour?: number;
  /** Best windows kept per day. Defaults to 1. */
  perDay?: number;
};

export type TrainingWindow = {
  dateKey: string;
  startTime: string;
  endTime: string;
  startLabel: string;
  endLabel: string;
  score: number;
  rating: ConditionsRating;
  summary: string;
  reasons: string[];
  hours: ScoredHour[];
};

export type ForecastPlanOptions = HourlyPlanOptions & TrainingWindowOptions;

export type ForecastDayPlan = {
  dateKey: string;
  hours: ScoredHour[];
  windows: TrainingWindow[];
  bestWindow: TrainingWindow | null;
  highTemperatureC: number | null;
  lowTemperatureC: number | null;
  maxPrecipitationChancePercent: number | null;
  maxWindSpeedMps: number | null;
};

export type ActivityWeatherAnalysis = {
  sport: OutdoorSport | null;
  perceivedTemperatureC: number | null;
  thermalStress: ThermalStress | null;
  routeWind: RouteWindResult | null;
  routeBearingDeg: number | null;
  /** Plain words for the wind on the route, or null when there is no route. */
  windEffect: string | null;
  estimatedImpactPercent: number | null;
  heatStressNote: string | null;
  notes: string[];
  summary: string;
};

export const CONDITIONS_RATING_LABELS: Record<ConditionsRating, string> = {
  ideal: "Ideal",
  good: "Good",
  marginal: "Marginal",
  poor: "Poor",
  unsafe: "Unsafe",
};

export const THERMAL_STRESS_LABELS: Record<ThermalStress, string> = {
  cold: "Cold",
  cool: "Cool",
  comfortable: "Comfortable",
  warm: "Warm",
  hot: "Hot",
  very_hot: "Very hot",
};

/** Rough time change per m/s of headwind or tailwind, as a fraction. */
export const WIND_TIME_FACTORS: Record<
  OutdoorSport,
  { head: number; tail: number }
> = {
  run: { head: 0.015, tail: 0.008 },
  ride: { head: 0.028, tail: 0.012 },
};

const COMFORT_BAND: Record<OutdoorSport, { low: number; high: number }> = {
  run: { low: 4, high: 17 },
  ride: { low: 9, high: 23 },
};

const WIND_COMFORT_MPS: Record<OutdoorSport, number> = {
  run: 5.5,
  ride: 4.5,
};

/** Penalty per m/s of wind above the comfort speed. */
const WIND_PENALTY_PER_MPS: Record<OutdoorSport, number> = {
  run: 3.5,
  ride: 4,
};

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

function round(value: number, digits = 1): number {
  const factor = 10 ** digits;
  return Math.round(value * factor) / factor;
}

function normalizeDegrees(value: number): number {
  return ((value % 360) + 360) % 360;
}

function finiteOrNull(value: number | null | undefined): number | null {
  return typeof value === "number" && Number.isFinite(value) ? value : null;
}

export function isValidGeoPoint(point: {
  latitude: number | null | undefined;
  longitude: number | null | undefined;
}): point is GeoPointLike {
  return (
    typeof point.latitude === "number" &&
    Number.isFinite(point.latitude) &&
    Math.abs(point.latitude) <= 90 &&
    typeof point.longitude === "number" &&
    Number.isFinite(point.longitude) &&
    Math.abs(point.longitude) <= 180
  );
}

/** Great-circle distance in metres between two points. */
export function geoDistanceMeters(a: GeoPointLike, b: GeoPointLike): number {
  const dLat = (b.latitude - a.latitude) * RAD;
  const dLng = (b.longitude - a.longitude) * RAD;
  const lat1 = a.latitude * RAD;
  const lat2 = b.latitude * RAD;
  const h =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(lat1) * Math.cos(lat2) * Math.sin(dLng / 2) ** 2;
  return (
    2 *
    EARTH_RADIUS_METERS *
    Math.asin(Math.min(1, Math.sqrt(Math.max(0, h))))
  );
}

/** Initial compass bearing from one point to another, 0 = north, clockwise. */
export function bearingDegrees(from: GeoPointLike, to: GeoPointLike): number {
  const lat1 = from.latitude * RAD;
  const lat2 = to.latitude * RAD;
  const dLng = (to.longitude - from.longitude) * RAD;
  const y = Math.sin(dLng) * Math.cos(lat2);
  const x =
    Math.cos(lat1) * Math.sin(lat2) -
    Math.sin(lat1) * Math.cos(lat2) * Math.cos(dLng);
  if (x === 0 && y === 0) return 0;
  return normalizeDegrees(Math.atan2(y, x) / RAD);
}

/** Short 8-point compass label for a bearing or wind-from direction. */
export function bearingLabel(degrees: number): string {
  const index = Math.round(normalizeDegrees(degrees) / 45) % 8;
  return COMPASS_POINTS[index] ?? "N";
}

/** Signed difference in degrees from -180 to 180. */
export function circularDeltaDegrees(degrees: number): number {
  const wrapped = ((((degrees + 180) % 360) + 360) % 360) - 180;
  return wrapped === -180 ? 180 : wrapped;
}

/**
 * Split wind into headwind, tailwind, and crosswind parts for a heading.
 * `windDirectionDeg` is the direction the wind comes from. A positive
 * crosswind side is a wind from the rider's right.
 */
export function windComponents(
  windSpeedMps: number,
  windDirectionDeg: number,
  headingDeg: number,
): WindComponents {
  const speed = Number.isFinite(windSpeedMps)
    ? Math.max(0, windSpeedMps)
    : 0;
  const relative = circularDeltaDegrees(windDirectionDeg - headingDeg);
  const along = speed * Math.cos(relative * RAD);
  const cross = speed * Math.sin(relative * RAD);
  const headwindMps = Math.max(0, along);
  const tailwindMps = Math.max(0, -along);
  const crosswindMps = Math.abs(cross);
  const crosswindSide: CrosswindSide =
    cross > 0.05 ? "right" : cross < -0.05 ? "left" : "none";
  let type: WindComponentType = "calm";
  if (speed >= CALM_WIND_MPS) {
    if (headwindMps >= crosswindMps && headwindMps > 0) type = "headwind";
    else if (tailwindMps >= crosswindMps && tailwindMps > 0)
      type = "tailwind";
    else type = "crosswind";
  }
  return {
    headwindMps: round(headwindMps, 2),
    tailwindMps: round(tailwindMps, 2),
    crosswindMps: round(crosswindMps, 2),
    crosswindSide,
    relativeAngleDeg: round(relative, 1),
    type,
  };
}

/** Whole-number percentage shares that always add up to 100. */
export function largestRemainderPercents(weights: readonly number[]): number[] {
  const safe = weights.map((value) =>
    Number.isFinite(value) && value > 0 ? value : 0,
  );
  const total = safe.reduce((sum, value) => sum + value, 0);
  if (!(total > 0)) return safe.map(() => 0);
  const raw = safe.map((value) => (value / total) * 100);
  const floors = raw.map((value) => Math.floor(value));
  let remaining = 100 - floors.reduce((sum, value) => sum + value, 0);
  const order = raw
    .map((value, index) => ({ index, fraction: value - Math.floor(value) }))
    .sort((a, b) => b.fraction - a.fraction || a.index - b.index);
  for (let cursor = 0; cursor < order.length && remaining > 0; cursor += 1) {
    const entry = order[cursor]!;
    floors[entry.index] = (floors[entry.index] ?? 0) + 1;
    remaining -= 1;
  }
  return floors;
}

function emptyRouteWind(): RouteWindResult {
  return {
    hasRoute: false,
    samples: 0,
    totalDistanceMeters: 0,
    headwindPercent: 0,
    tailwindPercent: 0,
    crosswindPercent: 0,
    calmPercent: 0,
    meanHeadwindMps: 0,
    meanTailwindMps: 0,
    meanCrosswindMps: 0,
    estimatedImpactPercent: 0,
  };
}

/** Overall travel bearing of a route: start-to-end when long, else mean. */
export function overallRouteBearing(
  points: readonly GeoPointLike[],
): number | null {
  const valid = points.filter(isValidGeoPoint);
  if (valid.length < 2) return null;
  const first = valid[0]!;
  const last = valid[valid.length - 1]!;
  if (geoDistanceMeters(first, last) >= 200) {
    return round(bearingDegrees(first, last), 1);
  }
  let x = 0;
  let y = 0;
  for (let index = 1; index < valid.length; index += 1) {
    const a = valid[index - 1]!;
    const b = valid[index]!;
    const distance = geoDistanceMeters(a, b);
    if (distance < 2) continue;
    const bearing = bearingDegrees(a, b) * RAD;
    x += Math.sin(bearing) * distance;
    y += Math.cos(bearing) * distance;
  }
  if (x === 0 && y === 0) return null;
  return round(normalizeDegrees(Math.atan2(x, y) / RAD), 1);
}

/**
 * Work out how the wind acted on a GPS route: the share of distance with a
 * headwind, tailwind, crosswind, or calm air, plus an estimated time change
 * when the wind is steady for the whole route.
 */
export function analyzeRouteWind(
  points: readonly GeoPointLike[],
  windSpeedMps: number | null,
  windDirectionDeg: number | null,
  sport: OutdoorSport = "run",
): RouteWindResult {
  const valid = points.filter(isValidGeoPoint);
  if (
    valid.length < 2 ||
    finiteOrNull(windSpeedMps) === null ||
    finiteOrNull(windDirectionDeg) === null
  ) {
    return emptyRouteWind();
  }
  const speed = Math.max(0, windSpeedMps as number);
  const direction = windDirectionDeg as number;

  let total = 0;
  let samples = 0;
  let calmDistance = 0;
  let headDistance = 0;
  let tailDistance = 0;
  let crossDistance = 0;
  let weightedHead = 0;
  let weightedTail = 0;
  let weightedCross = 0;

  for (let index = 1; index < valid.length; index += 1) {
    const a = valid[index - 1]!;
    const b = valid[index]!;
    const distance = geoDistanceMeters(a, b);
    // Skip standing still and GPS jumps so one bad point cannot skew the route.
    if (distance < 2 || distance > 25_000) continue;
    const heading = bearingDegrees(a, b);
    const parts = windComponents(speed, direction, heading);
    samples += 1;
    total += distance;
    if (parts.type === "calm") {
      // Still air: no wind component counts toward the time estimate.
      calmDistance += distance;
      continue;
    }
    if (parts.type === "headwind") headDistance += distance;
    else if (parts.type === "tailwind") tailDistance += distance;
    else crossDistance += distance;
    weightedHead += distance * parts.headwindMps;
    weightedTail += distance * parts.tailwindMps;
    weightedCross += distance * parts.crosswindMps;
  }

  if (!(total > 0)) return emptyRouteWind();

  const [headwindPercent, tailwindPercent, crosswindPercent, calmPercent] =
    largestRemainderPercents([
      headDistance,
      tailDistance,
      crossDistance,
      calmDistance,
    ]);
  const meanHeadwind = weightedHead / total;
  const meanTailwind = weightedTail / total;
  const meanCrosswind = weightedCross / total;
  const factors = WIND_TIME_FACTORS[sport];
  const impact = clamp(
    100 * (factors.head * meanHeadwind - factors.tail * meanTailwind),
    -25,
    35,
  );

  return {
    hasRoute: true,
    samples,
    totalDistanceMeters: Math.round(total),
    headwindPercent: headwindPercent ?? 0,
    tailwindPercent: tailwindPercent ?? 0,
    crosswindPercent: crosswindPercent ?? 0,
    calmPercent: calmPercent ?? 0,
    meanHeadwindMps: round(meanHeadwind, 2),
    meanTailwindMps: round(meanTailwind, 2),
    meanCrosswindMps: round(meanCrosswind, 2),
    estimatedImpactPercent: round(impact, 1),
  };
}

/** NWS heat index in °C, or null outside warm and humid conditions. */
export function heatIndexC(
  temperatureC: number,
  humidityPercent: number,
): number | null {
  if (
    !Number.isFinite(temperatureC) ||
    !Number.isFinite(humidityPercent) ||
    temperatureC < 26.7 ||
    humidityPercent < 40
  ) {
    return null;
  }
  const t = (temperatureC * 9) / 5 + 32;
  const r = clamp(humidityPercent, 0, 100);
  const indexF =
    -42.379 +
    2.049_015_23 * t +
    10.143_331_27 * r -
    0.224_755_41 * t * r -
    0.006_837_83 * t * t -
    0.054_817_17 * r * r +
    0.001_228_74 * t * t * r +
    0.000_852_82 * t * r * r -
    0.000_001_99 * t * t * r * r;
  return round(((indexF - 32) * 5) / 9, 1);
}

/** NWS wind chill in °C, or null outside cold and windy conditions. */
export function windChillC(
  temperatureC: number,
  windSpeedMps: number,
): number | null {
  if (
    !Number.isFinite(temperatureC) ||
    !Number.isFinite(windSpeedMps) ||
    temperatureC > 10 ||
    windSpeedMps < 1.34
  ) {
    return null;
  }
  const t = (temperatureC * 9) / 5 + 32;
  const vMph = windSpeedMps * 2.236_936;
  const chillF =
    35.74 +
    0.6215 * t -
    35.75 * vMph ** 0.16 +
    0.4275 * t * vMph ** 0.16;
  return round(((chillF - 32) * 5) / 9, 1);
}

/**
 * Feels-like temperature. Uses a provider value when present; otherwise heat
 * index in hot humid air, wind chill in cold windy air, or the air
 * temperature.
 */
export function apparentTemperatureC(input: {
  temperatureC: number;
  feelsLikeC?: number | null;
  humidityPercent?: number | null;
  windSpeedMps?: number | null;
}): number {
  const provided = finiteOrNull(input.feelsLikeC);
  if (provided !== null) return round(provided, 1);
  const temp = input.temperatureC;
  const humidity = finiteOrNull(input.humidityPercent);
  const wind = finiteOrNull(input.windSpeedMps);
  if (humidity !== null) {
    const index = heatIndexC(temp, humidity);
    if (index !== null) return round(Math.max(temp, index), 1);
  }
  if (wind !== null) {
    const chill = windChillC(temp, wind);
    if (chill !== null) return round(chill, 1);
  }
  return round(temp, 1);
}

export function classifyThermal(perceivedC: number): ThermalStress {
  if (perceivedC < 0) return "cold";
  if (perceivedC < 10) return "cool";
  if (perceivedC < 20) return "comfortable";
  if (perceivedC < 27) return "warm";
  if (perceivedC < 34) return "hot";
  return "very_hot";
}

export function conditionsRatingForScore(score: number): ConditionsRating {
  if (score >= 80) return "ideal";
  if (score >= 62) return "good";
  if (score >= 42) return "marginal";
  if (score >= 20) return "poor";
  return "unsafe";
}

function sportNoun(sport: OutdoorSport): string {
  return sport === "ride" ? "ride" : "run";
}

function ratingSummary(rating: ConditionsRating, sport: OutdoorSport): string {
  const noun = sportNoun(sport);
  switch (rating) {
    case "ideal":
      return `Ideal for a ${noun}.`;
    case "good":
      return `Good for a ${noun}.`;
    case "marginal":
      return `Workable for a ${noun}, with some trade-offs.`;
    case "poor":
      return `Poor for a ${noun}. Pick another time or train indoors.`;
    case "unsafe":
      return `Unsafe for a ${noun}. Move indoors or pick another time.`;
  }
}

/**
 * Score the weather for an outdoor run or ride. The score starts at 100 and
 * loses points for temperatures outside the sport's comfort band, rain,
 * wind, and gusts. Thunderstorms or extreme values make the conditions
 * unsafe.
 */
export function assessConditions(
  conditions: ConditionsInput,
  sport: OutdoorSport,
  units: UnitSystem = "metric",
): ConditionsAssessment {
  let score = 100;
  const negatives: string[] = [];
  const positives: string[] = [];

  const temp = finiteOrNull(conditions.temperatureC);
  const humidity = finiteOrNull(conditions.humidityPercent);
  const windRaw = finiteOrNull(conditions.windSpeedMps);
  const wind = windRaw === null ? null : Math.max(0, windRaw);
  const gustRaw = finiteOrNull(conditions.windGustMps);
  const gust = gustRaw === null ? null : Math.max(0, gustRaw);
  const chanceRaw = finiteOrNull(conditions.precipitationChancePercent);
  const chance = chanceRaw === null ? null : clamp(chanceRaw, 0, 100);
  const rainMmRaw = finiteOrNull(conditions.precipitationMm);
  const rainMm = rainMmRaw === null ? null : Math.max(0, rainMmRaw);
  const summaryText = (conditions.summary ?? "").toLowerCase();
  const thunder = /thunder|lightning|hail/.test(summaryText);

  const band = COMFORT_BAND[sport];
  let perceived: number | null = null;
  if (temp !== null) {
    perceived = apparentTemperatureC({
      temperatureC: temp,
      feelsLikeC: conditions.feelsLikeC ?? null,
      humidityPercent: humidity,
      windSpeedMps: wind,
    });
    if (perceived < band.low) {
      const gap = band.low - perceived;
      score -= gap <= 8 ? gap * 3 : 24 + (gap - 8) * 6;
      if (gap >= 2) {
        negatives.push(
          `Cold, feels like ${formatTemperature(perceived, units)}`,
        );
      }
    } else if (perceived > band.high) {
      const gap = perceived - band.high;
      score -= gap <= 8 ? gap * 3.5 : 28 + (gap - 8) * 7;
      if (gap >= 2) {
        negatives.push(
          `Hot, feels like ${formatTemperature(perceived, units)}`,
        );
      }
    }
    if (perceived >= 20 && humidity !== null && humidity >= 70) {
      score -= Math.min(12, (humidity - 70) * 0.35);
      if (humidity >= 80) negatives.push("Very humid");
    }
    if (perceived >= 36 || perceived <= -12) {
      score -= 25;
      if (perceived >= 36) negatives.push("Dangerous heat");
      else negatives.push("Dangerous cold");
    }
  }

  let rainReasonAdded = false;
  if (chance !== null) {
    if (chance >= 80) {
      score -= 42;
      negatives.push(`Rain very likely (${Math.round(chance)}%)`);
      rainReasonAdded = true;
    } else if (chance >= 60) {
      score -= 30;
      negatives.push(`Rain likely (${Math.round(chance)}%)`);
      rainReasonAdded = true;
    } else if (chance >= 40) {
      score -= 18;
      negatives.push(`Rain possible (${Math.round(chance)}%)`);
      rainReasonAdded = true;
    } else if (chance >= 30) {
      score -= 8;
      negatives.push(`Chance of rain (${Math.round(chance)}%)`);
      rainReasonAdded = true;
    } else if (chance >= 20) {
      score -= 4;
    }
  }
  if (rainMm !== null && rainMm > 0) {
    if (rainMm >= 2) score -= 10;
    else if (rainMm >= 0.5) score -= 4;
    if (!rainReasonAdded && rainMm >= 0.5) {
      negatives.push("Rain at times");
    }
  }

  const windComfort = WIND_COMFORT_MPS[sport];
  if (wind !== null && wind > windComfort) {
    const excess = wind - windComfort;
    // Strong wind gets harsher above 4 m/s over the comfort speed.
    score -= Math.min(
      48,
      excess * WIND_PENALTY_PER_MPS[sport] + Math.max(0, excess - 4) * 4,
    );
    if (excess >= 1.5) {
      negatives.push(
        `${sport === "ride" ? "Windy" : "Breezy"} (${formatSpeed(wind, units)})`,
      );
    }
  }
  if (gust !== null && gust > windComfort + 3.5) {
    const excess = gust - (windComfort + 3.5);
    score -= Math.min(
      42,
      excess * 2.8 + Math.max(0, excess - 4) * 4,
    );
    if (excess >= 1.5) {
      negatives.push(`Strong gusts (${formatSpeed(gust, units)})`);
    }
  }
  const dangerousGust = sport === "ride" ? 18 : 20;
  if (gust !== null && gust >= dangerousGust) {
    score -= 15;
    negatives.push("Dangerous gusts");
  }

  if (temp !== null && perceived !== null) {
    if (perceived >= band.low && perceived <= band.high) {
      positives.push(`Mild (${formatTemperature(temp, units)})`);
    }
    if (wind === null || wind <= windComfort * 0.6) {
      positives.push("Light wind");
    }
    if (
      (chance !== null && chance < 20) ||
      (chance === null && (rainMm === null || rainMm === 0))
    ) {
      positives.push("Dry");
    }
  } else if (wind === null || wind <= windComfort * 0.6) {
    positives.push("Light wind");
  }

  if (thunder) {
    score = 0;
    negatives.unshift("Thunderstorms possible");
  }
  const finalScore = clamp(Math.round(score), 0, 100);
  const rating: ConditionsRating = thunder
    ? "unsafe"
    : conditionsRatingForScore(finalScore);
  const reasons = [
    ...negatives,
    ...positives.filter(
      (text) => !negatives.some((item) => item.startsWith(text.split(" ")[0]!)),
    ),
  ].slice(0, 4);
  if (reasons.length === 0) reasons.push("No major weather limits");

  return {
    score: finalScore,
    rating,
    reasons,
    summary: ratingSummary(rating, sport),
  };
}

function localDateParts(
  iso: string,
  timeZone: string | null | undefined,
): { dateKey: string; hour: number } | null {
  const date = new Date(iso);
  if (!Number.isFinite(date.getTime())) return null;
  const zone = timeZone && timeZone.trim() ? timeZone : "UTC";
  try {
    const parts = new Intl.DateTimeFormat("en-CA", {
      timeZone: zone,
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
      hour: "2-digit",
      hourCycle: "h23",
    }).formatToParts(date);
    let year = "";
    let month = "";
    let day = "";
    let hourText = "";
    for (const part of parts) {
      if (part.type === "year") year = part.value;
      else if (part.type === "month") month = part.value;
      else if (part.type === "day") day = part.value;
      else if (part.type === "hour") hourText = part.value;
    }
    const hour = Number(hourText) % 24;
    if (!year || !month || !day || !Number.isFinite(hour)) return null;
    return { dateKey: `${year}-${month}-${day}`, hour };
  } catch {
    // Unknown IANA zone: fall back to UTC instead of failing the request.
    if (zone !== "UTC") return localDateParts(iso, "UTC");
    return null;
  }
}

function hourLabel(hour: number): string {
  return `${String(hour).padStart(2, "0")}:00`;
}

/**
 * Score each forecast hour for an outdoor run or ride, with hours grouped
 * into local calendar days in the requested time zone.
 */
export function scoreHourlyForecast(
  points: readonly HourlyForecastPoint[],
  sport: OutdoorSport,
  options: HourlyPlanOptions = {},
): ScoredHour[] {
  const units = options.units ?? "metric";
  const nowMs = finiteOrNull(options.nowMs);
  const seen = new Set<number>();
  const scored: ScoredHour[] = [];
  for (const point of points) {
    const timeMs = Date.parse(point.time);
    if (!Number.isFinite(timeMs) || seen.has(timeMs)) continue;
    // Drop hours that already finished.
    if (nowMs !== null && timeMs + 3_600_000 <= nowMs) continue;
    const parts = localDateParts(point.time, options.timeZone);
    if (!parts) continue;
    seen.add(timeMs);
    const assessment = assessConditions(
      {
        temperatureC: point.temperatureC,
        feelsLikeC: point.feelsLikeC,
        humidityPercent: point.humidityPercent,
        windSpeedMps: point.windSpeedMps,
        windGustMps: point.windGustMps,
        windDirectionDeg: point.windDirectionDeg,
        precipitationChancePercent: point.precipitationChancePercent,
        precipitationMm: point.precipitationMm,
        summary: point.summary,
      },
      sport,
      units,
    );
    scored.push({
      time: point.time,
      timeMs,
      dateKey: parts.dateKey,
      hour: parts.hour,
      label: hourLabel(parts.hour),
      temperatureC: point.temperatureC,
      feelsLikeC: point.feelsLikeC,
      windSpeedMps: point.windSpeedMps,
      windGustMps: point.windGustMps,
      precipitationChancePercent: point.precipitationChancePercent,
      precipitationMm: point.precipitationMm,
      summary: point.summary,
      assessment,
    });
  }
  scored.sort((a, b) => a.timeMs - b.timeMs);
  return scored;
}

function uniqueReasons(hours: readonly ScoredHour[], limit = 3): string[] {
  const seen = new Set<string>();
  const result: string[] = [];
  for (const hour of hours) {
    for (const reason of hour.assessment.reasons) {
      if (seen.has(reason)) continue;
      seen.add(reason);
      result.push(reason);
      if (result.length >= limit) return result;
    }
  }
  return result;
}

/**
 * Find the best contiguous training windows (two hours by default) within
 * daytime hours for each local day. A window is scored from the average of
 * its hours with a small penalty when conditions change sharply.
 */
export function findBestTrainingWindows(
  scored: readonly ScoredHour[],
  options: TrainingWindowOptions = {},
): TrainingWindow[] {
  const windowHours = clamp(
    Math.round(finiteOrNull(options.windowHours) ?? 2),
    1,
    6,
  );
  const minHour = clamp(
    Math.round(finiteOrNull(options.minHour) ?? 5),
    0,
    23,
  );
  const maxHour = clamp(
    Math.round(finiteOrNull(options.maxHour) ?? 22),
    1,
    24,
  );
  const perDay = clamp(Math.round(finiteOrNull(options.perDay) ?? 1), 1, 3);

  const byDay = new Map<string, ScoredHour[]>();
  for (const hour of scored) {
    const list = byDay.get(hour.dateKey);
    if (list) list.push(hour);
    else byDay.set(hour.dateKey, [hour]);
  }

  const result: TrainingWindow[] = [];
  const days = [...byDay.keys()].sort((a, b) => a.localeCompare(b));
  for (const day of days) {
    const hours = [...(byDay.get(day) ?? [])].sort((a, b) => a.hour - b.hour);
    const candidates: TrainingWindow[] = [];
    for (let start = 0; start + windowHours <= hours.length; start += 1) {
      const slice = hours.slice(start, start + windowHours);
      const first = slice[0]!;
      const lastHour = slice[slice.length - 1]!;
      if (first.hour < minHour) continue;
      if (lastHour.hour + 1 > maxHour) continue;
      if (lastHour.hour - first.hour !== windowHours - 1) continue;
      if (!slice.every((hour, offset) => hour.hour === first.hour + offset)) {
        continue;
      }
      const scores = slice.map((hour) => hour.assessment.score);
      const average =
        scores.reduce((sum, value) => sum + value, 0) / scores.length;
      const spread = Math.max(...scores) - Math.min(...scores);
      let score = clamp(Math.round(average - spread * 0.15), 0, 100);
      const anyUnsafe = slice.some(
        (hour) => hour.assessment.rating === "unsafe",
      );
      if (anyUnsafe) score = Math.min(score, 19);
      const rating: ConditionsRating = anyUnsafe
        ? "unsafe"
        : conditionsRatingForScore(score);
      const limiting = slice.reduce((lowest, hour) =>
        hour.assessment.score < lowest.assessment.score ? hour : lowest,
      );
      candidates.push({
        dateKey: day,
        startTime: first.time,
        endTime: new Date(lastHour.timeMs + 3_600_000).toISOString(),
        startLabel: first.label,
        endLabel: hourLabel((lastHour.hour + 1) % 24),
        score,
        rating,
        summary: limiting.assessment.summary,
        reasons: uniqueReasons(slice),
        hours: slice,
      });
    }
    candidates.sort(
      (a, b) =>
        b.score - a.score ||
        a.startTime.localeCompare(b.startTime),
    );
    result.push(...candidates.slice(0, perDay));
  }
  return result;
}

/**
 * Build a day-by-day plan from an hourly forecast: each day's hours, every
 * ranked training window, weather extremes, and the best window of the day.
 */
export function buildForecastPlan(
  points: readonly HourlyForecastPoint[],
  sport: OutdoorSport,
  options: ForecastPlanOptions = {},
): ForecastDayPlan[] {
  const scored = scoreHourlyForecast(points, sport, options);
  const windows = findBestTrainingWindows(scored, options);
  const byDay = new Map<string, ScoredHour[]>();
  for (const hour of scored) {
    const list = byDay.get(hour.dateKey);
    if (list) list.push(hour);
    else byDay.set(hour.dateKey, [hour]);
  }
  return [...byDay.entries()]
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([dateKey, hours]) => {
      const temperatures = hours.map((hour) => hour.temperatureC);
      const rainChances = hours
        .map((hour) => hour.precipitationChancePercent)
        .filter((value): value is number => value !== null);
      const winds = hours
        .map((hour) => hour.windSpeedMps)
        .filter((value): value is number => value !== null);
      const dayWindows = windows.filter((window) => window.dateKey === dateKey);
      return {
        dateKey,
        hours,
        windows: dayWindows,
        bestWindow: dayWindows[0] ?? null,
        highTemperatureC:
          temperatures.length > 0 ? round(Math.max(...temperatures), 1) : null,
        lowTemperatureC:
          temperatures.length > 0 ? round(Math.min(...temperatures), 1) : null,
        maxPrecipitationChancePercent:
          rainChances.length > 0 ? round(Math.max(...rainChances), 1) : null,
        maxWindSpeedMps: winds.length > 0 ? round(Math.max(...winds), 1) : null,
      };
    });
}

/** Map an activity type to an outdoor weather sport, or null for other sports. */
export function sportForActivityType(
  type: string | null | undefined,
): OutdoorSport | null {
  if (!type) return null;
  const group = getSportGroup(type);
  if (group === "run") return "run";
  if (group === "ride") return "ride";
  if (group === "walk") return "run";
  return null;
}

/** Plain words for the dominant wind on a route. */
export function describeRouteWind(
  routeWind: RouteWindResult | null,
): string | null {
  if (!routeWind || !routeWind.hasRoute) return null;
  if (routeWind.headwindPercent >= 50) {
    return `Headwind on ${routeWind.headwindPercent}% of the route`;
  }
  if (routeWind.tailwindPercent >= 50) {
    return `Tailwind on ${routeWind.tailwindPercent}% of the route`;
  }
  if (routeWind.crosswindPercent >= 40) {
    return `Crosswind on ${routeWind.crosswindPercent}% of the route`;
  }
  return `Mixed wind: ${routeWind.headwindPercent}% headwind, ${routeWind.tailwindPercent}% tailwind, ${routeWind.crosswindPercent}% crosswind`;
}

function capitalizeFirst(value: string): string {
  if (!value) return value;
  return value.charAt(0).toUpperCase() + value.slice(1);
}

/**
 * Break down the weather at the start of an activity: feels-like
 * temperature, heat stress, the wind split over the GPS route, an estimated
 * time effect, and short notes.
 */
export function analyzeActivityWeather(input: {
  weather: ActivityWeather;
  points?: readonly GeoPointLike[] | null;
  type?: string | null;
  units?: UnitSystem;
}): ActivityWeatherAnalysis {
  const weather = input.weather;
  const units = input.units ?? "metric";
  const sport = sportForActivityType(input.type);
  const effectiveSport: OutdoorSport = sport ?? "run";
  const perceived = apparentTemperatureC({
    temperatureC: weather.temperatureC,
    feelsLikeC: weather.feelsLikeC,
    humidityPercent: weather.humidityPercent,
    windSpeedMps: weather.windSpeedMps,
  });
  const thermalStress = classifyThermal(perceived);
  const validPoints = (input.points ?? []).filter(isValidGeoPoint);
  const hasWindData =
    finiteOrNull(weather.windSpeedMps) !== null &&
    finiteOrNull(weather.windDirectionDeg) !== null;
  const routeWind =
    validPoints.length >= 2 && hasWindData
      ? analyzeRouteWind(
          validPoints,
          weather.windSpeedMps,
          weather.windDirectionDeg,
          effectiveSport,
        )
      : null;
  const activeRouteWind =
    routeWind && routeWind.hasRoute ? routeWind : null;
  const routeBearingDeg = overallRouteBearing(validPoints);
  const windEffect = describeRouteWind(activeRouteWind);
  const estimatedImpactPercent = activeRouteWind
    ? activeRouteWind.estimatedImpactPercent
    : null;

  let heatStressNote: string | null = null;
  switch (thermalStress) {
    case "very_hot":
      heatStressNote =
        "Very hot conditions: high heat strain. Drink often and slow down.";
      break;
    case "hot":
      heatStressNote =
        "Heat added strain. Watch hydration and keep the effort easy.";
      break;
    case "warm":
      heatStressNote =
        "Warm conditions. Drink to thirst and watch for signs of overheating.";
      break;
    case "cold":
      heatStressNote =
        "Very cold conditions. Watch for numb hands and icy patches.";
      break;
    case "cool":
      if (effectiveSport === "ride" && weather.feelsLikeC === null) {
        heatStressNote = "Cool ride: wind chill makes it feel colder.";
      }
      break;
    case "comfortable":
      break;
  }

  const notes: string[] = [];
  if (activeRouteWind) {
    const impact = activeRouteWind.estimatedImpactPercent;
    if (Math.abs(impact) >= 0.5) {
      notes.push(
        impact > 0
          ? `Wind likely made this session about ${Math.abs(Math.round(impact))}% slower than in calm air.`
          : `Wind likely helped this session by about ${Math.abs(Math.round(impact))}%.`,
      );
    } else {
      notes.push("Headwind and tailwind mostly cancelled out on this route.");
    }
    if (activeRouteWind.headwindPercent >= 60) {
      notes.push("Most of the route was into the wind.");
    } else if (activeRouteWind.tailwindPercent >= 60) {
      notes.push("Most of the route had a tailwind.");
    } else if (activeRouteWind.crosswindPercent >= 50) {
      notes.push("Crosswind was the main wind factor on this route.");
    }
  } else if (hasWindData && weather.windSpeedMps !== null && weather.windSpeedMps >= CALM_WIND_MPS) {
    const direction =
      weather.windDirectionDeg === null
        ? null
        : bearingLabel(weather.windDirectionDeg);
    notes.push(
      `Wind from ${direction ?? "an unknown direction"} at ${formatSpeed(weather.windSpeedMps, units)}.`,
    );
  }
  if (heatStressNote) notes.push(heatStressNote);
  if (
    weather.feelsLikeC !== null &&
    Math.abs(weather.feelsLikeC - weather.temperatureC) >= 4
  ) {
    notes.push(
      `It felt like ${formatTemperature(perceived, units)} at the start.`,
    );
  }
  if (weather.humidityPercent !== null && humidityIsHigh(weather.humidityPercent, perceived)) {
    notes.push(
      "Humid air limits cooling. Expect a higher heart rate at the same pace.",
    );
  }
  if (weather.precipitationMm !== null && weather.precipitationMm >= 0.2) {
    notes.push("Rain fell at the start.");
  } else if (
    weather.precipitationChancePercent !== null &&
    weather.precipitationChancePercent >= 60
  ) {
    notes.push(
      `Rain was likely (${Math.round(weather.precipitationChancePercent)}%).`,
    );
  }

  const thermalWord: Record<ThermalStress, string> = {
    cold: "cold",
    cool: "cool",
    comfortable: "mild",
    warm: "warm",
    hot: "hot",
    very_hot: "very hot",
  };
  const windText = windEffect
    ? windEffect.charAt(0).toLowerCase() + windEffect.slice(1)
    : hasWindData &&
        weather.windSpeedMps !== null &&
        weather.windDirectionDeg !== null
      ? `wind from ${bearingLabel(weather.windDirectionDeg)} at ${formatSpeed(weather.windSpeedMps, units)}`
      : "little wind";
  return {
    sport,
    perceivedTemperatureC: perceived,
    thermalStress,
    routeWind,
    routeBearingDeg,
    windEffect,
    estimatedImpactPercent,
    heatStressNote,
    notes: notes.slice(0, 5),
    summary: `${capitalizeFirst(thermalWord[thermalStress])} start with ${windText}.`,
  };
}

function humidityIsHigh(humidityPercent: number, perceivedC: number): boolean {
  return humidityPercent >= 80 && perceivedC >= 22;
}

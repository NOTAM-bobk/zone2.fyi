/**
 * Weather from the National Weather Service (weather.gov) with an Open-Meteo
 * fallback. NWS covers the United States and its territories, with daily and
 * hourly forecasts for about the next week and station observations for about
 * the past week. Activity times and places outside that coverage fall back to
 * Open-Meteo (open-meteo.com), which is global and needs no API key.
 *
 * Open-Meteo data is licensed CC BY 4.0, so cards credit the source that
 * answered each request.
 */

import { isValidDateKey } from "@/lib/date-keys";
import { TtlCache } from "@/lib/server-cache";

export type WeatherSource =
  | "nws_observation"
  | "nws_hourly"
  | "open_meteo_forecast"
  | "open_meteo_archive";

export type ActivityWeather = {
  temperatureC: number;
  feelsLikeC: number | null;
  windSpeedMps: number | null;
  windGustMps: number | null;
  windDirectionDeg: number | null;
  humidityPercent: number | null;
  precipitationChancePercent: number | null;
  precipitationMm: number | null;
  summary: string;
  observedAt: string;
  source: WeatherSource;
};

export type WeatherUnavailableReason = "no_data" | "too_old" | "in_future";

export type WeatherLookupResult =
  | { ok: true; weather: ActivityWeather }
  | { ok: false; reason: WeatherUnavailableReason; message: string };

export type DayForecastSource = "nws" | "open-meteo";

export type DayWeatherForecast = {
  date: string;
  summary: string;
  highTemperatureC: number | null;
  lowTemperatureC: number | null;
  precipitationChancePercent: number | null;
  windSpeedMps: number | null;
  windDirectionDeg: number | null;
  source: DayForecastSource;
  /** City and state from NWS for the forecast point. Null for Open-Meteo. */
  locationLabel: string | null;
};

export type DayForecastUnavailableReason =
  | "no_data"
  | "out_of_range"
  | "in_past";

export type DayForecastLookupResult =
  | { ok: true; forecast: DayWeatherForecast }
  | { ok: false; reason: DayForecastUnavailableReason; message: string };

export type HourlyForecastSource = "nws" | "open-meteo";

/** One hour of a forecast, normalized to metric units and UTC ISO time. */
export type HourlyForecastPoint = {
  /** ISO timestamp for the start of the hour. */
  time: string;
  temperatureC: number;
  feelsLikeC: number | null;
  windSpeedMps: number | null;
  windGustMps: number | null;
  windDirectionDeg: number | null;
  humidityPercent: number | null;
  precipitationChancePercent: number | null;
  precipitationMm: number | null;
  summary: string;
};

export type HourlyForecast = {
  hourly: HourlyForecastPoint[];
  source: HourlyForecastSource;
  locationLabel: string | null;
};

export type HourlyForecastLookupResult =
  | { ok: true; forecast: HourlyForecast }
  | { ok: false; reason: "no_data"; message: string };

export const HOURLY_FORECAST_HOURS = 168;

export class WeatherRequestError extends Error {
  status: number;
  code: string;

  constructor(code: string, status: number, message?: string) {
    super(message ?? "Weather data is not available right now.");
    this.name = "WeatherRequestError";
    this.code = code;
    this.status = status;
  }
}

const DAY_MS = 86_400_000;
const NWS_BASE_URL = "https://api.weather.gov";
const NWS_USER_AGENT = "zone2.fyi weather (https://zone2.fyi)";
const NWS_TIMEOUT_MS = 5_000;
/** Total time one lookup may spend on NWS before Open-Meteo takes over. */
const NWS_LOOKUP_BUDGET_MS = 6_000;
/** Time to skip NWS after a failure so Open-Meteo answers right away. */
const NWS_FAILURE_COOLDOWN_MS = 5 * 60 * 1_000;
const OPEN_METEO_FORECAST_URL = "https://api.open-meteo.com/v1/forecast";
const OPEN_METEO_ARCHIVE_URL = "https://archive-api.open-meteo.com/v1/archive";
const OPEN_METEO_USER_AGENT = "zone2.fyi weather (https://zone2.fyi)";
const OPEN_METEO_TIMEOUT_MS = 6_000;
export const FORECAST_PAST_WINDOW_MS = 90 * DAY_MS;
export const FORECAST_FUTURE_WINDOW_MS = 15 * DAY_MS;
const MAX_HOURLY_GAP_MS = 90 * 60 * 1_000;
const NWS_ACTIVITY_LOOKBACK_MS = 7 * DAY_MS;
const NWS_ACTIVITY_LOOKAHEAD_MS = 8 * DAY_MS;
const NWS_DAY_LOOKAHEAD_DAYS = 8;
const NWS_FORECAST_HORIZON_DAYS = 15;
const NWS_OBSERVATION_RANGE_MS = 2 * 60 * 60 * 1_000;
const NWS_MAX_STATIONS = 2;
const CACHE_MAPPING_TTL_MS = 24 * 60 * 60 * 1_000;
const CACHE_FORECAST_TTL_MS = 5 * 60 * 1_000;
const CACHE_OBSERVATION_TTL_MS = 10 * 60 * 1_000;
const HOURLY_FORECAST_DAYS = 7;

// After an NWS failure, skip NWS for a short while. Every request then goes
// straight to Open-Meteo instead of waiting for NWS to fail again.
let nwsDownUntilMs = 0;

/** Clear the NWS failure cooldown. Tests call this between cases. */
export function resetNwsFailureState(): void {
  nwsDownUntilMs = 0;
}

function nwsIsDown(nowMs: number): boolean {
  return nowMs < nwsDownUntilMs;
}

function markNwsDown(nowMs: number): void {
  nwsDownUntilMs = Math.max(nwsDownUntilMs, nowMs + NWS_FAILURE_COOLDOWN_MS);
}
const HOURLY_FIELDS = [
  "temperature_2m",
  "apparent_temperature",
  "relative_humidity_2m",
  "precipitation",
  "precipitation_probability",
  "wind_speed_10m",
  "wind_gusts_10m",
  "wind_direction_10m",
  "weather_code",
].join(",");
const DAILY_FIELDS = [
  "weather_code",
  "temperature_2m_max",
  "temperature_2m_min",
  "precipitation_probability_max",
  "wind_speed_10m_max",
  "wind_direction_10m_dominant",
].join(",");

type FetchLike = typeof fetch;

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function finiteOrNull(value: unknown): number | null {
  if (typeof value === "number" && Number.isFinite(value)) return value;
  if (typeof value === "string" && value.trim() !== "") {
    const parsed = Number(value);
    if (Number.isFinite(parsed)) return parsed;
  }
  return null;
}

export function isValidCoordinate(latitude: number, longitude: number): boolean {
  return (
    Number.isFinite(latitude) &&
    Number.isFinite(longitude) &&
    latitude >= -90 &&
    latitude <= 90 &&
    longitude >= -180 &&
    longitude <= 180
  );
}

function round1(value: number): number {
  return Math.round(value * 10) / 10;
}

function clampNumber(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

function normalizeDegrees(value: number): number {
  return ((value % 360) + 360) % 360;
}

function clipText(value: unknown, max: number): string | null {
  if (typeof value !== "string") return null;
  const text = value.trim().replace(/\s+/g, " ");
  if (!text) return null;
  return text.length > max ? `${text.slice(0, max - 1).trimEnd()}…` : text;
}

const COMPASS_POINTS = [
  "N",
  "NE",
  "E",
  "SE",
  "S",
  "SW",
  "W",
  "NW",
] as const;

/** Short compass label for a wind direction in degrees. */
export function windDirectionLabel(degrees: number | null): string | null {
  if (degrees === null || !Number.isFinite(degrees)) return null;
  const normalized = ((degrees % 360) + 360) % 360;
  return COMPASS_POINTS[Math.round(normalized / 45) % 8] ?? null;
}

const COMPASS_DEGREES: Record<string, number> = {
  N: 0,
  NNE: 22.5,
  NE: 45,
  ENE: 67.5,
  E: 90,
  ESE: 112.5,
  SE: 135,
  SSE: 157.5,
  S: 180,
  SSW: 202.5,
  SW: 225,
  WSW: 247.5,
  W: 270,
  WNW: 292.5,
  NW: 315,
  NNW: 337.5,
};

function windDirectionDegrees(value: unknown): number | null {
  if (typeof value === "number" && Number.isFinite(value)) {
    return normalizeDegrees(value);
  }
  if (typeof value !== "string") return null;
  const text = value.trim().toUpperCase();
  if (!text) return null;
  const compass = COMPASS_DEGREES[text];
  if (compass !== undefined) return compass;
  const numeric = Number(text);
  return Number.isFinite(numeric) ? normalizeDegrees(numeric) : null;
}

const WEATHER_CODE_SUMMARIES: Record<number, string> = {
  0: "Clear sky",
  1: "Mainly clear",
  2: "Partly cloudy",
  3: "Overcast",
  45: "Fog",
  48: "Freezing fog",
  51: "Light drizzle",
  53: "Drizzle",
  55: "Heavy drizzle",
  56: "Light freezing drizzle",
  57: "Freezing drizzle",
  61: "Light rain",
  63: "Rain",
  65: "Heavy rain",
  66: "Light freezing rain",
  67: "Freezing rain",
  71: "Light snow",
  73: "Snow",
  75: "Heavy snow",
  77: "Snow grains",
  80: "Light rain showers",
  81: "Rain showers",
  82: "Heavy rain showers",
  85: "Light snow showers",
  86: "Snow showers",
  95: "Thunderstorm",
  96: "Thunderstorm with hail",
  99: "Thunderstorm with heavy hail",
};

/** Short condition text from an Open-Meteo WMO weather code. */
export function summaryFromWeatherCode(
  code: unknown,
  fallback = "Hourly weather",
): string {
  if (typeof code === "number" && Number.isFinite(code)) {
    return WEATHER_CODE_SUMMARIES[Math.round(code)] ?? fallback;
  }
  return fallback;
}

function timestampMs(value: unknown): number | null {
  if (typeof value === "number" && Number.isFinite(value)) {
    return value * 1_000;
  }
  if (typeof value === "string" && value.trim() !== "") {
    const numeric = Number(value);
    if (Number.isFinite(numeric)) return numeric * 1_000;
    const parsed = Date.parse(value);
    if (Number.isFinite(parsed)) return parsed;
  }
  return null;
}

/**
 * Parse an Open-Meteo hourly response into the activity weather closest to
 * the activity start time. Returns null when no nearby hour has a value.
 */
export function parseOpenMeteoResponse(
  body: unknown,
  atMs: number,
  source: WeatherSource = "open_meteo_forecast",
): ActivityWeather | null {
  if (!isRecord(body) || !isRecord(body.hourly)) return null;
  const hourly = body.hourly;
  const times = Array.isArray(hourly.time) ? hourly.time : null;
  const temperatures = Array.isArray(hourly.temperature_2m)
    ? hourly.temperature_2m
    : null;
  if (!times || !temperatures) return null;

  let bestIndex = -1;
  let bestTimeMs: number | null = null;
  let bestGap = Number.POSITIVE_INFINITY;
  for (let index = 0; index < times.length; index += 1) {
    const stamp = timestampMs(times[index]);
    const temperature = finiteOrNull(temperatures[index]);
    if (stamp === null || temperature === null) continue;
    const gap = Math.abs(stamp - atMs);
    if (gap <= MAX_HOURLY_GAP_MS && gap < bestGap) {
      bestIndex = index;
      bestTimeMs = stamp;
      bestGap = gap;
    }
  }
  if (bestIndex < 0 || bestTimeMs === null) return null;

  const valueAt = (key: string): number | null => {
    const values = hourly[key];
    return Array.isArray(values) ? finiteOrNull(values[bestIndex]) : null;
  };

  const temperature = finiteOrNull(temperatures[bestIndex]);
  if (temperature === null) return null;
  const feelsLike = valueAt("apparent_temperature");
  const windSpeed = valueAt("wind_speed_10m");
  const windGust = valueAt("wind_gusts_10m");
  const windDirection = valueAt("wind_direction_10m");
  const humidity = valueAt("relative_humidity_2m");
  const precipitation = valueAt("precipitation");
  const precipitationChance = valueAt("precipitation_probability");

  return {
    temperatureC: round1(temperature),
    feelsLikeC: feelsLike === null ? null : round1(feelsLike),
    windSpeedMps: windSpeed === null ? null : round1(windSpeed),
    windGustMps: windGust === null ? null : round1(windGust),
    windDirectionDeg: windDirection === null ? null : round1(windDirection),
    humidityPercent: humidity === null ? null : round1(humidity),
    precipitationChancePercent:
      precipitationChance === null ? null : round1(precipitationChance),
    precipitationMm: precipitation === null ? null : round1(precipitation),
    summary: summaryFromWeatherCode(valueAt("weather_code")),
    observedAt: new Date(bestTimeMs).toISOString(),
    source,
  };
}

/** Parse an Open-Meteo daily response for one calendar day. */
export function parseOpenMeteoDayForecast(
  body: unknown,
  dateKey: string,
): DayWeatherForecast | null {
  if (!isRecord(body) || !isRecord(body.daily)) return null;
  const daily = body.daily;
  const times = Array.isArray(daily.time) ? daily.time : null;
  if (!times) return null;

  let index = -1;
  for (let cursor = 0; cursor < times.length; cursor += 1) {
    if (times[cursor] === dateKey) {
      index = cursor;
      break;
    }
  }
  if (index < 0) return null;

  const valueAt = (key: string): number | null => {
    const values = daily[key];
    return Array.isArray(values) ? finiteOrNull(values[index]) : null;
  };

  const high = valueAt("temperature_2m_max");
  const low = valueAt("temperature_2m_min");
  if (high === null && low === null) return null;
  const precipitationChance = valueAt("precipitation_probability_max");
  const windSpeed = valueAt("wind_speed_10m_max");
  const windDirection = valueAt("wind_direction_10m_dominant");

  return {
    date: dateKey,
    summary: summaryFromWeatherCode(
      valueAt("weather_code"),
      "Daily forecast",
    ),
    highTemperatureC: high === null ? null : round1(high),
    lowTemperatureC: low === null ? null : round1(low),
    precipitationChancePercent:
      precipitationChance === null
        ? null
        : round1(clampNumber(precipitationChance, 0, 100)),
    windSpeedMps: windSpeed === null ? null : round1(Math.max(0, windSpeed)),
    windDirectionDeg:
      windDirection === null ? null : round1(normalizeDegrees(windDirection)),
    source: "open-meteo",
    locationLabel: null,
  };
}

/* ------------------------------ NWS parsing ------------------------------ */

function celsiusFromUnit(value: number, unitCode: string | null): number | null {
  const unit = (unitCode ?? "").toLowerCase();
  if (unit.includes("degc") || unit === "c") return value;
  if (unit.includes("degf") || unit === "f") return ((value - 32) * 5) / 9;
  if (unit.includes("kelvin") || unit.endsWith(":k")) return value - 273.15;
  return null;
}

function forecastCelsius(value: unknown, unit: unknown): number | null {
  const amount = finiteOrNull(value);
  if (amount === null) return null;
  const text = typeof unit === "string" ? unit.trim().toLowerCase() : "";
  if (text === "c" || text.includes("celsius")) return amount;
  if (text === "f" || text.includes("fahrenheit")) {
    return ((amount - 32) * 5) / 9;
  }
  return null;
}

function speedMpsFromUnit(value: number, unitCode: string | null): number | null {
  const unit = (unitCode ?? "").toLowerCase();
  if (unit.includes("km_h-1") || unit.includes("km/h") || unit.includes("kmh")) {
    return value / 3.6;
  }
  if (unit.includes("m_s-1") || unit.includes("m/s")) return value;
  if (unit.includes("mi_h-1") || unit.includes("mph")) return value * 0.44704;
  if (unit.includes("kt") || unit.includes("knot")) return value * 0.514444;
  return null;
}

function precipitationMmFromUnit(
  value: number,
  unitCode: string | null,
): number | null {
  const unit = (unitCode ?? "").toLowerCase();
  if (unit.includes("mm")) return value;
  if (unit.includes("cm")) return value * 10;
  if (unit.includes("inch") || unit.endsWith(":in")) return value * 25.4;
  return null;
}

function quantityNumber(value: unknown): number | null {
  return isRecord(value) ? finiteOrNull(value.value) : null;
}

function quantityCelsius(value: unknown): number | null {
  if (!isRecord(value)) return null;
  const amount = finiteOrNull(value.value);
  if (amount === null) return null;
  return celsiusFromUnit(
    amount,
    typeof value.unitCode === "string" ? value.unitCode : null,
  );
}

function quantitySpeedMps(value: unknown): number | null {
  if (!isRecord(value)) return null;
  const amount = finiteOrNull(value.value);
  if (amount === null) return null;
  return speedMpsFromUnit(
    amount,
    typeof value.unitCode === "string" ? value.unitCode : null,
  );
}

function quantityPrecipitationMm(value: unknown): number | null {
  if (!isRecord(value)) return null;
  const amount = finiteOrNull(value.value);
  if (amount === null) return null;
  return precipitationMmFromUnit(
    amount,
    typeof value.unitCode === "string" ? value.unitCode : null,
  );
}

/** Parse an NWS wind speed phrase such as "12 mph" or "5 to 10 mph". */
function parseForecastWindSpeedMps(value: unknown): number | null {
  if (typeof value !== "string") return null;
  const text = value.trim().toLowerCase();
  if (!text) return null;
  if (text === "calm") return 0;
  const unitMatch = /(mph|km\/h|kmh|kt|knots?|m\/s)/.exec(text);
  if (!unitMatch) return null;
  const numbers = (text.match(/\d+(?:\.\d+)?/g) ?? [])
    .map((item) => Number(item))
    .filter((item) => Number.isFinite(item));
  if (numbers.length === 0) return null;
  // A range like "5 to 10 mph" is shown as its strongest value.
  const amount = Math.max(...numbers);
  const unit = unitMatch[1];
  if (unit === "mph") return amount * 0.44704;
  if (unit === "km/h" || unit === "kmh") return amount / 3.6;
  if (unit === "kt" || (unit !== undefined && unit.startsWith("knot"))) {
    return amount * 0.514444;
  }
  if (unit === "m/s") return amount;
  return null;
}

function nwsPeriods(body: unknown): unknown[] | null {
  if (!isRecord(body) || !isRecord(body.properties)) return null;
  const periods = body.properties.periods;
  return Array.isArray(periods) ? periods : null;
}

function parseNwsHourlyPeriods(
  periods: readonly unknown[],
  atMs: number,
): ActivityWeather | null {
  let best: ActivityWeather | null = null;
  let bestGap = Number.POSITIVE_INFINITY;

  for (const period of periods) {
    if (!isRecord(period)) continue;
    const startMs =
      typeof period.startTime === "string" ? Date.parse(period.startTime) : NaN;
    if (!Number.isFinite(startMs)) continue;
    const gap = Math.abs(startMs - atMs);
    if (gap > MAX_HOURLY_GAP_MS || gap >= bestGap) continue;
    const temperatureC = forecastCelsius(
      period.temperature,
      period.temperatureUnit,
    );
    if (temperatureC === null) continue;

    const windSpeed = parseForecastWindSpeedMps(period.windSpeed);
    const windDirection = windDirectionDegrees(period.windDirection);
    const humidity = quantityNumber(period.relativeHumidity);
    const precipitationChance = quantityNumber(
      period.probabilityOfPrecipitation,
    );

    bestGap = gap;
    best = {
      temperatureC: round1(temperatureC),
      feelsLikeC: null,
      windSpeedMps: windSpeed === null ? null : round1(windSpeed),
      windGustMps: null,
      windDirectionDeg:
        windDirection === null ? null : round1(windDirection),
      humidityPercent:
        humidity === null ? null : round1(clampNumber(humidity, 0, 100)),
      precipitationChancePercent:
        precipitationChance === null
          ? null
          : round1(clampNumber(precipitationChance, 0, 100)),
      precipitationMm: null,
      summary: clipText(period.shortForecast, 80) ?? "Hourly forecast",
      observedAt: new Date(startMs).toISOString(),
      source: "nws_hourly",
    };
  }

  return best;
}

/** Parse an NWS hourly forecast response for the period nearest a time. */
export function parseNwsHourlyWeather(
  body: unknown,
  atMs: number,
): ActivityWeather | null {
  const periods = nwsPeriods(body);
  return periods ? parseNwsHourlyPeriods(periods, atMs) : null;
}

/** Convert NWS hourly periods into a sorted hourly forecast series. */
export function parseNwsHourlyForecast(body: unknown): HourlyForecastPoint[] {
  const periods = nwsPeriods(body);
  if (!periods) return [];
  const seen = new Set<number>();
  const points: { ms: number; point: HourlyForecastPoint }[] = [];
  for (const period of periods) {
    if (!isRecord(period)) continue;
    const startMs =
      typeof period.startTime === "string" ? Date.parse(period.startTime) : NaN;
    if (!Number.isFinite(startMs) || seen.has(startMs)) continue;
    const temperatureC = forecastCelsius(
      period.temperature,
      period.temperatureUnit,
    );
    if (temperatureC === null) continue;
    const windSpeed = parseForecastWindSpeedMps(period.windSpeed);
    const windDirection = windDirectionDegrees(period.windDirection);
    const humidity = quantityNumber(period.relativeHumidity);
    const precipitationChance = quantityNumber(
      period.probabilityOfPrecipitation,
    );
    const heatIndex = quantityCelsius(period.heatIndex);
    const windChill = quantityCelsius(period.windChill);
    const feelsLike = heatIndex ?? windChill;
    seen.add(startMs);
    points.push({
      ms: startMs,
      point: {
        time: new Date(startMs).toISOString(),
        temperatureC: round1(temperatureC),
        feelsLikeC: feelsLike === null ? null : round1(feelsLike),
        windSpeedMps:
          windSpeed === null ? null : round1(Math.max(0, windSpeed)),
        windGustMps: null,
        windDirectionDeg:
          windDirection === null ? null : round1(windDirection),
        humidityPercent:
          humidity === null ? null : round1(clampNumber(humidity, 0, 100)),
        precipitationChancePercent:
          precipitationChance === null
            ? null
            : round1(clampNumber(precipitationChance, 0, 100)),
        precipitationMm: null,
        summary: clipText(period.shortForecast, 80) ?? "Hourly forecast",
      },
    });
  }
  points.sort((a, b) => a.ms - b.ms);
  return points.map((entry) => entry.point);
}

/** Parse an Open-Meteo hourly forecast response into a sorted series. */
export function parseOpenMeteoHourlyForecast(
  body: unknown,
): HourlyForecastPoint[] {
  if (!isRecord(body) || !isRecord(body.hourly)) return [];
  const hourly = body.hourly;
  const times = Array.isArray(hourly.time) ? hourly.time : null;
  const temperatures = Array.isArray(hourly.temperature_2m)
    ? hourly.temperature_2m
    : null;
  if (!times || !temperatures) return [];
  const valueAt = (key: string, index: number): number | null => {
    const values = hourly[key];
    return Array.isArray(values) ? finiteOrNull(values[index]) : null;
  };
  const seen = new Set<number>();
  const points: { ms: number; point: HourlyForecastPoint }[] = [];
  for (let index = 0; index < times.length; index += 1) {
    const ms = timestampMs(times[index]);
    const temperature = finiteOrNull(temperatures[index]);
    if (ms === null || temperature === null || seen.has(ms)) continue;
    const windSpeed = valueAt("wind_speed_10m", index);
    const windGust = valueAt("wind_gusts_10m", index);
    const windDirection = valueAt("wind_direction_10m", index);
    const humidity = valueAt("relative_humidity_2m", index);
    const precipitation = valueAt("precipitation", index);
    const precipitationChance = valueAt("precipitation_probability", index);
    const apparent = valueAt("apparent_temperature", index);
    const code = valueAt("weather_code", index);
    seen.add(ms);
    points.push({
      ms,
      point: {
        time: new Date(ms).toISOString(),
        temperatureC: round1(temperature),
        feelsLikeC: apparent === null ? null : round1(apparent),
        windSpeedMps:
          windSpeed === null ? null : round1(Math.max(0, windSpeed)),
        windGustMps: windGust === null ? null : round1(Math.max(0, windGust)),
        windDirectionDeg:
          windDirection === null
            ? null
            : round1(normalizeDegrees(windDirection)),
        humidityPercent:
          humidity === null ? null : round1(clampNumber(humidity, 0, 100)),
        precipitationChancePercent:
          precipitationChance === null
            ? null
            : round1(clampNumber(precipitationChance, 0, 100)),
        precipitationMm:
          precipitation === null
            ? null
            : round1(Math.max(0, precipitation)),
        summary: summaryFromWeatherCode(code),
      },
    });
  }
  points.sort((a, b) => a.ms - b.ms);
  return points.map((entry) => entry.point);
}

/**
 * Parse an NWS station observations response. Picks the observation closest
 * to the activity time that has a temperature. Older readings come from the
 * NWS network of hourly or sub-hourly stations.
 */
export function parseNwsObservationWeather(
  body: unknown,
  atMs: number,
): ActivityWeather | null {
  if (!isRecord(body) || !Array.isArray(body.features)) return null;
  let best: ActivityWeather | null = null;
  let bestGap = Number.POSITIVE_INFINITY;

  for (const feature of body.features) {
    if (!isRecord(feature) || !isRecord(feature.properties)) continue;
    const props = feature.properties;
    const timestampMsValue =
      typeof props.timestamp === "string" ? Date.parse(props.timestamp) : NaN;
    if (!Number.isFinite(timestampMsValue)) continue;
    const gap = Math.abs(timestampMsValue - atMs);
    if (gap > MAX_HOURLY_GAP_MS || gap >= bestGap) continue;
    const temperatureC = quantityCelsius(props.temperature);
    if (temperatureC === null) continue;

    const windSpeed = quantitySpeedMps(props.windSpeed);
    const windGust = quantitySpeedMps(props.windGust);
    const windDirection = quantityNumber(props.windDirection);
    const humidity = quantityNumber(props.relativeHumidity);
    const precipitation = quantityPrecipitationMm(props.precipitationLastHour);
    const heatIndex = quantityCelsius(props.heatIndex);
    const windChill = quantityCelsius(props.windChill);
    const feelsLike = heatIndex ?? windChill;
    const summary = clipText(props.textDescription, 80) ?? "Observed weather";

    bestGap = gap;
    best = {
      temperatureC: round1(temperatureC),
      feelsLikeC: feelsLike === null ? null : round1(feelsLike),
      windSpeedMps: windSpeed === null ? null : round1(windSpeed),
      windGustMps: windGust === null ? null : round1(windGust),
      windDirectionDeg:
        windDirection === null
          ? null
          : round1(normalizeDegrees(windDirection)),
      humidityPercent:
        humidity === null ? null : round1(clampNumber(humidity, 0, 100)),
      precipitationChancePercent: null,
      precipitationMm:
        precipitation === null ? null : round1(Math.max(0, precipitation)),
      summary,
      observedAt: new Date(timestampMsValue).toISOString(),
      source: "nws_observation",
    };
  }

  return best;
}

/**
 * Parse an NWS daily forecast response for one local calendar day. The
 * daytime period gives the high and summary; the following night gives the
 * low. Rain chance uses the higher of the day and night values so evening
 * rain still shows.
 */
export function parseNwsDayForecast(
  body: unknown,
  dateKey: string,
  locationLabel: string | null,
): DayWeatherForecast | null {
  const periods = nwsPeriods(body);
  if (!periods) return null;

  let day: Record<string, unknown> | null = null;
  let night: Record<string, unknown> | null = null;
  for (const period of periods) {
    if (!isRecord(period) || typeof period.startTime !== "string") continue;
    // The startTime carries the forecast location's UTC offset, so the first
    // ten characters are that location's calendar date.
    if (period.startTime.slice(0, 10) !== dateKey) continue;
    if (period.isDaytime === true && !day) day = period;
    else if (period.isDaytime === false && !night) night = period;
  }

  const primary = day ?? night;
  if (!primary) return null;

  const high = day
    ? forecastCelsius(day.temperature, day.temperatureUnit)
    : null;
  const low = night
    ? forecastCelsius(night.temperature, night.temperatureUnit)
    : null;
  if (high === null && low === null) return null;

  const chances = [day, night]
    .map((period) =>
      period ? quantityNumber(period.probabilityOfPrecipitation) : null,
    )
    .filter((value): value is number => value !== null);
  const precipitationChance =
    chances.length > 0 ? clampNumber(Math.max(...chances), 0, 100) : null;

  const windSpeed = parseForecastWindSpeedMps(primary.windSpeed);
  const windDirection = windDirectionDegrees(primary.windDirection);

  return {
    date: dateKey,
    summary: clipText(primary.shortForecast, 80) ?? "Forecast",
    highTemperatureC: high === null ? null : round1(high),
    lowTemperatureC: low === null ? null : round1(low),
    precipitationChancePercent:
      precipitationChance === null ? null : round1(precipitationChance),
    windSpeedMps: windSpeed === null ? null : round1(windSpeed),
    windDirectionDeg:
      windDirection === null ? null : round1(windDirection),
    source: "nws",
    locationLabel,
  };
}

/* ------------------------------ URL fetching ------------------------------ */

type JsonFetchResult =
  | { ok: true; body: unknown }
  | { ok: false; status: number };

function isOpenMeteoUrl(value: string): boolean {
  try {
    const url = new URL(value);
    if (url.protocol !== "https:") return false;
    return (
      (url.hostname === "api.open-meteo.com" &&
        url.pathname === "/v1/forecast") ||
      (url.hostname === "archive-api.open-meteo.com" &&
        url.pathname === "/v1/archive")
    );
  } catch {
    return false;
  }
}

function isNwsApiUrl(value: string): boolean {
  try {
    const url = new URL(value);
    if (url.protocol !== "https:" || url.hostname !== "api.weather.gov") {
      return false;
    }
    if (url.hash) return false;
    return /^\/(?:points|gridpoints|stations)\/[A-Za-z0-9,.\/-]+$/.test(
      url.pathname,
    );
  } catch {
    return false;
  }
}

function isAllowedNwsForecastUrl(value: unknown): value is string {
  return (
    typeof value === "string" &&
    value.startsWith("https://api.weather.gov/gridpoints/") &&
    isNwsApiUrl(value) &&
    !value.includes("?")
  );
}

function isAllowedNwsStationsUrl(value: unknown): value is string {
  return isAllowedNwsForecastUrl(value) && value.endsWith("/stations");
}

async function fetchJson(
  fetchImpl: FetchLike,
  url: string,
  accept: string,
  userAgent: string,
  timeoutMs: number,
): Promise<JsonFetchResult> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const response = await fetchImpl(url, {
      headers: {
        Accept: accept,
        "User-Agent": userAgent,
      },
      cache: "no-store",
      redirect: "error",
      signal: controller.signal,
    });
    if (!response.ok) {
      await response.body?.cancel().catch(() => {});
      return { ok: false, status: response.status };
    }
    try {
      return { ok: true, body: (await response.json()) as unknown };
    } catch {
      throw new WeatherRequestError("invalid_response", 502);
    }
  } catch (error) {
    if (error instanceof WeatherRequestError) throw error;
    throw new WeatherRequestError("network", 502);
  } finally {
    clearTimeout(timer);
  }
}

async function fetchOpenMeteoJson(
  fetchImpl: FetchLike,
  url: string,
): Promise<JsonFetchResult> {
  if (!isOpenMeteoUrl(url)) {
    throw new WeatherRequestError("upstream", 502);
  }
  return fetchJson(
    fetchImpl,
    url,
    "application/json",
    OPEN_METEO_USER_AGENT,
    OPEN_METEO_TIMEOUT_MS,
  );
}

async function fetchNwsJson(
  fetchImpl: FetchLike,
  url: string,
  deadlineAt?: number,
): Promise<JsonFetchResult> {
  if (!isNwsApiUrl(url)) {
    throw new WeatherRequestError("invalid_response", 502);
  }
  let timeoutMs = NWS_TIMEOUT_MS;
  if (deadlineAt !== undefined) {
    timeoutMs = Math.min(NWS_TIMEOUT_MS, deadlineAt - Date.now());
    if (timeoutMs <= 0) throw new WeatherRequestError("network", 502);
  }
  return fetchJson(
    fetchImpl,
    url,
    "application/geo+json",
    NWS_USER_AGENT,
    timeoutMs,
  );
}

/* ------------------------------ NWS lookups ------------------------------ */

type NwsPoints =
  | {
      covered: true;
      forecastUrl: string;
      hourlyUrl: string;
      stationsUrl: string;
      locationLabel: string | null;
    }
  | { covered: false };

const nwsPointsCache = new TtlCache<NwsPoints>({ maxEntries: 200 });
const nwsHourlyCache = new TtlCache<unknown[]>({ maxEntries: 200 });
const nwsDailyCache = new TtlCache<unknown[]>({ maxEntries: 200 });
const nwsStationsCache = new TtlCache<string[]>({ maxEntries: 200 });
const nwsObservationsCache = new TtlCache<unknown | null>({ maxEntries: 300 });
const hourlyForecastCache = new TtlCache<HourlyForecastLookupResult>({
  maxEntries: 200,
});

function buildLocationLabel(city: unknown, state: unknown): string | null {
  const cityText = clipText(city, 60);
  const stateText = clipText(state, 40);
  if (cityText && stateText) return `${cityText}, ${stateText}`;
  return cityText ?? stateText ?? null;
}

async function loadNwsPoints(
  latitude: number,
  longitude: number,
  fetchImpl: FetchLike,
  useCache: boolean,
  deadlineAt?: number,
): Promise<NwsPoints> {
  const key = `${latitude.toFixed(3)},${longitude.toFixed(3)}`;
  const load = async (): Promise<NwsPoints> => {
    const result = await fetchNwsJson(
      fetchImpl,
      `${NWS_BASE_URL}/points/${key}`,
      deadlineAt,
    );
    if (!result.ok) {
      // NWS answers 404 for points outside the United States and territories.
      if (result.status === 404) return { covered: false };
      throw new WeatherRequestError("upstream", 502);
    }
    if (!isRecord(result.body) || !isRecord(result.body.properties)) {
      throw new WeatherRequestError("invalid_response", 502);
    }
    const props = result.body.properties;
    if (
      !isAllowedNwsForecastUrl(props.forecast) ||
      !isAllowedNwsForecastUrl(props.forecastHourly) ||
      !isAllowedNwsStationsUrl(props.observationStations)
    ) {
      throw new WeatherRequestError("invalid_response", 502);
    }
    let locationLabel: string | null = null;
    if (
      isRecord(props.relativeLocation) &&
      isRecord(props.relativeLocation.properties)
    ) {
      const relative = props.relativeLocation.properties;
      locationLabel = buildLocationLabel(relative.city, relative.state);
    }
    return {
      covered: true,
      forecastUrl: props.forecast,
      hourlyUrl: props.forecastHourly,
      stationsUrl: props.observationStations,
      locationLabel,
    };
  };
  return useCache
    ? nwsPointsCache.getOrLoad(key, CACHE_MAPPING_TTL_MS, load)
    : load();
}

async function loadNwsPeriods(
  forecastUrl: string,
  kind: "hourly" | "daily",
  fetchImpl: FetchLike,
  useCache: boolean,
  deadlineAt?: number,
): Promise<unknown[]> {
  const cache = kind === "hourly" ? nwsHourlyCache : nwsDailyCache;
  const load = async (): Promise<unknown[]> => {
    if (!isAllowedNwsForecastUrl(forecastUrl)) {
      throw new WeatherRequestError("invalid_response", 502);
    }
    const result = await fetchNwsJson(fetchImpl, forecastUrl, deadlineAt);
    if (!result.ok) throw new WeatherRequestError("upstream", 502);
    const periods = nwsPeriods(result.body);
    if (!periods) throw new WeatherRequestError("invalid_response", 502);
    return periods;
  };
  return useCache
    ? cache.getOrLoad(forecastUrl, CACHE_FORECAST_TTL_MS, load)
    : load();
}

async function loadNwsStations(
  stationsUrl: string,
  fetchImpl: FetchLike,
  useCache: boolean,
  deadlineAt?: number,
): Promise<string[]> {
  const load = async (): Promise<string[]> => {
    if (!isAllowedNwsStationsUrl(stationsUrl)) {
      throw new WeatherRequestError("invalid_response", 502);
    }
    const result = await fetchNwsJson(fetchImpl, stationsUrl, deadlineAt);
    if (!result.ok) throw new WeatherRequestError("upstream", 502);
    if (!isRecord(result.body) || !Array.isArray(result.body.features)) {
      throw new WeatherRequestError("invalid_response", 502);
    }
    const ids: string[] = [];
    for (const feature of result.body.features) {
      if (ids.length >= NWS_MAX_STATIONS) break;
      let id: string | null = null;
      if (isRecord(feature)) {
        if (
          isRecord(feature.properties) &&
          typeof feature.properties.stationIdentifier === "string"
        ) {
          id = feature.properties.stationIdentifier.toUpperCase();
        } else if (typeof feature.id === "string") {
          const last = feature.id.split("/").pop();
          if (last) id = last.toUpperCase();
        }
      }
      if (
        id &&
        /^[A-Z0-9]{3,8}$/.test(id) &&
        !ids.includes(id)
      ) {
        ids.push(id);
      }
    }
    return ids;
  };
  return useCache
    ? nwsStationsCache.getOrLoad(stationsUrl, CACHE_MAPPING_TTL_MS, load)
    : load();
}

function utcSecondsIso(ms: number): string {
  return new Date(ms).toISOString().replace(/\.\d{3}Z$/, "Z");
}

async function loadObservationBody(
  fetchImpl: FetchLike,
  url: string,
  deadlineAt?: number,
): Promise<unknown | null> {
  const result = await fetchNwsJson(fetchImpl, url, deadlineAt);
  if (!result.ok) return null;
  if (!isRecord(result.body) || !Array.isArray(result.body.features)) {
    return null;
  }
  return result.body;
}

async function loadNwsObservationWeather(
  points: Extract<NwsPoints, { covered: true }>,
  atMs: number,
  fetchImpl: FetchLike,
  useCache: boolean,
  deadlineAt?: number,
): Promise<ActivityWeather | null> {
  const stationIds = await loadNwsStations(
    points.stationsUrl,
    fetchImpl,
    useCache,
    deadlineAt,
  );
  const start = utcSecondsIso(atMs - NWS_OBSERVATION_RANGE_MS);
  const end = utcSecondsIso(atMs + NWS_OBSERVATION_RANGE_MS);

  for (const stationId of stationIds) {
    const url = new URL(
      `/stations/${encodeURIComponent(stationId)}/observations`,
      NWS_BASE_URL,
    );
    url.searchParams.set("start", start);
    url.searchParams.set("end", end);
    url.searchParams.set("limit", "20");
    const requestUrl = url.toString();
    const body = useCache
      ? await nwsObservationsCache.getOrLoad(
          requestUrl,
          CACHE_OBSERVATION_TTL_MS,
          () => loadObservationBody(fetchImpl, requestUrl, deadlineAt),
        )
      : await loadObservationBody(fetchImpl, requestUrl, deadlineAt);
    if (!body) continue;
    const weather = parseNwsObservationWeather(body, atMs);
    if (weather) return weather;
  }
  return null;
}

async function fetchNwsActivityWeather(
  latitude: number,
  longitude: number,
  atMs: number,
  nowMs: number,
  fetchImpl: FetchLike,
  useCache: boolean,
): Promise<ActivityWeather | null> {
  // Stay within one short time budget, so a slow NWS always leaves time for
  // the Open-Meteo fallback inside the route's time limit.
  const deadlineAt = Date.now() + NWS_LOOKUP_BUDGET_MS;
  const points = await loadNwsPoints(
    latitude,
    longitude,
    fetchImpl,
    useCache,
    deadlineAt,
  );
  if (!points.covered) return null;

  if (atMs > nowMs) {
    const periods = await loadNwsPeriods(
      points.hourlyUrl,
      "hourly",
      fetchImpl,
      useCache,
      deadlineAt,
    );
    return parseNwsHourlyPeriods(periods, atMs);
  }

  const observed = await loadNwsObservationWeather(
    points,
    atMs,
    fetchImpl,
    useCache,
    deadlineAt,
  );
  if (observed) return observed;

  // A reading for the current hour may not be published yet. The hourly
  // forecast can still stand in for an activity that just started.
  if (atMs >= nowMs - MAX_HOURLY_GAP_MS) {
    const periods = await loadNwsPeriods(
      points.hourlyUrl,
      "hourly",
      fetchImpl,
      useCache,
      deadlineAt,
    );
    return parseNwsHourlyPeriods(periods, atMs);
  }
  return null;
}

/* ------------------------------ Open-Meteo ------------------------------ */

function buildOpenMeteoUrl(
  input: { latitude: number; longitude: number },
  atMs: number,
  archive: boolean,
): string {
  const url = new URL(
    archive ? OPEN_METEO_ARCHIVE_URL : OPEN_METEO_FORECAST_URL,
  );
  const date = new Date(atMs).toISOString().slice(0, 10);
  url.searchParams.set("latitude", input.latitude.toFixed(4));
  url.searchParams.set("longitude", input.longitude.toFixed(4));
  url.searchParams.set("hourly", HOURLY_FIELDS);
  url.searchParams.set("wind_speed_unit", "ms");
  url.searchParams.set("timezone", "UTC");
  url.searchParams.set("timeformat", "unixtime");
  url.searchParams.set("start_date", date);
  url.searchParams.set("end_date", date);
  return url.toString();
}

async function fetchOpenMeteoActivityWeather(
  input: { latitude: number; longitude: number },
  atMs: number,
  nowMs: number,
  fetchImpl: FetchLike,
): Promise<WeatherLookupResult> {
  let archive = atMs < nowMs - FORECAST_PAST_WINDOW_MS;
  let result = await fetchOpenMeteoJson(
    fetchImpl,
    buildOpenMeteoUrl(input, atMs, archive),
  );

  // A date near the forecast window edge can fail there. Older dates can
  // still have values in the historical archive, so try it before giving up.
  if (!result.ok && !archive && result.status === 400 && atMs < nowMs) {
    archive = true;
    result = await fetchOpenMeteoJson(
      fetchImpl,
      buildOpenMeteoUrl(input, atMs, true),
    );
  }

  if (!result.ok) {
    if (result.status === 400) {
      return archive
        ? {
            ok: false,
            reason: "too_old",
            message:
              "Historical weather data is not available for this activity time.",
          }
        : {
            ok: false,
            reason: "no_data",
            message: "Weather data is not available for this activity time.",
          };
    }
    throw new WeatherRequestError("upstream", 502);
  }

  const weather = parseOpenMeteoResponse(
    result.body,
    atMs,
    archive ? "open_meteo_archive" : "open_meteo_forecast",
  );
  if (!weather) {
    return archive
      ? {
          ok: false,
          reason: "too_old",
          message:
            "Historical weather data is not available for this activity time.",
        }
      : {
          ok: false,
          reason: "no_data",
          message: "Weather data is not available for this activity time.",
        };
  }
  return { ok: true, weather };
}

type OpenMeteoDayResult =
  | { kind: "ok"; forecast: DayWeatherForecast }
  | { kind: "out_of_range" }
  | { kind: "no_data" };

async function fetchOpenMeteoDayForecast(
  input: { latitude: number; longitude: number; date: string },
  fetchImpl: FetchLike,
): Promise<OpenMeteoDayResult> {
  const url = new URL(OPEN_METEO_FORECAST_URL);
  url.searchParams.set("latitude", input.latitude.toFixed(4));
  url.searchParams.set("longitude", input.longitude.toFixed(4));
  url.searchParams.set("daily", DAILY_FIELDS);
  url.searchParams.set("wind_speed_unit", "ms");
  url.searchParams.set("timezone", "auto");
  url.searchParams.set("start_date", input.date);
  url.searchParams.set("end_date", input.date);
  const result = await fetchOpenMeteoJson(fetchImpl, url.toString());
  if (!result.ok) {
    if (result.status === 400) return { kind: "out_of_range" };
    throw new WeatherRequestError("upstream", 502);
  }
  const forecast = parseOpenMeteoDayForecast(result.body, input.date);
  return forecast ? { kind: "ok", forecast } : { kind: "no_data" };
}

/* ------------------------------ Public lookups ------------------------------ */

export type HourlyForecastLookupInput = {
  latitude: number;
  longitude: number;
};

/**
 * Look up an hourly forecast for a place: about the next 7 days from the NWS
 * hourly forecast (US coverage), with the Open-Meteo hourly forecast as the
 * global fallback. Hours before the current hour are dropped.
 */
export async function fetchHourlyForecast(
  input: HourlyForecastLookupInput,
  options: WeatherLookupOptions = {},
): Promise<HourlyForecastLookupResult> {
  if (!isValidCoordinate(input.latitude, input.longitude)) {
    throw new WeatherRequestError("invalid_query", 400);
  }
  const fetchImpl = options.fetchImpl ?? fetch;
  const nowMs = options.nowMs ?? Date.now();
  const useCache = !options.fetchImpl;
  const key = `${input.latitude.toFixed(3)},${input.longitude.toFixed(3)}`;

  const load = async (): Promise<HourlyForecastLookupResult> => {
    try {
      const points = await loadNwsPoints(
        input.latitude,
        input.longitude,
        fetchImpl,
        useCache,
      );
      if (points.covered) {
        const periods = await loadNwsPeriods(
          points.hourlyUrl,
          "hourly",
          fetchImpl,
          useCache,
        );
        const hourly = parseNwsHourlyForecast({ properties: { periods } })
          .filter(
            (point) => Date.parse(point.time) + 3_600_000 > nowMs,
          )
          .slice(0, HOURLY_FORECAST_HOURS);
        if (hourly.length > 0) {
          return {
            ok: true,
            forecast: {
              hourly,
              source: "nws",
              locationLabel: points.locationLabel,
            },
          };
        }
      }
    } catch (error) {
      if (error instanceof WeatherRequestError && error.status === 400) {
        throw error;
      }
      // NWS is unavailable or returned an unexpected response. Open-Meteo
      // still has an hourly forecast for the place, so try it before giving up.
    }

    const url = new URL(OPEN_METEO_FORECAST_URL);
    url.searchParams.set("latitude", input.latitude.toFixed(4));
    url.searchParams.set("longitude", input.longitude.toFixed(4));
    url.searchParams.set("hourly", HOURLY_FIELDS);
    url.searchParams.set("wind_speed_unit", "ms");
    url.searchParams.set("timezone", "UTC");
    url.searchParams.set("timeformat", "unixtime");
    url.searchParams.set("forecast_days", String(HOURLY_FORECAST_DAYS));
    const result = await fetchOpenMeteoJson(fetchImpl, url.toString());
    if (!result.ok) throw new WeatherRequestError("upstream", 502);
    const hourly = parseOpenMeteoHourlyForecast(result.body)
      .filter((point) => Date.parse(point.time) + 3_600_000 > nowMs)
      .slice(0, HOURLY_FORECAST_HOURS);
    if (hourly.length === 0) {
      return {
        ok: false,
        reason: "no_data",
        message: "Hourly forecast data is not available for this place right now.",
      };
    }
    return {
      ok: true,
      forecast: { hourly, source: "open-meteo", locationLabel: null },
    };
  };

  return useCache
    ? hourlyForecastCache.getOrLoad(key, CACHE_FORECAST_TTL_MS, load)
    : load();
}

export type WeatherLookupInput = {
  latitude: number;
  longitude: number;
  /** Activity start time. */
  at: Date;
};

export type WeatherLookupOptions = {
  fetchImpl?: FetchLike;
  /** Current time in milliseconds, for tests. */
  nowMs?: number;
};

/**
 * Look up weather for one place and time. Recent activity times within NWS
 * coverage use NWS station observations, and future times use the NWS hourly
 * forecast. Older times, places outside NWS coverage, and NWS failures fall
 * back to Open-Meteo. Throws WeatherRequestError when neither service can be
 * reached or both return an unexpected response.
 */
export async function fetchActivityWeather(
  input: WeatherLookupInput,
  options: WeatherLookupOptions = {},
): Promise<WeatherLookupResult> {
  if (!isValidCoordinate(input.latitude, input.longitude)) {
    throw new WeatherRequestError("invalid_query", 400);
  }
  const atMs = input.at.getTime();
  if (!Number.isFinite(atMs)) {
    throw new WeatherRequestError("invalid_query", 400);
  }
  const fetchImpl = options.fetchImpl ?? fetch;
  const nowMs = options.nowMs ?? Date.now();

  if (atMs > nowMs + FORECAST_FUTURE_WINDOW_MS) {
    return {
      ok: false,
      reason: "in_future",
      message:
        "Weather forecasts cover about the next 15 days. This activity is further ahead.",
    };
  }

  const useCache = !options.fetchImpl;
  const inNwsWindow =
    atMs >= nowMs - NWS_ACTIVITY_LOOKBACK_MS &&
    atMs <= nowMs + NWS_ACTIVITY_LOOKAHEAD_MS;
  if (inNwsWindow && !nwsIsDown(nowMs)) {
    try {
      const nwsWeather = await fetchNwsActivityWeather(
        input.latitude,
        input.longitude,
        atMs,
        nowMs,
        fetchImpl,
        useCache,
      );
      if (nwsWeather) return { ok: true, weather: nwsWeather };
    } catch (error) {
      if (error instanceof WeatherRequestError && error.status === 400) {
        throw error;
      }
      // NWS is unavailable or returned an unexpected response. Pause NWS
      // calls for a while and use Open-Meteo for this lookup right away.
      markNwsDown(nowMs);
    }
  }

  return fetchOpenMeteoActivityWeather(input, atMs, nowMs, fetchImpl);
}

export type DayForecastLookupInput = {
  latitude: number;
  longitude: number;
  /** Calendar day in YYYY-MM-DD form. */
  date: string;
};

/**
 * Look up the daytime forecast for one calendar day. Days within the NWS
 * forecast range and coverage use the NWS daily forecast. Places outside NWS
 * coverage and days beyond the NWS range fall back to Open-Meteo's daily
 * forecast.
 */
export async function fetchDayForecast(
  input: DayForecastLookupInput,
  options: WeatherLookupOptions = {},
): Promise<DayForecastLookupResult> {
  if (
    !isValidCoordinate(input.latitude, input.longitude) ||
    !isValidDateKey(input.date)
  ) {
    throw new WeatherRequestError("invalid_query", 400);
  }
  const fetchImpl = options.fetchImpl ?? fetch;
  const nowMs = options.nowMs ?? Date.now();
  const useCache = !options.fetchImpl;

  const todayKey = new Date(nowMs).toISOString().slice(0, 10);
  const dayOffset = Math.round(
    (Date.parse(`${input.date}T00:00:00Z`) -
      Date.parse(`${todayKey}T00:00:00Z`)) /
      DAY_MS,
  );
  if (dayOffset < 0) {
    return {
      ok: false,
      reason: "in_past",
      message: "Forecast is available for upcoming days.",
    };
  }
  if (dayOffset > NWS_FORECAST_HORIZON_DAYS) {
    return {
      ok: false,
      reason: "out_of_range",
      message:
        "Forecast data covers about the next 15 days. This day is further ahead.",
    };
  }

  if (dayOffset <= NWS_DAY_LOOKAHEAD_DAYS && !nwsIsDown(nowMs)) {
    const deadlineAt = Date.now() + NWS_LOOKUP_BUDGET_MS;
    try {
      const points = await loadNwsPoints(
        input.latitude,
        input.longitude,
        fetchImpl,
        useCache,
        deadlineAt,
      );
      if (points.covered) {
        const periods = await loadNwsPeriods(
          points.forecastUrl,
          "daily",
          fetchImpl,
          useCache,
          deadlineAt,
        );
        const forecast = parseNwsDayForecast(
          { properties: { periods } },
          input.date,
          points.locationLabel,
        );
        if (forecast) return { ok: true, forecast };
      }
    } catch (error) {
      if (error instanceof WeatherRequestError && error.status === 400) {
        throw error;
      }
      // Pause NWS calls for a while, then fall through to Open-Meteo.
      markNwsDown(nowMs);
    }
  }

  const fallback = await fetchOpenMeteoDayForecast(input, fetchImpl);
  if (fallback.kind === "ok") return { ok: true, forecast: fallback.forecast };
  if (fallback.kind === "out_of_range") {
    return {
      ok: false,
      reason: "out_of_range",
      message:
        "Forecast data covers about the next 15 days. This day is further ahead.",
    };
  }
  return {
    ok: false,
    reason: "no_data",
    message: "Forecast data is not available for this day.",
  };
}

import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  fetchActivityWeather,
  fetchDayForecast,
  fetchHourlyForecast,
  resetNwsFailureState,
  parseNwsDayForecast,
  parseNwsHourlyForecast,
  parseNwsHourlyWeather,
  parseNwsObservationWeather,
  parseOpenMeteoDayForecast,
  parseOpenMeteoHourlyForecast,
  parseOpenMeteoResponse,
  summaryFromWeatherCode,
  windDirectionLabel,
} from "@/lib/weather";

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json" },
  });
}

function unix(iso: string): number {
  return Math.floor(Date.parse(iso) / 1_000);
}

type FetchCall = {
  url: URL;
  headers: Headers;
};

function mockFetch(
  handler: (url: URL, init?: RequestInit) => Response | Promise<Response>,
) {
  const calls: FetchCall[] = [];
  const fetchImpl = vi.fn(
    async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = new URL(String(input));
      calls.push({ url, headers: new Headers(init?.headers) });
      return handler(url, init);
    },
  );
  return { fetchImpl: fetchImpl as unknown as typeof fetch, calls };
}

function expectNwsHeaders(calls: FetchCall[]): void {
  for (const call of calls) {
    expect(call.headers.get("User-Agent")).toBe(
      "zone2.fyi weather (https://zone2.fyi)",
    );
    expect(call.headers.get("Accept")).toBe("application/geo+json");
  }
}

function openMeteoBody({
  times,
  temperatures,
  apparent = temperatures,
  humidity = temperatures.map(() => 64),
  precipitation = temperatures.map(() => 0.4),
  precipitationChance = temperatures.map(() => 40),
  windSpeed = temperatures.map(() => 5),
  windGust = temperatures.map(() => 10),
  windDirection = temperatures.map(() => 270),
  weatherCode = temperatures.map(() => 2),
}: {
  times: string[];
  temperatures: (number | null)[];
  apparent?: (number | null)[];
  humidity?: (number | null)[];
  precipitation?: (number | null)[];
  precipitationChance?: (number | null)[];
  windSpeed?: (number | null)[];
  windGust?: (number | null)[];
  windDirection?: (number | null)[];
  weatherCode?: (number | null)[];
}) {
  return {
    latitude: 40.7128,
    longitude: -74.006,
    timezone: "UTC",
    hourly: {
      time: times.map(unix),
      temperature_2m: temperatures,
      apparent_temperature: apparent,
      relative_humidity_2m: humidity,
      precipitation,
      precipitation_probability: precipitationChance,
      wind_speed_10m: windSpeed,
      wind_gusts_10m: windGust,
      wind_direction_10m: windDirection,
      weather_code: weatherCode,
    },
  };
}

function openMeteoDailyBody(date: string, overrides: Record<string, unknown> = {}) {
  return {
    daily: {
      time: [date],
      weather_code: [2],
      temperature_2m_max: [8.2],
      temperature_2m_min: [3.1],
      precipitation_probability_max: [40],
      wind_speed_10m_max: [6],
      wind_direction_10m_dominant: [270],
      ...overrides,
    },
  };
}

const NWS_POINTS_URL = "https://api.weather.gov/points/40.713,-74.006";
const NWS_FORECAST_URL =
  "https://api.weather.gov/gridpoints/OKX/33,42/forecast";
const NWS_HOURLY_URL = `${NWS_FORECAST_URL}/hourly`;
const NWS_STATIONS_URL =
  "https://api.weather.gov/gridpoints/OKX/33,42/stations";

function nwsPointsBody(overrides: Record<string, unknown> = {}) {
  return {
    properties: {
      forecast: NWS_FORECAST_URL,
      forecastHourly: NWS_HOURLY_URL,
      observationStations: NWS_STATIONS_URL,
      relativeLocation: {
        properties: { city: "New York", state: "NY" },
      },
      ...overrides,
    },
  };
}

function nwsStationsBody(ids: string[] = ["KNYC", "KLGA"]) {
  return {
    features: ids.map((id) => ({
      id: `https://api.weather.gov/stations/${id}`,
      properties: { stationIdentifier: id },
    })),
  };
}

function nwsHourlyBody() {
  return {
    properties: {
      periods: [
        {
          startTime: "2026-12-22T09:00:00-05:00",
          endTime: "2026-12-22T10:00:00-05:00",
          isDaytime: true,
          temperature: 45,
          temperatureUnit: "F",
          probabilityOfPrecipitation: { unitCode: "wmoUnit:percent", value: 0 },
          relativeHumidity: { unitCode: "wmoUnit:percent", value: 60 },
          windSpeed: "8 mph",
          windDirection: "W",
          shortForecast: "Cloudy",
        },
        {
          startTime: "2026-12-22T10:00:00-05:00",
          endTime: "2026-12-22T11:00:00-05:00",
          isDaytime: true,
          temperature: 47,
          temperatureUnit: "F",
          probabilityOfPrecipitation: { unitCode: "wmoUnit:percent", value: 1 },
          relativeHumidity: { unitCode: "wmoUnit:percent", value: 51 },
          windSpeed: "12 mph",
          windDirection: "SW",
          shortForecast: "Mostly Cloudy",
        },
      ],
    },
  };
}

function nwsDailyBody() {
  return {
    properties: {
      periods: [
        {
          name: "This Afternoon",
          startTime: "2026-12-26T14:00:00-05:00",
          endTime: "2026-12-26T18:00:00-05:00",
          isDaytime: true,
          temperature: 47,
          temperatureUnit: "F",
          probabilityOfPrecipitation: { value: 1 },
          windSpeed: "13 mph",
          windDirection: "SW",
          shortForecast: "Partly Sunny",
        },
        {
          name: "Tonight",
          startTime: "2026-12-26T18:00:00-05:00",
          endTime: "2026-12-27T06:00:00-05:00",
          isDaytime: false,
          temperature: 39,
          temperatureUnit: "F",
          probabilityOfPrecipitation: { value: 1 },
          windSpeed: "3 to 12 mph",
          windDirection: "SW",
          shortForecast: "Partly Cloudy",
        },
        {
          name: "Sunday",
          startTime: "2026-12-27T06:00:00-05:00",
          endTime: "2026-12-27T18:00:00-05:00",
          isDaytime: true,
          temperature: 49,
          temperatureUnit: "F",
          probabilityOfPrecipitation: { value: 4 },
          windSpeed: "1 to 6 mph",
          windDirection: "S",
          shortForecast: "Mostly Cloudy",
        },
        {
          name: "Sunday Night",
          startTime: "2026-12-27T18:00:00-05:00",
          endTime: "2026-12-28T06:00:00-05:00",
          isDaytime: false,
          temperature: 45,
          temperatureUnit: "F",
          probabilityOfPrecipitation: { value: 96 },
          windSpeed: "7 to 29 mph",
          windDirection: "NE",
          shortForecast: "Light Rain",
        },
      ],
    },
  };
}

function nwsObservationBody({
  timestamp = "2026-12-22T10:00:00+00:00",
  temperature = 5.6,
  windChill = 1.2,
}: {
  timestamp?: string;
  temperature?: number | null;
  windChill?: number | null;
} = {}) {
  return {
    features: [
      {
        properties: {
          timestamp,
          textDescription: "Cloudy",
          temperature: { unitCode: "wmoUnit:degC", value: temperature },
          windChill: { unitCode: "wmoUnit:degC", value: windChill },
          heatIndex: { unitCode: "wmoUnit:degC", value: null },
          windSpeed: { unitCode: "wmoUnit:km_h-1", value: 25.92 },
          windGust: { unitCode: "wmoUnit:km_h-1", value: 42.48 },
          windDirection: { unitCode: "wmoUnit:degree_(angle)", value: 290 },
          relativeHumidity: { unitCode: "wmoUnit:percent", value: 70.2187 },
          precipitationLastHour: { unitCode: "wmoUnit:mm", value: 1.2 },
        },
      },
    ],
  };
}

describe("weather helpers", () => {
  it("maps wind directions and WMO weather codes", () => {
    expect(windDirectionLabel(350)).toBe("N");
    expect(windDirectionLabel(135)).toBe("SE");
    expect(windDirectionLabel(225)).toBe("SW");
    expect(windDirectionLabel(null)).toBeNull();
    expect(summaryFromWeatherCode(0)).toBe("Clear sky");
    expect(summaryFromWeatherCode(2)).toBe("Partly cloudy");
    expect(summaryFromWeatherCode(61)).toBe("Light rain");
    expect(summaryFromWeatherCode(95)).toBe("Thunderstorm");
    expect(summaryFromWeatherCode(null)).toBe("Hourly weather");
    expect(summaryFromWeatherCode(null, "Daily forecast")).toBe(
      "Daily forecast",
    );
  });

  it("parses the closest hourly value with all weather fields", () => {
    const body = openMeteoBody({
      times: [
        "2026-12-22T09:00:00Z",
        "2026-12-22T10:00:00Z",
        "2026-12-22T11:00:00Z",
      ],
      temperatures: [6, 7.2, 8],
      apparent: [5, 6.1, 7],
      humidity: [70, 64, 60],
      precipitation: [0, 0.4, 0],
      precipitationChance: [10, 40, 20],
      windSpeed: [4, 5, 6],
      windGust: [8, 10, 11],
      windDirection: [180, 270, 315],
      weatherCode: [1, 2, 3],
    });
    const weather = parseOpenMeteoResponse(
      body,
      Date.parse("2026-12-22T10:05:00Z"),
    );
    expect(weather).not.toBeNull();
    expect(weather!.temperatureC).toBe(7.2);
    expect(weather!.feelsLikeC).toBe(6.1);
    expect(weather!.windSpeedMps).toBe(5);
    expect(weather!.windGustMps).toBe(10);
    expect(weather!.windDirectionDeg).toBe(270);
    expect(weather!.humidityPercent).toBe(64);
    expect(weather!.precipitationChancePercent).toBe(40);
    expect(weather!.precipitationMm).toBe(0.4);
    expect(weather!.summary).toBe("Partly cloudy");
    expect(weather!.observedAt).toBe("2026-12-22T10:00:00.000Z");
    expect(weather!.source).toBe("open_meteo_forecast");
  });

  it("skips hours without a temperature and rejects far-away times", () => {
    const body = openMeteoBody({
      times: [
        "2026-12-22T09:00:00Z",
        "2026-12-22T10:00:00Z",
        "2026-12-22T11:00:00Z",
      ],
      temperatures: [6, null, 8],
    });
    const picked = parseOpenMeteoResponse(
      body,
      Date.parse("2026-12-22T10:05:00Z"),
    );
    expect(picked?.temperatureC).toBe(8);
    expect(picked?.observedAt).toBe("2026-12-22T11:00:00.000Z");
    expect(
      parseOpenMeteoResponse(body, Date.parse("2026-12-23T10:00:00Z")),
    ).toBeNull();
    expect(parseOpenMeteoResponse({}, Date.now())).toBeNull();
  });

  it("keeps null fields from the historical archive", () => {
    const body = openMeteoBody({
      times: ["2026-08-01T10:00:00Z"],
      temperatures: [21.4],
      apparent: [null],
      precipitationChance: [null],
      weatherCode: [null],
    });
    const weather = parseOpenMeteoResponse(
      body,
      Date.parse("2026-08-01T10:10:00Z"),
      "open_meteo_archive",
    );
    expect(weather).not.toBeNull();
    expect(weather!.source).toBe("open_meteo_archive");
    expect(weather!.feelsLikeC).toBeNull();
    expect(weather!.precipitationChancePercent).toBeNull();
    expect(weather!.summary).toBe("Hourly weather");
  });

  it("parses an Open-Meteo daily forecast", () => {
    const forecast = parseOpenMeteoDayForecast(
      openMeteoDailyBody("2026-12-27", {
        temperature_2m_max: [8.24],
        temperature_2m_min: [3.06],
      }),
      "2026-12-27",
    );
    expect(forecast).toEqual({
      date: "2026-12-27",
      summary: "Partly cloudy",
      highTemperatureC: 8.2,
      lowTemperatureC: 3.1,
      precipitationChancePercent: 40,
      windSpeedMps: 6,
      windDirectionDeg: 270,
      source: "open-meteo",
      locationLabel: null,
    });
    expect(
      parseOpenMeteoDayForecast(openMeteoDailyBody("2026-12-27"), "2026-12-28"),
    ).toBeNull();
  });
});

describe("NWS parsers", () => {
  it("parses an observation with unit conversions and wind chill", () => {
    const weather = parseNwsObservationWeather(
      nwsObservationBody(),
      Date.parse("2026-12-22T10:05:00Z"),
    );
    expect(weather).toEqual({
      temperatureC: 5.6,
      feelsLikeC: 1.2,
      windSpeedMps: 7.2,
      windGustMps: 11.8,
      windDirectionDeg: 290,
      humidityPercent: 70.2,
      precipitationChancePercent: null,
      precipitationMm: 1.2,
      summary: "Cloudy",
      observedAt: "2026-12-22T10:00:00.000Z",
      source: "nws_observation",
    });
  });

  it("picks the closest observation with a temperature", () => {
    const body = {
      features: [
        nwsObservationBody({
          timestamp: "2026-12-22T09:00:00+00:00",
          temperature: 3,
        }).features[0],
        nwsObservationBody({
          timestamp: "2026-12-22T10:00:00+00:00",
          temperature: null,
        }).features[0],
        nwsObservationBody({
          timestamp: "2026-12-22T11:00:00+00:00",
          temperature: 8.4,
        }).features[0],
      ],
    };
    const weather = parseNwsObservationWeather(
      body,
      Date.parse("2026-12-22T10:05:00Z"),
    );
    expect(weather?.temperatureC).toBe(8.4);
    expect(weather?.observedAt).toBe("2026-12-22T11:00:00.000Z");
    expect(
      parseNwsObservationWeather(body, Date.parse("2026-12-22T20:00:00Z")),
    ).toBeNull();
  });

  it("parses the nearest hourly period and converts forecast units", () => {
    const weather = parseNwsHourlyWeather(
      nwsHourlyBody(),
      Date.parse("2026-12-22T15:00:00Z"),
    );
    expect(weather).toEqual({
      temperatureC: 8.3,
      feelsLikeC: null,
      windSpeedMps: 5.4,
      windGustMps: null,
      windDirectionDeg: 225,
      humidityPercent: 51,
      precipitationChancePercent: 1,
      precipitationMm: null,
      summary: "Mostly Cloudy",
      observedAt: "2026-12-22T15:00:00.000Z",
      source: "nws_hourly",
    });
  });

  it("handles wind ranges, Celsius periods, and blank summaries", () => {
    const weather = parseNwsHourlyWeather(
      {
        properties: {
          periods: [
            {
              startTime: "2026-12-22T12:00:00-05:00",
              endTime: "2026-12-22T13:00:00-05:00",
              isDaytime: true,
              temperature: 10,
              temperatureUnit: "C",
              probabilityOfPrecipitation: { value: 150 },
              relativeHumidity: { value: 80 },
              windSpeed: "5 to 10 mph",
              windDirection: "NW",
              shortForecast: "",
            },
          ],
        },
      },
      Date.parse("2026-12-22T17:15:00Z"),
    );
    expect(weather?.temperatureC).toBe(10);
    expect(weather?.windSpeedMps).toBe(4.5);
    expect(weather?.windDirectionDeg).toBe(315);
    expect(weather?.precipitationChancePercent).toBe(100);
    expect(weather?.summary).toBe("Hourly forecast");
  });

  it("parses a daily forecast with day and night periods", () => {
    const forecast = parseNwsDayForecast(
      nwsDailyBody(),
      "2026-12-27",
      "New York, NY",
    );
    expect(forecast).toEqual({
      date: "2026-12-27",
      summary: "Mostly Cloudy",
      highTemperatureC: 9.4,
      lowTemperatureC: 7.2,
      precipitationChancePercent: 96,
      windSpeedMps: 2.7,
      windDirectionDeg: 180,
      source: "nws",
      locationLabel: "New York, NY",
    });

    const lastDay = parseNwsDayForecast(
      {
        properties: {
          periods: [nwsDailyBody().properties.periods[2]],
        },
      },
      "2026-12-27",
      "New York, NY",
    );
    expect(lastDay?.highTemperatureC).toBe(9.4);
    expect(lastDay?.lowTemperatureC).toBeNull();
    expect(lastDay?.precipitationChancePercent).toBe(4);

    expect(
      parseNwsDayForecast(nwsDailyBody(), "2027-01-05", null),
    ).toBeNull();
  });
});

describe("fetchActivityWeather", () => {
  const nowMs = Date.parse("2026-12-22T12:00:00Z");

  beforeEach(() => {
    resetNwsFailureState();
  });

  it("loads recent activity weather from NWS observations", async () => {
    const { fetchImpl, calls } = mockFetch((url) => {
      if (url.pathname.startsWith("/points/")) {
        return json(nwsPointsBody());
      }
      if (url.pathname === "/gridpoints/OKX/33,42/stations") {
        return json(nwsStationsBody());
      }
      if (url.pathname === "/stations/KNYC/observations") {
        return json(nwsObservationBody());
      }
      return json({}, 404);
    });

    const result = await fetchActivityWeather(
      {
        latitude: 40.7128,
        longitude: -74.006,
        at: new Date("2026-12-22T10:05:00Z"),
      },
      { fetchImpl, nowMs },
    );

    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.weather).toEqual({
      temperatureC: 5.6,
      feelsLikeC: 1.2,
      windSpeedMps: 7.2,
      windGustMps: 11.8,
      windDirectionDeg: 290,
      humidityPercent: 70.2,
      precipitationChancePercent: null,
      precipitationMm: 1.2,
      summary: "Cloudy",
      observedAt: "2026-12-22T10:00:00.000Z",
      source: "nws_observation",
    });
    expect(calls).toHaveLength(3);
    expect(calls[0]!.url.toString()).toBe(NWS_POINTS_URL);
    expect(calls[1]!.url.toString()).toBe(NWS_STATIONS_URL);
    expect(calls[2]!.url.origin).toBe("https://api.weather.gov");
    expect(calls[2]!.url.pathname).toBe("/stations/KNYC/observations");
    expect(calls[2]!.url.searchParams.get("start")).toBe(
      "2026-12-22T08:05:00Z",
    );
    expect(calls[2]!.url.searchParams.get("end")).toBe("2026-12-22T12:05:00Z");
    expect(calls[2]!.url.searchParams.get("limit")).toBe("20");
    expectNwsHeaders(calls);
  });

  it("uses the NWS hourly forecast for future activity times", async () => {
    const { fetchImpl, calls } = mockFetch((url) => {
      if (url.pathname.startsWith("/points/")) {
        return json(nwsPointsBody());
      }
      if (url.pathname === "/gridpoints/OKX/33,42/forecast/hourly") {
        return json(nwsHourlyBody());
      }
      return json({}, 404);
    });

    const result = await fetchActivityWeather(
      {
        latitude: 40.7128,
        longitude: -74.006,
        at: new Date("2026-12-22T15:00:00Z"),
      },
      { fetchImpl, nowMs },
    );

    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.weather.temperatureC).toBe(8.3);
    expect(result.weather.feelsLikeC).toBeNull();
    expect(result.weather.windSpeedMps).toBe(5.4);
    expect(result.weather.windGustMps).toBeNull();
    expect(result.weather.windDirectionDeg).toBe(225);
    expect(result.weather.humidityPercent).toBe(51);
    expect(result.weather.precipitationChancePercent).toBe(1);
    expect(result.weather.summary).toBe("Mostly Cloudy");
    expect(result.weather.observedAt).toBe("2026-12-22T15:00:00.000Z");
    expect(result.weather.source).toBe("nws_hourly");
    expect(calls.map((call) => call.url.toString())).toEqual([
      NWS_POINTS_URL,
      NWS_HOURLY_URL,
    ]);
    expectNwsHeaders(calls);
  });

  it("falls back to Open-Meteo outside NWS coverage", async () => {
    const { fetchImpl, calls } = mockFetch((url) => {
      if (url.hostname === "api.weather.gov") {
        return json({ status: 404, title: "Not Found", detail: "InvalidPoint" }, 404);
      }
      return json(
        openMeteoBody({
          times: ["2026-12-22T10:00:00Z"],
          temperatures: [7.2],
        }),
      );
    });

    const result = await fetchActivityWeather(
      {
        latitude: 40.7128,
        longitude: -74.006,
        at: new Date("2026-12-22T10:05:00Z"),
      },
      { fetchImpl, nowMs },
    );

    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.weather.source).toBe("open_meteo_forecast");
    expect(result.weather.temperatureC).toBe(7.2);
    expect(calls).toHaveLength(2);
    expect(calls[0]!.url.toString()).toBe(NWS_POINTS_URL);
    expect(calls[1]!.url.origin).toBe("https://api.open-meteo.com");
    expect(calls[1]!.url.pathname).toBe("/v1/forecast");
    expect(calls[1]!.url.searchParams.get("latitude")).toBe("40.7128");
    expect(calls[1]!.url.searchParams.get("longitude")).toBe("-74.0060");
    expect(calls[1]!.url.searchParams.get("start_date")).toBe("2026-12-22");
    expect(calls[1]!.url.searchParams.get("end_date")).toBe("2026-12-22");
    expect(calls[1]!.url.searchParams.get("timezone")).toBe("UTC");
    expect(calls[1]!.url.searchParams.get("timeformat")).toBe("unixtime");
    expect(calls[1]!.url.searchParams.get("wind_speed_unit")).toBe("ms");
    expectNwsHeaders([calls[0]!]);
    expect(calls[1]!.headers.get("Accept")).toBe("application/json");
    expect(calls[1]!.headers.get("User-Agent")).toBe(
      "zone2.fyi weather (https://zone2.fyi)",
    );
  });

  it("falls back when NWS has no observations for the time", async () => {
    const { fetchImpl, calls } = mockFetch((url) => {
      if (url.pathname.startsWith("/points/")) {
        return json(nwsPointsBody());
      }
      if (url.pathname === "/gridpoints/OKX/33,42/stations") {
        return json(nwsStationsBody(["KNYC"]));
      }
      if (url.pathname === "/stations/KNYC/observations") {
        return json({ features: [] });
      }
      return json(
        openMeteoBody({
          times: ["2026-12-22T10:00:00Z"],
          temperatures: [7.2],
        }),
      );
    });

    const result = await fetchActivityWeather(
      {
        latitude: 40.7128,
        longitude: -74.006,
        at: new Date("2026-12-22T10:05:00Z"),
      },
      { fetchImpl, nowMs },
    );

    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.weather.source).toBe("open_meteo_forecast");
    expect(result.weather.temperatureC).toBe(7.2);
    expect(calls).toHaveLength(4);
    expect(calls[3]!.url.origin).toBe("https://api.open-meteo.com");
  });

  it("falls back when NWS is unavailable", async () => {
    const { fetchImpl, calls } = mockFetch((url) => {
      if (url.hostname === "api.weather.gov") {
        return json({}, 503);
      }
      return json(
        openMeteoBody({
          times: ["2026-12-22T10:00:00Z"],
          temperatures: [7.4],
        }),
      );
    });

    const result = await fetchActivityWeather(
      {
        latitude: 40.7128,
        longitude: -74.006,
        at: new Date("2026-12-22T10:05:00Z"),
      },
      { fetchImpl, nowMs },
    );

    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.weather.source).toBe("open_meteo_forecast");
    expect(result.weather.temperatureC).toBe(7.4);
    expect(calls).toHaveLength(2);
    expect(calls[0]!.url.origin).toBe("https://api.weather.gov");
    expect(calls[1]!.url.origin).toBe("https://api.open-meteo.com");
  });

  it("uses the historical archive for activities older than the NWS window", async () => {
    const { fetchImpl, calls } = mockFetch(() =>
      json(
        openMeteoBody({
          times: ["2026-08-01T10:00:00Z"],
          temperatures: [21.4],
          precipitationChance: [null],
          weatherCode: [0],
        }),
      ),
    );
    const result = await fetchActivityWeather(
      {
        latitude: 51.5072,
        longitude: -0.1276,
        at: new Date("2026-08-01T10:10:00Z"),
      },
      { fetchImpl, nowMs },
    );
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.weather.source).toBe("open_meteo_archive");
    expect(result.weather.summary).toBe("Clear sky");
    expect(calls).toHaveLength(1);
    expect(calls[0]!.url.origin).toBe("https://archive-api.open-meteo.com");
    expect(calls[0]!.url.pathname).toBe("/v1/archive");
  });

  it("uses Open-Meteo forecast for recent activities older than NWS observations", async () => {
    const { fetchImpl, calls } = mockFetch(() =>
      json(
        openMeteoBody({
          times: ["2026-11-20T10:00:00Z"],
          temperatures: [12],
        }),
      ),
    );
    const result = await fetchActivityWeather(
      {
        latitude: 40.7128,
        longitude: -74.006,
        at: new Date("2026-11-20T10:05:00Z"),
      },
      { fetchImpl, nowMs },
    );
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.weather.source).toBe("open_meteo_forecast");
    expect(result.weather.temperatureC).toBe(12);
    expect(calls).toHaveLength(1);
    expect(calls[0]!.url.origin).toBe("https://api.open-meteo.com");
    expect(calls[0]!.url.pathname).toBe("/v1/forecast");
  });

  it("falls back to the archive when the forecast rejects an older date", async () => {
    const hosts: string[] = [];
    const { fetchImpl } = mockFetch((url) => {
      hosts.push(url.origin);
      if (url.origin === "https://api.open-meteo.com") {
        return json({ error: true, reason: "out of range" }, 400);
      }
      return json(
        openMeteoBody({
          times: ["2026-10-20T10:00:00Z"],
          temperatures: [15],
        }),
      );
    });
    const result = await fetchActivityWeather(
      {
        latitude: 40.7128,
        longitude: -74.006,
        at: new Date("2026-10-20T10:05:00Z"),
      },
      { fetchImpl, nowMs },
    );
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.weather.temperatureC).toBe(15);
    expect(result.weather.source).toBe("open_meteo_archive");
    expect(hosts).toEqual([
      "https://api.open-meteo.com",
      "https://archive-api.open-meteo.com",
    ]);
  });

  it("reports activities beyond the forecast window", async () => {
    const { fetchImpl, calls } = mockFetch(() => json({}));
    const result = await fetchActivityWeather(
      {
        latitude: 40.6413,
        longitude: -73.7781,
        at: new Date("2027-01-20T10:00:00Z"),
      },
      { fetchImpl, nowMs },
    );
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.reason).toBe("in_future");
    expect(calls).toHaveLength(0);
  });

  it("returns no_data when the forecast has no usable hour", async () => {
    const { fetchImpl } = mockFetch(() =>
      json(
        openMeteoBody({
          times: ["2026-11-20T10:00:00Z"],
          temperatures: [null],
        }),
      ),
    );
    const result = await fetchActivityWeather(
      {
        latitude: 40.6413,
        longitude: -73.7781,
        at: new Date("2026-11-20T10:00:00Z"),
      },
      { fetchImpl, nowMs },
    );
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.reason).toBe("no_data");
  });

  it("reports too_old when the archive rejects the date", async () => {
    const { fetchImpl } = mockFetch(() => json({ error: true }, 400));
    const result = await fetchActivityWeather(
      {
        latitude: 40.6413,
        longitude: -73.7781,
        at: new Date("2026-06-01T10:00:00Z"),
      },
      { fetchImpl, nowMs: Date.parse("2026-12-22T12:00:00Z") },
    );
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.reason).toBe("too_old");
  });

  it("throws safe errors when both providers fail", async () => {
    const offline = vi.fn(async () => {
      throw new TypeError("network down");
    });
    await expect(
      fetchActivityWeather(
        {
          latitude: 40.6413,
          longitude: -73.7781,
          at: new Date(nowMs),
        },
        { fetchImpl: offline as unknown as typeof fetch, nowMs },
      ),
    ).rejects.toMatchObject({ code: "network", status: 502 });

    // With the NWS pause cleared, both providers are tried and both fail.
    resetNwsFailureState();
    const failing = mockFetch(() => json({ error: true }, 503));
    await expect(
      fetchActivityWeather(
        {
          latitude: 40.6413,
          longitude: -73.7781,
          at: new Date(nowMs),
        },
        { fetchImpl: failing.fetchImpl, nowMs },
      ),
    ).rejects.toMatchObject({ code: "upstream", status: 502 });
    expect(failing.calls.map((call) => call.url.origin)).toEqual([
      "https://api.weather.gov",
      "https://api.open-meteo.com",
    ]);
  });

  it("uses Open-Meteo directly while NWS is paused after a failure", async () => {
    const unavailable = mockFetch((url) => {
      if (url.hostname === "api.weather.gov") return json({}, 503);
      return json(
        openMeteoBody({
          times: ["2026-12-22T10:00:00Z"],
          temperatures: [7.4],
        }),
      );
    });
    const failing = await fetchActivityWeather(
      {
        latitude: 40.7128,
        longitude: -74.006,
        at: new Date("2026-12-22T10:05:00Z"),
      },
      { fetchImpl: unavailable.fetchImpl, nowMs },
    );
    expect(failing.ok).toBe(true);

    const { fetchImpl, calls } = mockFetch((url) => {
      if (url.hostname === "api.weather.gov") {
        throw new Error("NWS should be skipped");
      }
      return json(
        openMeteoBody({
          times: ["2026-12-22T11:00:00Z"],
          temperatures: [8.1],
        }),
      );
    });
    const result = await fetchActivityWeather(
      {
        latitude: 40.7128,
        longitude: -74.006,
        at: new Date("2026-12-22T11:05:00Z"),
      },
      { fetchImpl, nowMs },
    );
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.weather.source).toBe("open_meteo_forecast");
    expect(result.weather.temperatureC).toBe(8.1);
    expect(calls).toHaveLength(1);
    expect(calls[0]!.url.origin).toBe("https://api.open-meteo.com");

    // After the cooldown, NWS is tried again.
    const later = mockFetch((url) => {
      if (url.pathname.startsWith("/points/")) return json(nwsPointsBody());
      if (url.pathname === "/stations/KNYC/observations") {
        return json(nwsObservationBody());
      }
      if (url.pathname === "/gridpoints/OKX/33,42/stations") {
        return json(nwsStationsBody(["KNYC"]));
      }
      return json({}, 404);
    });
    const retried = await fetchActivityWeather(
      {
        latitude: 40.7128,
        longitude: -74.006,
        at: new Date("2026-12-22T10:05:00Z"),
      },
      { fetchImpl: later.fetchImpl, nowMs: nowMs + 6 * 60 * 1_000 },
    );
    expect(retried.ok).toBe(true);
    if (!retried.ok) return;
    expect(retried.weather.source).toBe("nws_observation");
  });

  it("rejects invalid coordinates", async () => {
    await expect(
      fetchActivityWeather({
        latitude: 91,
        longitude: 0,
        at: new Date(nowMs),
      }),
    ).rejects.toMatchObject({ code: "invalid_query", status: 400 });
  });
});

describe("fetchDayForecast", () => {
  const nowMs = Date.parse("2026-12-26T17:00:00Z");

  beforeEach(() => {
    resetNwsFailureState();
  });

  it("loads a future day from the NWS daily forecast", async () => {
    const { fetchImpl, calls } = mockFetch((url) => {
      if (url.pathname.startsWith("/points/")) {
        return json(nwsPointsBody());
      }
      if (url.pathname === "/gridpoints/OKX/33,42/forecast") {
        return json(nwsDailyBody());
      }
      return json({}, 404);
    });

    const result = await fetchDayForecast(
      { latitude: 40.7128, longitude: -74.006, date: "2026-12-27" },
      { fetchImpl, nowMs },
    );

    expect(result).toEqual({
      ok: true,
      forecast: {
        date: "2026-12-27",
        summary: "Mostly Cloudy",
        highTemperatureC: 9.4,
        lowTemperatureC: 7.2,
        precipitationChancePercent: 96,
        windSpeedMps: 2.7,
        windDirectionDeg: 180,
        source: "nws",
        locationLabel: "New York, NY",
      },
    });
    expect(calls.map((call) => call.url.toString())).toEqual([
      NWS_POINTS_URL,
      NWS_FORECAST_URL,
    ]);
    expectNwsHeaders(calls);
  });

  it("falls back to Open-Meteo when NWS does not cover the point", async () => {
    const { fetchImpl, calls } = mockFetch((url) => {
      if (url.hostname === "api.weather.gov") {
        return json({ status: 404, detail: "InvalidPoint" }, 404);
      }
      return json(openMeteoDailyBody("2026-12-27"));
    });

    const result = await fetchDayForecast(
      { latitude: 40.7128, longitude: -74.006, date: "2026-12-27" },
      { fetchImpl, nowMs },
    );

    expect(result).toEqual({
      ok: true,
      forecast: {
        date: "2026-12-27",
        summary: "Partly cloudy",
        highTemperatureC: 8.2,
        lowTemperatureC: 3.1,
        precipitationChancePercent: 40,
        windSpeedMps: 6,
        windDirectionDeg: 270,
        source: "open-meteo",
        locationLabel: null,
      },
    });
    expect(calls).toHaveLength(2);
    expect(calls[0]!.url.toString()).toBe(NWS_POINTS_URL);
    const fallback = calls[1]!.url;
    expect(fallback.origin).toBe("https://api.open-meteo.com");
    expect(fallback.pathname).toBe("/v1/forecast");
    expect(fallback.searchParams.get("latitude")).toBe("40.7128");
    expect(fallback.searchParams.get("longitude")).toBe("-74.0060");
    expect(fallback.searchParams.get("daily")).toContain("weather_code");
    expect(fallback.searchParams.get("daily")).toContain(
      "temperature_2m_max",
    );
    expect(fallback.searchParams.get("daily")).toContain("wind_speed_10m_max");
    expect(fallback.searchParams.get("wind_speed_unit")).toBe("ms");
    expect(fallback.searchParams.get("timezone")).toBe("auto");
    expect(fallback.searchParams.get("start_date")).toBe("2026-12-27");
    expect(fallback.searchParams.get("end_date")).toBe("2026-12-27");
  });

  it("falls back to Open-Meteo for days beyond the NWS daily periods", async () => {
    const { fetchImpl, calls } = mockFetch((url) => {
      if (url.pathname.startsWith("/points/")) {
        return json(nwsPointsBody());
      }
      if (url.pathname === "/gridpoints/OKX/33,42/forecast") {
        return json(nwsDailyBody());
      }
      return json(openMeteoDailyBody("2027-01-02"));
    });

    const result = await fetchDayForecast(
      { latitude: 40.7128, longitude: -74.006, date: "2027-01-02" },
      { fetchImpl, nowMs },
    );

    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.forecast.source).toBe("open-meteo");
    expect(calls.map((call) => call.url.origin)).toEqual([
      "https://api.weather.gov",
      "https://api.weather.gov",
      "https://api.open-meteo.com",
    ]);
  });

  it("falls back to Open-Meteo when the NWS forecast request fails", async () => {
    const { fetchImpl, calls } = mockFetch((url) => {
      if (url.hostname === "api.weather.gov") return json({}, 503);
      return json(openMeteoDailyBody("2026-12-27"));
    });

    const result = await fetchDayForecast(
      { latitude: 40.7128, longitude: -74.006, date: "2026-12-27" },
      { fetchImpl, nowMs },
    );

    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.forecast.source).toBe("open-meteo");
    expect(calls).toHaveLength(2);
  });

  it("uses Open-Meteo for days beyond the NWS lookahead", async () => {
    const { fetchImpl, calls } = mockFetch(() =>
      json({ error: true, reason: "out of range" }, 400),
    );

    const result = await fetchDayForecast(
      { latitude: 40.7128, longitude: -74.006, date: "2027-01-05" },
      { fetchImpl, nowMs },
    );

    expect(result).toMatchObject({ ok: false, reason: "out_of_range" });
    expect(calls).toHaveLength(1);
    expect(calls[0]!.url.origin).toBe("https://api.open-meteo.com");
  });

  it("reports days beyond the forecast horizon without fetching", async () => {
    const { fetchImpl, calls } = mockFetch(() => json({}));
    const result = await fetchDayForecast(
      { latitude: 40.7128, longitude: -74.006, date: "2027-01-15" },
      { fetchImpl, nowMs },
    );
    expect(result).toMatchObject({ ok: false, reason: "out_of_range" });
    expect(calls).toHaveLength(0);
  });

  it("reports past days without fetching", async () => {
    const { fetchImpl, calls } = mockFetch(() => json({}));
    const result = await fetchDayForecast(
      { latitude: 40.7128, longitude: -74.006, date: "2026-12-25" },
      { fetchImpl, nowMs },
    );
    expect(result).toMatchObject({ ok: false, reason: "in_past" });
    expect(calls).toHaveLength(0);
  });

  it("reports no_data when no forecast covers the day", async () => {
    const { fetchImpl } = mockFetch((url) => {
      if (url.hostname === "api.weather.gov") {
        return json({ status: 404, detail: "InvalidPoint" }, 404);
      }
      return json(
        openMeteoDailyBody("2026-12-27", {
          temperature_2m_max: [null],
          temperature_2m_min: [null],
        }),
      );
    });
    const result = await fetchDayForecast(
      { latitude: 40.7128, longitude: -74.006, date: "2026-12-27" },
      { fetchImpl, nowMs },
    );
    expect(result).toMatchObject({ ok: false, reason: "no_data" });
  });

  it("throws when both providers are unavailable", async () => {
    const { fetchImpl, calls } = mockFetch(() => json({}, 503));
    await expect(
      fetchDayForecast(
        { latitude: 40.7128, longitude: -74.006, date: "2026-12-27" },
        { fetchImpl, nowMs },
      ),
    ).rejects.toMatchObject({ code: "upstream", status: 502 });
    expect(calls.map((call) => call.url.origin)).toEqual([
      "https://api.weather.gov",
      "https://api.open-meteo.com",
    ]);
  });

  it("uses Open-Meteo directly while NWS is paused after a failure", async () => {
    const unavailable = mockFetch((url) => {
      if (url.hostname === "api.weather.gov") return json({}, 503);
      return json(openMeteoDailyBody("2026-12-27"));
    });
    const failing = await fetchDayForecast(
      { latitude: 40.7128, longitude: -74.006, date: "2026-12-27" },
      { fetchImpl: unavailable.fetchImpl, nowMs },
    );
    expect(failing.ok).toBe(true);

    const { fetchImpl, calls } = mockFetch((url) => {
      if (url.hostname === "api.weather.gov") {
        throw new Error("NWS should be skipped");
      }
      return json(openMeteoDailyBody("2026-12-27"));
    });
    const result = await fetchDayForecast(
      { latitude: 40.7128, longitude: -74.006, date: "2026-12-27" },
      { fetchImpl, nowMs },
    );
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.forecast.source).toBe("open-meteo");
    expect(calls).toHaveLength(1);
    expect(calls[0]!.url.origin).toBe("https://api.open-meteo.com");
  });

  it("rejects invalid dates and coordinates", async () => {
    await expect(
      fetchDayForecast({
        latitude: 40.7128,
        longitude: -74.006,
        date: "2026-02-30",
      }),
    ).rejects.toMatchObject({ code: "invalid_query", status: 400 });
    await expect(
      fetchDayForecast({
        latitude: 95,
        longitude: -74.006,
        date: "2026-12-27",
      }),
    ).rejects.toMatchObject({ code: "invalid_query", status: 400 });
  });
});

describe("hourly forecast", () => {
  it("parses NWS hourly periods into a sorted series", () => {
    const points = parseNwsHourlyForecast(nwsHourlyBody());
    expect(points).toHaveLength(2);
    expect(points[0]).toEqual({
      time: "2026-12-22T14:00:00.000Z",
      temperatureC: 7.2,
      feelsLikeC: null,
      windSpeedMps: 3.6,
      windGustMps: null,
      windDirectionDeg: 270,
      humidityPercent: 60,
      precipitationChancePercent: 0,
      precipitationMm: null,
      summary: "Cloudy",
    });
    expect(points[1]!.temperatureC).toBe(8.3);
    expect(points[1]!.windSpeedMps).toBe(5.4);
    expect(points[1]!.windDirectionDeg).toBe(225);
    expect(points[1]!.precipitationChancePercent).toBe(1);
    expect(parseNwsHourlyForecast({})).toEqual([]);
  });

  it("parses Open-Meteo hourly rows and skips hours without temperature", () => {
    const body = openMeteoBody({
      times: [
        "2026-12-22T11:00:00Z",
        "2026-12-22T09:00:00Z",
        "2026-12-22T10:00:00Z",
      ],
      temperatures: [8, 6, null],
    });
    const points = parseOpenMeteoHourlyForecast(body);
    expect(points).toHaveLength(2);
    expect(points[0]!.time).toBe("2026-12-22T09:00:00.000Z");
    expect(points[0]!.temperatureC).toBe(6);
    expect(points[1]!.time).toBe("2026-12-22T11:00:00.000Z");
    expect(points[1]!.temperatureC).toBe(8);
    expect(points[1]!.feelsLikeC).toBe(8);
    expect(points[1]!.windSpeedMps).toBe(5);
    expect(points[1]!.windGustMps).toBe(10);
    expect(points[1]!.windDirectionDeg).toBe(270);
    expect(points[1]!.humidityPercent).toBe(64);
    expect(points[1]!.precipitationChancePercent).toBe(40);
    expect(points[1]!.precipitationMm).toBe(0.4);
    expect(points[1]!.summary).toBe("Partly cloudy");
    expect(parseOpenMeteoHourlyForecast({})).toEqual([]);
  });

  it("loads hourly forecast hours from the NWS hourly forecast", async () => {
    const nowMs = Date.parse("2026-12-22T14:00:00Z");
    const { fetchImpl, calls } = mockFetch((url) => {
      if (url.pathname.startsWith("/points/")) return json(nwsPointsBody());
      if (url.pathname === "/gridpoints/OKX/33,42/forecast/hourly") {
        return json(nwsHourlyBody());
      }
      return json({}, 404);
    });
    const result = await fetchHourlyForecast(
      { latitude: 40.7128, longitude: -74.006 },
      { fetchImpl, nowMs },
    );
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.forecast.source).toBe("nws");
    expect(result.forecast.locationLabel).toBe("New York, NY");
    expect(result.forecast.hourly).toHaveLength(2);
    expect(result.forecast.hourly[0]!.time).toBe("2026-12-22T14:00:00.000Z");
    expect(calls.map((call) => call.url.toString())).toEqual([
      NWS_POINTS_URL,
      NWS_HOURLY_URL,
    ]);
    expectNwsHeaders(calls);
  });

  it("falls back to Open-Meteo hourly outside NWS coverage", async () => {
    const nowMs = Date.parse("2026-12-22T14:30:00Z");
    const { fetchImpl, calls } = mockFetch((url) => {
      if (url.hostname === "api.weather.gov") {
        return json({ status: 404, detail: "InvalidPoint" }, 404);
      }
      return json(
        openMeteoBody({
          times: [
            "2026-12-22T13:00:00Z",
            "2026-12-22T14:00:00Z",
            "2026-12-22T15:00:00Z",
            "2026-12-22T16:00:00Z",
          ],
          temperatures: [7, 8, 9, 10],
        }),
      );
    });
    const result = await fetchHourlyForecast(
      { latitude: 51.5074, longitude: -0.1278 },
      { fetchImpl, nowMs },
    );
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.forecast.source).toBe("open-meteo");
    expect(result.forecast.locationLabel).toBeNull();
    expect(result.forecast.hourly.map((point) => point.time)).toEqual([
      "2026-12-22T14:00:00.000Z",
      "2026-12-22T15:00:00.000Z",
      "2026-12-22T16:00:00.000Z",
    ]);
    const fallback = calls[1]!.url;
    expect(fallback.origin).toBe("https://api.open-meteo.com");
    expect(fallback.pathname).toBe("/v1/forecast");
    expect(fallback.searchParams.get("latitude")).toBe("51.5074");
    expect(fallback.searchParams.get("longitude")).toBe("-0.1278");
    expect(fallback.searchParams.get("hourly")).toContain("temperature_2m");
    expect(fallback.searchParams.get("hourly")).toContain("wind_gusts_10m");
    expect(fallback.searchParams.get("wind_speed_unit")).toBe("ms");
    expect(fallback.searchParams.get("timezone")).toBe("UTC");
    expect(fallback.searchParams.get("timeformat")).toBe("unixtime");
    expect(fallback.searchParams.get("forecast_days")).toBe("7");
  });

  it("falls back to Open-Meteo when the NWS hourly request fails", async () => {
    const nowMs = Date.parse("2026-12-22T14:30:00Z");
    const { fetchImpl, calls } = mockFetch((url) => {
      if (url.hostname === "api.weather.gov") {
        if (url.pathname.startsWith("/points/")) return json(nwsPointsBody());
        return json({}, 503);
      }
      return json(
        openMeteoBody({
          times: ["2026-12-22T15:00:00Z"],
          temperatures: [11],
        }),
      );
    });
    const result = await fetchHourlyForecast(
      { latitude: 40.7128, longitude: -74.006 },
      { fetchImpl, nowMs },
    );
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.forecast.source).toBe("open-meteo");
    expect(result.forecast.hourly[0]!.temperatureC).toBe(11);
    expect(calls.map((call) => call.url.origin)).toEqual([
      "https://api.weather.gov",
      "https://api.weather.gov",
      "https://api.open-meteo.com",
    ]);
  });

  it("reports no_data when no usable hours come back", async () => {
    const nowMs = Date.parse("2026-12-22T14:30:00Z");
    const { fetchImpl } = mockFetch((url) => {
      if (url.hostname === "api.weather.gov") {
        return json({ status: 404, detail: "InvalidPoint" }, 404);
      }
      return json({ hourly: { time: [], temperature_2m: [] } });
    });
    const result = await fetchHourlyForecast(
      { latitude: 51.5074, longitude: -0.1278 },
      { fetchImpl, nowMs },
    );
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.reason).toBe("no_data");
  });

  it("throws safe errors when both providers fail and rejects bad coordinates", async () => {
    const { fetchImpl } = mockFetch(() => json({}, 500));
    await expect(
      fetchHourlyForecast(
        { latitude: 40.7128, longitude: -74.006 },
        { fetchImpl, nowMs: Date.parse("2026-12-22T14:30:00Z") },
      ),
    ).rejects.toMatchObject({ code: "upstream", status: 502 });
    await expect(
      fetchHourlyForecast({ latitude: 91, longitude: 0 }),
    ).rejects.toMatchObject({ code: "invalid_query", status: 400 });
  });
});

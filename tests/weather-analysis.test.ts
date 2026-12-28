import { describe, expect, it } from "vitest";
import type { ActivityWeather, HourlyForecastPoint } from "@/lib/weather";
import {
  analyzeActivityWeather,
  analyzeRouteWind,
  apparentTemperatureC,
  assessConditions,
  bearingDegrees,
  bearingLabel,
  buildForecastPlan,
  classifyThermal,
  describeRouteWind,
  findBestTrainingWindows,
  heatIndexC,
  largestRemainderPercents,
  overallRouteBearing,
  scoreHourlyForecast,
  sportForActivityType,
  windChillC,
  windComponents,
} from "@/lib/weather-analysis";

function hour(
  time: string,
  overrides: Partial<HourlyForecastPoint> = {},
): HourlyForecastPoint {
  return {
    time,
    temperatureC: 12,
    feelsLikeC: null,
    windSpeedMps: 2,
    windGustMps: 3,
    windDirectionDeg: 270,
    humidityPercent: 50,
    precipitationChancePercent: 5,
    precipitationMm: 0,
    summary: "Clear sky",
    ...overrides,
  };
}

function activityWeather(
  overrides: Partial<ActivityWeather> = {},
): ActivityWeather {
  return {
    temperatureC: 22,
    feelsLikeC: null,
    windSpeedMps: 5,
    windGustMps: null,
    windDirectionDeg: 0,
    humidityPercent: 50,
    precipitationChancePercent: 0,
    precipitationMm: 0,
    summary: "Clear sky",
    observedAt: "2026-12-20T08:00:00.000Z",
    source: "nws_observation",
    ...overrides,
  };
}

describe("bearings and wind components", () => {
  it("computes compass bearings between points", () => {
    const origin = { latitude: 0, longitude: 0 };
    const north = bearingDegrees(origin, { latitude: 1, longitude: 0 });
    const east = bearingDegrees(origin, { latitude: 0, longitude: 1 });
    const south = bearingDegrees(origin, { latitude: -1, longitude: 0 });
    const west = bearingDegrees(origin, { latitude: 0, longitude: -1 });
    expect(north).toBeCloseTo(0, 3);
    expect(east).toBeCloseTo(90, 3);
    expect(south).toBeCloseTo(180, 3);
    expect(west).toBeCloseTo(270, 3);
    expect(bearingLabel(0)).toBe("N");
    expect(bearingLabel(44)).toBe("NE");
    expect(bearingLabel(200)).toBe("S");
    expect(bearingLabel(-45)).toBe("NW");
  });

  it("splits wind into headwind, tailwind, and crosswind", () => {
    const head = windComponents(10, 0, 0);
    expect(head.type).toBe("headwind");
    expect(head.headwindMps).toBe(10);
    expect(head.tailwindMps).toBe(0);
    expect(head.crosswindMps).toBe(0);

    const tail = windComponents(10, 180, 0);
    expect(tail.type).toBe("tailwind");
    expect(tail.tailwindMps).toBe(10);
    expect(tail.headwindMps).toBe(0);

    const right = windComponents(10, 90, 0);
    expect(right.type).toBe("crosswind");
    expect(right.crosswindMps).toBe(10);
    expect(right.crosswindSide).toBe("right");
    expect(right.relativeAngleDeg).toBe(90);

    const left = windComponents(10, 270, 0);
    expect(left.crosswindSide).toBe("left");
    expect(left.relativeAngleDeg).toBe(-90);

    const quarter = windComponents(10, 45, 0);
    expect(quarter.headwindMps).toBeCloseTo(7.07, 2);
    expect(quarter.crosswindMps).toBeCloseTo(7.07, 2);

    expect(windComponents(0.4, 0, 0).type).toBe("calm");
  });

  it("describes the overall route bearing", () => {
    const line = [
      { latitude: 0, longitude: 0 },
      { latitude: 0.005, longitude: 0 },
      { latitude: 0.02, longitude: 0 },
    ];
    expect(overallRouteBearing(line)).toBeCloseTo(0, 1);
    expect(overallRouteBearing([{ latitude: 0, longitude: 0 }])).toBeNull();
  });
});

describe("route wind", () => {
  it("splits an out-and-back route into headwind and tailwind", () => {
    const outAndBack = [
      { latitude: 0, longitude: 0 },
      { latitude: 0.01, longitude: 0 },
      { latitude: 0.02, longitude: 0 },
      { latitude: 0.01, longitude: 0 },
      { latitude: 0, longitude: 0 },
    ];
    const run = analyzeRouteWind(outAndBack, 5, 0, "run");
    expect(run.hasRoute).toBe(true);
    expect(run.samples).toBe(4);
    expect(run.headwindPercent).toBe(50);
    expect(run.tailwindPercent).toBe(50);
    expect(run.crosswindPercent).toBe(0);
    expect(run.meanHeadwindMps).toBe(2.5);
    expect(run.meanTailwindMps).toBe(2.5);
    // Headwind costs more time than the matching tailwind saves.
    expect(run.estimatedImpactPercent).toBe(1.7);

    const ride = analyzeRouteWind(outAndBack, 5, 0, "ride");
    expect(ride.estimatedImpactPercent).toBe(4);
  });

  it("handles a loop with crosswind segments", () => {
    const square = [
      { latitude: 0, longitude: 0 },
      { latitude: 0.01, longitude: 0 },
      { latitude: 0.01, longitude: 0.01 },
      { latitude: 0, longitude: 0.01 },
      { latitude: 0, longitude: 0 },
    ];
    const wind = analyzeRouteWind(square, 4, 0, "ride");
    expect(wind.hasRoute).toBe(true);
    expect(
      wind.headwindPercent +
        wind.tailwindPercent +
        wind.crosswindPercent +
        wind.calmPercent,
    ).toBe(100);
    expect(wind.headwindPercent).toBeGreaterThan(0);
    expect(wind.tailwindPercent).toBeGreaterThan(0);
    expect(wind.crosswindPercent).toBeGreaterThan(40);
    expect(wind.meanCrosswindMps).toBeGreaterThanOrEqual(1.9);
    expect(wind.estimatedImpactPercent).toBeGreaterThan(0);
  });

  it("treats calm wind as still air and rejects missing inputs", () => {
    const line = [
      { latitude: 0, longitude: 0 },
      { latitude: 0.01, longitude: 0 },
    ];
    const calm = analyzeRouteWind(line, 0.2, 0, "run");
    expect(calm.hasRoute).toBe(true);
    expect(calm.calmPercent).toBe(100);
    expect(calm.estimatedImpactPercent).toBe(0);

    expect(analyzeRouteWind(line, null, 0, "run").hasRoute).toBe(false);
    expect(analyzeRouteWind(line, 5, null, "run").hasRoute).toBe(false);
    expect(analyzeRouteWind([line[0]!], 5, 0, "run").hasRoute).toBe(false);
    expect(
      analyzeRouteWind(
        [line[0]!, { latitude: 0, longitude: 0 }],
        5,
        0,
        "run",
      ).hasRoute,
    ).toBe(false);
  });

  it("writes integer percentages that sum to 100", () => {
    expect(largestRemainderPercents([1, 1, 1])).toEqual([34, 33, 33]);
    expect(
      largestRemainderPercents([1, 1, 1]).reduce((sum, value) => sum + value, 0),
    ).toBe(100);
    expect(largestRemainderPercents([0, 0])).toEqual([0, 0]);
    expect(describeRouteWind(null)).toBeNull();
  });
});

describe("thermal stress", () => {
  it("computes heat index only for hot, humid air", () => {
    const index = heatIndexC(32, 70);
    expect(index).not.toBeNull();
    expect(index!).toBeGreaterThan(36);
    expect(index!).toBeLessThan(42);
    expect(heatIndexC(30, 80)).toBeGreaterThan(30);
    expect(heatIndexC(20, 90)).toBeNull();
    expect(heatIndexC(32, 30)).toBeNull();
  });

  it("computes wind chill only for cold, windy air", () => {
    const chill = windChillC(0, 10);
    expect(chill).not.toBeNull();
    expect(chill!).toBeLessThan(-5);
    expect(windChillC(-5, 5)).toBeLessThan(-5);
    expect(windChillC(15, 10)).toBeNull();
    expect(windChillC(0, 1)).toBeNull();
  });

  it("uses provider feels-like first, then heat index or wind chill", () => {
    expect(
      apparentTemperatureC({
        temperatureC: 20,
        feelsLikeC: 25,
        windSpeedMps: 3,
      }),
    ).toBe(25);
    expect(
      apparentTemperatureC({
        temperatureC: 32,
        humidityPercent: 75,
        windSpeedMps: 1,
      }),
    ).toBeGreaterThan(36);
    expect(
      apparentTemperatureC({
        temperatureC: 0,
        windSpeedMps: 12,
        feelsLikeC: null,
      }),
    ).toBeLessThan(-5);
    expect(
      apparentTemperatureC({
        temperatureC: 15,
        humidityPercent: 50,
        windSpeedMps: 2,
      }),
    ).toBe(15);
  });

  it("classifies thermal bands", () => {
    expect(classifyThermal(-3)).toBe("cold");
    expect(classifyThermal(5)).toBe("cool");
    expect(classifyThermal(15)).toBe("comfortable");
    expect(classifyThermal(23)).toBe("warm");
    expect(classifyThermal(30)).toBe("hot");
    expect(classifyThermal(37)).toBe("very_hot");
  });
});

describe("assessConditions", () => {
  const mild = {
    temperatureC: 12,
    humidityPercent: 50,
    windSpeedMps: 2,
    windGustMps: 4,
    precipitationChancePercent: 5,
    precipitationMm: 0,
    summary: "Clear sky",
  };

  it("rates a mild, dry, calm day as ideal", () => {
    const result = assessConditions(mild, "run");
    expect(result.score).toBe(100);
    expect(result.rating).toBe("ideal");
    expect(result.summary).toBe("Ideal for a run.");
    expect(result.reasons).toContain("Mild (12°C)");
    expect(result.reasons).toContain("Light wind");
    expect(result.reasons).toContain("Dry");
  });

  it("drops the score for rain", () => {
    const result = assessConditions(
      {
        ...mild,
        precipitationChancePercent: 90,
        precipitationMm: 3,
        summary: "Heavy rain",
      },
      "run",
    );
    expect(result.score).toBeLessThanOrEqual(48);
    expect(result.rating).not.toBe("good");
    expect(result.reasons.some((reason) => reason.startsWith("Rain very likely"))).toBe(true);
  });

  it("marks thunderstorms as unsafe", () => {
    const result = assessConditions(
      { ...mild, summary: "Thunderstorms likely" },
      "ride",
    );
    expect(result.score).toBe(0);
    expect(result.rating).toBe("unsafe");
    expect(result.summary).toContain("Unsafe for a ride");
    expect(result.reasons.some((reason) => /thunder/i.test(reason))).toBe(true);
  });

  it("flags dangerous heat and high humidity", () => {
    const result = assessConditions(
      {
        ...mild,
        temperatureC: 33,
        humidityPercent: 85,
        windSpeedMps: 1,
      },
      "run",
    );
    expect(result.rating).toBe("unsafe");
    expect(result.reasons).toContain("Dangerous heat");
    expect(result.reasons).toContain("Very humid");
  });

  it("uses sport-specific comfort bands", () => {
    const warm = { ...mild, temperatureC: 25 };
    const run = assessConditions(warm, "run");
    const ride = assessConditions(warm, "ride");
    expect(ride.score).toBeGreaterThan(run.score);
    expect(ride.rating).toBe("ideal");
    expect(run.rating).toBe("good");
  });

  it("penalizes strong wind and gusts, and formats imperial units", () => {
    const windy = assessConditions(
      { ...mild, windSpeedMps: 11, windGustMps: 16, humidityPercent: null },
      "ride",
      "imperial",
    );
    expect(windy.score).toBeLessThan(42);
    expect(windy.rating).toBe("poor");
    expect(windy.reasons.some((reason) => reason.startsWith("Windy"))).toBe(true);
    expect(windy.reasons.some((reason) => reason.startsWith("Strong gusts"))).toBe(true);
    expect(windy.reasons.some((reason) => reason.includes("mph"))).toBe(true);
  });

  it("handles missing weather fields without crashing", () => {
    const result = assessConditions(
      { temperatureC: null, windSpeedMps: null },
      "run",
    );
    expect(result.rating).toBe("ideal");
    expect(result.reasons).toContain("Light wind");
  });
});

describe("hourly forecast planning", () => {
  const dayOne = Array.from({ length: 24 }, (_, hourOfDay) => {
    const iso = `2026-12-28T${String(hourOfDay).padStart(2, "0")}:00:00.000Z`;
    const raining = hourOfDay >= 6 && hourOfDay <= 9;
    return hour(iso, {
      precipitationChancePercent: raining ? 95 : 5,
      precipitationMm: raining ? 2 : 0,
      summary: raining ? "Heavy rain" : "Clear sky",
    });
  });
  const dayTwo = Array.from({ length: 24 }, (_, hourOfDay) => {
    const iso = `2026-12-29T${String(hourOfDay).padStart(2, "0")}:00:00.000Z`;
    const hot = hourOfDay >= 12 && hourOfDay <= 17;
    return hour(iso, {
      temperatureC: hot ? 31 : 14,
      humidityPercent: hot ? 80 : 50,
      windSpeedMps: hot ? 4 : 2,
      windGustMps: hot ? 6 : 3,
      summary: hot ? "Sunny" : "Clear sky",
    });
  });
  const forecast = [...dayOne, ...dayTwo];

  it("picks dry two-hour windows and groups hours into local days", () => {
    const plan = buildForecastPlan(forecast, "run", {
      timeZone: "UTC",
      windowHours: 2,
      minHour: 5,
      maxHour: 22,
      perDay: 1,
    });
    expect(plan.map((day) => day.dateKey)).toEqual(["2026-12-28", "2026-12-29"]);
    const first = plan[0]!;
    expect(first.hours).toHaveLength(24);
    expect(first.highTemperatureC).toBe(12);
    expect(first.maxPrecipitationChancePercent).toBe(95);
    expect(first.bestWindow).not.toBeNull();
    const window = first.bestWindow!;
    expect(window.score).toBe(100);
    expect(window.rating).toBe("ideal");
    expect(window.hours).toHaveLength(2);
    expect(window.startLabel).toBe("10:00");
    expect(window.endLabel).toBe("12:00");
    expect(window.hours[0]!.hour + 1).toBe(window.hours[1]!.hour);
    expect(window.startTime).toBe("2026-12-28T10:00:00.000Z");
    expect(window.endTime).toBe("2026-12-28T12:00:00.000Z");

    const second = plan[1]!;
    expect(second.bestWindow).not.toBeNull();
    expect(second.bestWindow!.startLabel).toBe("05:00");
    expect(second.bestWindow!.score).toBe(100);
  });

  it("ranks the best windows first and can keep more than one per day", () => {
    const plan = buildForecastPlan(forecast, "run", {
      timeZone: "UTC",
      windowHours: 2,
      minHour: 5,
      maxHour: 22,
      perDay: 2,
    });
    const day = plan[0]!;
    // Windows that include the 06:00-09:00 rain block score lower.
    expect(day.windows).toHaveLength(2);
    expect(day.windows[0]!.score).toBeGreaterThanOrEqual(day.windows[1]!.score);
    expect(day.windows[0]!.hours.some((item) => item.hour === 7)).toBe(false);
    const small = [dayOne[6]!, dayOne[7]!, dayOne[10]!, dayOne[11]!];
    const windows = findBestTrainingWindows(
      scoreHourlyForecast(small, "run", { timeZone: "UTC" }),
      { windowHours: 2, minHour: 5, maxHour: 22, perDay: 3 },
    );
    expect(windows).toHaveLength(2);
    expect(windows[0]!.startLabel).toBe("10:00");
    expect(windows[0]!.score).toBe(100);
    expect(windows[1]!.startLabel).toBe("06:00");
    expect(windows[1]!.score).toBeLessThan(80);
    expect(windows[1]!.hours).toHaveLength(2);
  });

  it("scores hot humid hours for rides and flags unsafe windows", () => {
    const storm = [
      hour("2026-12-28T08:00:00.000Z", { summary: "Clear sky" }),
      hour("2026-12-28T09:00:00.000Z", { summary: "Thunderstorms" }),
      hour("2026-12-28T10:00:00.000Z", { summary: "Clear sky" }),
    ];
    const windows = findBestTrainingWindows(
      scoreHourlyForecast(storm, "run", { timeZone: "UTC" }),
      { windowHours: 2, minHour: 5, maxHour: 22, perDay: 2 },
    );
    expect(windows).toHaveLength(2);
    expect(windows.every((window) => window.rating === "unsafe")).toBe(true);
    expect(windows.every((window) => window.score <= 19)).toBe(true);
  });

  it("groups hours in the requested time zone and drops finished hours", () => {
    const scored = scoreHourlyForecast(forecast, "run", {
      timeZone: "America/New_York",
      nowMs: Date.parse("2026-12-28T10:30:00Z"),
    });
    expect(scored[0]!.time).toBe("2026-12-28T10:00:00.000Z");
    expect(scored[0]!.dateKey).toBe("2026-12-28");
    expect(scored[0]!.hour).toBe(5);
    expect(scored[0]!.label).toBe("05:00");
    const noon = scored.find((item) => item.time === "2026-12-28T12:00:00.000Z");
    expect(noon?.hour).toBe(7);
    expect(noon?.dateKey).toBe("2026-12-28");
  });

  it("scores the same forecast differently for run and ride", () => {
    const coldWindy = [
      hour("2026-12-28T08:00:00.000Z", {
        temperatureC: 4,
        windSpeedMps: 9,
        windGustMps: 12,
        humidityPercent: 70,
      }),
      hour("2026-12-28T09:00:00.000Z", {
        temperatureC: 4,
        windSpeedMps: 9,
        windGustMps: 12,
        humidityPercent: 70,
      }),
    ];
    const run = findBestTrainingWindows(scoreHourlyForecast(coldWindy, "run", { timeZone: "UTC" }))[0]!;
    const ride = findBestTrainingWindows(scoreHourlyForecast(coldWindy, "ride", { timeZone: "UTC" }))[0]!;
    expect(ride.score).toBeLessThan(run.score);
    expect(ride.rating).not.toBe("ideal");
  });
});

describe("analyzeActivityWeather", () => {
  const northLine = [
    { latitude: 0, longitude: 0 },
    { latitude: 0.01, longitude: 0 },
    { latitude: 0.02, longitude: 0 },
  ];

  it("finds a headwind and estimates the time cost for a ride", () => {
    const analysis = analyzeActivityWeather({
      weather: activityWeather(),
      points: northLine,
      type: "Ride",
    });
    expect(analysis.sport).toBe("ride");
    expect(analysis.thermalStress).toBe("warm");
    expect(analysis.routeWind?.hasRoute).toBe(true);
    expect(analysis.windEffect).toBe("Headwind on 100% of the route");
    expect(analysis.estimatedImpactPercent).toBe(14);
    expect(analysis.routeBearingDeg).toBeCloseTo(0, 1);
    expect(analysis.notes.some((note) => note.includes("slower"))).toBe(true);
    expect(analysis.notes).toContain("Most of the route was into the wind.");
    expect(analysis.summary).toBe("Warm start with headwind on 100% of the route.");
  });

  it("uses smaller wind time factors for runs", () => {
    const run = analyzeActivityWeather({
      weather: activityWeather(),
      points: northLine,
      type: "Run",
    });
    expect(run.sport).toBe("run");
    expect(run.estimatedImpactPercent).toBe(7.5);
  });

  it("describes a tailwind and a crosswind", () => {
    const tail = analyzeActivityWeather({
      weather: activityWeather({ windDirectionDeg: 180 }),
      points: northLine,
      type: "Run",
    });
    expect(tail.windEffect).toBe("Tailwind on 100% of the route");
    expect(tail.estimatedImpactPercent).toBeLessThan(0);
    expect(tail.notes.some((note) => note.includes("helped"))).toBe(true);

    const cross = analyzeActivityWeather({
      weather: activityWeather({ windDirectionDeg: 0 }),
      points: [
        { latitude: 0, longitude: 0 },
        { latitude: 0, longitude: 0.02 },
      ],
      type: "Ride",
    });
    expect(cross.windEffect).toBe("Crosswind on 100% of the route");
    expect(cross.estimatedImpactPercent).toBe(0);
    expect(cross.notes).toContain("Crosswind was the main wind factor on this route.");
  });

  it("works without a GPS route", () => {
    const analysis = analyzeActivityWeather({
      weather: activityWeather({ temperatureC: 15, windSpeedMps: 3 }),
      points: null,
      type: "Ride",
    });
    expect(analysis.routeWind).toBeNull();
    expect(analysis.windEffect).toBeNull();
    expect(analysis.estimatedImpactPercent).toBeNull();
    expect(analysis.notes.some((note) => note.startsWith("Wind from N at"))).toBe(true);
    expect(analysis.summary).toBe("Mild start with wind from N at 10.8 km/h.");
  });

  it("adds heat and humidity guidance for hot sessions", () => {
    const analysis = analyzeActivityWeather({
      weather: activityWeather({
        temperatureC: 33,
        feelsLikeC: 38,
        humidityPercent: 85,
        windSpeedMps: 1,
        windDirectionDeg: 90,
      }),
      points: null,
      type: "Run",
    });
    expect(analysis.thermalStress).toBe("very_hot");
    expect(analysis.perceivedTemperatureC).toBe(38);
    expect(analysis.heatStressNote).toContain("high heat strain");
    expect(analysis.notes.some((note) => note.includes("Humid air"))).toBe(true);
    expect(analysis.notes.some((note) => note.includes("felt like"))).toBe(true);
  });

  it("maps activity types to weather sports", () => {
    expect(sportForActivityType("Ride")).toBe("ride");
    expect(sportForActivityType("GravelBike")).toBe("ride");
    expect(sportForActivityType("Run")).toBe("run");
    expect(sportForActivityType("TrailRun")).toBe("run");
    expect(sportForActivityType("Hike")).toBe("run");
    expect(sportForActivityType("Swim")).toBeNull();
    expect(sportForActivityType(null)).toBeNull();
    const swim = analyzeActivityWeather({
      weather: activityWeather(),
      points: northLine,
      type: "Swim",
    });
    expect(swim.sport).toBeNull();
    expect(swim.routeWind?.hasRoute).toBe(true);
  });
});

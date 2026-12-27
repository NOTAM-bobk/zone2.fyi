import { describe, expect, it } from "vitest";
import {
  activitySummaryFromDetail,
  applyEventActivityLinks,
  buildPlannedVsActual,
  findLinkedEventForActivity,
  getEventActivityCandidates,
  parseEventActivityLinks,
  serializeEventActivityLinks,
} from "@/lib/event-links";
import { buildComplianceMap } from "@/lib/planning";
import type {
  ActivityDetail,
  ActivitySummary,
  CalendarEventSummary,
} from "@/lib/intervals/types";

function makeEvent(
  overrides: Partial<CalendarEventSummary> & { id: string },
): CalendarEventSummary {
  return {
    startDateLocal: "2026-12-16T07:00:00",
    endDateLocal: null,
    category: "WORKOUT",
    type: "Run",
    name: "Planned run",
    description: null,
    plannedTimeSeconds: 3600,
    plannedDistanceMeters: 10000,
    plannedLoad: 80,
    ...overrides,
  };
}

function makeActivity(
  overrides: Partial<ActivitySummary> & { id: string },
): ActivitySummary {
  return {
    name: "Run",
    startDateLocal: "2026-12-16T07:05:00",
    startDate: "2026-12-16T12:05:00Z",
    type: "Run",
    distanceMeters: 10000,
    movingTimeSeconds: 3600,
    elevationGainMeters: 50,
    averageSpeedMps: 2.8,
    averageHeartRate: 145,
    averageWatts: null,
    trainingLoad: 80,
    limited: false,
    pairedEventId: null,
    compliance: null,
    ...overrides,
  };
}

function makeDetail(overrides: Partial<ActivityDetail> = {}): ActivityDetail {
  return {
    id: "a1",
    name: "Evening Run",
    description: null,
    startDateLocal: "2026-12-16T18:00:00",
    startDate: "2026-12-16T18:00:00Z",
    type: "Run",
    subType: null,
    trainer: false,
    commute: false,
    race: false,
    limited: false,
    deviceName: null,
    distanceMeters: 5000,
    movingTimeSeconds: 1500,
    elapsedTimeSeconds: 1500,
    elevationGainMeters: 40,
    elevationLossMeters: 40,
    averageSpeedMps: 3.33,
    maxSpeedMps: 4,
    averageHeartRate: 150,
    maxHeartRate: 170,
    averageCadence: 88,
    maxCadence: 94,
    calories: 320,
    averageTempC: null,
    hasWeather: false,
    averageWeatherTempC: null,
    averageFeelsLikeC: null,
    averageWindSpeedMps: null,
    averageWindGustMps: null,
    prevailingWindDeg: null,
    averageClouds: null,
    headwindPercent: null,
    tailwindPercent: null,
    maxRain: null,
    maxSnow: null,
    averageWatts: null,
    weightedAverageWatts: null,
    maxWatts: null,
    trainingLoad: 60,
    intensityPercent: null,
    rpe: null,
    feel: null,
    fitness: null,
    fatigue: null,
    carbsUsedGrams: null,
    carbsIngestedGrams: null,
    variabilityIndex: null,
    ftpWatts: null,
    joules: null,
    weightKg: null,
    decouplingPercent: null,
    efficiencyFactor: null,
    trimp: null,
    strainScore: null,
    powerLoad: null,
    hrLoad: null,
    paceLoad: null,
    stanceTimeMs: null,
    verticalOscillationMm: null,
    verticalRatio: null,
    strideLengthMeters: null,
    stanceBalancePercent: null,
    legSpringStiffness: null,
    impactLoadingRate: null,
    zoneSets: [],
    ...overrides,
  };
}

describe("manual event-activity links", () => {
  it("round-trips links and drops bad or duplicate entries", () => {
    const raw = JSON.stringify([
      { eventId: "e1", activityId: "a1" },
      { eventId: "e1", activityId: "a2" },
      { eventId: "e2", activityId: "a1" },
      { eventId: "", activityId: "a3" },
      { eventId: "e3", activityId: 7 },
      { eventId: " e4 ", activityId: " a4 " },
    ]);
    const links = parseEventActivityLinks(raw);
    expect(links).toEqual([
      { eventId: "e1", activityId: "a1" },
      { eventId: "e4", activityId: "a4" },
    ]);
    expect(parseEventActivityLinks(serializeEventActivityLinks(links))).toEqual(
      links,
    );
    expect(parseEventActivityLinks("{not json")).toEqual([]);
    expect(parseEventActivityLinks(null)).toEqual([]);
  });

  it("overrides the upstream pairing and clears the old compliance value", () => {
    const events = [
      makeEvent({ id: "e1" }),
      makeEvent({ id: "e2", plannedLoad: 100 }),
    ];
    const activities = [
      makeActivity({
        id: "a1",
        pairedEventId: "e1",
        compliance: 100,
        trainingLoad: 50,
      }),
    ];
    const applied = applyEventActivityLinks(activities, events, [
      { eventId: "e2", activityId: "a1" },
    ]);
    expect(applied[0]?.pairedEventId).toBe("e2");
    expect(applied[0]?.compliance).toBeNull();

    // e1 is now missed; e2 uses the planned load ratio (50 of 100).
    const compliance = buildComplianceMap(events, applied, "2026-12-18");
    expect(compliance.get("e1")?.state).toBe("missed");
    expect(compliance.get("e2")).toEqual({
      state: "partial",
      percent: 50,
      basis: "load",
    });
  });

  it("keeps an activity paired to the same manual event unchanged", () => {
    const events = [makeEvent({ id: "e1" })];
    const activities = [
      makeActivity({ id: "a1", pairedEventId: "e1", compliance: 100 }),
    ];
    const applied = applyEventActivityLinks(activities, events, [
      { eventId: "e1", activityId: "a1" },
    ]);
    expect(applied[0]).toBe(activities[0]);
  });

  it("ignores links to events that are not loaded", () => {
    const events = [makeEvent({ id: "e1" })];
    const activities = [
      makeActivity({ id: "a1", pairedEventId: "e9", compliance: 120 }),
    ];
    const applied = applyEventActivityLinks(activities, events, [
      { eventId: "e404", activityId: "a1" },
    ]);
    expect(applied[0]).toEqual(activities[0]);
  });

  it("finds the manual event first, then the pairing, then a match", () => {
    const events = [
      makeEvent({ id: "e1" }),
      makeEvent({ id: "e2", plannedLoad: 100 }),
    ];
    const activity = makeActivity({ id: "a1", pairedEventId: "e1" });
    const manual = findLinkedEventForActivity({
      events,
      activities: [activity],
      activityId: "a1",
      pairedEventId: "e1",
      todayKey: "2026-12-18",
      links: [{ eventId: "e2", activityId: "a1" }],
    });
    expect(manual?.event.id).toBe("e2");
    expect(manual?.source).toBe("manual");

    const paired = findLinkedEventForActivity({
      events,
      activities: [activity],
      activityId: "a1",
      pairedEventId: "e1",
      todayKey: "2026-12-18",
    });
    expect(paired?.event.id).toBe("e1");
    expect(paired?.source).toBe("paired");

    const matched = findLinkedEventForActivity({
      events,
      activities: [makeActivity({ id: "a1", trainingLoad: 95 })],
      activityId: "a1",
      todayKey: "2026-12-18",
    });
    expect(matched?.event.id).toBe("e2");
    expect(matched?.source).toBe("matched");

    const missingManual = findLinkedEventForActivity({
      events,
      activities: [activity],
      activityId: "a1",
      pairedEventId: "e1",
      todayKey: "2026-12-18",
      links: [{ eventId: "e99", activityId: "a1" }],
    });
    expect(missingManual).toBeNull();
  });

  it("builds a minimal summary from active detail", () => {
    const summary = activitySummaryFromDetail(
      makeDetail({ pairedEventId: "e1", limited: false }),
    );
    expect(summary).toMatchObject({
      id: "a1",
      name: "Evening Run",
      type: "Run",
      trainingLoad: 60,
      pairedEventId: "e1",
      compliance: null,
      limited: false,
    });
  });
});

describe("event activity candidates", () => {
  it("orders same-day same-sport activities first and skips far or limited ones", () => {
    const event = makeEvent({ id: "e1", type: "Run" });
    const activities = [
      makeActivity({
        id: "far",
        startDateLocal: "2026-12-01T07:00:00",
        startDate: "2026-12-01T12:00:00Z",
      }),
      makeActivity({
        id: "limited",
        limited: true,
        startDateLocal: "2026-12-16T08:00:00",
        startDate: "2026-12-16T13:00:00Z",
      }),
      makeActivity({ id: "ride-same-day", type: "Ride" }),
      makeActivity({
        id: "run-same-day",
        startDateLocal: "2026-12-16T18:00:00",
        startDate: "2026-12-16T23:00:00Z",
      }),
      makeActivity({
        id: "run-next-day",
        startDateLocal: "2026-12-17T07:00:00",
        startDate: "2026-12-17T12:00:00Z",
      }),
    ];
    const candidates = getEventActivityCandidates(event, activities);
    expect(candidates.map((item) => item.activity.id)).toEqual([
      "run-same-day",
      "ride-same-day",
      "run-next-day",
    ]);
    expect(candidates[0]?.dayGap).toBe(0);
    expect(candidates[0]?.sameSport).toBe(true);
    expect(candidates[1]?.sameSport).toBe(false);
    expect(candidates[2]?.dayGap).toBe(1);
  });

  it("excludes the linked activity and respects the gap limit", () => {
    const event = makeEvent({ id: "e1" });
    const activities = [
      makeActivity({ id: "a1" }),
      makeActivity({
        id: "a2",
        startDateLocal: "2026-12-20T07:00:00",
        startDate: "2026-12-20T12:00:00Z",
      }),
    ];
    const excluding = getEventActivityCandidates(event, activities, {
      excludeActivityId: "a1",
    });
    expect(excluding.map((item) => item.activity.id)).toEqual(["a2"]);

    const narrow = getEventActivityCandidates(event, activities, {
      maxDayGap: 1,
    });
    expect(narrow.map((item) => item.activity.id)).toEqual(["a1"]);
  });
});

describe("planned vs actual", () => {
  it("shows actual next to planned for distance, time, and load", () => {
    const event = makeEvent({
      id: "e1",
      name: "Evening Run",
      plannedDistanceMeters: 5000,
      plannedTimeSeconds: 1500,
      plannedLoad: 75,
    });
    const result = buildPlannedVsActual(
      makeDetail({ trainingLoad: 60 }),
      event,
      "metric",
    );
    expect(result.eventName).toBe("Evening Run");
    expect(result.rows).toEqual([
      { label: "Distance", actual: "5 km", planned: "5 km", percent: 100 },
      { label: "Time", actual: "25m", planned: "25m", percent: 100 },
      { label: "Load", actual: "60", planned: "75", percent: 80 },
    ]);
  });

  it("omits rows when the activity or the plan has no value", () => {
    const result = buildPlannedVsActual(
      makeDetail({ distanceMeters: null, movingTimeSeconds: 1500, trainingLoad: 60 }),
      makeEvent({
        id: "e1",
        plannedDistanceMeters: 5000,
        plannedTimeSeconds: null,
        plannedLoad: 0,
      }),
      "metric",
    );
    expect(result.rows).toEqual([]);
  });
});

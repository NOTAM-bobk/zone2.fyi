import { describe, expect, it } from "vitest";
import {
  applyPlanZonePrescriptions,
  planSportToZoneSport,
  sessionZonePrescription,
} from "@/lib/plan-zone-targets";
import { planSessionToEventInput, type PlanWeek } from "@/lib/plan-templates";
import type { StreamZoneSet } from "@/lib/stream-zones";

function set(overrides: Partial<StreamZoneSet> = {}): StreamZoneSet {
  return {
    id: "sz-pace",
    name: "Run pace",
    stream: "pace",
    sport: "run",
    anchors: [300, 330, 360, 390],
    zoneNames: [],
    updatedAt: "2026-12-28T10:00:00.000Z",
    ...overrides,
  };
}

describe("plan zone targets", () => {
  it("maps plan sports to stream zone sports", () => {
    expect(planSportToZoneSport("Run")).toBe("run");
    expect(planSportToZoneSport("Ride")).toBe("ride");
    expect(planSportToZoneSport("Swim")).toBe("swim");
    expect(planSportToZoneSport("Other")).toBe("other");
    expect(planSportToZoneSport("WeightTraining")).toBeNull();
  });

  it("picks zones by session type and stream preference", () => {
    const pace = set();
    const hr = set({
      id: "sz-hr",
      name: "Run HR",
      stream: "heartrate",
      sport: "all",
      anchors: [120, 140, 155, 170],
      zoneNames: [],
    });
    // Run prefers pace first. Easy uses 0.25 of 5 zones → index 1.
    expect(sessionZonePrescription([hr, pace], "run", "easy")).toBe(
      "Z2 6:00–6:30 min/km",
    );
    // Intervals use 0.8 of 5 zones → index 4 (fastest).
    expect(sessionZonePrescription([hr, pace], "run", "intervals")).toBe(
      "Z5 < 5:00 min/km",
    );
    // Tempo uses 0.55 of 5 zones → index 2.
    expect(sessionZonePrescription([pace], "run", "tempo")).toBe(
      "Z3 5:30–6:00 min/km",
    );
    // No power set for ride: falls back to heart rate (all sports).
    expect(sessionZonePrescription([hr], "ride", "long")).toBe(
      "Z2 120–140 bpm",
    );
    expect(sessionZonePrescription([pace], "ride", "easy")).toBeNull();
    expect(sessionZonePrescription([], "run", "easy")).toBeNull();
    expect(sessionZonePrescription([pace], "run", "rest")).toBeNull();
    expect(sessionZonePrescription([pace], "run", "cross")).toBeNull();
    expect(sessionZonePrescription([pace], "run", "strength")).toBeNull();
    expect(sessionZonePrescription([pace], null, "easy")).toBeNull();
  });

  it("prefers a sport-specific set over an all-sports set", () => {
    const allPace = set({
      id: "sz-all",
      sport: "all",
      anchors: [240, 270, 300, 330],
    });
    const runPace = set({
      id: "sz-run",
      sport: "run",
      anchors: [300, 330, 360, 390],
    });
    const sets = [allPace, runPace];
    expect(sessionZonePrescription(sets, "run", "easy")).toBe(
      "Z2 6:00–6:30 min/km",
    );
    expect(sessionZonePrescription([allPace], "run", "easy")).toBe(
      "Z2 5:00–5:30 min/km",
    );
    // Pace zones do not drive ride sessions, which prefer power, heart rate,
    // or speed.
    expect(sessionZonePrescription(sets, "ride", "easy")).toBeNull();
  });

  it("attaches prescriptions to plan weeks without changing empty sets", () => {
    const weeks: PlanWeek[] = [
      {
        weekNumber: 1,
        startDate: "2026-12-28",
        endDate: "2027-01-03",
        phase: "base",
        focus: "Base",
        targetDistanceMeters: 20_000,
        sessions: [
          {
            date: "2026-12-28",
            type: "easy",
            sport: "Run",
            name: "Easy run",
            description: "Relaxed.",
            durationMinutes: 40,
            distanceMeters: 6000,
          },
          {
            date: "2026-12-29",
            type: "rest",
            sport: "Run",
            name: "Rest",
            description: "Rest day.",
            durationMinutes: null,
            distanceMeters: null,
          },
          {
            date: "2026-12-30",
            type: "tempo",
            sport: "Ride",
            name: "Tempo ride",
            description: "Steady.",
            durationMinutes: 60,
            distanceMeters: null,
          },
        ],
      },
    ];
    const pace = set();
    const applied = applyPlanZonePrescriptions(weeks, [pace], "metric");
    expect(applied[0]!.sessions[0]!.prescription).toBe("Z2 6:00–6:30 min/km");
    expect(applied[0]!.sessions[1]!.prescription).toBeUndefined();
    expect(applied[0]!.sessions[2]!.prescription).toBeUndefined();
    expect(weeks[0]!.sessions[0]!.prescription).toBeUndefined();
    expect(
      applyPlanZonePrescriptions(weeks, [], "metric")[0]!.sessions[0]!
        .prescription,
    ).toBeUndefined();
  });

  it("keeps targets in the calendar event description", () => {
    const session = {
      date: "2026-12-28",
      type: "easy" as const,
      sport: "Run" as const,
      name: "Easy run",
      description: "Relaxed.",
      durationMinutes: 40,
      distanceMeters: 6000,
      prescription: "Z1 ≥ 6:30 min/km",
    };
    const result = planSessionToEventInput(session);
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.input.description).toBe(
      "Relaxed.\nTarget: Z1 ≥ 6:30 min/km",
    );

    const full = planSessionToEventInput({
      ...session,
      description: "x".repeat(1_000),
    });
    expect(full.ok).toBe(true);
    if (full.ok) {
      expect(full.input.description!.length).toBeLessThanOrEqual(1_000);
    }
  });
});

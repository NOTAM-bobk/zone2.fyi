import type {
  PlanSessionType,
  PlanSport,
  PlanWeek,
} from "@/lib/plan-templates";
import {
  buildZonePrescription,
  zoneCount,
  zoneSetMatchesSport,
  type StreamZoneSet,
  type StreamZoneSport,
  type StreamZoneStream,
} from "@/lib/stream-zones";
import type { UnitSystem } from "@/lib/units";

/**
 * Match generated plan sessions to the athlete's saved custom stream zones.
 * Easy and long work uses an early zone, tempo work a middle zone, and
 * intervals or racing a high zone. Sessions with no matching saved zone set
 * keep their plain descriptions.
 */

export type PlanZoneSport = Exclude<StreamZoneSport, "all">;

/** Fraction of the zone ladder each session type points at. */
const SESSION_ZONE_INTENSITY: Record<PlanSessionType, number | null> = {
  easy: 0.25,
  long: 0.25,
  tempo: 0.55,
  intervals: 0.8,
  cross: null,
  rest: null,
  race: 0.65,
  strength: null,
  brick: 0.55,
};

/** Streams that make sense as session targets, best first for each sport. */
const STREAM_PREFERENCE: Record<PlanZoneSport, readonly StreamZoneStream[]> = {
  run: ["pace", "heartrate", "speed", "watts"],
  ride: ["watts", "heartrate", "speed"],
  swim: ["pace", "heartrate", "speed"],
  other: ["heartrate", "watts", "pace", "speed"],
};

export function planSportToZoneSport(sport: PlanSport): PlanZoneSport | null {
  if (sport === "Run") return "run";
  if (sport === "Ride") return "ride";
  if (sport === "Swim") return "swim";
  if (sport === "Other") return "other";
  return null;
}

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

/**
 * Pick a saved zone set for a session and return its prescription text, for
 * example "Z3 155–165 bpm". Returns null when no matching set exists.
 */
export function sessionZonePrescription(
  sets: readonly StreamZoneSet[],
  sport: PlanZoneSport | null,
  type: PlanSessionType,
  unitSystem: UnitSystem = "metric",
): string | null {
  if (!sport || sets.length === 0) return null;
  const intensity = SESSION_ZONE_INTENSITY[type];
  if (intensity === null) return null;
  for (const stream of STREAM_PREFERENCE[sport]) {
    const matching = sets.filter(
      (set) => set.stream === stream && zoneSetMatchesSport(set, sport),
    );
    if (matching.length === 0) continue;
    const preferred =
      matching.find((set) => set.sport === sport) ?? matching[0]!;
    const count = zoneCount(preferred);
    const zoneIndex = clamp(Math.floor(intensity * count), 0, count - 1);
    return buildZonePrescription(preferred, zoneIndex, unitSystem);
  }
  return null;
}

/** Attach custom zone prescriptions to every session in a race or AI plan. */
export function applyPlanZonePrescriptions(
  weeks: readonly PlanWeek[],
  sets: readonly StreamZoneSet[],
  unitSystem: UnitSystem,
): PlanWeek[] {
  if (sets.length === 0) return weeks.map((week) => week);
  return weeks.map((week) => ({
    ...week,
    sessions: week.sessions.map((session) => {
      const prescription = sessionZonePrescription(
        sets,
        planSportToZoneSport(session.sport),
        session.type,
        unitSystem,
      );
      return prescription === null
        ? session
        : { ...session, prescription };
    }),
  }));
}

import { addDays, type DateKey } from "@/lib/date-keys";
import { demoActivities } from "@/lib/demo/data";
import type { GearState } from "@/lib/gear";
import { getSportGroup } from "@/lib/sports";

/** Sample gear ids used only in the read-only demo session. */
export const DEMO_DAILY_SHOE_ID = "demo-gear-pegasus";
export const DEMO_SPEED_SHOE_ID = "demo-gear-speed";
export const DEMO_TRAIL_SHOE_ID = "demo-gear-trail";

/** Fixed creation order so the oldest automatic rule stays stable. */
const CREATED = "2026-08-01T09:00:00.000Z";

/**
 * Deterministic sample shoes for the demo: a daily trainer that is close to
 * its lifespan, a speed shoe that is still young, and a trail shoe that has
 * passed its lifespan. Demo runs are assigned by session name so each shoe
 * gets realistic mileage from the sample activities.
 */
export function buildDemoGearState(today: DateKey): GearState {
  const completed = demoActivities(addDays(today, -364), today, today);
  const assignments: Record<string, string[]> = {};
  for (const activity of completed) {
    const group = getSportGroup(activity.type);
    if (group !== "run") continue;
    if (activity.name === "Intervals") {
      assignments[activity.id] = [DEMO_SPEED_SHOE_ID];
    } else if (activity.name === "Sunday Long Run") {
      assignments[activity.id] = [DEMO_TRAIL_SHOE_ID];
    } else {
      assignments[activity.id] = [DEMO_DAILY_SHOE_ID];
    }
  }
  return {
    gear: [
      {
        id: DEMO_DAILY_SHOE_ID,
        name: "Pegasus 41",
        kind: "shoes",
        brand: "Nike",
        purchasedOn: addDays(today, -118),
        startingMeters: 560_000,
        alertMeters: 800_000,
        autoAssign: true,
        paceRule: "any",
        paceSecondsPerKm: null,
        createdAt: CREATED,
      },
      {
        id: DEMO_SPEED_SHOE_ID,
        name: "Endorphin Speed 4",
        kind: "shoes",
        brand: "Saucony",
        purchasedOn: addDays(today, -62),
        startingMeters: 300_000,
        alertMeters: 800_000,
        autoAssign: true,
        paceRule: "intervals",
        paceSecondsPerKm: null,
        createdAt: CREATED,
      },
      {
        id: DEMO_TRAIL_SHOE_ID,
        name: "Trabuco 12",
        kind: "shoes",
        brand: "ASICS",
        purchasedOn: addDays(today, -160),
        startingMeters: 640_000,
        alertMeters: 800_000,
        autoAssign: true,
        paceRule: "any",
        paceSecondsPerKm: null,
        createdAt: CREATED,
      },
    ],
    assignments,
    defaults: { run: DEMO_DAILY_SHOE_ID },
  };
}

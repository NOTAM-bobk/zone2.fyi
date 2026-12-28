import { describe, expect, it } from "vitest";
import {
  defaultWorkoutForm,
  type GarminWorkoutStep,
} from "@/lib/garmin-mcp/workout-spec";
import { workoutEntryToActivitySeed } from "@/lib/coach/workouts";
import {
  WORKOUT_LIBRARY_MAX_ENTRIES,
  WORKOUT_LIBRARY_STORAGE_KEY,
  buildStoredWorkoutPlan,
  createWorkoutLibraryEntry,
  estimateWorkoutLibraryMinutes,
  libraryWorkoutToEventFields,
  parseWorkoutLibrary,
  serializeWorkoutLibrary,
} from "@/lib/workout-library";

describe("workout library storage", () => {
  it("returns an empty list for missing or bad data", () => {
    expect(parseWorkoutLibrary(null)).toEqual([]);
    expect(parseWorkoutLibrary("")).toEqual([]);
    expect(parseWorkoutLibrary("{not json")).toEqual([]);
    expect(parseWorkoutLibrary(JSON.stringify([{ id: "x" }]))).toEqual([]);
    expect(WORKOUT_LIBRARY_STORAGE_KEY).toBe("zone2:workout-library:v1");
  });

  it("saves a reusable template without dates or repeat settings", () => {
    const entry = createWorkoutLibraryEntry(
      {
        ...defaultWorkoutForm(),
        name: "  5 × 1 km intervals  ",
        description: "Threshold set",
        repeats: "5",
        repeatDays: [1, 3],
        repeatWeeks: "6",
        scheduleDate: "2026-12-22",
      },
      { id: "workout:1", now: "2026-12-21T10:00:00.000Z" },
    );
    expect(entry).toMatchObject({
      id: "workout:1",
      name: "5 × 1 km intervals",
      savedAt: "2026-12-21T10:00:00.000Z",
    });
    expect(entry.form).toMatchObject({
      name: "5 × 1 km intervals",
      description: "Threshold set",
      repeats: "5",
      scheduleDate: "",
      repeatDays: [],
      repeatWeeks: "4",
    });

    const roundTrip = parseWorkoutLibrary(serializeWorkoutLibrary([entry]));
    expect(roundTrip).toEqual([entry]);
  });

  it("falls back to a name and default fields for old or partial forms", () => {
    const fallback = createWorkoutLibraryEntry(defaultWorkoutForm(), {
      id: "workout:2",
      now: "2026-12-21T11:00:00.000Z",
    });
    expect(fallback.name).toBe("Untitled workout");

    const partial = parseWorkoutLibrary(
      JSON.stringify([
        {
          id: "workout:old",
          name: "Old tempo",
          savedAt: "2026-01-01T00:00:00.000Z",
          form: { name: "Old tempo", sport: "cycling", repeats: "3" },
        },
      ]),
    );
    expect(partial).toHaveLength(1);
    expect(partial[0]?.form).toMatchObject({
      name: "Old tempo",
      sport: "cycling",
      repeats: "3",
      intervalMode: "distance",
      repeatDays: [],
    });
  });

  it("keeps timeline steps that the classic form cannot show", () => {
    const steps: GarminWorkoutStep[] = [
      { kind: "warmup", duration: { type: "time", seconds: 300 } },
      {
        kind: "interval",
        duration: { type: "time", seconds: 60 },
        target: { type: "heart_rate_zone", zone: 4 },
      },
      { kind: "recovery", duration: { type: "lap_button" } },
      { kind: "cooldown", duration: { type: "time", seconds: 240 } },
    ];
    const entry = createWorkoutLibraryEntry(
      {
        ...defaultWorkoutForm(),
        name: "Custom timeline",
        description: "Four-step set",
        planSteps: steps,
      },
      { id: "workout:timeline", now: "2026-12-21T10:00:00.000Z" },
    );
    const roundTrip = parseWorkoutLibrary(serializeWorkoutLibrary([entry]));
    expect(roundTrip).toHaveLength(1);
    expect(roundTrip[0]?.form.planSteps).toEqual(steps);

    const built = buildStoredWorkoutPlan(roundTrip[0]!.form, "metric");
    expect(built.ok).toBe(true);
    if (!built.ok) return;
    expect(built.plan.name).toBe("Custom timeline");
    expect(built.plan.steps).toEqual(steps);

    expect(estimateWorkoutLibraryMinutes(entry, "metric")).toBe(12);
    const fields = libraryWorkoutToEventFields(entry, "metric");
    expect(fields.type).toBe("Run");
    expect(fields.name).toBe("Custom timeline");
    expect(fields.durationMinutes).toBe("12");
    expect(fields.distance).toBe("");
    expect(fields.description).toContain("Four-step set");
    expect(fields.description).toContain("- Interval · 1 min · Z4");
    expect(fields.description).toContain("- Recovery · Lap button");

    const seed = workoutEntryToActivitySeed(entry, "metric");
    expect(seed.ok).toBe(true);
    if (!seed.ok) return;
    expect(seed.fields.name).toBe("Custom timeline");
    expect(seed.fields.sport).toBe("Run");
    expect(seed.fields.durationMinutes).toBe("10");
    expect(seed.fields.description).toContain("- 1m Z4 HR");
    expect(seed.fields.description).toContain("- Recovery 2m press lap");
  });

  it("drops bad or empty saved timeline steps and falls back to the form", () => {
    const empty = createWorkoutLibraryEntry(
      { ...defaultWorkoutForm(), planSteps: [] },
      { id: "workout:empty", now: "2026-12-21T10:00:00.000Z" },
    );
    expect(empty.form.planSteps).toBeUndefined();

    const bad = parseWorkoutLibrary(
      JSON.stringify([
        {
          id: "workout:bad-steps",
          name: "Bad steps",
          savedAt: "2026-12-21T10:00:00.000Z",
          form: {
            ...defaultWorkoutForm(),
            name: "Bad steps",
            planSteps: [{ kind: "nope" }],
          },
        },
      ]),
    );
    expect(bad).toHaveLength(1);
    expect(bad[0]?.form.planSteps).toBeUndefined();
    const built = buildStoredWorkoutPlan(bad[0]!.form, "metric");
    expect(built.ok).toBe(true);
    if (built.ok) {
      expect(built.plan.steps[1]).toMatchObject({ kind: "repeat", times: 5 });
    }
  });

  it("caps saved entries and rejects unknown sports", () => {
    const entries = Array.from({ length: WORKOUT_LIBRARY_MAX_ENTRIES + 5 }, (_, index) => ({
      id: `workout:${index}`,
      name: `Workout ${index}`,
      savedAt: "2026-12-21T10:00:00.000Z",
      form: defaultWorkoutForm(),
    }));
    expect(parseWorkoutLibrary(serializeWorkoutLibrary(entries))).toHaveLength(
      WORKOUT_LIBRARY_MAX_ENTRIES,
    );

    const unknownSport = parseWorkoutLibrary(
      JSON.stringify([
        {
          id: "workout:1",
          name: "Bad sport",
          savedAt: "2026-12-21T10:00:00.000Z",
          form: { ...defaultWorkoutForm(), sport: "rowing" },
        },
      ]),
    );
    expect(unknownSport[0]?.form.sport).toBe("running");
  });
});

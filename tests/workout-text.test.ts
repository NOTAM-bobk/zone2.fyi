import { describe, expect, it } from "vitest";
import {
  buildGarminWorkoutPlan,
  defaultWorkoutForm,
  type GarminWorkoutPlan,
} from "@/lib/garmin-mcp/workout-spec";
import {
  customZoneTargetFromSet,
  serializeCustomZoneTarget,
} from "@/lib/stream-zones";
import { workoutPlanToForm } from "@/lib/workout-text";

describe("workoutPlanToForm custom zone targets", () => {
  it("round-trips custom targets through the builder form", () => {
    const hr = customZoneTargetFromSet(
      {
        id: "sz-hr",
        name: "HR",
        stream: "heartrate",
        anchors: [120, 140, 155],
        zoneNames: [],
      },
      1,
    );
    const watts = customZoneTargetFromSet(
      {
        id: "sz-w",
        name: "Power",
        stream: "watts",
        anchors: [150, 200, 250],
        zoneNames: [],
      },
      2,
    );
    const pace = customZoneTargetFromSet(
      {
        id: "sz-p",
        name: "Pace",
        stream: "pace",
        anchors: [300, 330, 360],
        zoneNames: [],
      },
      2,
    );
    const cadence = customZoneTargetFromSet(
      {
        id: "sz-c",
        name: "Cadence",
        stream: "cadence",
        anchors: [80, 90, 100],
        zoneNames: [],
      },
      1,
    );
    const plan: GarminWorkoutPlan = {
      name: "Custom zones",
      sport: "running",
      scheduleDate: null,
      description: "Keep it steady.",
      steps: [
        { kind: "warmup", duration: { type: "time", seconds: 600 }, target: hr },
        {
          kind: "repeat",
          times: 4,
          steps: [
            {
              kind: "interval",
              duration: { type: "time", seconds: 300 },
              target: watts,
            },
            {
              kind: "recovery",
              duration: { type: "time", seconds: 120 },
              target: cadence,
            },
          ],
        },
        {
          kind: "cooldown",
          duration: { type: "time", seconds: 300 },
          target: pace,
        },
      ],
    };
    const converted = workoutPlanToForm(plan, defaultWorkoutForm(), "metric");
    expect(converted.ok).toBe(true);
    if (!converted.ok) return;
    expect(converted.form.warmupCustomTarget).toBe(
      serializeCustomZoneTarget(hr),
    );
    expect(converted.form.intervalTarget).toBe("custom");
    expect(converted.form.intervalCustomTarget).toBe(
      serializeCustomZoneTarget(watts),
    );
    expect(converted.form.recoveryCustomTarget).toBe(
      serializeCustomZoneTarget(cadence),
    );
    expect(converted.form.cooldownCustomTarget).toBe(
      serializeCustomZoneTarget(pace),
    );

    const rebuilt = buildGarminWorkoutPlan(converted.form, "metric");
    expect(rebuilt.ok).toBe(true);
    if (!rebuilt.ok) return;
    expect(rebuilt.plan.steps).toEqual(plan.steps);
  });

  it("clears old custom targets when loading a plan without them", () => {
    const base = {
      ...defaultWorkoutForm(),
      warmupCustomTarget: serializeCustomZoneTarget(
        customZoneTargetFromSet(
          {
            id: "sz-hr",
            name: "HR",
            stream: "heartrate",
            anchors: [120, 140, 155],
            zoneNames: [],
          },
          1,
        ),
      ),
      intervalTarget: "custom" as const,
    };
    const plan: GarminWorkoutPlan = {
      name: "Simple",
      sport: "running",
      scheduleDate: null,
      steps: [
        {
          kind: "interval",
          duration: { type: "time", seconds: 300 },
          target: { type: "heart_rate_zone", zone: 3 },
        },
      ],
    };
    const converted = workoutPlanToForm(plan, base, "metric");
    expect(converted.ok).toBe(true);
    if (!converted.ok) return;
    expect(converted.form.warmupCustomTarget).toBe("");
    expect(converted.form.intervalTarget).toBe("zone");
    expect(converted.form.intervalZone).toBe("3");
  });
});

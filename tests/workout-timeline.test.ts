import { describe, expect, it } from "vitest";
import {
  buildGarminWorkoutPlan,
  defaultWorkoutForm,
  type GarminWorkoutStep,
} from "@/lib/garmin-mcp/workout-spec";
import { workoutPlanToForm } from "@/lib/workout-text";
import {
  TIMELINE_MAX_BLOCKS,
  TIMELINE_MAX_REPEAT_STEPS,
  addTimelineStepToRepeat,
  buildTimelineWorkoutPlan,
  clampRepeatTimes,
  convertTimelineDuration,
  createTimelineRepeat,
  createTimelineStep,
  initialTimelineBlocks,
  insertTimelineBlock,
  moveTimelineBlock,
  moveTimelineInnerStep,
  removeTimelineBlock,
  removeTimelineStep,
  resizeTimelineDuration,
  setTimelineRepeatTimes,
  summarizeTimeline,
  timelineBlocksFromForm,
  timelineBlocksFromSteps,
  timelineStepSeconds,
  timelineWorkoutSteps,
  updateTimelineStep,
  validateTimelineSteps,
  wrapStepInRepeat,
  type TimelineBlock,
  type TimelineRepeatBlock,
  type TimelineSimpleStep,
} from "@/lib/workout-timeline";

function simple(
  id: string,
  seconds = 300,
  kind: TimelineSimpleStep["kind"] = "interval",
): TimelineSimpleStep {
  return { id, kind, duration: { type: "time", seconds } };
}

function repeat(
  id: string,
  stepIds: string[],
  times = 3,
): TimelineRepeatBlock {
  return {
    id,
    kind: "repeat",
    times,
    steps: stepIds.map((stepId, index) =>
      simple(stepId, 60 * (index + 1), index % 2 === 0 ? "interval" : "recovery"),
    ),
  };
}

const DEFAULT_STEPS: GarminWorkoutStep[] = [
  { kind: "warmup", duration: { type: "time", seconds: 300 } },
  {
    kind: "interval",
    duration: { type: "time", seconds: 60 },
    target: { type: "heart_rate_zone", zone: 4 },
  },
  { kind: "recovery", duration: { type: "lap_button" } },
  { kind: "cooldown", duration: { type: "time", seconds: 240 } },
];

describe("workout timeline conversion", () => {
  it("turns the classic form into warm-up, repeat, and cool-down blocks", () => {
    const converted = timelineBlocksFromForm(defaultWorkoutForm(), "metric");
    expect(converted.ok).toBe(true);
    if (!converted.ok) return;
    expect(converted.blocks).toHaveLength(3);
    expect(converted.blocks[0]).toMatchObject({
      kind: "warmup",
      duration: { type: "time", seconds: 600 },
    });
    expect(converted.blocks[1]).toMatchObject({
      kind: "repeat",
      times: 5,
      steps: [
        {
          kind: "interval",
          duration: { type: "distance", meters: 1000 },
        },
        {
          kind: "recovery",
          duration: { type: "time", seconds: 120 },
        },
      ],
    });
    expect(converted.blocks[2]).toMatchObject({
      kind: "cooldown",
      duration: { type: "time", seconds: 600 },
    });
  });

  it("reports step field errors but ignores workout details when converting", () => {
    const withoutName = timelineBlocksFromForm(
      { ...defaultWorkoutForm(), name: "", scheduleDate: "not a date" },
      "metric",
    );
    expect(withoutName.ok).toBe(true);

    const invalid = timelineBlocksFromForm(
      { ...defaultWorkoutForm(), warmupMinutes: "abc", repeats: "0" },
      "metric",
    );
    expect(invalid.ok).toBe(false);
    if (invalid.ok) return;
    expect(invalid.errors.warmupMinutes).toBe("Enter minutes as a number.");
    expect(invalid.errors.repeats).toBeTruthy();
  });

  it("builds the same plan as the classic form and validates details", () => {
    const form = {
      ...defaultWorkoutForm(),
      name: "Track 5 x 1 km",
      description: "Threshold set",
      scheduleDate: "2026-12-22",
    };
    const converted = timelineBlocksFromForm(form, "metric");
    expect(converted.ok).toBe(true);
    if (!converted.ok) return;

    const built = buildTimelineWorkoutPlan(form, converted.blocks);
    const classic = buildGarminWorkoutPlan(form, "metric");
    expect(built.ok).toBe(true);
    expect(classic.ok).toBe(true);
    if (!built.ok || !classic.ok) return;
    expect(built.plan).toEqual(classic.plan);

    const missingName = buildTimelineWorkoutPlan(
      { ...form, name: " " },
      converted.blocks,
    );
    expect(missingName.ok).toBe(false);
    if (!missingName.ok) {
      expect(missingName.errors.name).toBe("Add a name for the workout.");
    }

    const badDetails = buildTimelineWorkoutPlan(
      {
        ...form,
        scheduleDate: "2026-13-40",
        description: "x".repeat(501),
      },
      converted.blocks,
    );
    expect(badDetails.ok).toBe(false);
    if (!badDetails.ok) {
      expect(badDetails.errors.scheduleDate).toBeTruthy();
      expect(badDetails.errors.description).toBeTruthy();
    }
  });

  it("reports step errors for empty, reversed-pace, and oversized timelines", () => {
    const form = { ...defaultWorkoutForm(), name: "Check" };

    const empty = buildTimelineWorkoutPlan(form, []);
    expect(empty.ok).toBe(false);
    if (!empty.ok) expect(empty.stepErrors).toContain("Add at least one step.");

    const reversed: TimelineBlock[] = [
      {
        id: "rev",
        kind: "interval",
        duration: { type: "distance", meters: 1000 },
        target: { type: "pace", fastest: "5:00", slowest: "4:30" },
      },
    ];
    const badPace = buildTimelineWorkoutPlan(form, reversed);
    expect(badPace.ok).toBe(false);
    if (!badPace.ok) {
      expect(badPace.stepErrors).toContain(
        "Fastest pace must be quicker than the slowest pace.",
      );
    }

    const tooMany: TimelineBlock[] = Array.from(
      { length: TIMELINE_MAX_BLOCKS + 1 },
      (_, index) => simple(`s-${index}`, 60),
    );
    expect(validateTimelineSteps(tooMany)).toContain("Use 12 steps or fewer.");

    const crowdedRepeat: TimelineBlock[] = [
      repeat("r", ["a", "b", "c", "d", "e"]),
    ];
    expect(validateTimelineSteps(crowdedRepeat).length).toBeGreaterThan(0);
  });

  it("strips editor ids and clones steps for the plan", () => {
    const blocks = timelineBlocksFromSteps(DEFAULT_STEPS);
    const steps = timelineWorkoutSteps(blocks);
    expect(steps).toEqual(DEFAULT_STEPS);
    expect("id" in steps[0]!).toBe(false);
    const first = steps[1]!;
    if (first.kind !== "repeat") {
      expect(first).toMatchObject({ kind: "interval" });
    }
    expect(steps).toHaveLength(4);
  });

  it("prefers saved plan steps for the initial timeline and falls back to the form", () => {
    const saved = initialTimelineBlocks(
      { ...defaultWorkoutForm(), repeats: "", planSteps: DEFAULT_STEPS },
      "metric",
    );
    expect(saved.map((block) => block.kind)).toEqual([
      "warmup",
      "interval",
      "recovery",
      "cooldown",
    ]);

    const fromForm = initialTimelineBlocks(
      { ...defaultWorkoutForm(), warmupMinutes: "0", cooldownMinutes: "0" },
      "metric",
    );
    expect(fromForm).toHaveLength(1);
    expect(fromForm[0]).toMatchObject({ kind: "repeat", times: 5 });

    const fallback = initialTimelineBlocks(
      { ...defaultWorkoutForm(), repeats: "" },
      "metric",
    );
    expect(fallback).toHaveLength(3);
    expect(fallback[1]).toMatchObject({ kind: "repeat", times: 5 });
  });

  it("keeps classic form plans unchanged when saved timeline steps exist", () => {
    const classic = buildGarminWorkoutPlan(
      { ...defaultWorkoutForm(), name: "Classic" },
      "metric",
    );
    const withSaved = buildGarminWorkoutPlan(
      { ...defaultWorkoutForm(), name: "Classic", planSteps: DEFAULT_STEPS },
      "metric",
    );
    expect(withSaved).toEqual(classic);
  });

  it("converts a timeline plan to the classic form without stale saved steps", () => {
    const form = { ...defaultWorkoutForm(), name: "Track" };
    const converted = timelineBlocksFromForm(form, "metric");
    expect(converted.ok).toBe(true);
    if (!converted.ok) return;
    const built = buildTimelineWorkoutPlan(form, converted.blocks);
    expect(built.ok).toBe(true);
    if (!built.ok) return;

    const fallback = workoutPlanToForm(
      built.plan,
      { ...form, planSteps: DEFAULT_STEPS },
      "metric",
    );
    expect(fallback.ok).toBe(true);
    if (!fallback.ok) return;
    expect(fallback.form.repeats).toBe("5");
    expect(fallback.form.intervalDistance).toBe("1");
    expect("planSteps" in fallback.form).toBe(false);
  });
});

describe("workout timeline block factories", () => {
  it("creates steps with sensible defaults and overrides", () => {
    const warmup = createTimelineStep("warmup");
    expect(warmup).toMatchObject({
      kind: "warmup",
      duration: { type: "time", seconds: 600 },
    });
    const timed = createTimelineStep("interval", {
      duration: { type: "time", seconds: 45 },
      target: { type: "heart_rate_zone", zone: 4 },
    });
    expect(timed.duration).toEqual({ type: "time", seconds: 45 });
    expect(timed.target).toEqual({ type: "heart_rate_zone", zone: 4 });
  });

  it("creates repeat blocks with clamped counts and default rounds", () => {
    const block = createTimelineRepeat();
    expect(block.times).toBe(4);
    expect(block.steps.map((step) => step.kind)).toEqual([
      "interval",
      "recovery",
    ]);
    expect(createTimelineRepeat({ times: 99 }).times).toBe(20);
    expect(createTimelineRepeat({ times: 0 }).times).toBe(1);
    expect(clampRepeatTimes(3.6)).toBe(4);
    expect(clampRepeatTimes(Number.NaN)).toBe(4);

    const custom = createTimelineRepeat({ times: 2, steps: [simple("a", 30)] });
    expect(custom.steps).toHaveLength(1);
    expect(custom.steps[0]?.id).toBe("a");
  });
});

describe("workout timeline reordering", () => {
  const blocks = [simple("a"), simple("b"), simple("c")];

  it("moves top-level blocks to insertion slots", () => {
    expect(moveTimelineBlock(blocks, 0, 3).map((b) => b.id)).toEqual([
      "b",
      "c",
      "a",
    ]);
    expect(moveTimelineBlock(blocks, 2, 0).map((b) => b.id)).toEqual([
      "c",
      "a",
      "b",
    ]);
    expect(moveTimelineBlock(blocks, 1, 3).map((b) => b.id)).toEqual([
      "a",
      "c",
      "b",
    ]);
  });

  it("keeps the same list for the dragged block's own slots or bad indexes", () => {
    expect(moveTimelineBlock(blocks, 1, 1)).toBe(blocks);
    expect(moveTimelineBlock(blocks, 1, 2)).toBe(blocks);
    expect(moveTimelineBlock(blocks, -1, 0)).toBe(blocks);
    expect(moveTimelineBlock(blocks, 3, 0)).toBe(blocks);
    expect(moveTimelineBlock(blocks, 0, 4)).toBe(blocks);
  });

  it("moves steps inside a repeat block and ignores other blocks", () => {
    const list: TimelineBlock[] = [
      simple("warmup"),
      repeat("r", ["i", "rec"]),
      simple("cooldown"),
    ];
    const moved = moveTimelineInnerStep(list, "r", 0, 2);
    const inner = moved[1];
    expect(inner?.kind).toBe("repeat");
    if (inner?.kind === "repeat") {
      expect(inner.steps.map((step) => step.id)).toEqual(["rec", "i"]);
    }
    expect(moveTimelineInnerStep(list, "r", 0, 1)).toBe(list);
    expect(moveTimelineInnerStep(list, "missing", 0, 2)).toBe(list);
    expect(moveTimelineInnerStep(list, "r", 0, 5)).toBe(list);
  });
});

describe("workout timeline editing", () => {
  it("inserts blocks up to the 12-block limit", () => {
    const list = [simple("a"), simple("b")];
    const inserted = insertTimelineBlock(list, 1, simple("new"));
    expect(inserted.map((block) => block.id)).toEqual(["a", "new", "b"]);
    expect(insertTimelineBlock(list, 99, simple("end")).map((b) => b.id)).toEqual([
      "a",
      "b",
      "end",
    ]);

    const full = Array.from({ length: TIMELINE_MAX_BLOCKS }, (_, index) =>
      simple(`s-${index}`),
    );
    expect(insertTimelineBlock(full, 0, simple("extra"))).toBe(full);
  });

  it("removes top-level steps, inner steps, and empty repeats", () => {
    const list: TimelineBlock[] = [
      simple("warmup"),
      repeat("r", ["i", "rec"]),
      simple("cooldown"),
    ];
    expect(removeTimelineBlock(list, "warmup").map((b) => b.id)).toEqual([
      "r",
      "cooldown",
    ]);
    expect(removeTimelineBlock(list, "missing")).toBe(list);

    const removedInner = removeTimelineStep(list, "i");
    expect(removedInner[1]).toMatchObject({ kind: "repeat" });
    if (removedInner[1]?.kind === "repeat") {
      expect(removedInner[1].steps.map((step) => step.id)).toEqual(["rec"]);
    }

    const single: TimelineBlock[] = [simple("warmup"), repeat("r", ["only"])];
    expect(removeTimelineStep(single, "only").map((b) => b.id)).toEqual([
      "warmup",
    ]);
    expect(removeTimelineBlock(list, "r").map((b) => b.id)).toEqual([
      "warmup",
      "cooldown",
    ]);
    expect(removeTimelineStep(list, "missing")).toBe(list);
  });

  it("updates kinds, durations, targets, and inner steps", () => {
    const list: TimelineBlock[] = [simple("a"), repeat("r", ["i", "rec"])];

    const kind = updateTimelineStep(list, "a", { kind: "warmup" });
    expect(kind[0]).toMatchObject({ kind: "warmup" });

    const target = updateTimelineStep(kind, "i", {
      target: { type: "heart_rate_zone", zone: 4 },
    });
    const inner = target[1];
    expect(inner?.kind === "repeat" && inner.steps[0]?.target).toEqual({
      type: "heart_rate_zone",
      zone: 4,
    });

    const cleared = updateTimelineStep(target, "i", { target: null });
    const clearedRepeat = cleared[1];
    expect(clearedRepeat?.kind).toBe("repeat");
    if (clearedRepeat?.kind === "repeat") {
      expect(clearedRepeat.steps[0]).not.toHaveProperty("target");
    }

    expect(updateTimelineStep(list, "missing", { kind: "rest" })).toBe(list);
  });

  it("wraps a step in a repeat and adds steps inside repeats up to four", () => {
    const list = [simple("a"), simple("b")];
    const wrapped = wrapStepInRepeat(list, "a", 5);
    expect(wrapped).toHaveLength(2);
    const group = wrapped[0];
    expect(group?.kind).toBe("repeat");
    if (group?.kind === "repeat") {
      expect(group.times).toBe(5);
      expect(group.steps).toHaveLength(1);
      expect(group.steps[0]?.id).toBe("a");
      expect(group.id).not.toBe("a");
    }
    expect(wrapped[1]).toBe(list[1]);
    expect(wrapStepInRepeat(list, "missing")).toBe(list);
    const alreadyRepeat: TimelineBlock[] = [repeat("r", ["i"])];
    expect(wrapStepInRepeat(alreadyRepeat, "r")).toBe(alreadyRepeat);

    let repeatList: TimelineBlock[] = [repeat("r", ["i", "rec"])];
    repeatList = addTimelineStepToRepeat(repeatList, "r", simple("extra"));
    const grown = repeatList[0];
    expect(grown?.kind === "repeat" && grown.steps).toHaveLength(3);

    repeatList = addTimelineStepToRepeat(repeatList, "r", simple("extra-2"));
    expect(addTimelineStepToRepeat(repeatList, "r", simple("too-many"))).toBe(
      repeatList,
    );
    const full = repeatList[0];
    expect(full?.kind === "repeat" && full.steps).toHaveLength(
      TIMELINE_MAX_REPEAT_STEPS,
    );
  });

  it("clamps repeat times and keeps the list when nothing changes", () => {
    const list: TimelineBlock[] = [repeat("r", ["i", "rec"], 3)];
    const more = setTimelineRepeatTimes(list, "r", 8);
    expect(more[0]).toMatchObject({ kind: "repeat", times: 8 });
    expect(setTimelineRepeatTimes(list, "r", 50)[0]).toMatchObject({
      times: 20,
    });
    expect(setTimelineRepeatTimes(list, "r", 0)[0]).toMatchObject({ times: 1 });
    expect(setTimelineRepeatTimes(list, "r", 3)).toBe(list);
    expect(setTimelineRepeatTimes(list, "missing", 5)).toBe(list);
  });
});

describe("workout timeline duration resize and estimates", () => {
  it("snaps and clamps dragged durations", () => {
    expect(
      resizeTimelineDuration({ type: "time", seconds: 600 }, 8),
    ).toEqual({ type: "time", seconds: 615 });
    expect(
      resizeTimelineDuration({ type: "time", seconds: 600 }, -10_000),
    ).toEqual({ type: "time", seconds: 15 });
    expect(
      resizeTimelineDuration({ type: "time", seconds: 86_000 }, 10_000),
    ).toEqual({ type: "time", seconds: 86_400 });

    expect(
      resizeTimelineDuration({ type: "distance", meters: 1000 }, 60),
    ).toEqual({ type: "distance", meters: 1050 });
    expect(
      resizeTimelineDuration({ type: "distance", meters: 1000 }, -5000),
    ).toEqual({ type: "distance", meters: 50 });
    expect(
      resizeTimelineDuration({ type: "distance", meters: 1000 }, 2_000_000),
    ).toEqual({ type: "distance", meters: 1_000_000 });

    expect(resizeTimelineDuration({ type: "lap_button" }, 60)).toEqual({
      type: "lap_button",
    });
  });

  it("converts duration types with pace-aware estimates", () => {
    expect(
      convertTimelineDuration(
        { type: "time", seconds: 300 },
        "distance",
        { sport: "running" },
      ),
    ).toEqual({ type: "distance", meters: 1000 });

    expect(
      convertTimelineDuration(
        { type: "time", seconds: 300 },
        "distance",
        {
          sport: "running",
          target: { type: "pace", fastest: "4:30", slowest: "4:45" },
        },
      ),
    ).toEqual({ type: "distance", meters: 1100 });

    expect(
      convertTimelineDuration(
        { type: "distance", meters: 1000 },
        "time",
        { sport: "cycling" },
      ),
    ).toEqual({ type: "time", seconds: 150 });

    expect(
      convertTimelineDuration(
        { type: "distance", meters: 1000 },
        "time",
        {
          sport: "running",
          target: { type: "pace", fastest: "4:30", slowest: "4:45" },
        },
      ),
    ).toEqual({ type: "time", seconds: 285 });

    expect(
      convertTimelineDuration(
        { type: "time", seconds: 300 },
        "lap_button",
        { sport: "running" },
      ),
    ).toEqual({ type: "lap_button" });
    expect(
      convertTimelineDuration({ type: "lap_button" }, "time", {
        sport: "running",
      }),
    ).toEqual({ type: "time", seconds: 120 });
    expect(
      convertTimelineDuration({ type: "lap_button" }, "distance", {
        sport: "running",
      }),
    ).toEqual({ type: "distance", meters: 400 });
  });

  it("estimates step time for time, distance, and lap steps", () => {
    expect(timelineStepSeconds(simple("a", 90), "running")).toBe(90);
    expect(
      timelineStepSeconds(
        {
          duration: { type: "distance", meters: 1000 },
          target: { type: "pace", fastest: "4:30", slowest: "4:45" },
        },
        "running",
      ),
    ).toBe(278);
    expect(
      timelineStepSeconds(
        { duration: { type: "distance", meters: 1000 } },
        "cycling",
      ),
    ).toBe(150);
    expect(
      timelineStepSeconds({ duration: { type: "lap_button" } }, "running"),
    ).toBe(120);
  });

  it("sums estimated time and known distance across repeats", () => {
    const converted = timelineBlocksFromForm(defaultWorkoutForm(), "metric");
    expect(converted.ok).toBe(true);
    if (!converted.ok) return;
    // Default form steps have no target: 1 km at the 5:00/km running default.
    expect(summarizeTimeline(converted.blocks, "running")).toEqual({
      seconds: 600 + 5 * (300 + 120) + 600,
      meters: 5000,
    });

    const lapAndTime: TimelineBlock[] = [
      simple("warmup", 300, "warmup"),
      repeat("r", ["i", "rec"], 2),
      { id: "lap", kind: "rest", duration: { type: "lap_button" } },
    ];
    // 300 + 2 × (60 + 120) + 120 = 780 seconds, no distance.
    expect(summarizeTimeline(lapAndTime, "running")).toEqual({
      seconds: 780,
      meters: 0,
    });
  });
});

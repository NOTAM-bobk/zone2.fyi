import { isValidDateKey, MAX_DATE_KEY, MIN_DATE_KEY } from "@/lib/date-keys";
import {
  buildGarminWorkoutPlan,
  defaultWorkoutForm,
  parsePace,
  workoutPlanSchema,
  type GarminWorkoutDuration,
  type GarminWorkoutPlan,
  type GarminWorkoutSimpleStep,
  type GarminWorkoutSimpleStepKind,
  type GarminWorkoutSport,
  type GarminWorkoutStep,
  type GarminWorkoutTarget,
  type WorkoutFormErrors,
  type WorkoutFormField,
  type WorkoutFormValues,
} from "@/lib/garmin-mcp/workout-spec";
import type { UnitSystem } from "@/lib/units";

/* -------------------------------------------------------------------------- */
/* Limits and labels                                                          */
/* -------------------------------------------------------------------------- */

/** Timeline limits, matching the workout plan schema. */
export const TIMELINE_MAX_BLOCKS = 12;
export const TIMELINE_MAX_REPEAT_STEPS = 4;
export const TIMELINE_MIN_REPEATS = 1;
export const TIMELINE_MAX_REPEATS = 20;
export const TIMELINE_DEFAULT_REPEATS = 4;
export const TIMELINE_WRAP_REPEATS = 5;

/** Drag-resize steps and limits. */
export const TIMELINE_TIME_SNAP_SECONDS = 15;
export const TIMELINE_MIN_TIME_SECONDS = 15;
export const TIMELINE_MAX_TIME_SECONDS = 86_400;
export const TIMELINE_DISTANCE_SNAP_METERS = 50;
export const TIMELINE_MIN_DISTANCE_METERS = 50;
export const TIMELINE_MAX_DISTANCE_METERS = 1_000_000;

const LAP_BUTTON_ESTIMATE_SECONDS = 120;
const PLACEHOLDER_NAME = "Workout";

const DEFAULT_STEP_SECONDS: Record<GarminWorkoutSimpleStepKind, number> = {
  warmup: 600,
  interval: 300,
  recovery: 120,
  cooldown: 600,
  rest: 60,
};

const DEFAULT_PACE_SECONDS_PER_KM: Record<GarminWorkoutSport, number> = {
  running: 300,
  cycling: 150,
  swimming: 1_200,
  other: 300,
};

const CLASSIC_STEP_FIELDS: readonly WorkoutFormField[] = [
  "warmupMinutes",
  "warmupPaceFast",
  "warmupPaceSlow",
  "warmupCustomTarget",
  "repeats",
  "intervalMinutes",
  "intervalDistance",
  "intervalZone",
  "paceFast",
  "paceSlow",
  "intervalCustomTarget",
  "recoveryMinutes",
  "recoveryZone",
  "recoveryCustomTarget",
  "cooldownMinutes",
  "cooldownPaceFast",
  "cooldownPaceSlow",
  "cooldownCustomTarget",
];

/* -------------------------------------------------------------------------- */
/* Editor model                                                               */
/* -------------------------------------------------------------------------- */

export type TimelineSimpleStep = {
  id: string;
  kind: GarminWorkoutSimpleStepKind;
  duration: GarminWorkoutDuration;
  target?: GarminWorkoutTarget;
};

export type TimelineRepeatBlock = {
  id: string;
  kind: "repeat";
  times: number;
  steps: TimelineSimpleStep[];
};

export type TimelineBlock = TimelineSimpleStep | TimelineRepeatBlock;

let fallbackId = 0;

/** Unique editor id. Editor ids never go into exported plans. */
export function newTimelineId(prefix: "step" | "repeat" = "step"): string {
  const cryptoApi = globalThis.crypto;
  if (cryptoApi && typeof cryptoApi.randomUUID === "function") {
    return `${prefix}-${cryptoApi.randomUUID()}`;
  }
  fallbackId += 1;
  return `${prefix}-${Date.now().toString(36)}-${fallbackId}`;
}

function cloneDuration(duration: GarminWorkoutDuration): GarminWorkoutDuration {
  if (duration.type === "time") {
    return { type: "time", seconds: duration.seconds };
  }
  if (duration.type === "distance") {
    return { type: "distance", meters: duration.meters };
  }
  return { type: "lap_button" };
}

function cloneTarget(target: GarminWorkoutTarget): GarminWorkoutTarget {
  if (target.type === "heart_rate_zone") {
    return { type: "heart_rate_zone", zone: target.zone };
  }
  if (target.type === "custom_zone") {
    return { ...target };
  }
  return { type: "pace", fastest: target.fastest, slowest: target.slowest };
}

function createSimpleFromGarmin(
  step: GarminWorkoutSimpleStep,
): TimelineSimpleStep {
  return {
    id: newTimelineId("step"),
    kind: step.kind,
    duration: cloneDuration(step.duration),
    ...(step.target ? { target: cloneTarget(step.target) } : {}),
  };
}

function stripSimpleStep(step: TimelineSimpleStep): GarminWorkoutSimpleStep {
  return {
    kind: step.kind,
    duration: cloneDuration(step.duration),
    ...(step.target ? { target: cloneTarget(step.target) } : {}),
  };
}

/** Clamp a repeat count to the range the workout schema accepts. */
export function clampRepeatTimes(times: number): number {
  if (!Number.isFinite(times)) return TIMELINE_DEFAULT_REPEATS;
  return Math.min(
    TIMELINE_MAX_REPEATS,
    Math.max(TIMELINE_MIN_REPEATS, Math.round(times)),
  );
}

/** A new step with sensible default length for its type. */
export function createTimelineStep(
  kind: GarminWorkoutSimpleStepKind,
  options: {
    duration?: GarminWorkoutDuration;
    target?: GarminWorkoutTarget;
  } = {},
): TimelineSimpleStep {
  return {
    id: newTimelineId("step"),
    kind,
    duration: options.duration
      ? cloneDuration(options.duration)
      : { type: "time", seconds: DEFAULT_STEP_SECONDS[kind] },
    ...(options.target ? { target: cloneTarget(options.target) } : {}),
  };
}

/** A new repeat block. Defaults to four rounds of an interval and recovery. */
export function createTimelineRepeat(
  options: {
    times?: number;
    steps?: readonly TimelineSimpleStep[];
  } = {},
): TimelineRepeatBlock {
  const provided = options.steps ?? [];
  const steps =
    provided.length > 0
      ? provided.slice(0, TIMELINE_MAX_REPEAT_STEPS).map((step) => ({
          ...step,
          duration: cloneDuration(step.duration),
          ...(step.target ? { target: cloneTarget(step.target) } : {}),
        }))
      : [createTimelineStep("interval"), createTimelineStep("recovery")];
  return {
    id: newTimelineId("repeat"),
    kind: "repeat",
    times:
      options.times === undefined
        ? TIMELINE_DEFAULT_REPEATS
        : clampRepeatTimes(options.times),
    steps,
  };
}

/** Turn a saved or parsed plan step list into editable timeline blocks. */
export function timelineBlocksFromSteps(
  steps: readonly GarminWorkoutStep[],
): TimelineBlock[] {
  return steps.map((step): TimelineBlock => {
    if (step.kind === "repeat") {
      return {
        id: newTimelineId("repeat"),
        kind: "repeat",
        times: clampRepeatTimes(step.times),
        steps: step.steps.map((inner) => createSimpleFromGarmin(inner)),
      };
    }
    return createSimpleFromGarmin(step);
  });
}

/** Strip editor ids and build the plan step list. */
export function timelineWorkoutSteps(
  blocks: readonly TimelineBlock[],
): GarminWorkoutStep[] {
  return blocks.map((block): GarminWorkoutStep => {
    if (block.kind === "repeat") {
      return {
        kind: "repeat",
        times: block.times,
        steps: block.steps.map(stripSimpleStep),
      };
    }
    return stripSimpleStep(block);
  });
}

/* -------------------------------------------------------------------------- */
/* Conversion to and from the classic form                                    */
/* -------------------------------------------------------------------------- */

export type TimelineFromFormResult =
  | { ok: true; blocks: TimelineBlock[] }
  | { ok: false; errors: WorkoutFormErrors };

/**
 * Convert the classic form step fields into timeline blocks. The name, date,
 * and notes are placeholders here, so only step field errors are returned.
 */
export function timelineBlocksFromForm(
  form: WorkoutFormValues,
  unitSystem: UnitSystem,
): TimelineFromFormResult {
  const probe: WorkoutFormValues = {
    ...form,
    name: PLACEHOLDER_NAME,
    scheduleDate: "",
    description: "",
  };
  delete probe.planSteps;
  const built = buildGarminWorkoutPlan(probe, unitSystem);
  if (!built.ok) {
    const errors: WorkoutFormErrors = {};
    for (const field of CLASSIC_STEP_FIELDS) {
      const message = built.errors[field];
      if (message) errors[field] = message;
    }
    if (Object.keys(errors).length === 0) {
      const first = Object.values(built.errors)[0];
      if (first) errors.warmupMinutes = first;
    }
    return { ok: false, errors };
  }
  return { ok: true, blocks: timelineBlocksFromSteps(built.plan.steps) };
}

/**
 * Starting blocks for the builder: saved timeline steps when present, else
 * the classic form fields, else the default workout shape.
 */
export function initialTimelineBlocks(
  form: WorkoutFormValues,
  unitSystem: UnitSystem,
): TimelineBlock[] {
  if (form.planSteps && form.planSteps.length > 0) {
    return timelineBlocksFromSteps(form.planSteps);
  }
  const converted = timelineBlocksFromForm(form, unitSystem);
  if (converted.ok) return converted.blocks;
  const fallback = timelineBlocksFromForm(defaultWorkoutForm(), unitSystem);
  return fallback.ok ? fallback.blocks : [];
}

/* -------------------------------------------------------------------------- */
/* Validation                                                                 */
/* -------------------------------------------------------------------------- */

/** Step-only validation errors for the current blocks. */
export function validateTimelineSteps(
  blocks: readonly TimelineBlock[],
): string[] {
  const checked = workoutPlanSchema.safeParse({
    name: PLACEHOLDER_NAME,
    sport: "running",
    scheduleDate: null,
    steps: timelineWorkoutSteps(blocks),
  });
  if (checked.success) return [];
  return [
    ...new Set(
      checked.error.issues
        .filter((issue) => issue.path[0] === "steps")
        .map((issue) => issue.message),
    ),
  ];
}

export type TimelinePlanResult =
  | { ok: true; plan: GarminWorkoutPlan }
  | { ok: false; errors: WorkoutFormErrors; stepErrors: string[] };

/** Validate the workout details and timeline steps into a plan. */
export function buildTimelineWorkoutPlan(
  form: WorkoutFormValues,
  blocks: readonly TimelineBlock[],
): TimelinePlanResult {
  const errors: WorkoutFormErrors = {};

  const name = form.name.trim();
  if (name.length === 0) errors.name = "Add a name for the workout.";
  else if (name.length > 120) {
    errors.name = "Keep the name to 120 characters or fewer.";
  }

  const scheduleDate = form.scheduleDate.trim();
  if (
    scheduleDate &&
    (!isValidDateKey(scheduleDate) ||
      scheduleDate < MIN_DATE_KEY ||
      scheduleDate > MAX_DATE_KEY)
  ) {
    errors.scheduleDate = "Choose a valid date.";
  }

  const description = form.description.trim();
  if (description.length > 500) {
    errors.description = "Keep the notes to 500 characters or fewer.";
  }

  const stepErrors = validateTimelineSteps(blocks);
  if (Object.keys(errors).length > 0 || stepErrors.length > 0) {
    return { ok: false, errors, stepErrors };
  }

  const checked = workoutPlanSchema.safeParse({
    name,
    sport: form.sport,
    ...(description ? { description } : {}),
    scheduleDate: scheduleDate || null,
    steps: timelineWorkoutSteps(blocks),
  });
  if (!checked.success) {
    return {
      ok: false,
      errors,
      stepErrors: [
        ...new Set(checked.error.issues.map((issue) => issue.message)),
      ],
    };
  }
  return {
    ok: true,
    plan: { ...checked.data, scheduleDate: checked.data.scheduleDate ?? null },
  };
}

/* -------------------------------------------------------------------------- */
/* Reordering                                                                 */
/* -------------------------------------------------------------------------- */

function moveInList<T>(items: readonly T[], fromIndex: number, toSlot: number): T[] | null {
  const count = items.length;
  if (!Number.isInteger(fromIndex) || !Number.isInteger(toSlot)) return null;
  if (fromIndex < 0 || fromIndex >= count || toSlot < 0 || toSlot > count) {
    return null;
  }
  // A slot is a gap: slot i sits before item i, and slot count sits at the end.
  if (toSlot === fromIndex || toSlot === fromIndex + 1) return null;
  const next = [...items];
  const [moved] = next.splice(fromIndex, 1);
  if (moved === undefined) return null;
  next.splice(toSlot > fromIndex ? toSlot - 1 : toSlot, 0, moved);
  return next;
}

/**
 * Move a top-level block to an insertion slot (0 to block count). A dropped
 * block keeps its place for its own before and after slots.
 */
export function moveTimelineBlock(
  blocks: TimelineBlock[],
  fromIndex: number,
  toSlot: number,
): TimelineBlock[] {
  return moveInList(blocks, fromIndex, toSlot) ?? blocks;
}

/** Move one step inside a repeat block to an insertion slot in that repeat. */
export function moveTimelineInnerStep(
  blocks: TimelineBlock[],
  repeatId: string,
  fromIndex: number,
  toSlot: number,
): TimelineBlock[] {
  const target = blocks.find((block) => block.id === repeatId);
  if (!target || target.kind !== "repeat") return blocks;
  const steps = moveInList(target.steps, fromIndex, toSlot);
  if (!steps) return blocks;
  return blocks.map((block) =>
    block.id === repeatId && block.kind === "repeat"
      ? { ...block, steps }
      : block,
  );
}

/* -------------------------------------------------------------------------- */
/* Add, remove, wrap, and adjust                                              */
/* -------------------------------------------------------------------------- */

/** Insert a top-level block at an index. Full lists return the input. */
export function insertTimelineBlock(
  blocks: TimelineBlock[],
  index: number,
  block: TimelineBlock,
): TimelineBlock[] {
  if (blocks.length >= TIMELINE_MAX_BLOCKS) return blocks;
  const bounded = Math.max(
    0,
    Math.min(blocks.length, Number.isFinite(index) ? Math.trunc(index) : blocks.length),
  );
  const next = [...blocks];
  next.splice(bounded, 0, block);
  return next;
}

export function removeTimelineBlock(
  blocks: TimelineBlock[],
  blockId: string,
): TimelineBlock[] {
  const next = blocks.filter((block) => block.id !== blockId);
  return next.length === blocks.length ? blocks : next;
}

/**
 * Remove a top-level step or a step inside a repeat. A repeat with no steps
 * left is removed too.
 */
export function removeTimelineStep(
  blocks: TimelineBlock[],
  stepId: string,
): TimelineBlock[] {
  if (blocks.some((block) => block.kind !== "repeat" && block.id === stepId)) {
    return removeTimelineBlock(blocks, stepId);
  }
  let changed = false;
  const next: TimelineBlock[] = [];
  for (const block of blocks) {
    if (block.kind !== "repeat") {
      next.push(block);
      continue;
    }
    if (!block.steps.some((step) => step.id === stepId)) {
      next.push(block);
      continue;
    }
    changed = true;
    const steps = block.steps.filter((step) => step.id !== stepId);
    if (steps.length > 0) next.push({ ...block, steps });
  }
  return changed ? next : blocks;
}

export type TimelineStepPatch = {
  kind?: GarminWorkoutSimpleStepKind;
  duration?: GarminWorkoutDuration;
  /** `null` removes the target; leave it out to keep the current target. */
  target?: GarminWorkoutTarget | null;
};

function applyStepPatch(
  step: TimelineSimpleStep,
  patch: TimelineStepPatch,
): TimelineSimpleStep {
  const next: TimelineSimpleStep = { ...step };
  if (patch.kind !== undefined) next.kind = patch.kind;
  if (patch.duration !== undefined) {
    next.duration = cloneDuration(patch.duration);
  }
  if (patch.target !== undefined) {
    if (patch.target === null) delete next.target;
    else next.target = cloneTarget(patch.target);
  }
  return next;
}

/** Change a top-level step or an inner repeat step by id. */
export function updateTimelineStep(
  blocks: TimelineBlock[],
  stepId: string,
  patch: TimelineStepPatch,
): TimelineBlock[] {
  let changed = false;
  const next = blocks.map((block): TimelineBlock => {
    if (block.kind !== "repeat") {
      if (block.id !== stepId) return block;
      changed = true;
      return applyStepPatch(block, patch);
    }
    if (!block.steps.some((step) => step.id === stepId)) return block;
    changed = true;
    return {
      ...block,
      steps: block.steps.map((step) =>
        step.id === stepId ? applyStepPatch(step, patch) : step,
      ),
    };
  });
  return changed ? next : blocks;
}

/** Change how many times a repeat block runs. */
export function setTimelineRepeatTimes(
  blocks: TimelineBlock[],
  repeatId: string,
  times: number,
): TimelineBlock[] {
  const nextTimes = clampRepeatTimes(times);
  let changed = false;
  const next = blocks.map((block): TimelineBlock => {
    if (block.kind !== "repeat" || block.id !== repeatId) return block;
    if (block.times === nextTimes) return block;
    changed = true;
    return { ...block, times: nextTimes };
  });
  return changed ? next : blocks;
}

/** Add a step to a repeat block when it holds fewer than four steps. */
export function addTimelineStepToRepeat(
  blocks: TimelineBlock[],
  repeatId: string,
  step: TimelineSimpleStep,
): TimelineBlock[] {
  const target = blocks.find((block) => block.id === repeatId);
  if (
    !target ||
    target.kind !== "repeat" ||
    target.steps.length >= TIMELINE_MAX_REPEAT_STEPS
  ) {
    return blocks;
  }
  return blocks.map((block) =>
    block.id === repeatId && block.kind === "repeat"
      ? { ...block, steps: [...block.steps, step] }
      : block,
  );
}

/**
 * Wrap a top-level step in a repeat block. The step keeps its id so the
 * timeline selection can follow it.
 */
export function wrapStepInRepeat(
  blocks: TimelineBlock[],
  stepId: string,
  times = TIMELINE_WRAP_REPEATS,
): TimelineBlock[] {
  const index = blocks.findIndex(
    (block) => block.kind !== "repeat" && block.id === stepId,
  );
  if (index < 0) return blocks;
  const step = blocks[index];
  if (!step || step.kind === "repeat") return blocks;
  const next = [...blocks];
  next[index] = createTimelineRepeat({ times, steps: [step] });
  return next;
}

/* -------------------------------------------------------------------------- */
/* Duration resize, type changes, and estimates                               */
/* -------------------------------------------------------------------------- */

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

function snapTime(seconds: number): number {
  return clamp(
    Math.round(seconds / TIMELINE_TIME_SNAP_SECONDS) *
      TIMELINE_TIME_SNAP_SECONDS,
    TIMELINE_MIN_TIME_SECONDS,
    TIMELINE_MAX_TIME_SECONDS,
  );
}

function snapDistance(meters: number): number {
  return clamp(
    Math.round(meters / TIMELINE_DISTANCE_SNAP_METERS) *
      TIMELINE_DISTANCE_SNAP_METERS,
    TIMELINE_MIN_DISTANCE_METERS,
    TIMELINE_MAX_DISTANCE_METERS,
  );
}

/**
 * Apply a drag-resize delta. Time steps snap to 15 seconds and distance
 * steps snap to 50 meters. Lap-button steps do not change.
 */
export function resizeTimelineDuration(
  duration: GarminWorkoutDuration,
  delta: number,
): GarminWorkoutDuration {
  if (!Number.isFinite(delta)) return cloneDuration(duration);
  if (duration.type === "time") {
    return { type: "time", seconds: snapTime(duration.seconds + delta) };
  }
  if (duration.type === "distance") {
    return {
      type: "distance",
      meters: snapDistance(duration.meters + delta),
    };
  }
  return cloneDuration(duration);
}

/** Average pace in seconds per kilometer when the target has a pace pair. */
export function targetPaceSecondsPerKm(
  target?: GarminWorkoutTarget,
): number | null {
  if (target?.type === "custom_zone") {
    if (target.stream === "pace" && target.min !== null && target.max !== null) {
      return (target.min + target.max) / 2;
    }
    if (target.stream === "speed" && target.min !== null && target.max !== null) {
      const speed = (target.min + target.max) / 2;
      if (speed > 0) return 3_600 / speed;
    }
    return null;
  }
  if (target?.type !== "pace") return null;
  const fastest = parsePace(target.fastest);
  const slowest = parsePace(target.slowest);
  if (fastest === null || slowest === null) return null;
  return (fastest + slowest) / 2;
}

/**
 * Estimated time for one step. Distance steps use their pace target, or a
 * default pace for the sport. A lap-button step counts as two minutes.
 */
export function timelineStepSeconds(
  step: { duration: GarminWorkoutDuration; target?: GarminWorkoutTarget },
  sport: GarminWorkoutSport,
): number {
  if (step.duration.type === "time") {
    return Math.max(5, Math.round(step.duration.seconds));
  }
  if (step.duration.type === "distance") {
    const pace =
      targetPaceSecondsPerKm(step.target) ??
      DEFAULT_PACE_SECONDS_PER_KM[sport];
    return Math.max(
      5,
      Math.round((step.duration.meters / 1_000) * pace),
    );
  }
  return LAP_BUTTON_ESTIMATE_SECONDS;
}

/** Convert a step to another duration type, keeping a sensible length. */
export function convertTimelineDuration(
  duration: GarminWorkoutDuration,
  nextType: GarminWorkoutDuration["type"],
  options: { sport: GarminWorkoutSport; target?: GarminWorkoutTarget },
): GarminWorkoutDuration {
  if (duration.type === nextType) return cloneDuration(duration);
  if (nextType === "lap_button") return { type: "lap_button" };
  if (nextType === "time") {
    const seconds = timelineStepSeconds(
      { duration, target: options.target },
      options.sport,
    );
    return { type: "time", seconds: snapTime(seconds) };
  }
  const pace =
    targetPaceSecondsPerKm(options.target) ??
    DEFAULT_PACE_SECONDS_PER_KM[options.sport];
  const seconds =
    duration.type === "time"
      ? duration.seconds
      : LAP_BUTTON_ESTIMATE_SECONDS;
  return {
    type: "distance",
    meters: snapDistance((seconds / pace) * 1_000),
  };
}

/** Total estimated time and known distance for the timeline blocks. */
export function summarizeTimeline(
  blocks: readonly TimelineBlock[],
  sport: GarminWorkoutSport,
): { seconds: number; meters: number } {
  let seconds = 0;
  let meters = 0;
  const add = (step: TimelineSimpleStep, times: number) => {
    seconds += timelineStepSeconds(step, sport) * times;
    if (step.duration.type === "distance") {
      meters += step.duration.meters * times;
    }
  };
  for (const block of blocks) {
    if (block.kind === "repeat") {
      for (const step of block.steps) add(step, block.times);
    } else {
      add(block, 1);
    }
  }
  return {
    seconds: Math.round(seconds),
    meters: Math.round(meters * 10) / 10,
  };
}

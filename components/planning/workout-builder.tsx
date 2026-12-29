"use client";

import { useMemo, useRef, useState, type FormEvent } from "react";
import Link from "next/link";
import {
  BookmarkPlus,
  Copy,
  Download,
  Dumbbell,
  LoaderCircle,
} from "lucide-react";
import {
  PlanningControlGroup,
  PlanningField,
} from "@/components/planning/planning-field";
import { PlanningStep } from "@/components/planning/planning-step";
import { WorkoutTimelineEditor } from "@/components/planning/workout-timeline";
import { Button, buttonClassName } from "@/components/ui/button";
import { InlineAlert } from "@/components/ui/inline-alert";
import { MascotBadge } from "@/components/ui/mascot";
import {
  SegmentedControl,
  type SegmentedOption,
} from "@/components/ui/segmented-control";
import { inputClassName } from "@/components/ui/secret-input";
import { useEventMutations } from "@/hooks/use-planning";
import { useStreamZones } from "@/hooks/use-stream-zones";
import { useUnitSystem } from "@/hooks/use-unit-system";
import { ApiClientError, apiJson } from "@/lib/api-client";
import { formatDayShort } from "@/lib/calendar-format";
import { MAX_DATE_KEY, MIN_DATE_KEY } from "@/lib/date-keys";
import {
  GARMIN_WORKOUT_SPORT_OPTIONS,
  buildGarminWorkoutPlan,
  defaultWorkoutForm,
  describeWorkoutPlan,
  getWorkoutSportLabel,
  type GarminWorkoutPlan,
  type GarminWorkoutSport,
  type WorkoutFormErrors,
  type WorkoutFormField,
  type WorkoutFormValues,
  type WorkoutIntervalMode,
  type WorkoutTargetMode,
} from "@/lib/garmin-mcp/workout-spec";
import type { ProviderStatus } from "@/lib/providers";
import {
  STREAM_ZONE_META,
  customZoneTargetFromSet,
  customZoneTargetLabel,
  parseCustomZoneTarget,
  serializeCustomZoneTarget,
  zoneCount,
  zoneRangeLabel,
  zoneSetMatchesSport,
  type StreamZoneSet,
  type StreamZoneSport,
} from "@/lib/stream-zones";
import { distanceUnitLabel, type UnitSystem } from "@/lib/units";
import {
  WORKOUT_REPEAT_WEEKDAY_OPTIONS,
  buildIntervalsWorkoutText,
  buildRepeatedWorkoutEventInputs,
  buildZwoWorkout,
  workoutExportFilename,
} from "@/lib/workout-planning";
import {
  WORKOUT_TEXT_EXAMPLE,
  buildWorkoutPlanFromText,
  workoutPlanToForm,
  type WorkoutTextLineError,
} from "@/lib/workout-text";
import {
  buildTimelineWorkoutPlan,
  initialTimelineBlocks,
  timelineBlocksFromForm,
  timelineBlocksFromSteps,
  timelineWorkoutSteps,
  type TimelineBlock,
} from "@/lib/workout-timeline";
import { cn } from "@/lib/utils";
import { validateWahooScheduleDate } from "@/lib/wahoo/workout";

/**
 * Single structured workout for intervals.icu, Garmin Connect, COROS, or
 * Wahoo: name, warm up, main set, cool down, with a live preview beside the
 * form.
 */
type PlanTarget = "calendar" | "garmin" | "coros" | "wahoo";
type BuildMode = "timeline" | "form" | "text";

type BuiltPreview =
  | {
      ok: true;
      plan: GarminWorkoutPlan;
      errors: WorkoutFormErrors;
      lineErrors: WorkoutTextLineError[];
      planErrors: string[];
    }
  | {
      ok: false;
      errors: WorkoutFormErrors;
      lineErrors: WorkoutTextLineError[];
      planErrors: string[];
    };

const BUILD_MODE_OPTIONS: readonly SegmentedOption<BuildMode>[] = [
  { value: "timeline", label: "Timeline" },
  { value: "form", label: "Form" },
  { value: "text", label: "Text" },
];

const TARGET_DESTINATION_OPTIONS: readonly SegmentedOption<PlanTarget>[] = [
  { value: "calendar", label: "intervals.icu calendar" },
  { value: "garmin", label: "Garmin Connect" },
  { value: "coros", label: "COROS" },
  { value: "wahoo", label: "Wahoo" },
];

const INTERVAL_MODE_OPTIONS: readonly SegmentedOption<WorkoutIntervalMode>[] = [
  { value: "time", label: "Time" },
  { value: "distance", label: "Distance" },
];

const TARGET_MODE_OPTIONS: readonly SegmentedOption<WorkoutTargetMode>[] = [
  { value: "none", label: "None" },
  { value: "zone", label: "Heart rate" },
  { value: "pace", label: "Pace" },
];

const CUSTOM_TARGET_OPTION: SegmentedOption<WorkoutTargetMode> = {
  value: "custom",
  label: "Custom zone",
};

const ZONE_OPTIONS: readonly { value: string; label: string }[] = [
  { value: "1", label: "Z1" },
  { value: "2", label: "Z2" },
  { value: "3", label: "Z3" },
  { value: "4", label: "Z4" },
  { value: "5", label: "Z5" },
];

const NONE_ZONE_OPTIONS: readonly { value: string; label: string }[] = [
  { value: "0", label: "None" },
  ...ZONE_OPTIONS,
];

const FORM_FIELDS = [
  "name",
  "scheduleDate",
  "description",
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
  "repeatDays",
  "repeatWeeks",
] as const satisfies readonly WorkoutFormField[];

const WORKOUT_ZONE_SPORTS: Record<
  GarminWorkoutSport,
  Exclude<StreamZoneSport, "all">
> = {
  running: "run",
  cycling: "ride",
  swimming: "swim",
  other: "other",
};

function workoutZoneSport(sport: GarminWorkoutSport): Exclude<StreamZoneSport, "all"> {
  return WORKOUT_ZONE_SPORTS[sport] ?? "other";
}

/** Custom target select and zone select for one workout step. */
function CustomZoneTargetField({
  name,
  label,
  emptyLabel,
  hint,
  sets,
  value,
  onChange,
  initialZoneIndex,
  error,
  errorId,
  disabled,
  unitSystem,
  optional = true,
  onClear,
}: {
  name: string;
  label: string;
  emptyLabel: string;
  hint?: string;
  sets: readonly StreamZoneSet[];
  value: string;
  onChange: (next: string) => void;
  initialZoneIndex: number;
  error?: string;
  errorId: string;
  disabled: boolean;
  unitSystem: UnitSystem;
  optional?: boolean;
  onClear?: () => void;
}) {
  const target = parseCustomZoneTarget(value);
  const selectedSet = target
    ? (sets.find((set) => set.id === target.setId) ?? null)
    : null;
  const selectedSetId = selectedSet ? selectedSet.id : (target?.setId ?? "");
  const knownSet = target
    ? sets.some((set) => set.id === target.setId)
    : true;

  return (
    <>
      <PlanningField
        label={label}
        htmlFor={`workout-${name}`}
        error={error}
        errorId={errorId}
        hint={hint}
        optional={optional}
      >
        <select
          id={`workout-${name}`}
          name={name}
          value={selectedSetId}
          onChange={(event) => {
            const nextId = event.target.value;
            if (!nextId) {
              if (onClear) onClear();
              else onChange("");
              return;
            }
            const set = sets.find((item) => item.id === nextId);
            if (!set) return;
            const index = Math.min(initialZoneIndex, zoneCount(set) - 1);
            onChange(
              serializeCustomZoneTarget(customZoneTargetFromSet(set, index)),
            );
          }}
          disabled={disabled}
          aria-invalid={error ? true : undefined}
          aria-describedby={error ? errorId : undefined}
          className={inputClassName(Boolean(error))}
        >
          <option value="">{emptyLabel}</option>
          {!knownSet && target ? (
            <option value={target.setId}>
              {target.setName} (not saved on this device)
            </option>
          ) : null}
          {sets.map((set) => (
            <option key={set.id} value={set.id}>
              {set.name} · {STREAM_ZONE_META[set.stream].label} (
              {STREAM_ZONE_META[set.stream].unit})
            </option>
          ))}
        </select>
      </PlanningField>
      {target ? (
        <PlanningField
          label="Zone"
          htmlFor={`workout-${name}-zone`}
          hint={selectedSet ? undefined : "The saved target is kept if its zone set is deleted."}
        >
          {selectedSet ? (
            <select
              id={`workout-${name}-zone`}
              value={String(target.zoneIndex)}
              onChange={(event) => {
                const index = Number(event.target.value);
                onChange(
                  serializeCustomZoneTarget(
                    customZoneTargetFromSet(selectedSet, index),
                  ),
                );
              }}
              disabled={disabled}
              className={inputClassName(false)}
            >
              {Array.from({ length: zoneCount(selectedSet) }, (_, index) => (
                <option key={index} value={index}>
                  {selectedSet.zoneNames[index]?.trim() || `Zone ${index + 1}`}{" "}
                  · {zoneRangeLabel(selectedSet, index, unitSystem)}
                </option>
              ))}
            </select>
          ) : (
            <div className="tnum flex h-10 items-center rounded-xl border border-outline bg-surface-muted px-3 text-sm text-on-surface">
              {customZoneTargetLabel(target, unitSystem)}
            </div>
          )}
        </PlanningField>
      ) : null}
    </>
  );
}

const CLASSIC_STEP_FIELD_SET: ReadonlySet<string> = new Set([
  "warmupMinutes",
  "warmupPaceFast",
  "warmupPaceSlow",
  "repeats",
  "intervalMinutes",
  "intervalDistance",
  "intervalZone",
  "paceFast",
  "paceSlow",
  "recoveryMinutes",
  "recoveryZone",
  "cooldownMinutes",
  "cooldownPaceFast",
  "cooldownPaceSlow",
]);

function isWorkoutFormField(value: string): value is WorkoutFormField {
  return (FORM_FIELDS as readonly string[]).includes(value);
}

function isClassicStepField(value: string): boolean {
  return CLASSIC_STEP_FIELD_SET.has(value);
}

type ResultMessage = { tone: "success" | "error"; message: string };

export type WorkoutBuilderLoadRequest = {
  form: WorkoutFormValues;
  token: number;
};

function builderFormFromLoad(
  loadedWorkout: WorkoutBuilderLoadRequest | null,
): WorkoutFormValues {
  if (!loadedWorkout) return defaultWorkoutForm();
  const form: WorkoutFormValues = {
    ...defaultWorkoutForm(),
    ...loadedWorkout.form,
    scheduleDate: "",
    repeatDays: [],
    repeatWeeks: "4",
  };
  delete form.planSteps;
  return form;
}

export function WorkoutBuilder({
  providers,
  loadedWorkout = null,
  onSaveToLibrary,
  libraryMode = false,
}: {
  providers: ProviderStatus;
  loadedWorkout?: WorkoutBuilderLoadRequest | null;
  onSaveToLibrary?: (form: WorkoutFormValues) => unknown;
  /**
   * Coach library mode: no destination, date, or repeat fields. The primary
   * button saves the workout to the coach library through onSaveToLibrary.
   */
  libraryMode?: boolean;
}) {
  const unitSystem = useUnitSystem();
  const distanceUnit = distanceUnitLabel(unitSystem);
  const { createEvent } = useEventMutations();

  const canUseCalendar = providers.intervals;
  const canUseGarmin = providers.garminMcp;
  const canUseCoros = providers.coros;
  const canUseWahoo = providers.wahoo;
  const defaultTarget: PlanTarget | null = canUseCalendar
    ? "calendar"
    : canUseGarmin
      ? "garmin"
      : canUseCoros
        ? "coros"
        : canUseWahoo
          ? "wahoo"
          : null;
  const availableTargets: PlanTarget[] = [
    ...(canUseCalendar ? (["calendar"] as const) : []),
    ...(canUseGarmin ? (["garmin"] as const) : []),
    ...(canUseCoros ? (["coros"] as const) : []),
    ...(canUseWahoo ? (["wahoo"] as const) : []),
  ];

  const targetOptions = TARGET_DESTINATION_OPTIONS.filter((option) =>
    availableTargets.includes(option.value),
  );

  const [targetPreference, setTargetPreference] = useState<PlanTarget | null>(
    null,
  );
  const target: PlanTarget | null =
    targetPreference && availableTargets.includes(targetPreference)
      ? targetPreference
      : defaultTarget;

  const [form, setForm] = useState<WorkoutFormValues>(() =>
    builderFormFromLoad(loadedWorkout),
  );
  const [blocks, setBlocks] = useState<TimelineBlock[]>(() =>
    initialTimelineBlocks(loadedWorkout?.form ?? form, unitSystem),
  );
  const [formEdited, setFormEdited] = useState(false);
  const [formNotice, setFormNotice] = useState<string | null>(null);
  const [errors, setErrors] = useState<WorkoutFormErrors>({});
  const [result, setResult] = useState<ResultMessage | null>(() =>
    loadedWorkout
      ? {
          tone: "success",
          message: `Loaded "${loadedWorkout.form.name}" from your workout library.`,
        }
      : null,
  );
  const [lastPlan, setLastPlan] = useState<GarminWorkoutPlan | null>(null);
  const [isBusy, setIsBusy] = useState(false);
  const [buildMode, setBuildMode] = useState<BuildMode>("timeline");
  const [workoutText, setWorkoutText] = useState("");
  const formRef = useRef<HTMLFormElement>(null);
  const { sets: zoneSets, loaded: zoneSetsLoaded } = useStreamZones();
  const workoutZone = workoutZoneSport(form.sport);
  const eligibleZoneSets = useMemo(
    () => zoneSets.filter((set) => zoneSetMatchesSport(set, workoutZone)),
    [zoneSets, workoutZone],
  );
  const targetModeOptions = useMemo<
    readonly SegmentedOption<WorkoutTargetMode>[]
  >(
    () =>
      eligibleZoneSets.length > 0 || form.intervalTarget === "custom"
        ? [...TARGET_MODE_OPTIONS, CUSTOM_TARGET_OPTION]
        : TARGET_MODE_OPTIONS,
    [eligibleZoneSets.length, form.intervalTarget],
  );
  const hasZoneSetsForSport = eligibleZoneSets.length > 0;

  const preview = useMemo<BuiltPreview>(() => {
    if (buildMode === "timeline") {
      const built = buildTimelineWorkoutPlan(form, blocks);
      if (built.ok) {
        return {
          ok: true,
          plan: built.plan,
          errors: {},
          lineErrors: [],
          planErrors: [],
        };
      }
      return {
        ok: false,
        errors: built.errors,
        lineErrors: [],
        planErrors: built.stepErrors,
      };
    }
    if (buildMode === "text") {
      const result = buildWorkoutPlanFromText(form, workoutText);
      if (result.ok) {
        return {
          ok: true,
          plan: result.plan,
          errors: {},
          lineErrors: [],
          planErrors: [],
        };
      }
      return result;
    }
    const result = buildGarminWorkoutPlan(form, unitSystem);
    if (result.ok) {
      return {
        ok: true,
        plan: result.plan,
        errors: {},
        lineErrors: [],
        planErrors: [],
      };
    }
    return {
      ok: false,
      errors: result.errors,
      lineErrors: [],
      planErrors: [],
    };
  }, [blocks, buildMode, form, unitSystem, workoutText]);
  const shownPlan = preview.ok ? preview.plan : lastPlan;
  const timelineErrors =
    buildMode === "timeline" && !preview.ok ? preview.planErrors : [];
  const showTextErrors = buildMode === "text" && workoutText.trim().length > 0;
  const textLineErrors =
    showTextErrors && !preview.ok ? preview.lineErrors : [];
  const textPlanErrors =
    showTextErrors && !preview.ok ? preview.planErrors : [];

  function errorId(field: WorkoutFormField): string {
    return `workout-${field}-error`;
  }

  function describedBy(
    field: WorkoutFormField,
    hint?: string,
  ): string | undefined {
    if (errors[field] || hint) return errorId(field);
    return undefined;
  }

  function updateField<K extends keyof WorkoutFormValues>(
    field: K,
    value: WorkoutFormValues[K],
    clears: readonly WorkoutFormField[] = [],
  ) {
    setForm((previous) => ({ ...previous, [field]: value }));
    if (
      buildMode === "form" &&
      typeof field === "string" &&
      isClassicStepField(field)
    ) {
      setFormEdited(true);
    }
    const keys = isWorkoutFormField(field) ? [...clears, field] : [...clears];
    setErrors((previous) => {
      let changed = false;
      const next = { ...previous };
      for (const key of keys) {
        if (key in next) {
          delete next[key];
          changed = true;
        }
      }
      return changed ? next : previous;
    });
    setResult(null);
    setLastPlan(null);
  }

  function handleIntervalTargetChange(value: WorkoutTargetMode) {
    updateField("intervalTarget", value, [
      "intervalZone",
      "paceFast",
      "paceSlow",
      "intervalCustomTarget",
    ]);
    if (value !== "custom") return;
    setForm((previous) => {
      const existing = parseCustomZoneTarget(previous.intervalCustomTarget);
      if (
        existing &&
        eligibleZoneSets.some((set) => set.id === existing.setId)
      ) {
        return previous;
      }
      const set = eligibleZoneSets[0];
      if (!set) return previous;
      const index = Math.min(2, zoneCount(set) - 1);
      return {
        ...previous,
        intervalCustomTarget: serializeCustomZoneTarget(
          customZoneTargetFromSet(set, index),
        ),
      };
    });
  }

  function handleSportChange(nextSport: GarminWorkoutSport) {
    const nextZoneSport = workoutZoneSport(nextSport);
    const allowed = new Set(
      zoneSets
        .filter((set) => zoneSetMatchesSport(set, nextZoneSport))
        .map((set) => set.id),
    );
    const keep = (raw: string) => {
      const target = parseCustomZoneTarget(raw);
      return target && allowed.has(target.setId) ? raw : "";
    };
    setForm((previous) => {
      const intervalCustom = keep(previous.intervalCustomTarget);
      return {
        ...previous,
        sport: nextSport,
        warmupCustomTarget: keep(previous.warmupCustomTarget),
        intervalCustomTarget: intervalCustom,
        recoveryCustomTarget: keep(previous.recoveryCustomTarget),
        cooldownCustomTarget: keep(previous.cooldownCustomTarget),
        intervalTarget:
          previous.intervalTarget === "custom" && !intervalCustom
            ? "none"
            : previous.intervalTarget,
      };
    });
    setErrors({});
    setResult(null);
    setLastPlan(null);
  }

  function focusField(field: WorkoutFormField) {
    window.requestAnimationFrame(() => {
      if (field === "repeatDays") {
        formRef.current
          ?.querySelector<HTMLElement>("#workout-repeatDays button")
          ?.focus();
        return;
      }
      const element = formRef.current?.elements.namedItem(field);
      if (element instanceof HTMLElement) element.focus();
    });
  }

  function handleSubmitError(caught: unknown, fallback: string) {
    if (caught instanceof ApiClientError) {
      if (caught.field === "name" || caught.field === "scheduleDate") {
        setErrors({ [caught.field]: caught.message });
        focusField(caught.field);
      } else {
        setResult({ tone: "error", message: caught.message });
      }
    } else {
      setResult({ tone: "error", message: fallback });
    }
  }

  function handleBuildModeChange(next: BuildMode) {
    if (next === buildMode) return;

    if (next === "timeline") {
      if (buildMode === "form" && formEdited) {
        const converted = timelineBlocksFromForm(form, unitSystem);
        if (!converted.ok) {
          setErrors(converted.errors);
          const firstField = FORM_FIELDS.find(
            (field) => converted.errors[field],
          );
          if (firstField) focusField(firstField);
          return;
        }
        setBlocks(converted.blocks);
      } else if (buildMode === "text" && workoutText.trim().length > 0) {
        const parsedText = buildWorkoutPlanFromText(
          { ...form, name: "Workout", scheduleDate: "", description: "" },
          workoutText,
        );
        if (!parsedText.ok) return;
        setBlocks(timelineBlocksFromSteps(parsedText.plan.steps));
      }
      setFormEdited(false);
      setFormNotice(null);
    } else if (next === "form" && buildMode === "timeline") {
      const plan: GarminWorkoutPlan = preview.ok
        ? preview.plan
        : {
            name: form.name.trim() || "Workout",
            sport: form.sport,
            ...(form.description.trim()
              ? { description: form.description.trim() }
              : {}),
            scheduleDate: form.scheduleDate.trim() || null,
            steps: timelineWorkoutSteps(blocks),
          };
      const converted = workoutPlanToForm(plan, form, unitSystem);
      if (converted.ok) {
        setForm({
          ...converted.form,
          name: form.name,
          sport: form.sport,
          scheduleDate: form.scheduleDate,
          description: form.description,
          repeatDays: form.repeatDays,
          repeatWeeks: form.repeatWeeks,
        });
        setFormNotice(null);
      } else {
        setFormNotice(
          "This timeline has steps the simple form cannot show. If you edit the form steps, switching back to Timeline replaces them with the form. Stay on Timeline to keep your current steps.",
        );
      }
      setFormEdited(false);
    }

    setBuildMode(next);
    setErrors({});
    setResult(null);
    setLastPlan(null);
  }

  function handleBlocksChange(next: TimelineBlock[]) {
    setBlocks(next);
    setResult(null);
    setLastPlan(null);
  }

  /**
   * Form-built workouts save their classic fields, timeline workouts keep
   * their steps, and text-built workouts map to the form first.
   */
  function libraryFormFor(plan: GarminWorkoutPlan): WorkoutFormValues | null {
    if (buildMode === "text") {
      const converted = workoutPlanToForm(plan, form, unitSystem);
      if (!converted.ok) {
        setResult({ tone: "error", message: converted.message });
        return null;
      }
      return converted.form;
    }
    if (buildMode === "timeline") {
      return {
        ...form,
        name: plan.name,
        description: plan.description ?? "",
        planSteps: plan.steps,
      };
    }
    const withoutSteps: WorkoutFormValues = { ...form };
    delete withoutSteps.planSteps;
    return withoutSteps;
  }

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (isBusy || (!target && !libraryMode)) return;
    setResult(null);

    const built = preview;
    if (!built.ok) {
      setErrors(built.errors);
      if (
        buildMode === "text" &&
        (built.lineErrors.length > 0 || built.planErrors.length > 0)
      ) {
        const firstLine = built.lineErrors[0];
        setResult({
          tone: "error",
          message: firstLine
            ? `Line ${firstLine.line}: ${firstLine.message}`
            : (built.planErrors[0] ??
              "Check the workout text and try again."),
        });
        window.requestAnimationFrame(() => {
          document.getElementById("workout-text")?.focus();
        });
        return;
      }
      const firstField = FORM_FIELDS.find((field) => built.errors[field]);
      if (firstField) focusField(firstField);
      else if (built.planErrors[0]) {
        setResult({ tone: "error", message: built.planErrors[0] });
      }
      return;
    }

    setErrors({});

    if (libraryMode) {
      if (!onSaveToLibrary) return;
      const savedForm = libraryFormFor(built.plan);
      if (!savedForm) return;
      setIsBusy(true);
      try {
        await onSaveToLibrary(savedForm);
        setLastPlan(built.plan);
        setResult({
          tone: "success",
          message: `Saved "${built.plan.name}" to your workout library.`,
        });
      } catch (caught) {
        handleSubmitError(caught, "Could not save the workout. Try again.");
      } finally {
        setIsBusy(false);
      }
      return;
    }

    if (target === "wahoo") {
      const date = built.plan.scheduleDate?.trim() ?? "";
      const checkedDate = date ? validateWahooScheduleDate(date) : null;
      if (!date || (checkedDate && !checkedDate.ok)) {
        setErrors({
          scheduleDate: date
            ? (checkedDate && !checkedDate.ok ? checkedDate.message : "Choose a valid date.")
            : "Choose a date to schedule this workout in Wahoo.",
        });
        focusField("scheduleDate");
        return;
      }
    }

    if (target === "calendar") {
      const repeated = buildRepeatedWorkoutEventInputs(
        built.plan,
        form.repeatDays,
        form.repeatWeeks,
        unitSystem,
      );
      if (!repeated.ok) {
        const { name, scheduleDate, repeatDays, repeatWeeks, steps } =
          repeated.errors;
        const nextErrors: WorkoutFormErrors = {
          ...(name ? { name } : {}),
          ...(scheduleDate ? { scheduleDate } : {}),
          ...(repeatDays ? { repeatDays } : {}),
          ...(repeatWeeks ? { repeatWeeks } : {}),
        };
        if (Object.keys(nextErrors).length > 0) {
          setErrors(nextErrors);
          const firstField = FORM_FIELDS.find((field) => nextErrors[field]);
          if (firstField) focusField(firstField);
        } else {
          setResult({
            tone: "error",
            message: steps ?? "Check the workout details and try again.",
          });
        }
        return;
      }
      setIsBusy(true);
      let created = 0;
      try {
        for (const input of repeated.inputs) {
          await createEvent({ input });
          created += 1;
        }
        setLastPlan(built.plan);
        const count = repeated.inputs.length;
        setResult({
          tone: "success",
          message:
            count === 1
              ? `Added "${built.plan.name}" to your calendar for ${formatDayShort(
                  built.plan.scheduleDate!,
                )}.`
              : `Added ${count} workouts for "${built.plan.name}" to your calendar.`,
        });
        setForm((previous) => ({
          ...previous,
          name: "",
          scheduleDate: "",
          repeatDays: [],
        }));
      } catch (caught) {
        if (created > 0) {
          const detail =
            caught instanceof ApiClientError ? ` ${caught.message}` : "";
          setResult({
            tone: "error",
            message: `Added ${created} of ${repeated.inputs.length} workouts, then stopped.${detail}`,
          });
        } else {
          handleSubmitError(
            caught,
            "Could not add the workout to your calendar. Try again.",
          );
        }
      } finally {
        setIsBusy(false);
      }
      return;
    }

    setIsBusy(true);
    try {
      const data = await apiJson<{ ok: true; message: string }>(
        target === "coros"
          ? "/api/coros/workouts"
          : target === "wahoo"
            ? "/api/wahoo/workouts"
            : "/api/garmin-mcp/workouts",
        {
          method: "POST",
          body: JSON.stringify(built.plan),
        },
      );
      setLastPlan(built.plan);
      setResult({ tone: "success", message: data.message });
      setForm((previous) => ({ ...previous, name: "", scheduleDate: "" }));
    } catch (caught) {
      handleSubmitError(caught, "Could not create the workout. Try again.");
    } finally {
      setIsBusy(false);
    }
  }

  const scheduleHint =
    target === "calendar"
      ? "Workouts on your calendar need a date."
      : target === "garmin"
        ? "Leave empty to save it in Garmin Connect without a date."
        : target === "coros"
          ? "Leave empty to save it in your COROS workout library, or add a date (up to 90 days ahead) to schedule it on your COROS calendar."
          : target === "wahoo"
            ? "Required. Wahoo schedules the workout on this date (today through one year ahead); it syncs to ELEMNT and KICKR within 6 days of it."
            : "Optional. Add a date so the workout lands on that day when imported.";

  let repeatHint: string | undefined;
  if (target === "calendar" && preview.ok && form.repeatDays.length > 0) {
    const repeated = buildRepeatedWorkoutEventInputs(
      preview.plan,
      form.repeatDays,
      form.repeatWeeks,
      unitSystem,
    );
    if (repeated.ok) {
      repeatHint = `Adds ${repeated.inputs.length} workout${
        repeated.inputs.length === 1 ? "" : "s"
      } to your calendar. Each copy can be edited or deleted on its own.`;
    } else if (repeated.errors.repeatWeeks) {
      repeatHint = repeated.errors.repeatWeeks;
    }
  }

  function handleExportZwo(plan: GarminWorkoutPlan) {
    try {
      const filename = workoutExportFilename(plan);
      const blob = new Blob([buildZwoWorkout(plan)], {
        type: "application/xml;charset=utf-8",
      });
      const url = URL.createObjectURL(blob);
      const link = document.createElement("a");
      link.href = url;
      link.download = filename;
      document.body.appendChild(link);
      link.click();
      link.remove();
      window.setTimeout(() => URL.revokeObjectURL(url), 0);
      setResult({ tone: "success", message: `Exported ${filename}.` });
    } catch {
      setResult({
        tone: "error",
        message: "Could not export the workout. Try again.",
      });
    }
  }

  async function handleCopySteps(plan: GarminWorkoutPlan) {
    try {
      if (typeof navigator === "undefined" || !navigator.clipboard?.writeText) {
        throw new Error("Clipboard is not available.");
      }
      await navigator.clipboard.writeText(buildIntervalsWorkoutText(plan));
      setResult({
        tone: "success",
        message: "Copied the structured steps for intervals.icu.",
      });
    } catch {
      setResult({
        tone: "error",
        message: "Could not copy the steps. Check clipboard access and try again.",
      });
    }
  }

  return (
    <div className="overflow-hidden rounded-2xl surface-3d shadow-panel">
          <div className="flex items-start gap-3 px-5 py-5 sm:px-6 sm:py-6">
            <span
              aria-hidden="true"
              className="hidden size-10 shrink-0 place-items-center rounded-xl bg-surface-container text-muted sm:grid"
            >
              <Dumbbell className="size-5" strokeWidth={1.8} />
            </span>
            <div className="min-w-0">
              <h2
                id="workout-builder-heading"
                className="display-title text-[1.3rem] text-on-surface"
              >
                Workout builder
              </h2>
              <p className="mt-1 max-w-2xl text-sm leading-relaxed text-muted">
                {libraryMode
                  ? "Build one structured workout, then save it to your workout library. Pick it later when you plan an activity for an athlete."
                  : "Build one structured workout on a timeline, then export it or send it to intervals.icu, Garmin Connect, COROS, or Wahoo."}
              </p>
            </div>
            <MascotBadge
              pose="plan"
              size={52}
              className="ml-auto hidden shrink-0 sm:inline-grid"
            />
          </div>

          <div className="space-y-5 border-t border-outline px-5 py-5 sm:px-6 sm:py-6">
            {!target && !libraryMode ? (
              <div className="flex flex-col gap-3 rounded-xl border border-dashed border-outline bg-surface-muted/40 px-4 py-3.5 sm:flex-row sm:items-center sm:justify-between">
                <div className="min-w-0">
                  <p className="text-sm font-semibold text-on-surface">
                    Build and export without an account
                  </p>
                  <p className="mt-0.5 text-xs leading-relaxed text-muted">
                    Download the .zwo file or copy the steps now. Connect
                    intervals.icu, Garmin MCP, COROS, or Wahoo in Settings to
                    send workouts directly.
                  </p>
                </div>
                <Link
                  href="/settings"
                  className={buttonClassName({
                    variant: "outline",
                    size: "sm",
                    className: "shrink-0",
                  })}
                >
                  Open Settings
                </Link>
              </div>
            ) : null}

            <div className="flex flex-col gap-3 rounded-xl bg-surface-muted/50 px-4 py-3.5 sm:flex-row sm:items-center sm:justify-between">
              <div className="min-w-0">
                <p
                  id="workout-build-mode-label"
                  className="text-sm font-semibold text-on-surface"
                >
                  Build method
                </p>
                <p className="mt-0.5 text-xs leading-relaxed text-muted">
                  {buildMode === "timeline"
                    ? "Drag steps on a timeline. The form and text builders stay available."
                    : buildMode === "text"
                      ? "Type steps in plain text and export or send them right away."
                      : "Fill in the classic form, or switch to Timeline for free-form steps."}
                </p>
              </div>
              <SegmentedControl
                name="workoutBuildMode"
                labelledBy="workout-build-mode-label"
                value={buildMode}
                options={BUILD_MODE_OPTIONS}
                onChange={handleBuildModeChange}
                disabled={isBusy}
                className="shrink-0"
              />
            </div>

            {!libraryMode && target && availableTargets.length > 1 ? (
                <div className="flex flex-col gap-3 rounded-xl bg-surface-muted/50 px-4 py-3.5 lg:flex-row lg:items-center lg:justify-between">
                  <div className="min-w-0">
                    <p
                      id="plan-target-label"
                      className="text-sm font-semibold text-on-surface"
                    >
                      Send to
                    </p>
                    <p className="mt-0.5 text-xs leading-relaxed text-muted">
                      {target === "calendar"
                        ? "Saves a planned workout to intervals.icu. It needs a date."
                        : target === "coros"
                          ? "Creates the workout in COROS. Add a date to schedule it on your COROS calendar; it syncs to your watch with the COROS app."
                          : target === "wahoo"
                            ? "Uploads a Wahoo plan and schedules it as a workout on its date. It shows in the Wahoo app and on your ELEMNT or KICKR."
                            : "Creates the workout in Garmin Connect through your Garmin MCP server."}
                    </p>
                  </div>
                  <SegmentedControl
                    name="planTarget"
                    labelledBy="plan-target-label"
                    value={target}
                    options={targetOptions}
                    onChange={setTargetPreference}
                    disabled={isBusy}
                    className="shrink-0"
                  />
                </div>
              ) : null}

              <div className="grid items-start gap-5 lg:grid-cols-[minmax(0,1fr)_20rem] xl:grid-cols-[minmax(0,1fr)_22rem]">
                <form
                  ref={formRef}
                  onSubmit={handleSubmit}
                  noValidate
                  aria-label="Workout builder"
                  className="min-w-0 space-y-6"
                >
                  <PlanningStep step={1} title="Workout">
                    <div className="grid gap-4 sm:grid-cols-2">
                      <PlanningField
                        label="Name"
                        htmlFor="workout-name"
                        error={errors.name}
                        errorId={errorId("name")}
                        className="sm:col-span-2"
                      >
                        <input
                          id="workout-name"
                          name="name"
                          type="text"
                          value={form.name}
                          onChange={(event) =>
                            updateField("name", event.target.value)
                          }
                          maxLength={120}
                          disabled={isBusy}
                          autoComplete="off"
                          placeholder="e.g. 5 × 1 km intervals"
                          aria-invalid={errors.name ? true : undefined}
                          aria-describedby={describedBy("name")}
                          className={inputClassName(Boolean(errors.name))}
                        />
                      </PlanningField>

                      <PlanningField label="Sport" htmlFor="workout-sport">
                        <select
                          id="workout-sport"
                          name="sport"
                          value={form.sport}
                          onChange={(event) =>
                            handleSportChange(
                              event.target.value as GarminWorkoutSport,
                            )
                          }
                          disabled={isBusy}
                          className={inputClassName(false)}
                        >
                          {GARMIN_WORKOUT_SPORT_OPTIONS.map((option) => (
                            <option key={option.value} value={option.value}>
                              {option.label}
                            </option>
                          ))}
                        </select>
                      </PlanningField>

                      {!libraryMode ? (
                        <PlanningField
                          label="Schedule date"
                          htmlFor="workout-scheduleDate"
                          error={errors.scheduleDate}
                          errorId={errorId("scheduleDate")}
                          hint={scheduleHint}
                          optional={target !== "calendar" && target !== "wahoo"}
                        >
                          <input
                            id="workout-scheduleDate"
                            name="scheduleDate"
                            type="date"
                            value={form.scheduleDate}
                            min={MIN_DATE_KEY}
                            max={MAX_DATE_KEY}
                            onChange={(event) =>
                              updateField("scheduleDate", event.target.value)
                            }
                            disabled={isBusy}
                            aria-invalid={errors.scheduleDate ? true : undefined}
                            aria-describedby={describedBy(
                              "scheduleDate",
                              scheduleHint,
                            )}
                            className={cn(
                              inputClassName(Boolean(errors.scheduleDate)),
                              "tnum",
                            )}
                          />
                        </PlanningField>
                      ) : null}

                      {!libraryMode && target === "calendar" ? (
                        <>
                          <div id="workout-repeatDays" className="sm:col-span-2">
                            <span
                              id="workout-repeatDays-label"
                              className="flex items-baseline justify-between gap-2 text-xs font-semibold text-on-surface"
                            >
                              <span>Repeat on days</span>
                              <span className="text-[0.68rem] font-normal text-muted">
                                Optional
                              </span>
                            </span>
                            <div
                              role="group"
                              aria-labelledby="workout-repeatDays-label"
                              className="mt-1.5 flex flex-wrap gap-1.5"
                            >
                              {WORKOUT_REPEAT_WEEKDAY_OPTIONS.map((option) => {
                                const active = form.repeatDays.includes(
                                  option.value,
                                );
                                return (
                                  <button
                                    key={option.value}
                                    type="button"
                                    aria-pressed={active}
                                    onClick={() =>
                                      updateField(
                                        "repeatDays",
                                        active
                                          ? form.repeatDays.filter(
                                              (day) => day !== option.value,
                                            )
                                          : [...form.repeatDays, option.value],
                                      )
                                    }
                                    disabled={isBusy}
                                    className={cn(
                                      "h-9 min-w-11 rounded-lg border px-2.5 text-xs font-semibold transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring disabled:opacity-60",
                                      active
                                        ? "border-primary bg-primary text-on-primary"
                                        : "border-outline-strong bg-surface text-on-surface hover:bg-surface-muted",
                                    )}
                                  >
                                    {option.label}
                                  </button>
                                );
                              })}
                            </div>
                            {errors.repeatDays ? (
                              <p
                                id={errorId("repeatDays")}
                                className="mt-1.5 text-xs font-medium text-error"
                              >
                                {errors.repeatDays}
                              </p>
                            ) : (
                              <p
                                id={errorId("repeatDays")}
                                className="mt-1.5 text-[0.68rem] leading-relaxed text-muted"
                              >
                                The date above starts the plan. Leave all days
                                off to add one workout.
                              </p>
                            )}
                          </div>

                          {form.repeatDays.length > 0 ? (
                            <PlanningField
                              label="Repeat for weeks"
                              htmlFor="workout-repeatWeeks"
                              error={errors.repeatWeeks}
                              errorId={errorId("repeatWeeks")}
                              hint={repeatHint}
                              className="sm:col-span-2"
                            >
                              <input
                                id="workout-repeatWeeks"
                                name="repeatWeeks"
                                type="number"
                                inputMode="numeric"
                                min="1"
                                max="12"
                                step="1"
                                value={form.repeatWeeks}
                                onChange={(event) =>
                                  updateField("repeatWeeks", event.target.value)
                                }
                                disabled={isBusy}
                                placeholder="4"
                                aria-invalid={
                                  errors.repeatWeeks ? true : undefined
                                }
                                aria-describedby={describedBy(
                                  "repeatWeeks",
                                  repeatHint,
                                )}
                                className={cn(
                                  inputClassName(Boolean(errors.repeatWeeks)),
                                  "tnum",
                                )}
                              />
                            </PlanningField>
                          ) : null}
                        </>
                      ) : null}

                      <PlanningField
                        label="Notes"
                        htmlFor="workout-description"
                        error={errors.description}
                        errorId={errorId("description")}
                        hint={`${form.description.length}/500 characters.`}
                        optional
                        className="sm:col-span-2"
                      >
                        <textarea
                          id="workout-description"
                          name="description"
                          rows={2}
                          value={form.description}
                          onChange={(event) =>
                            updateField("description", event.target.value)
                          }
                          maxLength={500}
                          disabled={isBusy}
                          placeholder="Session notes, cues, or reminders."
                          aria-invalid={errors.description ? true : undefined}
                          aria-describedby={describedBy("description")}
                          className={cn(
                            "min-h-20 w-full resize-y rounded-xl border bg-surface px-3 py-2.5 text-sm leading-relaxed text-on-surface outline-none transition-colors placeholder:text-muted/70 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring disabled:opacity-60",
                            errors.description
                              ? "border-error"
                              : "border-outline",
                          )}
                        />
                      </PlanningField>
                    </div>
                  </PlanningStep>

                  {buildMode === "form" && formNotice ? (
                    <InlineAlert tone="info">{formNotice}</InlineAlert>
                  ) : null}

                  {buildMode === "timeline" ? (
                    <PlanningStep
                      step={2}
                      title="Timeline"
                      className="border-t border-outline pt-5"
                    >
                      <WorkoutTimelineEditor
                        blocks={blocks}
                        onChange={handleBlocksChange}
                        unitSystem={unitSystem}
                        sport={form.sport}
                        disabled={isBusy}
                        errors={timelineErrors}
                      />
                    </PlanningStep>
                  ) : buildMode === "form" ? (
                    <>
                  <PlanningStep
                    step={2}
                    title="Warm up"
                    className="border-t border-outline pt-5"
                  >
                    <div className="grid gap-4 sm:grid-cols-2">
                      <PlanningField
                        label="Minutes"
                        htmlFor="workout-warmupMinutes"
                        error={errors.warmupMinutes}
                        errorId={errorId("warmupMinutes")}
                        hint="0 to skip."
                      >
                        <div className="relative">
                          <input
                            id="workout-warmupMinutes"
                            name="warmupMinutes"
                            type="number"
                            inputMode="decimal"
                            min="0"
                            max="300"
                            step="1"
                            value={form.warmupMinutes}
                            onChange={(event) =>
                              updateField("warmupMinutes", event.target.value)
                            }
                            disabled={isBusy}
                            placeholder="10"
                            aria-invalid={
                              errors.warmupMinutes ? true : undefined
                            }
                            aria-describedby={describedBy(
                              "warmupMinutes",
                              "0 to skip.",
                            )}
                            className={cn(
                              inputClassName(Boolean(errors.warmupMinutes)),
                              "tnum pr-12",
                            )}
                          />
                          <span className="pointer-events-none absolute right-3.5 top-1/2 -translate-y-1/2 text-xs font-medium text-muted">
                            min
                          </span>
                        </div>
                      </PlanningField>

                      {hasZoneSetsForSport || form.warmupCustomTarget ? (
                        <CustomZoneTargetField
                          name="warmupCustomTarget"
                          label="Custom zone target"
                          emptyLabel="Heart rate zone or pace"
                          hint="Optional. A stream zone replaces the heart rate zone or pace."
                          sets={eligibleZoneSets}
                          value={form.warmupCustomTarget}
                          onChange={(next) =>
                            updateField("warmupCustomTarget", next)
                          }
                          initialZoneIndex={1}
                          error={errors.warmupCustomTarget}
                          errorId={errorId("warmupCustomTarget")}
                          disabled={isBusy}
                          unitSystem={unitSystem}
                        />
                      ) : null}

                      {!form.warmupCustomTarget ? (
                        <>
                      <PlanningField
                        label="Heart rate zone"
                        htmlFor="workout-warmupZone"
                        hint="Used when no warm-up pace is set."
                      >
                        <select
                          id="workout-warmupZone"
                          name="warmupZone"
                          value={form.warmupZone}
                          onChange={(event) =>
                            updateField("warmupZone", event.target.value)
                          }
                          disabled={isBusy}
                          className={inputClassName(false)}
                        >
                          {NONE_ZONE_OPTIONS.map((option) => (
                            <option key={option.value} value={option.value}>
                              {option.label}
                            </option>
                          ))}
                        </select>
                      </PlanningField>

                      <PlanningField
                        label="Fastest pace"
                        htmlFor="workout-warmupPaceFast"
                        error={errors.warmupPaceFast}
                        errorId={errorId("warmupPaceFast")}
                        hint="Optional. A pace pair replaces the heart rate zone."
                        optional
                      >
                        <div className="relative">
                          <input
                            id="workout-warmupPaceFast"
                            name="warmupPaceFast"
                            type="text"
                            inputMode="numeric"
                            value={form.warmupPaceFast}
                            onChange={(event) =>
                              updateField(
                                "warmupPaceFast",
                                event.target.value,
                              )
                            }
                            disabled={isBusy}
                            autoComplete="off"
                            placeholder="5:30"
                            aria-invalid={
                              errors.warmupPaceFast ? true : undefined
                            }
                            aria-describedby={describedBy(
                              "warmupPaceFast",
                              "Optional. A pace pair replaces the heart rate zone.",
                            )}
                            className={cn(
                              inputClassName(Boolean(errors.warmupPaceFast)),
                              "tnum pr-12",
                            )}
                          />
                          <span className="pointer-events-none absolute right-3.5 top-1/2 -translate-y-1/2 text-xs font-medium text-muted">
                            /km
                          </span>
                        </div>
                      </PlanningField>

                      <PlanningField
                        label="Slowest pace"
                        htmlFor="workout-warmupPaceSlow"
                        error={errors.warmupPaceSlow}
                        errorId={errorId("warmupPaceSlow")}
                        optional
                      >
                        <div className="relative">
                          <input
                            id="workout-warmupPaceSlow"
                            name="warmupPaceSlow"
                            type="text"
                            inputMode="numeric"
                            value={form.warmupPaceSlow}
                            onChange={(event) =>
                              updateField(
                                "warmupPaceSlow",
                                event.target.value,
                              )
                            }
                            disabled={isBusy}
                            autoComplete="off"
                            placeholder="6:00"
                            aria-invalid={
                              errors.warmupPaceSlow ? true : undefined
                            }
                            aria-describedby={describedBy("warmupPaceSlow")}
                            className={cn(
                              inputClassName(Boolean(errors.warmupPaceSlow)),
                              "tnum pr-12",
                            )}
                          />
                          <span className="pointer-events-none absolute right-3.5 top-1/2 -translate-y-1/2 text-xs font-medium text-muted">
                            /km
                          </span>
                        </div>
                      </PlanningField>
                        </>
                      ) : null}
                    </div>
                  </PlanningStep>

                  <PlanningStep
                    step={3}
                    title="Main set"
                    className="border-t border-outline pt-5"
                  >
                    <div className="grid gap-4 sm:grid-cols-2">
                      <PlanningField
                        label="Repeats"
                        htmlFor="workout-repeats"
                        error={errors.repeats}
                        errorId={errorId("repeats")}
                      >
                        <input
                          id="workout-repeats"
                          name="repeats"
                          type="number"
                          inputMode="numeric"
                          min="1"
                          max="20"
                          step="1"
                          value={form.repeats}
                          onChange={(event) =>
                            updateField("repeats", event.target.value, [
                              "recoveryMinutes",
                            ])
                          }
                          disabled={isBusy}
                          placeholder="5"
                          aria-invalid={errors.repeats ? true : undefined}
                          aria-describedby={describedBy("repeats")}
                          className={cn(
                            inputClassName(Boolean(errors.repeats)),
                            "tnum",
                          )}
                        />
                      </PlanningField>

                      <PlanningControlGroup
                        labelId="workout-intervalMode-label"
                        label="Interval mode"
                      >
                        <SegmentedControl
                          name="intervalMode"
                          labelledBy="workout-intervalMode-label"
                          value={form.intervalMode}
                          options={INTERVAL_MODE_OPTIONS}
                          onChange={(value) =>
                            updateField("intervalMode", value, [
                              "intervalMinutes",
                              "intervalDistance",
                            ])
                          }
                          disabled={isBusy}
                        />
                      </PlanningControlGroup>

                      {form.intervalMode === "time" ? (
                        <PlanningField
                          label="Interval (min)"
                          htmlFor="workout-intervalMinutes"
                          error={errors.intervalMinutes}
                          errorId={errorId("intervalMinutes")}
                        >
                          <div className="relative">
                            <input
                              id="workout-intervalMinutes"
                              name="intervalMinutes"
                              type="number"
                              inputMode="decimal"
                              min="0.5"
                              max="600"
                              step="any"
                              value={form.intervalMinutes}
                              onChange={(event) =>
                                updateField(
                                  "intervalMinutes",
                                  event.target.value,
                                )
                              }
                              disabled={isBusy}
                              placeholder="5"
                              aria-invalid={
                                errors.intervalMinutes ? true : undefined
                              }
                              aria-describedby={describedBy(
                                "intervalMinutes",
                              )}
                              className={cn(
                                inputClassName(
                                  Boolean(errors.intervalMinutes),
                                ),
                                "tnum pr-12",
                              )}
                            />
                            <span className="pointer-events-none absolute right-3.5 top-1/2 -translate-y-1/2 text-xs font-medium text-muted">
                              min
                            </span>
                          </div>
                        </PlanningField>
                      ) : (
                        <PlanningField
                          label={`Interval (${distanceUnit})`}
                          htmlFor="workout-intervalDistance"
                          error={errors.intervalDistance}
                          errorId={errorId("intervalDistance")}
                        >
                          <div className="relative">
                            <input
                              id="workout-intervalDistance"
                              name="intervalDistance"
                              type="number"
                              inputMode="decimal"
                              min="0"
                              step="any"
                              value={form.intervalDistance}
                              onChange={(event) =>
                                updateField(
                                  "intervalDistance",
                                  event.target.value,
                                )
                              }
                              disabled={isBusy}
                              placeholder={
                                distanceUnit === "mi" ? "0.62" : "1"
                              }
                              aria-invalid={
                                errors.intervalDistance ? true : undefined
                              }
                              aria-describedby={describedBy(
                                "intervalDistance",
                              )}
                              className={cn(
                                inputClassName(
                                  Boolean(errors.intervalDistance),
                                ),
                                "tnum pr-10",
                              )}
                            />
                            <span className="pointer-events-none absolute right-3.5 top-1/2 -translate-y-1/2 text-xs font-medium text-muted">
                              {distanceUnit}
                            </span>
                          </div>
                        </PlanningField>
                      )}

                      <PlanningControlGroup
                        labelId="workout-intervalTarget-label"
                        label="Target"
                        className="sm:col-span-2"
                      >
                        <SegmentedControl
                          name="intervalTarget"
                          labelledBy="workout-intervalTarget-label"
                          value={form.intervalTarget}
                          options={targetModeOptions}
                          onChange={handleIntervalTargetChange}
                          disabled={isBusy}
                        />
                        {zoneSetsLoaded && !hasZoneSetsForSport ? (
                          <p className="mt-1.5 text-[0.68rem] leading-relaxed text-muted">
                            To target your own stream zones, open Tools →
                            Stream zones and create a zone set for this sport.
                          </p>
                        ) : null}
                      </PlanningControlGroup>

                      {form.intervalTarget === "zone" ? (
                        <PlanningField
                          label="Heart rate zone"
                          htmlFor="workout-intervalZone"
                          error={errors.intervalZone}
                          errorId={errorId("intervalZone")}
                        >
                          <select
                            id="workout-intervalZone"
                            name="intervalZone"
                            value={form.intervalZone}
                            onChange={(event) =>
                              updateField("intervalZone", event.target.value)
                            }
                            disabled={isBusy}
                            aria-invalid={
                              errors.intervalZone ? true : undefined
                            }
                            aria-describedby={describedBy("intervalZone")}
                            className={inputClassName(
                              Boolean(errors.intervalZone),
                            )}
                          >
                            {ZONE_OPTIONS.map((option) => (
                              <option key={option.value} value={option.value}>
                                {option.label}
                              </option>
                            ))}
                          </select>
                        </PlanningField>
                      ) : null}

                      {form.intervalTarget === "pace" ? (
                        <>
                          <PlanningField
                            label="Fastest pace"
                            htmlFor="workout-paceFast"
                            error={errors.paceFast}
                            errorId={errorId("paceFast")}
                          >
                            <div className="relative">
                              <input
                                id="workout-paceFast"
                                name="paceFast"
                                type="text"
                                inputMode="numeric"
                                value={form.paceFast}
                                onChange={(event) =>
                                  updateField("paceFast", event.target.value)
                                }
                                disabled={isBusy}
                                autoComplete="off"
                                placeholder="4:30"
                                aria-invalid={
                                  errors.paceFast ? true : undefined
                                }
                                aria-describedby={describedBy("paceFast")}
                                className={cn(
                                  inputClassName(Boolean(errors.paceFast)),
                                  "tnum pr-12",
                                )}
                              />
                              <span className="pointer-events-none absolute right-3.5 top-1/2 -translate-y-1/2 text-xs font-medium text-muted">
                                /km
                              </span>
                            </div>
                          </PlanningField>

                          <PlanningField
                            label="Slowest pace"
                            htmlFor="workout-paceSlow"
                            error={errors.paceSlow}
                            errorId={errorId("paceSlow")}
                          >
                            <div className="relative">
                              <input
                                id="workout-paceSlow"
                                name="paceSlow"
                                type="text"
                                inputMode="numeric"
                                value={form.paceSlow}
                                onChange={(event) =>
                                  updateField("paceSlow", event.target.value)
                                }
                                disabled={isBusy}
                                autoComplete="off"
                                placeholder="4:45"
                                aria-invalid={
                                  errors.paceSlow ? true : undefined
                                }
                                aria-describedby={describedBy("paceSlow")}
                                className={cn(
                                  inputClassName(Boolean(errors.paceSlow)),
                                  "tnum pr-12",
                                )}
                              />
                              <span className="pointer-events-none absolute right-3.5 top-1/2 -translate-y-1/2 text-xs font-medium text-muted">
                                /km
                              </span>
                            </div>
                          </PlanningField>
                        </>
                      ) : null}

                      {form.intervalTarget === "custom" ? (
                        <CustomZoneTargetField
                          name="intervalCustomTarget"
                          label="Custom zone target"
                          emptyLabel="No custom zone target"
                          hint="Pick a saved stream zone and the zone for this step."
                          sets={eligibleZoneSets}
                          value={form.intervalCustomTarget}
                          onChange={(next) =>
                            updateField("intervalCustomTarget", next)
                          }
                          initialZoneIndex={2}
                          error={errors.intervalCustomTarget}
                          errorId={errorId("intervalCustomTarget")}
                          disabled={isBusy}
                          unitSystem={unitSystem}
                          optional={false}
                          onClear={() => handleIntervalTargetChange("none")}
                        />
                      ) : null}

                      <PlanningField
                        label="Recovery (min)"
                        htmlFor="workout-recoveryMinutes"
                        error={errors.recoveryMinutes}
                        errorId={errorId("recoveryMinutes")}
                        hint="Used when repeats are more than 1. 0 means lap button."
                      >
                        <div className="relative">
                          <input
                            id="workout-recoveryMinutes"
                            name="recoveryMinutes"
                            type="number"
                            inputMode="decimal"
                            min="0"
                            max="180"
                            step="1"
                            value={form.recoveryMinutes}
                            onChange={(event) =>
                              updateField(
                                "recoveryMinutes",
                                event.target.value,
                              )
                            }
                            disabled={isBusy}
                            placeholder="2"
                            aria-invalid={
                              errors.recoveryMinutes ? true : undefined
                            }
                            aria-describedby={describedBy(
                              "recoveryMinutes",
                              "Used when repeats are more than 1. 0 means lap button.",
                            )}
                            className={cn(
                              inputClassName(Boolean(errors.recoveryMinutes)),
                              "tnum pr-12",
                            )}
                          />
                          <span className="pointer-events-none absolute right-3.5 top-1/2 -translate-y-1/2 text-xs font-medium text-muted">
                            min
                          </span>
                        </div>
                      </PlanningField>

                      {hasZoneSetsForSport || form.recoveryCustomTarget ? (
                        <CustomZoneTargetField
                          name="recoveryCustomTarget"
                          label="Recovery custom zone"
                          emptyLabel="Heart rate zone"
                          hint="Optional. A stream zone replaces the recovery heart rate zone."
                          sets={eligibleZoneSets}
                          value={form.recoveryCustomTarget}
                          onChange={(next) =>
                            updateField("recoveryCustomTarget", next)
                          }
                          initialZoneIndex={0}
                          error={errors.recoveryCustomTarget}
                          errorId={errorId("recoveryCustomTarget")}
                          disabled={isBusy}
                          unitSystem={unitSystem}
                        />
                      ) : null}

                      {!form.recoveryCustomTarget ? (
                      <PlanningField
                        label="Recovery heart rate zone"
                        htmlFor="workout-recoveryZone"
                        error={errors.recoveryZone}
                        errorId={errorId("recoveryZone")}
                        hint="Used when repeats are more than 1 and recovery is not a lap button."
                        optional
                      >
                        <select
                          id="workout-recoveryZone"
                          name="recoveryZone"
                          value={form.recoveryZone}
                          onChange={(event) =>
                            updateField("recoveryZone", event.target.value)
                          }
                          disabled={isBusy}
                          aria-invalid={errors.recoveryZone ? true : undefined}
                          aria-describedby={describedBy("recoveryZone")}
                          className={inputClassName(Boolean(errors.recoveryZone))}
                        >
                          {NONE_ZONE_OPTIONS.map((option) => (
                            <option key={option.value} value={option.value}>
                              {option.label}
                            </option>
                          ))}
                        </select>
                      </PlanningField>
                      ) : null}
                    </div>
                  </PlanningStep>

                  <PlanningStep
                    step={4}
                    title="Cool down"
                    className="border-t border-outline pt-5"
                  >
                    <div className="grid gap-4 sm:grid-cols-2">
                      <PlanningField
                        label="Minutes"
                        htmlFor="workout-cooldownMinutes"
                        error={errors.cooldownMinutes}
                        errorId={errorId("cooldownMinutes")}
                        hint="0 to skip."
                      >
                        <div className="relative">
                          <input
                            id="workout-cooldownMinutes"
                            name="cooldownMinutes"
                            type="number"
                            inputMode="decimal"
                            min="0"
                            max="300"
                            step="1"
                            value={form.cooldownMinutes}
                            onChange={(event) =>
                              updateField("cooldownMinutes", event.target.value)
                            }
                            disabled={isBusy}
                            placeholder="10"
                            aria-invalid={
                              errors.cooldownMinutes ? true : undefined
                            }
                            aria-describedby={describedBy(
                              "cooldownMinutes",
                              "0 to skip.",
                            )}
                            className={cn(
                              inputClassName(Boolean(errors.cooldownMinutes)),
                              "tnum pr-12",
                            )}
                          />
                          <span className="pointer-events-none absolute right-3.5 top-1/2 -translate-y-1/2 text-xs font-medium text-muted">
                            min
                          </span>
                        </div>
                      </PlanningField>

                      {hasZoneSetsForSport || form.cooldownCustomTarget ? (
                        <CustomZoneTargetField
                          name="cooldownCustomTarget"
                          label="Custom zone target"
                          emptyLabel="Heart rate zone or pace"
                          hint="Optional. A stream zone replaces the heart rate zone or pace."
                          sets={eligibleZoneSets}
                          value={form.cooldownCustomTarget}
                          onChange={(next) =>
                            updateField("cooldownCustomTarget", next)
                          }
                          initialZoneIndex={1}
                          error={errors.cooldownCustomTarget}
                          errorId={errorId("cooldownCustomTarget")}
                          disabled={isBusy}
                          unitSystem={unitSystem}
                        />
                      ) : null}

                      {!form.cooldownCustomTarget ? (
                        <>
                      <PlanningField
                        label="Heart rate zone"
                        htmlFor="workout-cooldownZone"
                        hint="Used when no cool-down pace is set."
                      >
                        <select
                          id="workout-cooldownZone"
                          name="cooldownZone"
                          value={form.cooldownZone}
                          onChange={(event) =>
                            updateField("cooldownZone", event.target.value)
                          }
                          disabled={isBusy}
                          className={inputClassName(false)}
                        >
                          {NONE_ZONE_OPTIONS.map((option) => (
                            <option key={option.value} value={option.value}>
                              {option.label}
                            </option>
                          ))}
                        </select>
                      </PlanningField>

                      <PlanningField
                        label="Fastest pace"
                        htmlFor="workout-cooldownPaceFast"
                        error={errors.cooldownPaceFast}
                        errorId={errorId("cooldownPaceFast")}
                        hint="Optional. A pace pair replaces the heart rate zone."
                        optional
                      >
                        <div className="relative">
                          <input
                            id="workout-cooldownPaceFast"
                            name="cooldownPaceFast"
                            type="text"
                            inputMode="numeric"
                            value={form.cooldownPaceFast}
                            onChange={(event) =>
                              updateField(
                                "cooldownPaceFast",
                                event.target.value,
                              )
                            }
                            disabled={isBusy}
                            autoComplete="off"
                            placeholder="5:45"
                            aria-invalid={
                              errors.cooldownPaceFast ? true : undefined
                            }
                            aria-describedby={describedBy(
                              "cooldownPaceFast",
                              "Optional. A pace pair replaces the heart rate zone.",
                            )}
                            className={cn(
                              inputClassName(Boolean(errors.cooldownPaceFast)),
                              "tnum pr-12",
                            )}
                          />
                          <span className="pointer-events-none absolute right-3.5 top-1/2 -translate-y-1/2 text-xs font-medium text-muted">
                            /km
                          </span>
                        </div>
                      </PlanningField>

                      <PlanningField
                        label="Slowest pace"
                        htmlFor="workout-cooldownPaceSlow"
                        error={errors.cooldownPaceSlow}
                        errorId={errorId("cooldownPaceSlow")}
                        optional
                      >
                        <div className="relative">
                          <input
                            id="workout-cooldownPaceSlow"
                            name="cooldownPaceSlow"
                            type="text"
                            inputMode="numeric"
                            value={form.cooldownPaceSlow}
                            onChange={(event) =>
                              updateField(
                                "cooldownPaceSlow",
                                event.target.value,
                              )
                            }
                            disabled={isBusy}
                            autoComplete="off"
                            placeholder="6:15"
                            aria-invalid={
                              errors.cooldownPaceSlow ? true : undefined
                            }
                            aria-describedby={describedBy("cooldownPaceSlow")}
                            className={cn(
                              inputClassName(Boolean(errors.cooldownPaceSlow)),
                              "tnum pr-12",
                            )}
                          />
                          <span className="pointer-events-none absolute right-3.5 top-1/2 -translate-y-1/2 text-xs font-medium text-muted">
                            /km
                          </span>
                        </div>
                      </PlanningField>
                        </>
                      ) : null}
                    </div>
                  </PlanningStep>
                    </>
                  ) : (
                    <PlanningStep
                      step={2}
                      title="Steps"
                      className="border-t border-outline pt-5"
                    >
                      <div className="space-y-3">
                        <div>
                          <div className="mb-1.5 flex items-baseline justify-between gap-2">
                            <label
                              htmlFor="workout-text"
                              className="text-xs font-semibold text-on-surface"
                            >
                              Workout text
                            </label>
                            <button
                              type="button"
                              onClick={() => {
                                setWorkoutText(WORKOUT_TEXT_EXAMPLE);
                                setErrors({});
                                setResult(null);
                                setLastPlan(null);
                              }}
                              disabled={isBusy}
                              className="text-xs font-medium text-primary underline-offset-2 transition-colors duration-150 hover:underline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring disabled:opacity-60"
                            >
                              Use example
                            </button>
                          </div>
                          <textarea
                            id="workout-text"
                            name="workoutText"
                            rows={6}
                            value={workoutText}
                            onChange={(event) => {
                              setWorkoutText(event.target.value);
                              setResult(null);
                              setLastPlan(null);
                            }}
                            disabled={isBusy}
                            spellCheck={false}
                            autoCapitalize="off"
                            autoCorrect="off"
                            placeholder={"- 10m 60%\n5x 3m 105% 2m 50%\n- 10m 50%"}
                            aria-invalid={textLineErrors.length > 0 || undefined}
                            aria-describedby="workout-text-help"
                            className={cn(
                              "min-h-36 w-full resize-y rounded-xl border bg-surface px-3 py-2.5 font-mono text-sm leading-relaxed text-on-surface outline-none transition-colors placeholder:text-muted/60 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring disabled:opacity-60",
                              textLineErrors.length > 0
                                ? "border-error"
                                : "border-outline",
                            )}
                          />
                        </div>

                        {textLineErrors.length > 0 ||
                        textPlanErrors.length > 0 ? (
                          <ul
                            id="workout-text-errors"
                            role="alert"
                            className="space-y-1 rounded-xl border border-error bg-error-surface/60 px-3 py-2.5 text-xs font-medium leading-relaxed text-error"
                          >
                            {textLineErrors.map((error) => (
                              <li key={`${error.line}-${error.message}`}>
                                Line {error.line}: {error.message}
                              </li>
                            ))}
                            {textPlanErrors.map((error) => (
                              <li key={error}>{error}</li>
                            ))}
                          </ul>
                        ) : null}

                        <div
                          id="workout-text-help"
                          className="rounded-xl bg-surface-muted/50 px-3.5 py-3 text-xs leading-relaxed text-muted"
                        >
                          <p className="font-medium text-on-surface">
                            How to write steps
                          </p>
                          <ul className="mt-1.5 space-y-1">
                            <li>
                              <code className="font-mono text-on-surface">
                                10m 60%
                              </code>{" "}
                              — time and effort. Use s, m, or h for time,
                              and mtr, km, or mi for distance.
                            </li>
                            <li>
                              <code className="font-mono text-on-surface">
                                5x 3m 105% 2m 50%
                              </code>{" "}
                              — repeat the steps after 5x. Or put 5x on its
                              own line, list the steps below, and leave a
                              blank line after them.
                            </li>
                            <li>
                              <code className="font-mono text-on-surface">
                                30s Z4
                              </code>{" "}
                              or{" "}
                              <code className="font-mono text-on-surface">
                                1km 4:30-4:45/km
                              </code>{" "}
                              — heart-rate zone or pace target.
                            </li>
                            <li>
                              Custom stream zone targets (power, heart rate,
                              pace, gradient, cadence, and more) are set in
                              Form mode. Pick a stream zone in each step.
                            </li>
                          </ul>
                          <p className="mt-2">
                            Percentages map to heart-rate zones: under 56%
                            Z1, 56–75% Z2, 76–87% Z3, 88–100% Z4, over 100%
                            Z5.
                          </p>
                          <p className="mt-1.5">
                            Export .zwo, copy steps, or send to your calendar,
                            Garmin, COROS, or Wahoo from any text. Saving to a workout
                            library works when the text has one warm-up, one
                            repeat set, and one cool-down.
                          </p>
                        </div>
                      </div>
                    </PlanningStep>
                  )}

                  <div className="flex flex-wrap items-center justify-end gap-3 border-t border-outline pt-5">
                    {libraryMode || target ? (
                      <Button
                        type="submit"
                        disabled={isBusy}
                        className="h-10 px-5"
                      >
                        {isBusy ? (
                          <LoaderCircle
                            aria-hidden="true"
                            className="size-4 animate-spin motion-reduce:animate-none"
                            strokeWidth={1.75}
                          />
                        ) : null}
                        {libraryMode
                          ? isBusy
                            ? "Saving workout..."
                            : "Save to library"
                          : isBusy
                            ? target === "calendar"
                              ? form.repeatDays.length > 0
                                ? "Saving workouts..."
                                : "Saving workout..."
                              : target === "coros"
                                ? "Sending to COROS..."
                                : target === "wahoo"
                                  ? "Sending to Wahoo..."
                                  : "Creating workout..."
                            : target === "calendar"
                              ? form.repeatDays.length > 0
                                ? "Add workouts to calendar"
                                : "Add to calendar"
                              : target === "coros"
                                ? form.scheduleDate.trim()
                                  ? "Schedule in COROS"
                                  : "Save to COROS"
                                : target === "wahoo"
                                  ? "Send to Wahoo"
                                  : "Create workout"}
                      </Button>
                    ) : (
                      <p className="text-xs leading-relaxed text-muted">
                        Use Export .zwo or Copy steps in the preview, or
                        connect a destination in Settings to send directly.
                      </p>
                    )}
                  </div>
                </form>

                <aside className="min-w-0 lg:sticky lg:top-20">
                  <section
                    aria-labelledby="workout-preview-heading"
                    className="rounded-2xl border border-outline bg-surface-muted/30 p-5"
                  >
                    <h2
                      id="workout-preview-heading"
                      className="text-sm font-semibold text-on-surface"
                    >
                      Preview
                    </h2>

                    {result ? (
                      <InlineAlert tone={result.tone} className="mt-3">
                        {result.message}
                      </InlineAlert>
                    ) : null}

                    {shownPlan ? (
                      <div className="mt-3">
                        <p className="break-words text-sm font-medium text-on-surface">
                          {shownPlan.name}
                        </p>
                        <p className="mt-0.5 text-xs text-muted">
                          {getWorkoutSportLabel(shownPlan.sport)}
                          {shownPlan.scheduleDate
                            ? ` · ${formatDayShort(shownPlan.scheduleDate)}`
                            : ""}
                        </p>
                        <ul className="mt-3 space-y-1.5 border-t border-outline pt-3 text-[0.8125rem] leading-relaxed text-on-surface">
                          {describeWorkoutPlan(shownPlan, unitSystem).map(
                            (line, index) => (
                              <li
                                key={`${index}-${line}`}
                                className="tnum break-words"
                              >
                                {line}
                              </li>
                            ),
                          )}
                        </ul>
                        <div className="mt-4 flex flex-wrap gap-2 border-t border-outline pt-3">
                          <button
                            type="button"
                            onClick={() => handleExportZwo(shownPlan)}
                            className={buttonClassName({
                              variant: "outline",
                              size: "sm",
                            })}
                          >
                            <Download
                              aria-hidden="true"
                              className="size-3.5"
                              strokeWidth={1.9}
                            />
                            Export .zwo
                          </button>
                          <button
                            type="button"
                            onClick={() => handleCopySteps(shownPlan)}
                            className={buttonClassName({
                              variant: "outline",
                              size: "sm",
                            })}
                          >
                            <Copy
                              aria-hidden="true"
                              className="size-3.5"
                              strokeWidth={1.9}
                            />
                            Copy steps
                          </button>
                          {onSaveToLibrary && !libraryMode ? (
                            <button
                              type="button"
                              disabled={!preview.ok}
                              onClick={() => {
                                if (!preview.ok) return;
                                const savedForm = libraryFormFor(preview.plan);
                                if (!savedForm) return;
                                onSaveToLibrary(savedForm);
                                setResult({
                                  tone: "success",
                                  message: `Saved "${preview.plan.name}" to your workout library.`,
                                });
                              }}
                              className={buttonClassName({
                                variant: "outline",
                                size: "sm",
                              })}
                            >
                              <BookmarkPlus
                                aria-hidden="true"
                                className="size-3.5"
                                strokeWidth={1.9}
                              />
                              Save to library
                            </button>
                          ) : null}
                        </div>
                        <p className="mt-2 text-[0.68rem] leading-relaxed text-muted">
                          .zwo imports into intervals.icu and Zwift (bike and
                          run; power targets are estimated from heart-rate
                          zones, custom zones, or sport defaults). Copy steps
                          uses intervals.icu workout syntax for an event
                          description; custom power, pace, and cadence targets
                          become structured steps, and other custom streams go
                          in the step label. Garmin export maps custom heart
                          rate and pace targets and adds other streams to the
                          workout notes. Keep one target type across steps for
                          the cleanest sync.
                        </p>
                      </div>
                    ) : (
                      <p className="mt-2 text-sm leading-relaxed text-muted">
                        Fill in the workout to see a preview and export it.
                      </p>
                    )}
                  </section>
                </aside>
              </div>
            </div>
        </div>
  );
}

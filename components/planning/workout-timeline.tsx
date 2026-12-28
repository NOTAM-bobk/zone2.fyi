"use client";

import {
  Fragment,
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
  type PointerEvent as ReactPointerEvent,
} from "react";
import {
  DndContext,
  DragOverlay,
  KeyboardSensor,
  PointerSensor,
  closestCenter,
  pointerWithin,
  useDraggable,
  useDroppable,
  useSensor,
  useSensors,
  type CollisionDetection,
  type DragEndEvent,
  type DragStartEvent,
} from "@dnd-kit/core";
import {
  ArrowLeft,
  ArrowRight,
  GripVertical,
  Minus,
  Plus,
  Repeat,
  Trash2,
} from "lucide-react";
import { PlanningField } from "@/components/planning/planning-field";
import { buttonClassName } from "@/components/ui/button";
import { inputClassName } from "@/components/ui/secret-input";
import { useStreamZones } from "@/hooks/use-stream-zones";
import {
  SegmentedControl,
  type SegmentedOption,
} from "@/components/ui/segmented-control";
import {
  WORKOUT_STEP_LABELS,
  describeWorkoutStepDuration,
  describeWorkoutTarget,
  parsePace,
  type GarminWorkoutDuration,
  type GarminWorkoutSimpleStepKind,
  type GarminWorkoutSport,
} from "@/lib/garmin-mcp/workout-spec";
import {
  STREAM_ZONE_META,
  customZoneTargetFromSet,
  customZoneTargetLabel,
  zoneCount,
  zoneRangeLabel,
  zoneSetMatchesSport,
  type StreamZoneSport,
} from "@/lib/stream-zones";
import {
  displayDistanceToMeters,
  distanceUnitLabel,
  formatDistanceShort,
  formatDurationShort,
  metersToDisplayDistance,
  type UnitSystem,
} from "@/lib/units";
import {
  TIMELINE_MAX_BLOCKS,
  TIMELINE_MAX_REPEAT_STEPS,
  TIMELINE_MAX_REPEATS,
  TIMELINE_MIN_REPEATS,
  TIMELINE_WRAP_REPEATS,
  addTimelineStepToRepeat,
  convertTimelineDuration,
  createTimelineRepeat,
  createTimelineStep,
  insertTimelineBlock,
  moveTimelineBlock,
  moveTimelineInnerStep,
  removeTimelineBlock,
  removeTimelineStep,
  resizeTimelineDuration,
  setTimelineRepeatTimes,
  summarizeTimeline,
  timelineStepSeconds,
  updateTimelineStep,
  wrapStepInRepeat,
  type TimelineBlock,
  type TimelineRepeatBlock,
  type TimelineSimpleStep,
  type TimelineStepPatch,
} from "@/lib/workout-timeline";
import { cn } from "@/lib/utils";

/* -------------------------------------------------------------------------- */
/* Layout and helpers                                                         */
/* -------------------------------------------------------------------------- */

const TOP_SLOT_PX = 10;
const INNER_SLOT_PX = 8;
const SIMPLE_MIN_PX = 96;
const REPEAT_MIN_PX = 80;
const COPY_MIN_PX = 44;
const COPY_GAP_PX = 4;

const DEFAULT_PACE_FAST = "4:30";
const DEFAULT_PACE_SLOW = "4:45";

const KIND_OPTIONS: readonly {
  value: GarminWorkoutSimpleStepKind;
  label: string;
}[] = [
  { value: "warmup", label: "Warm up" },
  { value: "interval", label: "Interval" },
  { value: "recovery", label: "Recovery" },
  { value: "cooldown", label: "Cool down" },
  { value: "rest", label: "Rest" },
];

const DURATION_TYPE_OPTIONS: readonly SegmentedOption<
  GarminWorkoutDuration["type"]
>[] = [
  { value: "time", label: "Time" },
  { value: "distance", label: "Distance" },
  { value: "lap_button", label: "Lap" },
];

type TargetMode = "none" | "zone" | "pace" | "custom";

const TARGET_MODE_OPTIONS: readonly SegmentedOption<TargetMode>[] = [
  { value: "none", label: "None" },
  { value: "zone", label: "Heart rate" },
  { value: "pace", label: "Pace" },
];

const CUSTOM_TARGET_MODE_OPTION: SegmentedOption<TargetMode> = {
  value: "custom",
  label: "Custom zone",
};

const WORKOUT_ZONE_SPORTS: Record<
  GarminWorkoutSport,
  Exclude<StreamZoneSport, "all">
> = {
  running: "run",
  cycling: "ride",
  swimming: "swim",
  other: "other",
};

function defaultCustomZoneIndex(
  kind: GarminWorkoutSimpleStepKind,
  count: number,
): number {
  const wanted =
    kind === "interval" ? 2 : kind === "recovery" || kind === "rest" ? 0 : 1;
  return Math.max(0, Math.min(wanted, count - 1));
}

const ZONE_OPTIONS: readonly { value: string; label: string }[] = [
  { value: "1", label: "Z1" },
  { value: "2", label: "Z2" },
  { value: "3", label: "Z3" },
  { value: "4", label: "Z4" },
  { value: "5", label: "Z5" },
];

type TimelineDragData =
  | { dragKind: "block"; blockId: string }
  | { dragKind: "group"; blockId: string }
  | { dragKind: "inner"; blockId: string; stepId: string };

type SlotData =
  | { slotKind: "top"; index: number }
  | { slotKind: "inner"; blockId: string; index: number };

type Selection =
  | { blockId: string; stepId?: undefined }
  | { blockId: string; stepId: string };

type SelectionInfo =
  | {
      kind: "repeat";
      block: TimelineRepeatBlock;
      blockIndex: number;
    }
  | {
      kind: "step";
      block: TimelineBlock;
      blockIndex: number;
      step: TimelineSimpleStep;
      repeat: TimelineRepeatBlock | null;
      repeatIndex: number | null;
    };

const TIMELINE_COLLISION_DETECTION: CollisionDetection = (args) => {
  const within = pointerWithin(args);
  if (within.length > 0) return within;
  return closestCenter(args);
};

function stepColor(step: TimelineSimpleStep): string {
  if (step.target?.type === "heart_rate_zone") {
    return `var(--zone-${step.target.zone})`;
  }
  if (step.target?.type === "pace") return "var(--chart-pace)";
  if (step.target?.type === "custom_zone") {
    if (step.target.stream === "pace") return "var(--chart-pace)";
    if (step.target.stream === "watts") return "var(--chart-power)";
    if (step.target.stream === "heartrate") return "var(--zone-2)";
    return "var(--sport-other)";
  }
  switch (step.kind) {
    case "warmup":
    case "cooldown":
      return "var(--chart-daily)";
    case "interval":
      return "var(--chart-power)";
    case "recovery":
      return "var(--zone-2)";
    default:
      return "var(--sport-other)";
  }
}

function defaultZoneForKind(kind: GarminWorkoutSimpleStepKind): number {
  return kind === "interval" ? 4 : 2;
}

function stepAriaLabel(
  step: TimelineSimpleStep,
  unitSystem: UnitSystem,
): string {
  const duration = describeWorkoutStepDuration(step.duration, unitSystem);
  const target = describeWorkoutTarget(step.target, unitSystem);
  return [WORKOUT_STEP_LABELS[step.kind], duration, target]
    .filter((part): part is string => Boolean(part))
    .join(", ");
}

function formatMinutes(seconds: number): string {
  return String(Math.round((seconds / 60) * 100) / 100);
}

function formatDisplayDistance(
  meters: number,
  unitSystem: UnitSystem,
): string {
  const value = metersToDisplayDistance(meters, unitSystem);
  return String(Math.round(value * 100) / 100);
}

function stepCardClassName(
  selected: boolean,
  disabled: boolean,
  compact: boolean,
): string {
  return cn(
    "relative flex h-full w-full flex-col items-start overflow-hidden rounded-xl border text-left transition-colors duration-150 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring",
    compact
      ? "min-h-[4.5rem] px-1.5 pb-1.5 pt-2"
      : "min-h-[4.75rem] px-2 pb-2 pt-6",
    "bg-[color-mix(in_oklab,var(--step-color)_13%,var(--surface))]",
    selected
      ? "border-primary ring-2 ring-primary/30"
      : "border-[color-mix(in_oklab,var(--step-color)_35%,var(--outline))] hover:border-[color-mix(in_oklab,var(--step-color)_55%,var(--outline))]",
    disabled && "cursor-default opacity-70",
  );
}

/* -------------------------------------------------------------------------- */
/* Step card pieces                                                           */
/* -------------------------------------------------------------------------- */

function StepContent({
  step,
  unitSystem,
  compact = false,
}: {
  step: TimelineSimpleStep;
  unitSystem: UnitSystem;
  compact?: boolean;
}) {
  const duration = describeWorkoutStepDuration(step.duration, unitSystem);
  const target = describeWorkoutTarget(step.target, unitSystem);
  return (
    <span className="flex min-w-0 flex-col items-start">
      <span
        className={cn(
          "w-full truncate font-semibold leading-tight text-on-surface",
          compact ? "text-[0.6rem]" : "text-[0.72rem]",
        )}
      >
        {WORKOUT_STEP_LABELS[step.kind]}
      </span>
      <span
        className={cn(
          "tnum mt-0.5 w-full truncate font-medium leading-tight text-on-surface/90",
          compact ? "text-[0.64rem]" : "text-[0.82rem]",
        )}
      >
        {duration}
      </span>
      {target ? (
        <span
          className={cn(
            "tnum mt-0.5 w-full truncate leading-tight text-muted",
            compact ? "text-[0.58rem]" : "text-[0.66rem]",
          )}
        >
          {compact ? target.split(" ")[0] : target}
        </span>
      ) : null}
    </span>
  );
}

function StepCardButton({
  step,
  unitSystem,
  selected,
  disabled,
  compact = false,
  onClick,
}: {
  step: TimelineSimpleStep;
  unitSystem: UnitSystem;
  selected: boolean;
  disabled: boolean;
  compact?: boolean;
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      disabled={disabled}
      aria-pressed={selected}
      aria-label={`${stepAriaLabel(step, unitSystem)}. Select to edit.`}
      data-selected={selected ? "true" : undefined}
      className={stepCardClassName(selected, disabled, compact)}
    >
      <span
        aria-hidden="true"
        className="pointer-events-none absolute inset-x-0 top-0 h-1 bg-[color-mix(in_oklab,var(--step-color)_70%,transparent)]"
      />
      <StepContent step={step} unitSystem={unitSystem} compact={compact} />
    </button>
  );
}

const GRIP_BUTTON_CLASS =
  "absolute left-1 top-1.5 z-10 grid size-5 cursor-grab touch-none place-items-center rounded text-muted transition-colors duration-150 hover:bg-surface/80 hover:text-on-surface focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-ring active:cursor-grabbing disabled:pointer-events-none disabled:opacity-40";

function ResizeHandle({
  side,
  step,
  disabled,
  onResize,
}: {
  side: "left" | "right";
  step: TimelineSimpleStep;
  disabled: boolean;
  onResize: (duration: GarminWorkoutDuration) => void;
}) {
  const dragRef = useRef<{
    pointerId: number;
    startX: number;
    startValue: number;
    startWidth: number;
    type: "time" | "distance";
  } | null>(null);
  const [resizing, setResizing] = useState(false);

  function handlePointerDown(event: ReactPointerEvent<HTMLSpanElement>) {
    if (disabled || event.button !== 0 || step.duration.type === "lap_button") {
      return;
    }
    event.preventDefault();
    event.stopPropagation();
    const parent = event.currentTarget.parentElement;
    const width = parent?.getBoundingClientRect().width ?? 0;
    if (width <= 0) return;
    const duration = step.duration;
    dragRef.current = {
      pointerId: event.pointerId,
      startX: event.clientX,
      startValue: duration.type === "time" ? duration.seconds : duration.meters,
      startWidth: width,
      type: duration.type,
    };
    event.currentTarget.setPointerCapture(event.pointerId);
    setResizing(true);
  }

  function handlePointerMove(event: ReactPointerEvent<HTMLSpanElement>) {
    const state = dragRef.current;
    if (!state || state.pointerId !== event.pointerId) return;
    const dx = event.clientX - state.startX;
    const direction = side === "right" ? 1 : -1;
    const rawDelta = (dx * direction * state.startValue) / state.startWidth;
    const base: GarminWorkoutDuration =
      state.type === "time"
        ? { type: "time", seconds: state.startValue }
        : { type: "distance", meters: state.startValue };
    onResize(resizeTimelineDuration(base, rawDelta));
  }

  function finish(event: ReactPointerEvent<HTMLSpanElement>) {
    if (!dragRef.current || dragRef.current.pointerId !== event.pointerId) {
      return;
    }
    dragRef.current = null;
    setResizing(false);
    if (event.currentTarget.hasPointerCapture(event.pointerId)) {
      event.currentTarget.releasePointerCapture(event.pointerId);
    }
  }

  if (step.duration.type === "lap_button") return null;

  return (
    <span
      role="presentation"
      aria-hidden="true"
      title={`Drag to change ${WORKOUT_STEP_LABELS[step.kind].toLowerCase()} duration`}
      data-resize-handle={side}
      onPointerDown={handlePointerDown}
      onPointerMove={handlePointerMove}
      onPointerUp={finish}
      onPointerCancel={finish}
      onLostPointerCapture={finish}
      className={cn(
        "absolute inset-y-1.5 z-20 w-2.5 touch-none select-none rounded-full",
        side === "left" ? "left-0 cursor-ew-resize" : "right-0 cursor-ew-resize",
        disabled && "pointer-events-none",
      )}
    >
      <span
        className={cn(
          "pointer-events-none absolute inset-y-2 left-1/2 w-1 -translate-x-1/2 rounded-full transition-opacity duration-150",
          resizing
            ? "bg-primary opacity-100"
            : "bg-[color-mix(in_oklab,var(--step-color)_55%,var(--outline))] opacity-50 group-hover/step:opacity-100",
        )}
      />
    </span>
  );
}

function DropSlot({
  id,
  data,
  disabled,
  showHint,
}: {
  id: string;
  data: SlotData;
  disabled: boolean;
  showHint: boolean;
}) {
  const { setNodeRef, isOver } = useDroppable({ id, data, disabled });
  const width = data.slotKind === "top" ? TOP_SLOT_PX : INNER_SLOT_PX;
  return (
    <div
      ref={setNodeRef}
      aria-hidden="true"
      data-timeline-slot={id}
      style={{ width }}
      className="relative flex-none self-stretch"
    >
      {showHint && !disabled ? (
        <span
          className={cn(
            "pointer-events-none absolute inset-y-2 left-1/2 w-0.5 -translate-x-1/2 rounded-full",
            isOver ? "bg-primary" : "bg-outline-strong",
          )}
        />
      ) : null}
    </div>
  );
}

/* -------------------------------------------------------------------------- */
/* Timeline blocks                                                            */
/* -------------------------------------------------------------------------- */

function TopLevelStepBlock({
  step,
  width,
  selected,
  disabled,
  unitSystem,
  onSelect,
  onResize,
}: {
  step: TimelineSimpleStep;
  width: number;
  selected: boolean;
  disabled: boolean;
  unitSystem: UnitSystem;
  onSelect: () => void;
  onResize: (duration: GarminWorkoutDuration) => void;
}) {
  const { attributes, listeners, setNodeRef, isDragging } = useDraggable({
    id: `block:${step.id}`,
    data: { dragKind: "block", blockId: step.id } satisfies TimelineDragData,
    disabled,
  });
  const label = WORKOUT_STEP_LABELS[step.kind];
  return (
    <div
      ref={setNodeRef}
      id={`timeline-block-${step.id}`}
      data-timeline-block={step.id}
      style={{ width, "--step-color": stepColor(step) } as CSSProperties}
      className={cn(
        "group/step relative flex-none",
        isDragging && "opacity-40",
      )}
    >
      <StepCardButton
        step={step}
        unitSystem={unitSystem}
        selected={selected}
        disabled={disabled}
        onClick={onSelect}
      />
      <button
        type="button"
        {...listeners}
        {...attributes}
        disabled={disabled}
        aria-label={`Drag ${label} to reorder`}
        className={GRIP_BUTTON_CLASS}
      >
        <GripVertical aria-hidden="true" className="size-3.5" />
      </button>
      {step.duration.type !== "lap_button" ? (
        <>
          <ResizeHandle
            side="left"
            step={step}
            disabled={disabled}
            onResize={onResize}
          />
          <ResizeHandle
            side="right"
            step={step}
            disabled={disabled}
            onResize={onResize}
          />
        </>
      ) : null}
    </div>
  );
}

function InnerStepBlock({
  repeatId,
  step,
  width,
  selected,
  disabled,
  unitSystem,
  onSelect,
  onResize,
}: {
  repeatId: string;
  step: TimelineSimpleStep;
  width: number;
  selected: boolean;
  disabled: boolean;
  unitSystem: UnitSystem;
  onSelect: () => void;
  onResize: (duration: GarminWorkoutDuration) => void;
}) {
  const { attributes, listeners, setNodeRef, isDragging } = useDraggable({
    id: `inner:${repeatId}:${step.id}`,
    data: {
      dragKind: "inner",
      blockId: repeatId,
      stepId: step.id,
    } satisfies TimelineDragData,
    disabled,
  });
  const label = WORKOUT_STEP_LABELS[step.kind];
  return (
    <div
      ref={setNodeRef}
      data-timeline-step={step.id}
      style={{ width, "--step-color": stepColor(step) } as CSSProperties}
      className={cn(
        "group/step relative flex-none",
        isDragging && "opacity-40",
      )}
    >
      <StepCardButton
        step={step}
        unitSystem={unitSystem}
        selected={selected}
        disabled={disabled}
        onClick={onSelect}
      />
      <button
        type="button"
        {...listeners}
        {...attributes}
        disabled={disabled}
        aria-label={`Drag ${label} to reorder in the repeat`}
        className={GRIP_BUTTON_CLASS}
      >
        <GripVertical aria-hidden="true" className="size-3.5" />
      </button>
      {step.duration.type !== "lap_button" ? (
        <>
          <ResizeHandle
            side="left"
            step={step}
            disabled={disabled}
            onResize={onResize}
          />
          <ResizeHandle
            side="right"
            step={step}
            disabled={disabled}
            onResize={onResize}
          />
        </>
      ) : null}
    </div>
  );
}

function CopyStepBlock({
  step,
  width,
  selected,
  disabled,
  unitSystem,
  onSelect,
}: {
  step: TimelineSimpleStep;
  width: number;
  selected: boolean;
  disabled: boolean;
  unitSystem: UnitSystem;
  onSelect: () => void;
}) {
  return (
    <div
      data-timeline-copy={step.id}
      style={{ width, "--step-color": stepColor(step) } as CSSProperties}
      className="relative flex-none"
    >
      <StepCardButton
        step={step}
        unitSystem={unitSystem}
        selected={selected}
        disabled={disabled}
        compact
        onClick={onSelect}
      />
    </div>
  );
}

function RepeatGroupBlock({
  block,
  widthFor,
  groupSelected,
  selectedStepId,
  disabled,
  unitSystem,
  activeDrag,
  onSelectGroup,
  onSelectStep,
  onResizeStep,
}: {
  block: TimelineRepeatBlock;
  widthFor: (step: TimelineSimpleStep, kind: "first" | "copy") => number;
  groupSelected: boolean;
  selectedStepId: string | null;
  disabled: boolean;
  unitSystem: UnitSystem;
  activeDrag: TimelineDragData | null;
  onSelectGroup: () => void;
  onSelectStep: (stepId: string) => void;
  onResizeStep: (stepId: string, duration: GarminWorkoutDuration) => void;
}) {
  const { attributes, listeners, setNodeRef, isDragging } = useDraggable({
    id: `group:${block.id}`,
    data: { dragKind: "group", blockId: block.id } satisfies TimelineDragData,
    disabled,
  });
  const innerDragging =
    activeDrag?.dragKind === "inner" && activeDrag.blockId === block.id;
  const copies = Math.max(0, block.times - 1);
  const roundSummary = block.steps
    .map((step) => describeWorkoutStepDuration(step.duration, unitSystem))
    .join(" + ");

  return (
    <div
      ref={setNodeRef}
      id={`timeline-block-${block.id}`}
      data-timeline-block={block.id}
      data-timeline-repeat={block.id}
      className={cn(
        "relative flex-none rounded-2xl border bg-surface-muted/70 p-1.5",
        groupSelected
          ? "border-primary ring-2 ring-primary/30"
          : "border-outline-strong",
        isDragging && "opacity-40",
      )}
    >
      <div className="flex min-h-6 items-center gap-1 pb-1">
        <button
          type="button"
          {...listeners}
          {...attributes}
          disabled={disabled}
          aria-label="Drag repeat block to reorder"
          className="grid size-5 shrink-0 cursor-grab touch-none place-items-center rounded text-muted transition-colors duration-150 hover:bg-surface hover:text-on-surface focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-ring active:cursor-grabbing disabled:pointer-events-none disabled:opacity-40"
        >
          <GripVertical aria-hidden="true" className="size-3.5" />
        </button>
        <button
          type="button"
          onClick={onSelectGroup}
          disabled={disabled}
          aria-pressed={groupSelected}
          aria-label={`Repeat ${block.times} times. Select to edit the repeat.`}
          className="inline-flex h-6 shrink-0 items-center gap-1 rounded-md px-1 text-[0.68rem] font-semibold text-on-surface transition-colors duration-150 hover:bg-surface focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring disabled:opacity-50"
        >
          <Repeat aria-hidden="true" className="size-3 text-muted" />
          Repeat × {block.times}
        </button>
        <span className="tnum hidden min-w-0 truncate text-[0.62rem] text-muted sm:block">
          {block.times} × ({roundSummary})
        </span>
      </div>
      <div className="flex items-stretch">
        {block.steps.map((inner, innerIndex) => (
          <Fragment key={inner.id}>
            <DropSlot
              id={`slot:inner:${block.id}:${innerIndex}`}
              data={{
                slotKind: "inner",
                blockId: block.id,
                index: innerIndex,
              }}
              disabled={disabled || !innerDragging}
              showHint={innerDragging}
            />
            <InnerStepBlock
              repeatId={block.id}
              step={inner}
              width={widthFor(inner, "first")}
              selected={selectedStepId === inner.id}
              disabled={disabled}
              unitSystem={unitSystem}
              onSelect={() => onSelectStep(inner.id)}
              onResize={(duration) => onResizeStep(inner.id, duration)}
            />
          </Fragment>
        ))}
        <DropSlot
          id={`slot:inner:${block.id}:${block.steps.length}`}
          data={{
            slotKind: "inner",
            blockId: block.id,
            index: block.steps.length,
          }}
          disabled={disabled || !innerDragging}
          showHint={innerDragging}
        />
        {copies > 0 ? (
          <span
            aria-hidden="true"
            className="mx-1 w-px flex-none self-stretch bg-outline"
          />
        ) : null}
        {Array.from({ length: copies }, (_, copyIndex) => (
          <Fragment key={`copy-${copyIndex}`}>
            {copyIndex > 0 ? (
              <span
                aria-hidden="true"
                style={{ width: COPY_GAP_PX }}
                className="flex-none"
              />
            ) : null}
            {block.steps.map((inner) => (
              <CopyStepBlock
                key={`${inner.id}-${copyIndex}`}
                step={inner}
                width={widthFor(inner, "copy")}
                selected={selectedStepId === inner.id}
                disabled={disabled}
                unitSystem={unitSystem}
                onSelect={() => onSelectStep(inner.id)}
              />
            ))}
          </Fragment>
        ))}
      </div>
    </div>
  );
}

function DragPreview({
  drag,
  blocks,
  unitSystem,
}: {
  drag: TimelineDragData | null;
  blocks: readonly TimelineBlock[];
  unitSystem: UnitSystem;
}) {
  if (!drag) return null;
  const block = blocks.find((item) => item.id === drag.blockId);
  if (!block) return null;
  let title: string;
  let detail = "Drop between blocks";
  if (drag.dragKind === "inner") {
    const step =
      block.kind === "repeat"
        ? block.steps.find((item) => item.id === drag.stepId)
        : block;
    if (!step) return null;
    title = `${WORKOUT_STEP_LABELS[step.kind]} · ${describeWorkoutStepDuration(step.duration, unitSystem)}`;
    detail = "Drop between steps in the repeat";
  } else if (block.kind === "repeat") {
    title = `Repeat × ${block.times}`;
  } else {
    title = `${WORKOUT_STEP_LABELS[block.kind]} · ${describeWorkoutStepDuration(block.duration, unitSystem)}`;
  }
  return (
    <div className="pointer-events-none max-w-[220px] rounded-lg border border-outline-strong bg-surface px-2.5 py-2 text-on-surface shadow-lift">
      <p className="tnum truncate text-xs font-semibold">{title}</p>
      <p className="mt-0.5 text-[0.64rem] text-muted">{detail}</p>
    </div>
  );
}

/* -------------------------------------------------------------------------- */
/* Inspector pieces                                                           */
/* -------------------------------------------------------------------------- */

const STEPPER_BUTTON_CLASS =
  "grid size-10 shrink-0 place-items-center rounded-full border border-input bg-background text-on-surface transition-colors duration-150 hover:bg-surface-container focus-visible:outline-none focus-visible:ring-[3px] focus-visible:ring-ring/50 disabled:pointer-events-none disabled:opacity-40 sm:size-9";

const INSPECTOR_ICON_BUTTON_CLASS =
  "grid size-9 place-items-center rounded-full border border-input bg-background text-on-surface transition-colors duration-150 hover:bg-surface-container focus-visible:outline-none focus-visible:ring-[3px] focus-visible:ring-ring/50 disabled:pointer-events-none disabled:opacity-40 sm:size-8";

function InspectorActions({
  canMoveLeft,
  canMoveRight,
  disabled,
  onMoveLeft,
  onMoveRight,
  onDelete,
  deleteLabel,
}: {
  canMoveLeft: boolean;
  canMoveRight: boolean;
  disabled: boolean;
  onMoveLeft: () => void;
  onMoveRight: () => void;
  onDelete: () => void;
  deleteLabel: string;
}) {
  return (
    <div className="flex shrink-0 items-center gap-1.5">
      <button
        type="button"
        onClick={onMoveLeft}
        disabled={disabled || !canMoveLeft}
        aria-label="Move left"
        title="Move left"
        className={INSPECTOR_ICON_BUTTON_CLASS}
      >
        <ArrowLeft aria-hidden="true" className="size-4" />
      </button>
      <button
        type="button"
        onClick={onMoveRight}
        disabled={disabled || !canMoveRight}
        aria-label="Move right"
        title="Move right"
        className={INSPECTOR_ICON_BUTTON_CLASS}
      >
        <ArrowRight aria-hidden="true" className="size-4" />
      </button>
      <button
        type="button"
        onClick={onDelete}
        disabled={disabled}
        aria-label={deleteLabel}
        title={deleteLabel}
        className={cn(
          INSPECTOR_ICON_BUTTON_CLASS,
          "text-error hover:bg-error-surface hover:text-error",
        )}
      >
        <Trash2 aria-hidden="true" className="size-4" />
      </button>
    </div>
  );
}

function StepInspector({
  step,
  unitSystem,
  sport,
  disabled,
  inRepeat,
  repeatTimes,
  onPatch,
  onMoveLeft,
  onMoveRight,
  canMoveLeft,
  canMoveRight,
  onDelete,
  onWrapInRepeat,
  onEditRepeat,
}: {
  step: TimelineSimpleStep;
  unitSystem: UnitSystem;
  sport: GarminWorkoutSport;
  disabled: boolean;
  inRepeat: boolean;
  repeatTimes: number | null;
  onPatch: (patch: TimelineStepPatch) => void;
  onMoveLeft: () => void;
  onMoveRight: () => void;
  canMoveLeft: boolean;
  canMoveRight: boolean;
  onDelete: () => void;
  onWrapInRepeat: () => void;
  onEditRepeat: (() => void) | null;
}) {
  const idPrefix = useId();
  const [durationError, setDurationError] = useState<string | null>(null);
  const [timeDraft, setTimeDraft] = useState<string | null>(null);
  const [distanceDraft, setDistanceDraft] = useState<string | null>(null);
  const [paceFastDraft, setPaceFastDraft] = useState<string | null>(null);
  const [paceSlowDraft, setPaceSlowDraft] = useState<string | null>(null);
  const [paceError, setPaceError] = useState<string | null>(null);

  const { sets: zoneSets } = useStreamZones();
  const zoneSport = WORKOUT_ZONE_SPORTS[sport] ?? "other";
  const eligibleZoneSets = useMemo(
    () => zoneSets.filter((set) => zoneSetMatchesSport(set, zoneSport)),
    [zoneSets, zoneSport],
  );
  const customTarget =
    step.target?.type === "custom_zone" ? step.target : null;
  const customSet = customTarget
    ? (eligibleZoneSets.find((set) => set.id === customTarget.setId) ?? null)
    : null;
  const targetOptions = useMemo<readonly SegmentedOption<TargetMode>[]>(
    () =>
      eligibleZoneSets.length > 0 || customTarget
        ? [...TARGET_MODE_OPTIONS, CUSTOM_TARGET_MODE_OPTION]
        : TARGET_MODE_OPTIONS,
    [eligibleZoneSets.length, customTarget],
  );
  const distanceUnit = distanceUnitLabel(unitSystem);
  const duration = step.duration;
  const targetMode: TargetMode =
    step.target?.type === "heart_rate_zone"
      ? "zone"
      : step.target?.type === "pace"
        ? "pace"
        : customTarget
          ? "custom"
          : "none";
  const zoneValue =
    step.target?.type === "heart_rate_zone" ? String(step.target.zone) : "2";
  const timeValue =
    timeDraft ??
    (duration.type === "time" ? formatMinutes(duration.seconds) : "");
  const distanceValue =
    distanceDraft ??
    (duration.type === "distance"
      ? formatDisplayDistance(duration.meters, unitSystem)
      : "");
  const paceFastValue =
    paceFastDraft ??
    (step.target?.type === "pace" ? step.target.fastest : DEFAULT_PACE_FAST);
  const paceSlowValue =
    paceSlowDraft ??
    (step.target?.type === "pace" ? step.target.slowest : DEFAULT_PACE_SLOW);

  function handleDurationType(nextType: GarminWorkoutDuration["type"]) {
    if (nextType === duration.type) return;
    setDurationError(null);
    setTimeDraft(null);
    setDistanceDraft(null);
    onPatch({
      duration: convertTimelineDuration(duration, nextType, {
        sport,
        target: step.target,
      }),
    });
  }

  function handleTimeChange(raw: string) {
    setTimeDraft(raw);
    const trimmed = raw.trim();
    const minutes = Number(trimmed);
    if (trimmed.length === 0 || !Number.isFinite(minutes)) {
      setDurationError("Enter minutes as a number.");
      return;
    }
    const seconds = Math.round(minutes * 60);
    if (seconds < 5 || seconds > 86_400) {
      setDurationError("Enter 0.08 to 1,440 minutes.");
      return;
    }
    setDurationError(null);
    onPatch({ duration: { type: "time", seconds } });
  }

  function handleDistanceChange(raw: string) {
    setDistanceDraft(raw);
    const trimmed = raw.trim();
    const value = Number(trimmed);
    const max = unitSystem === "imperial" ? 621 : 1_000;
    if (trimmed.length === 0 || !Number.isFinite(value)) {
      setDurationError(`Enter distance in ${distanceUnit}.`);
      return;
    }
    const meters = displayDistanceToMeters(value, unitSystem);
    if (meters < 10) {
      setDurationError(`Enter at least 0.01 ${distanceUnit}.`);
      return;
    }
    if (meters > 1_000_000) {
      setDurationError(`Enter at most ${max.toLocaleString("en-US")} ${distanceUnit}.`);
      return;
    }
    setDurationError(null);
    onPatch({
      duration: {
        type: "distance",
        meters: Math.round(meters * 10) / 10,
      },
    });
  }

  function resetDurationDraft() {
    setTimeDraft(null);
    setDistanceDraft(null);
    setDurationError(null);
  }

  function handleTargetMode(mode: TargetMode) {
    setPaceError(null);
    setPaceFastDraft(null);
    setPaceSlowDraft(null);
    if (mode === "none") {
      onPatch({ target: null });
      return;
    }
    if (mode === "zone") {
      onPatch({
        target: { type: "heart_rate_zone", zone: defaultZoneForKind(step.kind) },
      });
      return;
    }
    if (mode === "custom") {
      const set = eligibleZoneSets[0];
      if (!set) return;
      onPatch({
        target: customZoneTargetFromSet(
          set,
          defaultCustomZoneIndex(step.kind, zoneCount(set)),
        ),
      });
      return;
    }
    onPatch({
      target: {
        type: "pace",
        fastest: DEFAULT_PACE_FAST,
        slowest: DEFAULT_PACE_SLOW,
      },
    });
  }

  function handlePaceChange(which: "fast" | "slow", raw: string) {
    const fast = which === "fast" ? raw : paceFastValue;
    const slow = which === "slow" ? raw : paceSlowValue;
    if (which === "fast") setPaceFastDraft(raw);
    else setPaceSlowDraft(raw);
    const fastClean = fast.trim();
    const slowClean = slow.trim();
    const fastSeconds = parsePace(fastClean);
    const slowSeconds = parsePace(slowClean);
    if (fastSeconds === null || slowSeconds === null) {
      setPaceError("Use a pace like 4:30.");
      return;
    }
    if (fastSeconds > slowSeconds) {
      setPaceError("Fastest pace must be quicker than the slowest pace.");
      return;
    }
    setPaceError(null);
    onPatch({
      target: { type: "pace", fastest: fastClean, slowest: slowClean },
    });
  }

  return (
    <div className="space-y-3.5">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div className="min-w-0">
          <p className="text-xs font-semibold text-on-surface">Edit step</p>
          <p className="tnum mt-0.5 text-[0.68rem] leading-relaxed text-muted">
            {stepAriaLabel(step, unitSystem)}
          </p>
          {inRepeat && onEditRepeat ? (
            <button
              type="button"
              onClick={onEditRepeat}
              disabled={disabled}
              className="mt-1 inline-flex items-center gap-1 rounded text-[0.68rem] font-medium text-primary underline-offset-2 transition-colors duration-150 hover:underline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring disabled:opacity-50"
            >
              <Repeat aria-hidden="true" className="size-3" />
              In a repeat{repeatTimes ? ` × ${repeatTimes}` : ""}. Edit repeat
              group
            </button>
          ) : null}
        </div>
        <InspectorActions
          canMoveLeft={canMoveLeft}
          canMoveRight={canMoveRight}
          disabled={disabled}
          onMoveLeft={onMoveLeft}
          onMoveRight={onMoveRight}
          onDelete={onDelete}
          deleteLabel="Delete step"
        />
      </div>

      <div className="grid gap-4 sm:grid-cols-2">
        <PlanningField label="Type" htmlFor={`${idPrefix}-kind`}>
          <select
            id={`${idPrefix}-kind`}
            name={`${idPrefix}-kind`}
            value={step.kind}
            onChange={(event) =>
              onPatch({
                kind: event.target.value as GarminWorkoutSimpleStepKind,
              })
            }
            disabled={disabled}
            className={inputClassName(false)}
          >
            {KIND_OPTIONS.map((option) => (
              <option key={option.value} value={option.value}>
                {option.label}
              </option>
            ))}
          </select>
        </PlanningField>

        <div>
          <span
            id={`${idPrefix}-duration-label`}
            className="block text-xs font-semibold text-on-surface"
          >
            Duration
          </span>
          <div className="mt-1.5">
            <SegmentedControl
              name={`${idPrefix}-duration`}
              labelledBy={`${idPrefix}-duration-label`}
              value={duration.type}
              options={DURATION_TYPE_OPTIONS}
              onChange={handleDurationType}
              disabled={disabled}
            />
          </div>
        </div>

        {duration.type === "time" ? (
          <PlanningField
            label="Minutes"
            htmlFor={`${idPrefix}-time`}
            error={durationError ?? undefined}
            errorId={`${idPrefix}-duration-error`}
            hint="0.25 min = 15 s."
          >
            <div className="relative">
              <input
                id={`${idPrefix}-time`}
                name={`${idPrefix}-time`}
                type="number"
                inputMode="decimal"
                min="0.08"
                max="1440"
                step="0.25"
                value={timeValue}
                onChange={(event) => handleTimeChange(event.target.value)}
                onBlur={resetDurationDraft}
                disabled={disabled}
                aria-invalid={durationError ? true : undefined}
                aria-describedby={`${idPrefix}-duration-error`}
                className={cn(
                  inputClassName(Boolean(durationError)),
                  "tnum pr-12",
                )}
              />
              <span className="pointer-events-none absolute right-3.5 top-1/2 -translate-y-1/2 text-xs font-medium text-muted">
                min
              </span>
            </div>
          </PlanningField>
        ) : duration.type === "distance" ? (
          <PlanningField
            label={`Distance (${distanceUnit})`}
            htmlFor={`${idPrefix}-distance`}
            error={durationError ?? undefined}
            errorId={`${idPrefix}-duration-error`}
          >
            <div className="relative">
              <input
                id={`${idPrefix}-distance`}
                name={`${idPrefix}-distance`}
                type="number"
                inputMode="decimal"
                min="0.01"
                step="0.05"
                value={distanceValue}
                onChange={(event) => handleDistanceChange(event.target.value)}
                onBlur={resetDurationDraft}
                disabled={disabled}
                aria-invalid={durationError ? true : undefined}
                aria-describedby={`${idPrefix}-duration-error`}
                className={cn(
                  inputClassName(Boolean(durationError)),
                  "tnum pr-12",
                )}
              />
              <span className="pointer-events-none absolute right-3.5 top-1/2 -translate-y-1/2 text-xs font-medium text-muted">
                {distanceUnit}
              </span>
            </div>
          </PlanningField>
        ) : (
          <p className="self-end rounded-xl border border-dashed border-outline px-3 py-2.5 text-xs leading-relaxed text-muted">
            This step ends when you press the lap button on your watch.
          </p>
        )}

        <div className="sm:col-span-2">
          <span
            id={`${idPrefix}-target-label`}
            className="block text-xs font-semibold text-on-surface"
          >
            Target
          </span>
          <div className="mt-1.5">
            <SegmentedControl
              name={`${idPrefix}-target`}
              labelledBy={`${idPrefix}-target-label`}
              value={targetMode}
              options={targetOptions}
              onChange={handleTargetMode}
              disabled={disabled}
            />
          </div>
        </div>

        {targetMode === "zone" ? (
          <PlanningField label="Heart rate zone" htmlFor={`${idPrefix}-zone`}>
            <select
              id={`${idPrefix}-zone`}
              name={`${idPrefix}-zone`}
              value={zoneValue}
              onChange={(event) =>
                onPatch({
                  target: {
                    type: "heart_rate_zone",
                    zone: Number(event.target.value),
                  },
                })
              }
              disabled={disabled}
              className={inputClassName(false)}
            >
              {ZONE_OPTIONS.map((option) => (
                <option key={option.value} value={option.value}>
                  {option.label}
                </option>
              ))}
            </select>
          </PlanningField>
        ) : null}

        {targetMode === "pace" ? (
          <>
            <PlanningField
              label="Fastest pace"
              htmlFor={`${idPrefix}-pace-fast`}
              error={paceError ?? undefined}
              errorId={`${idPrefix}-pace-error`}
            >
              <div className="relative">
                <input
                  id={`${idPrefix}-pace-fast`}
                  name={`${idPrefix}-pace-fast`}
                  type="text"
                  inputMode="numeric"
                  value={paceFastValue}
                  onChange={(event) =>
                    handlePaceChange("fast", event.target.value)
                  }
                  disabled={disabled}
                  autoComplete="off"
                  placeholder="4:30"
                  aria-invalid={paceError ? true : undefined}
                  aria-describedby={
                    paceError ? `${idPrefix}-pace-error` : undefined
                  }
                  className={cn(
                    inputClassName(Boolean(paceError)),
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
              htmlFor={`${idPrefix}-pace-slow`}
            >
              <div className="relative">
                <input
                  id={`${idPrefix}-pace-slow`}
                  name={`${idPrefix}-pace-slow`}
                  type="text"
                  inputMode="numeric"
                  value={paceSlowValue}
                  onChange={(event) =>
                    handlePaceChange("slow", event.target.value)
                  }
                  disabled={disabled}
                  autoComplete="off"
                  placeholder="4:45"
                  className={cn(inputClassName(false), "tnum pr-12")}
                />
                <span className="pointer-events-none absolute right-3.5 top-1/2 -translate-y-1/2 text-xs font-medium text-muted">
                  /km
                </span>
              </div>
            </PlanningField>
          </>
        ) : null}

        {targetMode === "custom" && customTarget ? (
          <>
            <PlanningField
              label="Custom zone set"
              htmlFor={`${idPrefix}-custom-set`}
              hint={
                customSet
                  ? undefined
                  : "The saved target is kept if its zone set is deleted."
              }
            >
              {eligibleZoneSets.length > 0 ? (
                <select
                  id={`${idPrefix}-custom-set`}
                  name={`${idPrefix}-custom-set`}
                  value={customSet ? customSet.id : customTarget.setId}
                  onChange={(event) => {
                    const set = eligibleZoneSets.find(
                      (item) => item.id === event.target.value,
                    );
                    if (!set) return;
                    onPatch({
                      target: customZoneTargetFromSet(
                        set,
                        defaultCustomZoneIndex(step.kind, zoneCount(set)),
                      ),
                    });
                  }}
                  disabled={disabled}
                  className={inputClassName(false)}
                >
                  {!customSet ? (
                    <option value={customTarget.setId}>
                      {customTarget.setName} (not saved on this device)
                    </option>
                  ) : null}
                  {eligibleZoneSets.map((set) => (
                    <option key={set.id} value={set.id}>
                      {set.name} · {STREAM_ZONE_META[set.stream].label} (
                      {STREAM_ZONE_META[set.stream].unit})
                    </option>
                  ))}
                </select>
              ) : (
                <div className="tnum flex h-10 items-center rounded-xl border border-outline bg-surface-muted px-3 text-sm text-on-surface">
                  {customTarget.setName}
                </div>
              )}
            </PlanningField>
            <PlanningField label="Zone" htmlFor={`${idPrefix}-custom-zone`}>
              {customSet ? (
                <select
                  id={`${idPrefix}-custom-zone`}
                  name={`${idPrefix}-custom-zone`}
                  value={String(customTarget.zoneIndex)}
                  onChange={(event) =>
                    onPatch({
                      target: customZoneTargetFromSet(
                        customSet,
                        Number(event.target.value),
                      ),
                    })
                  }
                  disabled={disabled}
                  className={inputClassName(false)}
                >
                  {Array.from({ length: zoneCount(customSet) }, (_, index) => (
                    <option key={index} value={index}>
                      {customSet.zoneNames[index]?.trim() || `Zone ${index + 1}`}{" "}
                      · {zoneRangeLabel(customSet, index, unitSystem)}
                    </option>
                  ))}
                </select>
              ) : (
                <div className="tnum flex h-10 items-center rounded-xl border border-outline bg-surface-muted px-3 text-sm text-on-surface">
                  {customZoneTargetLabel(customTarget, unitSystem)}
                </div>
              )}
            </PlanningField>
          </>
        ) : null}
      </div>

      {!inRepeat ? (
        <div className="flex flex-wrap items-center gap-2 border-t border-outline pt-3">
          <button
            type="button"
            onClick={onWrapInRepeat}
            disabled={disabled}
            className={buttonClassName({ variant: "outline", size: "sm" })}
          >
            <Repeat aria-hidden="true" className="size-3.5" strokeWidth={1.9} />
            Make it a repeat ({TIMELINE_WRAP_REPEATS}×)
          </button>
          <p className="text-[0.68rem] leading-relaxed text-muted">
            Wraps this step in a repeat. Open the repeat to add a recovery.
          </p>
        </div>
      ) : null}
    </div>
  );
}

function RepeatInspector({
  block,
  disabled,
  unitSystem,
  sport,
  onSelectStep,
  onChangeTimes,
  onAddStep,
  onMoveLeft,
  onMoveRight,
  canMoveLeft,
  canMoveRight,
  onDelete,
}: {
  block: TimelineRepeatBlock;
  disabled: boolean;
  unitSystem: UnitSystem;
  sport: GarminWorkoutSport;
  onSelectStep: (stepId: string) => void;
  onChangeTimes: (times: number) => void;
  onAddStep: (kind: GarminWorkoutSimpleStepKind) => void;
  onMoveLeft: () => void;
  onMoveRight: () => void;
  canMoveLeft: boolean;
  canMoveRight: boolean;
  onDelete: () => void;
}) {
  const idPrefix = useId();
  const [timesDraft, setTimesDraft] = useState<string | null>(null);
  const [timesError, setTimesError] = useState<string | null>(null);
  const totals = summarizeTimeline([block], sport);
  const roundSummary = block.steps
    .map((step) => {
      const target = describeWorkoutTarget(step.target, unitSystem);
      const duration = describeWorkoutStepDuration(step.duration, unitSystem);
      return target ? `${duration} ${target}` : duration;
    })
    .join(" + ");
  const full = block.steps.length >= TIMELINE_MAX_REPEAT_STEPS;

  function commitTimes(next: number) {
    onChangeTimes(next);
    setTimesDraft(null);
    setTimesError(null);
  }

  function handleTimesDraft(raw: string) {
    setTimesDraft(raw);
    const parsed = Number(raw.trim());
    if (
      raw.trim().length === 0 ||
      !Number.isInteger(parsed) ||
      parsed < TIMELINE_MIN_REPEATS ||
      parsed > TIMELINE_MAX_REPEATS
    ) {
      setTimesError("Enter 1 to 20 repeats.");
      return;
    }
    setTimesError(null);
    onChangeTimes(parsed);
  }

  return (
    <div className="space-y-3.5">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div className="min-w-0">
          <p className="text-xs font-semibold text-on-surface">Edit repeat</p>
          <p className="tnum mt-0.5 text-[0.68rem] leading-relaxed text-muted">
            {block.times} × ({roundSummary}) · about{" "}
            {formatDurationShort(totals.seconds)}
          </p>
        </div>
        <InspectorActions
          canMoveLeft={canMoveLeft}
          canMoveRight={canMoveRight}
          disabled={disabled}
          onMoveLeft={onMoveLeft}
          onMoveRight={onMoveRight}
          onDelete={onDelete}
          deleteLabel="Delete repeat"
        />
      </div>

      <div className="grid gap-4 sm:grid-cols-2">
        <PlanningField
          label="Repeats"
          htmlFor={`${idPrefix}-times`}
          error={timesError ?? undefined}
          errorId={`${idPrefix}-times-error`}
          hint="1 to 20."
        >
          <div className="flex items-center gap-1.5">
            <button
              type="button"
              onClick={() => commitTimes(block.times - 1)}
              disabled={disabled || block.times <= TIMELINE_MIN_REPEATS}
              aria-label="Decrease repeats"
              className={STEPPER_BUTTON_CLASS}
            >
              <Minus aria-hidden="true" className="size-4" />
            </button>
            <input
              id={`${idPrefix}-times`}
              name={`${idPrefix}-times`}
              type="number"
              inputMode="numeric"
              min="1"
              max="20"
              step="1"
              value={timesDraft ?? String(block.times)}
              onChange={(event) => handleTimesDraft(event.target.value)}
              onBlur={() => {
                setTimesDraft(null);
                setTimesError(null);
              }}
              disabled={disabled}
              aria-invalid={timesError ? true : undefined}
              aria-describedby={`${idPrefix}-times-error`}
              className={cn(
                inputClassName(Boolean(timesError)),
                "tnum h-10 w-16 px-2 text-center sm:h-9",
              )}
            />
            <button
              type="button"
              onClick={() => commitTimes(block.times + 1)}
              disabled={disabled || block.times >= TIMELINE_MAX_REPEATS}
              aria-label="Increase repeats"
              className={STEPPER_BUTTON_CLASS}
            >
              <Plus aria-hidden="true" className="size-4" />
            </button>
          </div>
        </PlanningField>

        <div>
          <span className="block text-xs font-semibold text-on-surface">
            Add a step
          </span>
          <div className="mt-1.5 flex flex-wrap gap-2">
            <button
              type="button"
              onClick={() => onAddStep("interval")}
              disabled={disabled || full}
              className={buttonClassName({ variant: "outline", size: "sm" })}
            >
              <Plus aria-hidden="true" className="size-3.5" />
              Interval
            </button>
            <button
              type="button"
              onClick={() => onAddStep("recovery")}
              disabled={disabled || full}
              className={buttonClassName({ variant: "outline", size: "sm" })}
            >
              <Plus aria-hidden="true" className="size-3.5" />
              Recovery
            </button>
          </div>
          <p className="mt-1.5 text-[0.68rem] leading-relaxed text-muted">
            {block.steps.length} of {TIMELINE_MAX_REPEAT_STEPS} steps in each
            round.
          </p>
        </div>
      </div>

      <div className="flex flex-wrap items-center gap-1.5 border-t border-outline pt-3">
        <span className="text-[0.68rem] font-medium text-muted">
          Steps in each round:
        </span>
        {block.steps.map((step, index) => (
          <button
            key={step.id}
            type="button"
            onClick={() => onSelectStep(step.id)}
            disabled={disabled}
            className="inline-flex h-7 items-center gap-1 rounded-full border border-outline bg-surface-muted/60 px-2.5 text-[0.68rem] font-medium text-on-surface transition-colors duration-150 hover:bg-surface-muted focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring disabled:opacity-50"
          >
            {index + 1}. {WORKOUT_STEP_LABELS[step.kind]} ·{" "}
            {describeWorkoutStepDuration(step.duration, unitSystem)}
          </button>
        ))}
      </div>
    </div>
  );
}

/* -------------------------------------------------------------------------- */
/* Timeline editor                                                            */
/* -------------------------------------------------------------------------- */

function revealBlock(blockId: string) {
  if (typeof window === "undefined") return;
  window.requestAnimationFrame(() => {
    document
      .getElementById(`timeline-block-${blockId}`)
      ?.scrollIntoView({ inline: "nearest", block: "nearest" });
  });
}

/**
 * TrainingPeaks-style workout timeline. Drag a block by its grip to reorder
 * it, drag a block edge to change its duration, or select a block to edit its
 * type, duration, and target in the inspector below.
 */
export function WorkoutTimelineEditor({
  blocks,
  onChange,
  unitSystem,
  sport,
  disabled = false,
  errors = [],
}: {
  blocks: TimelineBlock[];
  onChange: (next: TimelineBlock[]) => void;
  unitSystem: UnitSystem;
  sport: GarminWorkoutSport;
  disabled?: boolean;
  errors?: readonly string[];
}) {
  const scrollRef = useRef<HTMLDivElement>(null);
  const [availableWidth, setAvailableWidth] = useState(640);
  const [selected, setSelected] = useState<Selection | null>(null);
  const [activeDrag, setActiveDrag] = useState<TimelineDragData | null>(null);
  const sensors = useSensors(
    useSensor(PointerSensor, { activationConstraint: { distance: 6 } }),
    useSensor(KeyboardSensor),
  );

  useEffect(() => {
    const node = scrollRef.current;
    if (!node) return;
    const update = () => {
      const width = node.clientWidth;
      if (width > 0) setAvailableWidth(Math.round(width));
    };
    const observer =
      typeof ResizeObserver === "undefined"
        ? null
        : new ResizeObserver(update);
    observer?.observe(node);
    const frame = window.requestAnimationFrame(update);
    return () => {
      window.cancelAnimationFrame(frame);
      observer?.disconnect();
    };
  }, []);

  const selection = useMemo<SelectionInfo | null>(() => {
    if (!selected) return null;
    const blockIndex = blocks.findIndex(
      (block) => block.id === selected.blockId,
    );
    if (blockIndex < 0) return null;
    const block = blocks[blockIndex]!;
    if (block.kind !== "repeat") {
      return {
        kind: "step",
        block,
        blockIndex,
        step: block,
        repeat: null,
        repeatIndex: null,
      };
    }
    if (!selected.stepId) {
      return { kind: "repeat", block, blockIndex };
    }
    const repeatIndex = block.steps.findIndex(
      (step) => step.id === selected.stepId,
    );
    if (repeatIndex < 0) return null;
    return {
      kind: "step",
      block,
      blockIndex,
      step: block.steps[repeatIndex]!,
      repeat: block,
      repeatIndex,
    };
  }, [blocks, selected]);

  const layout = useMemo(() => {
    let totalSeconds = 0;
    let gapPx = (blocks.length + 1) * TOP_SLOT_PX;
    for (const block of blocks) {
      if (block.kind === "repeat") {
        const cycleSeconds = block.steps.reduce(
          (sum, step) => sum + timelineStepSeconds(step, sport),
          0,
        );
        totalSeconds += cycleSeconds * block.times;
        gapPx +=
          (block.steps.length + 1) * INNER_SLOT_PX +
          Math.max(0, block.times - 1) * COPY_GAP_PX +
          16;
      } else {
        totalSeconds += timelineStepSeconds(block, sport);
      }
    }
    const available = Math.max(240, availableWidth);
    const scale =
      totalSeconds > 0 ? Math.max(0, (available - gapPx) / totalSeconds) : 0;
    const widthFor = (
      step: TimelineSimpleStep,
      kind: "simple" | "first" | "copy",
    ): number => {
      const min =
        kind === "copy"
          ? COPY_MIN_PX
          : kind === "simple"
            ? SIMPLE_MIN_PX
            : REPEAT_MIN_PX;
      return Math.max(
        min,
        Math.round(timelineStepSeconds(step, sport) * scale),
      );
    };
    let contentWidth = gapPx;
    for (const block of blocks) {
      if (block.kind === "repeat") {
        const first = block.steps.reduce(
          (sum, step) => sum + widthFor(step, "first"),
          0,
        );
        const copy =
          block.steps.reduce((sum, step) => sum + widthFor(step, "copy"), 0) *
          Math.max(0, block.times - 1);
        contentWidth += first + copy + 16;
      } else {
        contentWidth += widthFor(block, "simple");
      }
    }
    return {
      widthFor,
      totalWidth: Math.ceil(Math.max(available, contentWidth)),
    };
  }, [availableWidth, blocks, sport]);

  const totals = useMemo(
    () => summarizeTimeline(blocks, sport),
    [blocks, sport],
  );

  const isTopDrag =
    activeDrag?.dragKind === "block" || activeDrag?.dragKind === "group";

  const insertIndex = useMemo(() => {
    if (!selected) return blocks.length;
    const index = blocks.findIndex((block) => block.id === selected.blockId);
    return index >= 0 ? index + 1 : blocks.length;
  }, [blocks, selected]);

  const canMoveLeft = !selection
    ? false
    : selection.kind === "repeat"
      ? selection.blockIndex > 0
      : selection.repeat
        ? (selection.repeatIndex ?? 0) > 0
        : selection.blockIndex > 0;
  const canMoveRight = !selection
    ? false
    : selection.kind === "repeat"
      ? selection.blockIndex < blocks.length - 1
      : selection.repeat
        ? (selection.repeatIndex ?? 0) < selection.repeat.steps.length - 1
        : selection.blockIndex < blocks.length - 1;

  function addTopLevelBlock(block: TimelineBlock) {
    const next = insertTimelineBlock(blocks, insertIndex, block);
    if (next === blocks) return;
    onChange(next);
    setSelected({ blockId: block.id });
    revealBlock(block.id);
  }

  function handleAddStep() {
    addTopLevelBlock(createTimelineStep("interval"));
  }

  function handleAddRepeat() {
    addTopLevelBlock(createTimelineRepeat());
  }

  function resizeStep(stepId: string, duration: GarminWorkoutDuration) {
    const next = updateTimelineStep(blocks, stepId, { duration });
    if (next !== blocks) onChange(next);
  }

  function patchSelectedStep(patch: TimelineStepPatch) {
    if (!selection || selection.kind !== "step") return;
    const next = updateTimelineStep(blocks, selection.step.id, patch);
    if (next !== blocks) onChange(next);
  }

  function moveSelection(direction: -1 | 1) {
    if (!selection) return;
    if (selection.kind === "repeat") {
      const next = moveTimelineBlock(
        blocks,
        selection.blockIndex,
        direction < 0 ? selection.blockIndex - 1 : selection.blockIndex + 2,
      );
      if (next !== blocks) onChange(next);
      return;
    }
    if (selection.repeat && selection.repeatIndex !== null) {
      const next = moveTimelineInnerStep(
        blocks,
        selection.repeat.id,
        selection.repeatIndex,
        direction < 0 ? selection.repeatIndex - 1 : selection.repeatIndex + 2,
      );
      if (next !== blocks) onChange(next);
      return;
    }
    const next = moveTimelineBlock(
      blocks,
      selection.blockIndex,
      direction < 0 ? selection.blockIndex - 1 : selection.blockIndex + 2,
    );
    if (next !== blocks) onChange(next);
  }

  function deleteSelection() {
    if (!selection) return;
    const next =
      selection.kind === "repeat"
        ? removeTimelineBlock(blocks, selection.block.id)
        : removeTimelineStep(blocks, selection.step.id);
    if (next !== blocks) onChange(next);
    setSelected(null);
  }

  function wrapSelectedStep() {
    if (!selection || selection.kind !== "step" || selection.repeat) return;
    const stepId = selection.step.id;
    const next = wrapStepInRepeat(blocks, stepId);
    if (next === blocks) return;
    const repeat = next.find(
      (block): block is TimelineRepeatBlock =>
        block.kind === "repeat" &&
        block.steps.some((step) => step.id === stepId),
    );
    onChange(next);
    if (repeat) setSelected({ blockId: repeat.id });
  }

  function changeRepeatTimes(repeatId: string, times: number) {
    const next = setTimelineRepeatTimes(blocks, repeatId, times);
    if (next !== blocks) onChange(next);
  }

  function addInnerStep(repeatId: string, kind: GarminWorkoutSimpleStepKind) {
    const step = createTimelineStep(kind);
    const next = addTimelineStepToRepeat(blocks, repeatId, step);
    if (next === blocks) return;
    onChange(next);
    setSelected({ blockId: repeatId, stepId: step.id });
  }

  function handleDragStart(event: DragStartEvent) {
    const data = event.active.data.current as TimelineDragData | undefined;
    setActiveDrag(data ?? null);
  }

  function handleDragEnd(event: DragEndEvent) {
    setActiveDrag(null);
    const drag = event.active.data.current as TimelineDragData | undefined;
    const slot = event.over?.data.current as SlotData | undefined;
    if (!drag || !slot) return;
    if (slot.slotKind === "top" && drag.dragKind !== "inner") {
      const fromIndex = blocks.findIndex(
        (block) => block.id === drag.blockId,
      );
      if (fromIndex < 0) return;
      const next = moveTimelineBlock(blocks, fromIndex, slot.index);
      if (next !== blocks) onChange(next);
      return;
    }
    if (
      slot.slotKind === "inner" &&
      drag.dragKind === "inner" &&
      drag.blockId === slot.blockId
    ) {
      const block = blocks.find((item) => item.id === drag.blockId);
      if (!block || block.kind !== "repeat") return;
      const fromIndex = block.steps.findIndex(
        (step) => step.id === drag.stepId,
      );
      if (fromIndex < 0) return;
      const next = moveTimelineInnerStep(
        blocks,
        drag.blockId,
        fromIndex,
        slot.index,
      );
      if (next !== blocks) onChange(next);
    }
  }

  const selectedStepId =
    selected && "stepId" in selected && selected.stepId ? selected.stepId : null;
  const full = blocks.length >= TIMELINE_MAX_BLOCKS;

  return (
    <div className="min-w-0 space-y-3">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div className="min-w-0">
          <p className="tnum text-xs font-semibold text-on-surface">
            {blocks.length} {blocks.length === 1 ? "block" : "blocks"}
            {totals.seconds > 0
              ? ` · about ${formatDurationShort(totals.seconds)}`
              : ""}
            {totals.meters > 0
              ? ` · ${formatDistanceShort(totals.meters, unitSystem)}`
              : ""}
          </p>
          <p className="mt-0.5 text-[0.68rem] leading-relaxed text-muted">
            Drag a grip to reorder. Drag a block edge to change the duration.
            Select a block to edit it.
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          <button
            type="button"
            onClick={handleAddStep}
            disabled={disabled || full}
            className={buttonClassName({ variant: "outline", size: "sm" })}
          >
            <Plus aria-hidden="true" className="size-3.5" />
            Add step
          </button>
          <button
            type="button"
            onClick={handleAddRepeat}
            disabled={disabled || full}
            className={buttonClassName({ variant: "outline", size: "sm" })}
          >
            <Repeat aria-hidden="true" className="size-3.5" />
            Add repeat
          </button>
        </div>
      </div>

      <div className="min-w-0 rounded-2xl border border-outline bg-surface-muted/40 p-3 sm:p-4">
        <div
          ref={scrollRef}
          className="scrollbar-none w-full min-w-0 max-w-full overflow-x-auto overflow-y-hidden pb-1"
        >
          {blocks.length === 0 ? (
            <p className="px-2 py-6 text-center text-xs leading-relaxed text-muted">
              No steps yet. Use Add step to start the workout.
            </p>
          ) : (
            <DndContext
              sensors={sensors}
              collisionDetection={TIMELINE_COLLISION_DETECTION}
              onDragStart={handleDragStart}
              onDragEnd={handleDragEnd}
              onDragCancel={() => setActiveDrag(null)}
            >
              <div
                className="flex items-stretch"
                style={{ width: layout.totalWidth }}
              >
                {blocks.map((block, index) => (
                  <Fragment key={block.id}>
                    <DropSlot
                      id={`slot:top:${index}`}
                      data={{ slotKind: "top", index }}
                      disabled={disabled || !isTopDrag}
                      showHint={isTopDrag}
                    />
                    {block.kind === "repeat" ? (
                      <RepeatGroupBlock
                        block={block}
                        widthFor={layout.widthFor}
                        groupSelected={
                          selection?.kind === "repeat" &&
                          selection.block.id === block.id
                        }
                        selectedStepId={selectedStepId}
                        disabled={disabled}
                        unitSystem={unitSystem}
                        activeDrag={activeDrag}
                        onSelectGroup={() => setSelected({ blockId: block.id })}
                        onSelectStep={(stepId) =>
                          setSelected({ blockId: block.id, stepId })
                        }
                        onResizeStep={resizeStep}
                      />
                    ) : (
                      <TopLevelStepBlock
                        step={block}
                        width={layout.widthFor(block, "simple")}
                        selected={
                          selection?.kind === "step" &&
                          selection.step.id === block.id
                        }
                        disabled={disabled}
                        unitSystem={unitSystem}
                        onSelect={() => setSelected({ blockId: block.id })}
                        onResize={(duration) => resizeStep(block.id, duration)}
                      />
                    )}
                  </Fragment>
                ))}
                <DropSlot
                  id={`slot:top:${blocks.length}`}
                  data={{ slotKind: "top", index: blocks.length }}
                  disabled={disabled || !isTopDrag}
                  showHint={isTopDrag}
                />
              </div>
              <DragOverlay dropAnimation={null}>
                <DragPreview
                  drag={activeDrag}
                  blocks={blocks}
                  unitSystem={unitSystem}
                />
              </DragOverlay>
            </DndContext>
          )}
        </div>
      </div>

      {full ? (
        <p className="text-[0.68rem] leading-relaxed text-muted">
          This workout has {TIMELINE_MAX_BLOCKS} blocks, the maximum. Delete a
          block to add another.
        </p>
      ) : null}

      {errors.length > 0 ? (
        <ul
          role="alert"
          className="space-y-1 rounded-xl border border-error bg-error-surface/60 px-3 py-2.5 text-xs font-medium leading-relaxed text-error"
        >
          {errors.map((message) => (
            <li key={message}>{message}</li>
          ))}
        </ul>
      ) : null}

      <div className="rounded-2xl border border-outline bg-surface p-3.5 sm:p-4">
        {selection?.kind === "repeat" ? (
          <RepeatInspector
            key={selection.block.id}
            block={selection.block}
            disabled={disabled}
            unitSystem={unitSystem}
            sport={sport}
            onSelectStep={(stepId) =>
              setSelected({ blockId: selection.block.id, stepId })
            }
            onChangeTimes={(times) =>
              changeRepeatTimes(selection.block.id, times)
            }
            onAddStep={(kind) => addInnerStep(selection.block.id, kind)}
            onMoveLeft={() => moveSelection(-1)}
            onMoveRight={() => moveSelection(1)}
            canMoveLeft={canMoveLeft}
            canMoveRight={canMoveRight}
            onDelete={deleteSelection}
          />
        ) : selection?.kind === "step" ? (
          <StepInspector
            key={selection.step.id}
            step={selection.step}
            unitSystem={unitSystem}
            sport={sport}
            disabled={disabled}
            inRepeat={Boolean(selection.repeat)}
            repeatTimes={selection.repeat?.times ?? null}
            onPatch={patchSelectedStep}
            onMoveLeft={() => moveSelection(-1)}
            onMoveRight={() => moveSelection(1)}
            canMoveLeft={canMoveLeft}
            canMoveRight={canMoveRight}
            onDelete={deleteSelection}
            onWrapInRepeat={wrapSelectedStep}
            onEditRepeat={
              selection.repeat
                ? () => {
                    if (selection.repeat) {
                      setSelected({ blockId: selection.repeat.id });
                    }
                  }
                : null
            }
          />
        ) : (
          <p className="text-xs leading-relaxed text-muted">
            Select a step to change its type, duration, or target. Drag the
            edge of a block to change its length.
          </p>
        )}
      </div>
    </div>
  );
}

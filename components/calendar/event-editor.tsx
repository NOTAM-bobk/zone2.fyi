"use client";

import {
  useEffect,
  useId,
  useRef,
  useState,
  type CSSProperties,
  type FormEvent,
  type ReactNode,
} from "react";
import {
  Activity,
  CalendarCheck,
  CalendarClock,
  ChevronDown,
  Gauge,
  Library,
  LoaderCircle,
  NotebookPen,
  RefreshCw,
  Trash2,
  X,
  type LucideIcon,
} from "lucide-react";
import { EventLibraryPicker } from "@/components/calendar/event-library-picker";
import {
  EVENT_TYPE_META,
  toneTile,
} from "@/components/calendar/event-type-meta";
import { SPORT_ICONS } from "@/components/ui/sport-mark";
import { ApiClientError } from "@/lib/api-client";
import { formatDayShort } from "@/lib/calendar-format";
import {
  addDays,
  isValidDateKey,
  MAX_DATE_KEY,
  MIN_DATE_KEY,
  type DateKey,
} from "@/lib/date-keys";
import type { CalendarEventSummary } from "@/lib/intervals/types";
import {
  EVENT_CATEGORY_OPTIONS,
  EVENT_REPEAT_OPTIONS,
  buildEventWriteInput,
  buildRepeatedEventInputs,
  defaultEventForm,
  defaultRepeatUntil,
  eventCategorySupportsEndDate,
  eventCategorySupportsSport,
  eventCategorySupportsTargets,
  eventToFormValues,
  getEventSportOptions,
  isMarkerEventCategory,
  isWritableEventCategory,
  type EventFormErrors,
  type EventFormField,
  type EventFormValues,
  type EventRepeatFrequency,
  type PlannedEventCategory,
  type EventWriteInput,
} from "@/lib/planning";
import { getSportGroup } from "@/lib/sports";
import { distanceUnitLabel, type UnitSystem } from "@/lib/units";
import {
  libraryWorkoutToEventFields,
  type WorkoutLibraryEntry,
} from "@/lib/workout-library";
import { cn } from "@/lib/utils";
import { ToggleSwitch } from "@/components/ui/toggle-switch";
import {
  clearEventDraft,
  loadEventDraft,
  saveEventDraft,
  type EventDraft,
} from "@/lib/event-draft";
import type { EventMutations } from "@/hooks/use-planning";

export type EventEditorTarget =
  | { mode: "create"; date: DateKey; category?: PlannedEventCategory }
  | { mode: "edit"; event: CalendarEventSummary };

export type EventSyncTargets = {
  googleCalendar: boolean;
  intervals: boolean;
};

const DEFAULT_SYNC_TARGETS: EventSyncTargets = {
  googleCalendar: false,
  intervals: false,
};

/** One-tap sports shown as chips. Every other sport is in the More list. */
const QUICK_SPORTS: readonly { value: string; label: string }[] = [
  { value: "Run", label: "Run" },
  { value: "Ride", label: "Ride" },
  { value: "Swim", label: "Swim" },
  { value: "WeightTraining", label: "Strength" },
  { value: "Walk", label: "Walk" },
];

const REPEAT_SHORT_LABELS: Record<EventRepeatFrequency, string> = {
  none: "Never",
  daily: "Daily",
  weekly: "Weekly",
  biweekly: "Every 2 weeks",
  monthly: "Monthly",
};

function SyncTargetRow({
  icon: Icon,
  label,
  connected,
  checked,
  onToggle,
  detail,
  missingDetail,
  labelId,
}: {
  icon: LucideIcon;
  label: string;
  connected: boolean;
  checked: boolean;
  onToggle: (next: boolean) => void;
  detail: string;
  missingDetail: string;
  labelId: string;
}) {
  return (
    <li className="flex items-center gap-3 px-3.5 py-3">
      <span
        aria-hidden="true"
        className={cn(
          "grid size-8 shrink-0 place-items-center rounded-lg",
          connected
            ? "bg-primary-container/60 text-primary"
            : "bg-surface-container text-muted",
        )}
      >
        <Icon className="size-4" strokeWidth={1.8} />
      </span>
      <span className="min-w-0 flex-1">
        <span className="flex flex-wrap items-center gap-x-2 gap-y-0.5">
          <span id={labelId} className="text-sm font-medium text-on-surface">
            {label}
          </span>
          <span
            className={cn(
              "inline-flex items-center gap-1 text-[0.68rem] font-medium",
              connected ? "text-secondary" : "text-muted",
            )}
          >
            <span
              aria-hidden="true"
              className={cn(
                "size-1.5 rounded-full",
                connected ? "bg-secondary" : "bg-outline-strong",
              )}
            />
            {connected ? "Connected" : "Not connected"}
          </span>
        </span>
        <span className="mt-0.5 block text-xs leading-snug text-muted">
          {connected ? detail : missingDetail}
        </span>
      </span>
      <ToggleSwitch
        checked={connected && checked}
        disabled={!connected}
        labelledBy={labelId}
        onChange={onToggle}
      />
    </li>
  );
}

const API_FIELD_TO_FORM: Record<string, EventFormField> = {
  category: "category",
  type: "type",
  name: "name",
  description: "description",
  startDateLocal: "startDate",
  endDateLocal: "endDate",
  plannedTimeSeconds: "durationMinutes",
  plannedDistanceMeters: "distance",
  plannedLoad: "load",
};

function fieldClass(hasError: boolean): string {
  return cn(
    "h-11 w-full min-w-0 rounded-xl border bg-surface px-3 text-sm text-on-surface shadow-[0_1px_0_rgb(0_0_0/0.02)] outline-none transition-[border-color,box-shadow] placeholder:text-muted/70 hover:border-outline-strong focus-visible:border-[color-mix(in_oklab,var(--type-tone)_55%,var(--outline))] focus-visible:ring-[3px] focus-visible:ring-[color-mix(in_oklab,var(--type-tone)_18%,transparent)] disabled:opacity-60",
    hasError ? "border-error" : "border-outline",
  );
}

function Field({
  label,
  htmlFor,
  error,
  errorId,
  hint,
  optional = false,
  className,
  children,
}: {
  label: string;
  htmlFor: string;
  error?: string;
  errorId: string;
  hint?: string;
  optional?: boolean;
  className?: string;
  children: ReactNode;
}) {
  return (
    <div className={cn("min-w-0", className)}>
      <label
        htmlFor={htmlFor}
        className="flex items-baseline justify-between gap-2 text-xs font-medium text-muted"
      >
        <span>{label}</span>
        {optional ? (
          <span className="text-[0.68rem] font-normal text-muted/80">Optional</span>
        ) : null}
      </label>
      <div className="mt-1.5">{children}</div>
      {error ? (
        <p id={errorId} className="mt-1.5 text-xs font-medium text-error">
          {error}
        </p>
      ) : hint ? (
        <p id={errorId} className="mt-1.5 text-[0.7rem] leading-relaxed text-muted">
          {hint}
        </p>
      ) : null}
    </div>
  );
}

/** A titled card that groups one step of the form. */
function FormCard({
  icon: Icon,
  title,
  aside,
  children,
  labelledBy,
}: {
  icon: LucideIcon;
  title: string;
  aside?: ReactNode;
  children: ReactNode;
  labelledBy: string;
}) {
  return (
    <section
      aria-labelledby={labelledBy}
      className="min-w-0 rounded-2xl border border-outline bg-surface-muted/50 p-4 sm:p-5"
    >
      <div className="mb-4 flex items-center justify-between gap-3">
        <h3
          id={labelledBy}
          className="flex items-center gap-2 text-[0.8rem] font-semibold text-on-surface"
        >
          <Icon aria-hidden="true" className="size-4 text-muted" strokeWidth={1.9} />
          {title}
        </h3>
        {aside}
      </div>
      <div className="space-y-4">{children}</div>
    </section>
  );
}

/** Pill button for single-choice rows (sports, repeat). */
function ChoiceChip({
  selected,
  disabled,
  onClick,
  children,
  icon: Icon,
}: {
  selected: boolean;
  disabled?: boolean;
  onClick: () => void;
  children: ReactNode;
  icon?: LucideIcon;
}) {
  return (
    <button
      type="button"
      role="radio"
      aria-checked={selected}
      disabled={disabled}
      onClick={onClick}
      className={cn(
        "inline-flex h-9 min-w-0 items-center gap-1.5 rounded-full border px-3.5 text-[0.8rem] font-medium transition-[background-color,border-color,color,box-shadow] duration-150 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring disabled:opacity-50",
        selected
          ? "border-transparent bg-on-surface text-surface shadow-[0_4px_12px_-6px_rgb(0_0_0/0.45)]"
          : "border-outline bg-surface text-on-surface hover:border-outline-strong hover:bg-surface-container",
      )}
    >
      {Icon ? (
        <Icon aria-hidden="true" className="size-3.5 shrink-0" strokeWidth={2} />
      ) : null}
      <span className="truncate">{children}</span>
    </button>
  );
}

/** Large number tile used for the planned targets. */
function TargetTile({
  id,
  name,
  label,
  unit,
  value,
  onChange,
  placeholder,
  error,
  errorId,
  disabled,
  inputMode,
  min,
  max,
  step,
}: {
  id: string;
  name: EventFormField;
  label: string;
  unit?: string;
  value: string;
  onChange: (value: string) => void;
  placeholder: string;
  error?: string;
  errorId: string;
  disabled: boolean;
  inputMode: "decimal" | "numeric";
  min: string;
  max?: string;
  step: string;
}) {
  return (
    <div className="min-w-0">
      <label
        htmlFor={id}
        className={cn(
          "block cursor-text rounded-xl border bg-surface px-3 pb-2.5 pt-2 shadow-[0_1px_0_rgb(0_0_0/0.02)] transition-[border-color,box-shadow] focus-within:border-[color-mix(in_oklab,var(--type-tone)_55%,var(--outline))] focus-within:ring-[3px] focus-within:ring-[color-mix(in_oklab,var(--type-tone)_18%,transparent)] hover:border-outline-strong",
          error ? "border-error" : "border-outline",
        )}
      >
        <span className="block truncate text-[0.68rem] font-medium text-muted">
          {label}
        </span>
        <span className="mt-0.5 flex min-w-0 items-baseline gap-1">
          <input
            id={id}
            name={name}
            type="number"
            inputMode={inputMode}
            min={min}
            max={max}
            step={step}
            value={value}
            onChange={(event) => onChange(event.target.value)}
            disabled={disabled}
            placeholder={placeholder}
            aria-invalid={error ? true : undefined}
            aria-describedby={error ? errorId : undefined}
            className="tnum w-full min-w-0 appearance-none bg-transparent p-0 text-lg font-semibold text-on-surface outline-none placeholder:font-medium placeholder:text-muted/45 [&::-webkit-inner-spin-button]:appearance-none [&::-webkit-outer-spin-button]:appearance-none"
          />
          {unit ? (
            <span className="shrink-0 text-xs font-medium text-muted">{unit}</span>
          ) : null}
        </span>
      </label>
      {error ? (
        <p id={errorId} className="mt-1.5 text-xs font-medium text-error">
          {error}
        </p>
      ) : null}
    </div>
  );
}

export function EventEditor({
  target,
  unitSystem,
  createEvent,
  updateEvent,
  deleteEvent,
  onClose,
  onSaved,
  onDeleted,
  syncTargets = DEFAULT_SYNC_TARGETS,
}: {
  target: EventEditorTarget;
  unitSystem: UnitSystem;
  createEvent: EventMutations["createEvent"];
  updateEvent: EventMutations["updateEvent"];
  deleteEvent: EventMutations["deleteEvent"];
  onClose: () => void;
  onSaved: (event: CalendarEventSummary, message: string) => void;
  onDeleted: (event: CalendarEventSummary) => void;
  /** Connected calendars that receive new events. */
  syncTargets?: EventSyncTargets;
}) {
  const dialogRef = useRef<HTMLDialogElement>(null);
  const formRef = useRef<HTMLFormElement>(null);
  const nameInputRef = useRef<HTMLInputElement>(null);
  const formId = useId();
  const isEdit = target.mode === "edit";
  // Create mode restores a saved draft after a refresh. Edit mode always starts
  // from the event's current values.
  const [initialDraft] = useState<EventDraft | null>(() =>
    target.mode === "create" ? loadEventDraft() : null,
  );

  const [values, setValues] = useState<EventFormValues>(() =>
    target.mode === "edit"
      ? eventToFormValues(target.event, unitSystem)
      : (initialDraft?.values ?? defaultEventForm(target.date, target.category)),
  );
  const [errors, setErrors] = useState<EventFormErrors>({});
  const [serverError, setServerError] = useState<string | null>(null);
  const [isBusy, setIsBusy] = useState(false);
  const [confirmingDelete, setConfirmingDelete] = useState(false);
  const [libraryOpen, setLibraryOpen] = useState(false);
  const [libraryMessage, setLibraryMessage] = useState<string | null>(null);
  const [syncEnabled, setSyncEnabled] = useState(() => ({
    googleCalendar: initialDraft
      ? initialDraft.syncEnabled.googleCalendar && syncTargets.googleCalendar
      : syncTargets.googleCalendar,
    intervals: initialDraft
      ? initialDraft.syncEnabled.intervals && syncTargets.intervals
      : syncTargets.intervals,
  }));

  // Keep the new-event draft current. It is cleared only by Cancel or a
  // successful save, so closing or reloading the tab never loses the form.
  useEffect(() => {
    if (isEdit) return;
    saveEventDraft({ values, syncEnabled });
  }, [isEdit, syncEnabled, values]);

  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) return;
    if (!dialog.open) dialog.showModal();
    const previousOverflow = document.documentElement.style.overflow;
    document.documentElement.style.overflow = "hidden";
    // Skip the automatic keyboard on phones; it would cover half the form.
    if (window.matchMedia("(pointer: fine)").matches) {
      nameInputRef.current?.focus();
    }
    return () => {
      // Close the native dialog before React removes it so focus and the
      // top-layer stack unwind cleanly. The parent then focuses its trigger.
      if (dialog.open) dialog.close();
      document.documentElement.style.overflow = previousOverflow;
    };
  }, []);

  const isNote = values.category === "NOTE";
  const showsSport = eventCategorySupportsSport(values.category);
  const showsEndDate = eventCategorySupportsEndDate(values.category);
  const showsTargets = eventCategorySupportsTargets(values.category);
  const sportOptions = getEventSportOptions(values.type);
  const endMax =
    values.startDate && isValidDateKey(values.startDate)
      ? addDays(values.startDate, 30)
      : undefined;
  const canDelete =
    isEdit &&
    target.event.canEdit !== false &&
    isWritableEventCategory(target.event.category);

  function errorId(field: EventFormField): string {
    return `${formId}-${field}-error`;
  }

  function describedBy(field: EventFormField, hint?: string): string | undefined {
    if (errors[field]) return errorId(field);
    if (hint) return errorId(field);
    return undefined;
  }

  function clearError(field: EventFormField) {
    setErrors((previous) => {
      if (!(field in previous)) return previous;
      const next = { ...previous };
      delete next[field];
      return next;
    });
  }

  function setField<K extends keyof EventFormValues>(
    field: K,
    value: EventFormValues[K],
  ) {
    setValues((previous) => ({ ...previous, [field]: value }));
    clearError(field as EventFormField);
    setServerError(null);
  }

  function focusField(field: EventFormField) {
    window.requestAnimationFrame(() => {
      const element = formRef.current?.elements.namedItem(field);
      if (element instanceof HTMLElement) element.focus();
    });
  }

  function handleRepeatChange(next: EventRepeatFrequency) {
    setValues((previous) => {
      const keepUntil =
        next !== "none" &&
        previous.repeatUntil &&
        isValidDateKey(previous.repeatUntil) &&
        previous.repeatUntil >= previous.startDate;
      return {
        ...previous,
        repeat: next,
        repeatUntil:
          next === "none"
            ? ""
            : keepUntil
              ? previous.repeatUntil
              : defaultRepeatUntil(previous.startDate, next),
      };
    });
    clearError("repeat");
    clearError("repeatUntil");
    setServerError(null);
  }

  function handleCategoryChange(next: EventFormValues["category"]) {
    setValues((previous) => {
      if (isMarkerEventCategory(next)) {
        return {
          ...previous,
          category: next,
          allDay: true,
          endDate: next === "NOTE" ? "" : previous.endDate,
          durationMinutes: "",
          distance: "",
          load: "",
        };
      }
      if (next === "WORKOUT" || next === "TARGET") {
        return {
          ...previous,
          category: next,
          allDay: false,
          endDate: "",
        };
      }
      return { ...previous, category: next, allDay: false };
    });
    setErrors({});
    setServerError(null);
  }

  function handleApiError(error: unknown, fallback: string): boolean {
    if (error instanceof ApiClientError) {
      const mapped = error.field
        ? API_FIELD_TO_FORM[error.field]
        : undefined;
      if (mapped) {
        setErrors({ [mapped]: error.message });
        focusField(mapped);
        return true;
      }
      setServerError(error.message);
      return true;
    }
    setServerError(fallback);
    return true;
  }

  function handleLibrarySelect(entry: WorkoutLibraryEntry) {
    const fields = libraryWorkoutToEventFields(entry, unitSystem);
    setValues((previous) => ({
      ...previous,
      category: fields.category,
      type: fields.type,
      name: fields.name,
      description: fields.description,
      allDay: false,
      endDate: "",
      durationMinutes: fields.durationMinutes,
      distance: fields.distance,
      load: "",
    }));
    setErrors({});
    setServerError(null);
    setLibraryOpen(false);
    setLibraryMessage(`Loaded "${entry.name}" from your workout library.`);
    window.requestAnimationFrame(() => nameInputRef.current?.focus());
  }

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (isBusy) return;
    setServerError(null);
    setLibraryMessage(null);

    const result = buildEventWriteInput(values, unitSystem);
    if (!result.ok) {
      setErrors(result.errors);
      const firstField = (
        [
          "category",
          "type",
          "name",
          "startDate",
          "startTime",
          "endDate",
          "durationMinutes",
          "distance",
          "load",
          "description",
          "repeat",
          "repeatUntil",
        ] as const
      ).find((field) => result.errors[field]);
      if (firstField) focusField(firstField);
      return;
    }

    let repeatInputs: EventWriteInput[] | null = null;
    if (target.mode === "create" && values.repeat !== "none") {
      const repeated = buildRepeatedEventInputs(
        result.input,
        values.repeat,
        values.repeatUntil,
      );
      if (!repeated.ok) {
        setErrors(repeated.errors);
        const repeatField = (["repeatUntil", "repeat"] as const).find(
          (field) => repeated.errors[field],
        );
        if (repeatField) focusField(repeatField);
        return;
      }
      repeatInputs = repeated.inputs;
    }

    setErrors({});
    setIsBusy(true);
    try {
      if (target.mode === "edit") {
        const response = await updateEvent({
          eventId: target.event.id,
          input: result.input,
        });
        onSaved(response.event, `Saved "${response.event.name}".`);
      } else if (repeatInputs) {
        let lastEvent: CalendarEventSummary | null = null;
        let created = 0;
        try {
          for (const input of repeatInputs) {
            const response = await createEvent({ input });
            lastEvent = response.event;
            created += 1;
          }
        } catch (error) {
          const detail =
            error instanceof ApiClientError ? ` ${error.message}` : "";
          setServerError(
            `Added ${created} of ${repeatInputs.length} events, then stopped.${detail}`,
          );
          return;
        }
        if (lastEvent) {
          clearEventDraft();
          onSaved(
            lastEvent,
            `Added ${created} event${created === 1 ? "" : "s"} for "${lastEvent.name}".`,
          );
        }
      } else {
        const response = await createEvent({ input: result.input });
        clearEventDraft();
        onSaved(response.event, `Added "${response.event.name}".`);
      }
    } catch (error) {
      handleApiError(error, "Could not save the event. Try again.");
    } finally {
      setIsBusy(false);
    }
  }

  async function handleDelete() {
    if (target.mode !== "edit" || isBusy || !canDelete) return;
    setServerError(null);
    setIsBusy(true);
    try {
      await deleteEvent({ eventId: target.event.id });
      onDeleted(target.event);
    } catch (error) {
      setConfirmingDelete(false);
      handleApiError(error, "Could not delete the event. Try again.");
    } finally {
      setIsBusy(false);
    }
  }

  // Create mode closes only from the bottom Cancel button. Edit mode keeps the
  // usual X, Escape, and backdrop close. Cancel discards the saved draft.
  function requestClose() {
    if (isBusy) return;
    if (!isEdit) clearEventDraft();
    onClose();
  }

  const descriptionHint = `${values.description.length}/1,000 characters.`;
  const distanceUnit = distanceUnitLabel(unitSystem);
  let repeatHint: string | undefined;
  if (!isEdit && values.repeat !== "none") {
    const base = buildEventWriteInput(values, unitSystem);
    if (base.ok) {
      const repeated = buildRepeatedEventInputs(
        base.input,
        values.repeat,
        values.repeatUntil,
      );
      if (repeated.ok) {
        repeatHint = `Creates ${repeated.inputs.length} event${
          repeated.inputs.length === 1 ? "" : "s"
        }. Each copy can be edited or deleted on its own.`;
      } else if (repeated.errors.repeatUntil) {
        repeatHint = repeated.errors.repeatUntil;
      }
    }
  }

  const typeMeta =
    EVENT_TYPE_META[values.category as PlannedEventCategory] ??
    EVENT_TYPE_META.WORKOUT;
  const TypeIcon = typeMeta.icon;
  const typeLabel =
    EVENT_CATEGORY_OPTIONS.find((option) => option.value === values.category)
      ?.label ?? "Event";
  const toneStyle = { "--type-tone": typeMeta.tone } as CSSProperties;
  const quickSport = QUICK_SPORTS.some((sport) => sport.value === values.type);
  const moreSportOptions = sportOptions.filter(
    (option) => !QUICK_SPORTS.some((sport) => sport.value === option.value),
  );
  const whenSummary = [
    values.startDate && isValidDateKey(values.startDate)
      ? formatDayShort(values.startDate as DateKey)
      : null,
    values.allDay ? "All day" : timeLabel(values.startTime),
    values.endDate && isValidDateKey(values.endDate)
      ? `to ${formatDayShort(values.endDate as DateKey)}`
      : null,
  ]
    .filter(Boolean)
    .join(" · ");
  const namePlaceholder = isNote
    ? "e.g. Travel week"
    : values.category === "HOLIDAY"
      ? "e.g. Family holiday"
      : values.category === "SICK"
        ? "e.g. Flu"
        : values.category === "INJURED"
          ? "e.g. Shin pain"
          : values.category === "TARGET"
            ? "e.g. Sub-3:30 marathon"
            : values.category === "PLAN"
              ? "e.g. Base phase"
              : values.category.startsWith("RACE_")
                ? "e.g. Autumn half marathon"
                : "e.g. Easy run";

  return (
    <>
    <dialog
      ref={dialogRef}
      className="sheet-dialog"
      aria-labelledby={`${formId}-title`}
      onCancel={(event) => {
        event.preventDefault();
        if (isEdit) requestClose();
      }}
      onClick={(event) => {
        if (isEdit && event.target === event.currentTarget) requestClose();
      }}
    >
      <div className="pointer-events-none flex h-full w-full items-end justify-center sm:items-center sm:p-6">
        <div
          style={toneStyle}
          className="sheet-panel pointer-events-auto flex max-h-[94dvh] w-full min-w-0 max-w-[40rem] flex-col overflow-hidden rounded-t-[1.75rem] border border-outline bg-surface text-on-surface shadow-panel sm:max-h-[90dvh] sm:rounded-[1.75rem]"
        >
          <header
            className="relative flex shrink-0 items-center gap-3.5 border-b border-outline px-5 pb-4 pt-6 sm:px-6 sm:pb-5 sm:pt-6"
            style={{
              backgroundImage: `linear-gradient(180deg, ${toneTile(7)} 0%, var(--surface) 100%)`,
            }}
          >
            <span
              aria-hidden="true"
              className="absolute left-1/2 top-2.5 h-1 w-10 -translate-x-1/2 rounded-full bg-outline-strong sm:hidden"
            />
            <span
              aria-hidden="true"
              style={{ background: toneTile(18) }}
              className="grid size-12 shrink-0 place-items-center rounded-2xl text-[var(--type-tone)] ring-1 ring-inset ring-[color-mix(in_oklab,var(--type-tone)_20%,transparent)]"
            >
              <TypeIcon className="size-[1.35rem]" strokeWidth={1.9} />
            </span>
            <div className="min-w-0 flex-1">
              <p className="text-[0.7rem] font-semibold uppercase tracking-[0.08em] text-[color-mix(in_oklab,var(--type-tone)_75%,var(--muted))]">
                {isEdit ? "Edit event" : "New event"}
              </p>
              <h2
                id={`${formId}-title`}
                className="display-title mt-0.5 truncate text-[1.4rem] leading-tight text-on-surface"
              >
                {values.name.trim() || typeLabel}
              </h2>
              <p className="mt-0.5 flex min-w-0 items-center gap-2 text-xs text-muted">
                <span className="truncate tnum">{whenSummary || typeLabel}</span>
                {!isEdit ? (
                  <span className="hidden shrink-0 items-center gap-1 rounded-full bg-surface-container px-2 py-0.5 text-[0.65rem] font-medium sm:inline-flex">
                    <span aria-hidden="true" className="size-1.5 rounded-full bg-secondary" />
                    Draft saved
                  </span>
                ) : null}
              </p>
            </div>
            {isEdit ? (
              <button
                type="button"
                onClick={requestClose}
                disabled={isBusy}
                aria-label="Close event editor"
                className="grid size-9 shrink-0 place-items-center self-start rounded-full bg-surface-muted text-muted transition-colors hover:bg-surface-high hover:text-on-surface focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring disabled:opacity-50"
              >
                <X aria-hidden="true" className="size-4" strokeWidth={2} />
              </button>
            ) : null}
          </header>

          <form
            ref={formRef}
            onSubmit={handleSubmit}
            noValidate
            className="flex min-h-0 min-w-0 flex-1 flex-col"
          >
            <div className="sheet-scroll min-h-0 flex-1 px-4 py-4 sm:px-6 sm:py-5">
              <div className="space-y-3.5">
              {serverError ? (
                <div
                  role="alert"
                  className="rounded-xl border border-error/35 bg-error-container/60 px-4 py-3 text-sm text-on-error-container"
                >
                  {serverError}
                </div>
              ) : null}

              {!isEdit && showsTargets ? (
                <button
                  type="button"
                  onClick={() => setLibraryOpen(true)}
                  disabled={isBusy}
                  className="group flex w-full min-w-0 items-center gap-3 rounded-2xl border border-dashed border-outline-strong bg-surface px-4 py-3 text-left transition-colors hover:border-[color-mix(in_oklab,var(--type-tone)_50%,var(--outline))] hover:bg-surface-muted focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring disabled:opacity-50"
                >
                  <span
                    aria-hidden="true"
                    className="grid size-8 shrink-0 place-items-center rounded-lg bg-surface-container text-on-surface"
                  >
                    <Library className="size-4" strokeWidth={1.8} />
                  </span>
                  <span className="min-w-0 flex-1">
                    <span className="block text-sm font-medium text-on-surface">
                      Start from a saved workout
                    </span>
                    <span className="block truncate text-xs text-muted">
                      Fills the name, sport, time and distance.
                    </span>
                  </span>
                  <span className="shrink-0 text-xs font-semibold text-[var(--type-tone)] transition-transform group-hover:translate-x-0.5">
                    Library →
                  </span>
                </button>
              ) : null}

              {!isEdit && libraryMessage ? (
                <p
                  role="status"
                  className="rounded-xl border border-secondary/30 bg-secondary-container/40 px-4 py-2.5 text-xs font-medium text-on-surface"
                >
                  {libraryMessage}
                </p>
              ) : null}

              <FormCard icon={TypeIcon} title="Details" labelledBy={`${formId}-details`}>
                <Field
                  label="Name"
                  htmlFor={`${formId}-name`}
                  error={errors.name}
                  errorId={errorId("name")}
                >
                  <input
                    ref={nameInputRef}
                    id={`${formId}-name`}
                    name="name"
                    type="text"
                    value={values.name}
                    onChange={(event) => setField("name", event.target.value)}
                    maxLength={160}
                    disabled={isBusy}
                    required
                    autoComplete="off"
                    placeholder={namePlaceholder}
                    aria-invalid={errors.name ? true : undefined}
                    aria-describedby={describedBy("name")}
                    className={cn(
                      fieldClass(Boolean(errors.name)),
                      "h-12 text-base font-medium",
                    )}
                  />
                </Field>

                <Field
                  label="Type"
                  htmlFor={`${formId}-category`}
                  error={errors.category}
                  errorId={errorId("category")}
                >
                  <div className="relative">
                    <TypeIcon
                      aria-hidden="true"
                      className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-[var(--type-tone)]"
                      strokeWidth={1.9}
                    />
                    <select
                      id={`${formId}-category`}
                      name="category"
                      value={values.category}
                      onChange={(event) =>
                        handleCategoryChange(
                          event.target.value as EventFormValues["category"],
                        )
                      }
                      disabled={isBusy}
                      aria-invalid={errors.category ? true : undefined}
                      className={cn(
                        fieldClass(Boolean(errors.category)),
                        "appearance-none pl-9 pr-9 font-medium",
                      )}
                    >
                      {EVENT_CATEGORY_OPTIONS.map((option) => (
                        <option key={option.value} value={option.value}>
                          {option.label}
                        </option>
                      ))}
                    </select>
                    <ChevronDown
                      aria-hidden="true"
                      className="pointer-events-none absolute right-3 top-1/2 size-4 -translate-y-1/2 text-muted"
                    />
                  </div>
                </Field>

                {showsSport ? (
                  <div className="min-w-0">
                    <p
                      id={`${formId}-sport-label`}
                      className="text-xs font-medium text-muted"
                    >
                      Sport
                    </p>
                    <div
                      role="radiogroup"
                      aria-labelledby={`${formId}-sport-label`}
                      className="mt-1.5 flex min-w-0 flex-wrap gap-2"
                    >
                      {QUICK_SPORTS.map((sport) => (
                        <ChoiceChip
                          key={sport.value}
                          selected={values.type === sport.value}
                          disabled={isBusy}
                          icon={SPORT_ICONS[getSportGroup(sport.value)]}
                          onClick={() => setField("type", sport.value)}
                        >
                          {sport.label}
                        </ChoiceChip>
                      ))}
                      <div className="relative min-w-0">
                        <label htmlFor={`${formId}-type`} className="sr-only">
                          More sports
                        </label>
                        <select
                          id={`${formId}-type`}
                          name="type"
                          value={quickSport ? "" : values.type}
                          onChange={(event) => {
                            if (event.target.value) {
                              setField("type", event.target.value);
                            }
                          }}
                          disabled={isBusy}
                          aria-invalid={errors.type ? true : undefined}
                          className={cn(
                            "h-9 max-w-[11rem] appearance-none truncate rounded-full border pl-3.5 pr-8 text-[0.8rem] font-medium outline-none transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring disabled:opacity-50",
                            quickSport
                              ? "border-outline bg-surface text-on-surface hover:border-outline-strong hover:bg-surface-container"
                              : "border-transparent bg-on-surface text-surface",
                          )}
                        >
                          <option value="" disabled>
                            More sports
                          </option>
                          {moreSportOptions.map((option) => (
                            <option key={option.value} value={option.value}>
                              {option.label}
                            </option>
                          ))}
                        </select>
                        <ChevronDown
                          aria-hidden="true"
                          className={cn(
                            "pointer-events-none absolute right-2.5 top-1/2 size-3.5 -translate-y-1/2",
                            quickSport ? "text-muted" : "text-surface",
                          )}
                        />
                      </div>
                    </div>
                    {errors.type ? (
                      <p id={errorId("type")} className="mt-1.5 text-xs font-medium text-error">
                        {errors.type}
                      </p>
                    ) : null}
                  </div>
                ) : null}
              </FormCard>

              <FormCard
                icon={CalendarClock}
                title="When"
                labelledBy={`${formId}-when`}
                aside={
                  <label className="flex items-center gap-2.5 text-xs font-medium text-on-surface">
                    <span id={`${formId}-allday`}>All day</span>
                    <ToggleSwitch
                      checked={values.allDay}
                      disabled={isBusy}
                      labelledBy={`${formId}-allday`}
                      onChange={(next) => {
                        setField("allDay", next);
                        clearError("startTime");
                      }}
                    />
                  </label>
                }
              >
                <div className="grid grid-cols-2 gap-3">
                  <Field
                    label="Date"
                    htmlFor={`${formId}-startDate`}
                    error={errors.startDate}
                    errorId={errorId("startDate")}
                    className={values.allDay && !showsEndDate ? "col-span-2" : undefined}
                  >
                    <input
                      id={`${formId}-startDate`}
                      name="startDate"
                      type="date"
                      value={values.startDate}
                      min={MIN_DATE_KEY}
                      max={MAX_DATE_KEY}
                      onChange={(event) =>
                        setField("startDate", event.target.value)
                      }
                      disabled={isBusy}
                      required
                      aria-invalid={errors.startDate ? true : undefined}
                      aria-describedby={describedBy("startDate")}
                      className={cn(
                        fieldClass(Boolean(errors.startDate)),
                        "field-datetime tnum",
                      )}
                    />
                  </Field>

                  {!values.allDay ? (
                    <Field
                      label="Start time"
                      htmlFor={`${formId}-startTime`}
                      error={errors.startTime}
                      errorId={errorId("startTime")}
                    >
                      <input
                        id={`${formId}-startTime`}
                        name="startTime"
                        type="time"
                        value={values.startTime}
                        onChange={(event) =>
                          setField("startTime", event.target.value)
                        }
                        disabled={isBusy}
                        required
                        aria-invalid={errors.startTime ? true : undefined}
                        aria-describedby={describedBy("startTime")}
                        className={cn(
                          fieldClass(Boolean(errors.startTime)),
                          "field-datetime tnum",
                        )}
                      />
                    </Field>
                  ) : showsEndDate ? (
                    <Field
                      label="End date"
                      htmlFor={`${formId}-endDate`}
                      error={errors.endDate}
                      errorId={errorId("endDate")}
                      optional
                    >
                      <input
                        id={`${formId}-endDate`}
                        name="endDate"
                        type="date"
                        value={values.endDate}
                        min={
                          values.startDate && isValidDateKey(values.startDate)
                            ? values.startDate
                            : MIN_DATE_KEY
                        }
                        max={endMax}
                        onChange={(event) =>
                          setField("endDate", event.target.value)
                        }
                        disabled={isBusy}
                        aria-invalid={errors.endDate ? true : undefined}
                        aria-describedby={describedBy("endDate")}
                        className={cn(
                          fieldClass(Boolean(errors.endDate)),
                          "field-datetime tnum",
                        )}
                      />
                    </Field>
                  ) : null}
                </div>

                {showsEndDate && !values.allDay ? (
                  <Field
                    label="End date"
                    htmlFor={`${formId}-endDate`}
                    error={errors.endDate}
                    errorId={errorId("endDate")}
                    hint="Leave empty for a single day."
                    optional
                  >
                    <input
                      id={`${formId}-endDate`}
                      name="endDate"
                      type="date"
                      value={values.endDate}
                      min={
                        values.startDate && isValidDateKey(values.startDate)
                          ? values.startDate
                          : MIN_DATE_KEY
                      }
                      max={endMax}
                      onChange={(event) =>
                        setField("endDate", event.target.value)
                      }
                      disabled={isBusy}
                      aria-invalid={errors.endDate ? true : undefined}
                      aria-describedby={describedBy(
                        "endDate",
                        "Leave empty for a single day.",
                      )}
                      className={cn(
                        fieldClass(Boolean(errors.endDate)),
                        "field-datetime tnum",
                      )}
                    />
                  </Field>
                ) : null}

                {showsEndDate && values.allDay ? (
                  <p className="-mt-1 text-[0.7rem] text-muted">
                    Leave the end date empty for a single day. The last day is
                    included.
                  </p>
                ) : null}

                {!isEdit ? (
                  <div className="min-w-0 border-t border-outline pt-4">
                    <p
                      id={`${formId}-repeat-label`}
                      className="flex items-center gap-1.5 text-xs font-medium text-muted"
                    >
                      <RefreshCw aria-hidden="true" className="size-3.5" strokeWidth={2} />
                      Repeat
                    </p>
                    <div
                      role="radiogroup"
                      aria-labelledby={`${formId}-repeat-label`}
                      className="mt-1.5 flex min-w-0 flex-wrap gap-2"
                    >
                      {EVENT_REPEAT_OPTIONS.map((option) => (
                        <ChoiceChip
                          key={option.value}
                          selected={values.repeat === option.value}
                          disabled={isBusy}
                          onClick={() => handleRepeatChange(option.value)}
                        >
                          {REPEAT_SHORT_LABELS[option.value]}
                        </ChoiceChip>
                      ))}
                    </div>
                    {errors.repeat ? (
                      <p id={errorId("repeat")} className="mt-1.5 text-xs font-medium text-error">
                        {errors.repeat}
                      </p>
                    ) : null}

                    {values.repeat !== "none" ? (
                      <Field
                        label="Repeat until"
                        htmlFor={`${formId}-repeatUntil`}
                        error={errors.repeatUntil}
                        errorId={errorId("repeatUntil")}
                        hint={repeatHint}
                        className="mt-3.5 sm:max-w-[50%] sm:pr-1.5"
                      >
                        <input
                          id={`${formId}-repeatUntil`}
                          name="repeatUntil"
                          type="date"
                          value={values.repeatUntil}
                          min={
                            values.startDate && isValidDateKey(values.startDate)
                              ? values.startDate
                              : MIN_DATE_KEY
                          }
                          max={MAX_DATE_KEY}
                          onChange={(event) =>
                            setField("repeatUntil", event.target.value)
                          }
                          disabled={isBusy}
                          required
                          aria-invalid={errors.repeatUntil ? true : undefined}
                          aria-describedby={describedBy(
                            "repeatUntil",
                            repeatHint,
                          )}
                          className={cn(
                            fieldClass(Boolean(errors.repeatUntil)),
                            "field-datetime tnum",
                          )}
                        />
                      </Field>
                    ) : null}
                  </div>
                ) : null}
              </FormCard>

              {showsTargets ? (
                <FormCard
                  icon={Gauge}
                  title="Targets"
                  labelledBy={`${formId}-targets`}
                  aside={<span className="text-[0.68rem] text-muted">Optional</span>}
                >
                  <div className="grid grid-cols-3 gap-2.5 sm:gap-3">
                    <TargetTile
                      id={`${formId}-durationMinutes`}
                      name="durationMinutes"
                      label="Duration"
                      unit="min"
                      value={values.durationMinutes}
                      onChange={(next) => setField("durationMinutes", next)}
                      placeholder="60"
                      error={errors.durationMinutes}
                      errorId={errorId("durationMinutes")}
                      disabled={isBusy}
                      inputMode="decimal"
                      min="1"
                      max="10080"
                      step="any"
                    />
                    <TargetTile
                      id={`${formId}-distance`}
                      name="distance"
                      label="Distance"
                      unit={distanceUnit}
                      value={values.distance}
                      onChange={(next) => setField("distance", next)}
                      placeholder={distanceUnit === "mi" ? "6.2" : "10"}
                      error={errors.distance}
                      errorId={errorId("distance")}
                      disabled={isBusy}
                      inputMode="decimal"
                      min="0"
                      step="any"
                    />
                    <TargetTile
                      id={`${formId}-load`}
                      name="load"
                      label="Load"
                      value={values.load}
                      onChange={(next) => setField("load", next)}
                      placeholder="80"
                      error={errors.load}
                      errorId={errorId("load")}
                      disabled={isBusy}
                      inputMode="numeric"
                      min="1"
                      max="10000"
                      step="1"
                    />
                  </div>
                </FormCard>
              ) : null}

              <FormCard
                icon={NotebookPen}
                title="Notes"
                labelledBy={`${formId}-notes`}
                aside={
                  <span
                    className={cn(
                      "tnum text-[0.68rem]",
                      values.description.length > 900 ? "text-error" : "text-muted",
                    )}
                  >
                    {values.description.length}/1,000
                  </span>
                }
              >
                <div className="min-w-0">
                  <label htmlFor={`${formId}-description`} className="sr-only">
                    Description
                  </label>
                  <textarea
                    id={`${formId}-description`}
                    name="description"
                    rows={3}
                    value={values.description}
                    onChange={(event) =>
                      setField("description", event.target.value)
                    }
                    maxLength={1000}
                    disabled={isBusy}
                    placeholder="Session notes, cues or reminders."
                    aria-invalid={errors.description ? true : undefined}
                    aria-describedby={describedBy(
                      "description",
                      descriptionHint,
                    )}
                    className={cn(
                      fieldClass(Boolean(errors.description)),
                      "block h-auto min-h-24 resize-y py-2.5 leading-relaxed",
                    )}
                  />
                  {errors.description ? (
                    <p id={errorId("description")} className="mt-1.5 text-xs font-medium text-error">
                      {errors.description}
                    </p>
                  ) : (
                    <span id={errorId("description")} className="sr-only">
                      {descriptionHint}
                    </span>
                  )}
                </div>
              </FormCard>

              {!isEdit ? (
                <section
                  aria-labelledby={`${formId}-sync`}
                  className="min-w-0"
                >
                  <h3
                    id={`${formId}-sync`}
                    className="mb-2 px-1 text-[0.7rem] font-semibold uppercase tracking-[0.08em] text-muted"
                  >
                    Sync to
                  </h3>
                  <ul className="divide-y divide-outline overflow-hidden rounded-2xl border border-outline bg-surface">
                    <SyncTargetRow
                      icon={CalendarCheck}
                      label="Google Calendar"
                      labelId={`${formId}-sync-google`}
                      connected={syncTargets.googleCalendar}
                      checked={syncEnabled.googleCalendar}
                      onToggle={(next) =>
                        setSyncEnabled((previous) => ({
                          ...previous,
                          googleCalendar: next,
                        }))
                      }
                      detail="Planned workouts and races copy over after you save."
                      missingDetail="Connect it in Settings to copy workouts and races."
                    />
                    <SyncTargetRow
                      icon={Activity}
                      label="intervals.icu"
                      labelId={`${formId}-sync-intervals`}
                      connected={syncTargets.intervals}
                      checked={syncEnabled.intervals}
                      onToggle={(next) =>
                        setSyncEnabled((previous) => ({
                          ...previous,
                          intervals: next,
                        }))
                      }
                      detail="New events save to your intervals.icu calendar."
                      missingDetail="New events stay in your zone2 calendar."
                    />
                  </ul>
                </section>
              ) : null}
              </div>
            </div>

            <footer className="flex min-w-0 items-center gap-2.5 border-t border-outline bg-surface px-4 pb-[calc(0.875rem+env(safe-area-inset-bottom))] pt-3.5 sm:px-6 sm:pb-4">
              {canDelete ? (
                confirmingDelete ? (
                  <div
                    role="group"
                    aria-label="Confirm delete"
                    className="flex min-w-0 flex-wrap items-center gap-2 rounded-xl border border-error/40 bg-error-container/50 px-3 py-2 text-xs text-on-error-container"
                  >
                    <span className="font-medium">Delete this event?</span>
                    <button
                      type="button"
                      autoFocus
                      onClick={() => setConfirmingDelete(false)}
                      disabled={isBusy}
                      className="h-8 rounded-lg border border-outline-strong bg-surface px-3 text-xs font-medium text-on-surface transition-colors hover:bg-surface-muted disabled:opacity-50"
                    >
                      Keep
                    </button>
                    <button
                      type="button"
                      onClick={() => void handleDelete()}
                      disabled={isBusy}
                      className="inline-flex h-8 items-center gap-1.5 rounded-full bg-error px-3 text-xs font-semibold text-surface transition-opacity hover:opacity-90 disabled:opacity-50"
                    >
                      {isBusy ? (
                        <LoaderCircle
                          aria-hidden="true"
                          className="size-3.5 animate-spin"
                        />
                      ) : null}
                      Delete
                    </button>
                  </div>
                ) : (
                  <button
                    type="button"
                    onClick={() => setConfirmingDelete(true)}
                    disabled={isBusy}
                    aria-label="Delete event"
                    className="inline-flex size-11 shrink-0 items-center justify-center gap-1.5 rounded-full border border-error/40 text-error transition-colors hover:bg-error-container/50 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring disabled:opacity-50 sm:h-11 sm:w-auto sm:px-4 sm:text-sm sm:font-semibold"
                  >
                    <Trash2 aria-hidden="true" className="size-4" />
                    <span className="hidden sm:inline">Delete</span>
                  </button>
                )
              ) : (
                <p className="hidden min-w-0 flex-1 truncate text-xs text-muted sm:block">
                  {repeatHint && !errors.repeatUntil && values.repeat !== "none"
                    ? repeatHint.split(".")[0]
                    : whenSummary}
                </p>
              )}

              <div
                className={cn(
                  "flex min-w-0 items-center gap-2.5",
                  confirmingDelete ? "ml-auto" : "flex-1 sm:ml-auto sm:flex-none",
                )}
              >
                <button
                  type="button"
                  onClick={requestClose}
                  disabled={isBusy}
                  className="inline-flex h-11 flex-1 items-center justify-center rounded-full border border-outline-strong bg-surface px-5 text-sm font-medium text-on-surface transition-colors hover:bg-surface-muted focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring disabled:opacity-50 sm:flex-none"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={isBusy}
                  className="inline-flex h-11 flex-[1.6] items-center justify-center gap-2 rounded-full bg-on-surface px-6 text-sm font-semibold text-surface shadow-[0_8px_20px_-10px_rgb(0_0_0/0.55)] transition-[background-color,transform] hover:bg-on-surface/90 active:scale-[0.98] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring disabled:opacity-60 sm:flex-none"
                >
                  {isBusy ? (
                    <LoaderCircle
                      aria-hidden="true"
                      className="size-4 animate-spin"
                    />
                  ) : null}
                  {isEdit ? "Save changes" : "Add event"}
                </button>
              </div>
            </footer>
          </form>
        </div>
      </div>
    </dialog>
    <EventLibraryPicker
      open={libraryOpen}
      unitSystem={unitSystem}
      onClose={() => setLibraryOpen(false)}
      onSelect={handleLibrarySelect}
    />
    </>
  );
}

/** "07:00" -> "7:00 AM" in the viewer's locale. */
function timeLabel(value: string): string | null {
  const match = /^(\d{2}):(\d{2})$/.exec(value);
  if (!match) return null;
  const date = new Date(2000, 0, 1, Number(match[1]), Number(match[2]));
  return date.toLocaleTimeString(undefined, { hour: "numeric", minute: "2-digit" });
}

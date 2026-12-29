"use client";

import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
  type FormEvent,
} from "react";
import {
  CalendarRange,
  Plus,
  RotateCcw,
  Sparkles,
  Trash2,
  Undo2,
} from "lucide-react";
import { AnnualPlanBoard, SPORT_STYLE } from "@/components/planning/annual-plan-board";
import { PlanCalendarAction } from "@/components/planning/plan-calendar-action";
import { PlanningField } from "@/components/planning/planning-field";
import { PlanningStep } from "@/components/planning/planning-step";
import { usePlanCalendar } from "@/components/planning/use-plan-calendar";
import { Button } from "@/components/ui/button";
import { InlineAlert } from "@/components/ui/inline-alert";
import { MascotBadge } from "@/components/ui/mascot";
import { inputClassName } from "@/components/ui/secret-input";
import { useStreamZones } from "@/hooks/use-stream-zones";
import { useTodayKey } from "@/hooks/use-today-key";
import { useUnitSystem } from "@/hooks/use-unit-system";
import {
  ANNUAL_EVENT_LIMIT,
  ANNUAL_EVENT_SPORTS,
  ANNUAL_MOVE_LIMIT,
  ANNUAL_PLAN_CHANGE_EVENT,
  ANNUAL_PLAN_STORAGE_KEY,
  ANNUAL_WEEK_ORDER,
  EVENT_PRIORITIES,
  EVENT_PRIORITY_LABELS,
  EVENT_SPORT_LABELS,
  WEEKDAY_LONG,
  annualPlanToCalendarWeeks,
  applyAnnualPlanMoves,
  buildAnnualPlan,
  defaultAnnualPlanInput,
  estimateEventLoad,
  formatAnnualEventTime,
  parseAnnualEventTime,
  parseAnnualPlanDraft,
  serializeAnnualPlanDraft,
  undoAnnualPlanMove,
  type AnnualEventSport,
  type AnnualGoalEvent,
  type AnnualPlan,
  type AnnualPlanInput,
  type AnnualPlanMove,
  type AnnualPlanSport,
  type EventPriority,
} from "@/lib/annual-plan";
import { formatDayLong } from "@/lib/calendar-format";
import { addDays, dateKeyFromLocalDate, isValidDateKey } from "@/lib/date-keys";
import {
  applyPlanZonePrescriptions,
  sessionZonePrescription,
  type PlanZoneSport,
} from "@/lib/plan-zone-targets";
import { PLAN_LEVEL_OPTIONS, type PlanLevel } from "@/lib/plan-templates";
import {
  displayDistanceToMeters,
  distanceUnitLabel,
  formatDistanceShort,
  formatDurationShort,
  metersToDisplayDistance,
  type UnitSystem,
} from "@/lib/units";
import { cn } from "@/lib/utils";

type EventFormRow = {
  id: string;
  name: string;
  date: string;
  priority: EventPriority;
  sport: AnnualEventSport;
  /** Distance in the athlete's display units. */
  distance: string;
  targetTime: string;
  targetLoad: string;
};

type AnnualFormState = {
  seasonStart: string;
  events: EventFormRow[];
  level: PlanLevel;
  weeklyHours: string;
  trainingDays: number[];
  longDay: number;
};

const SPORT_DEFAULT_DISTANCE_METERS: Record<AnnualEventSport, number> = {
  run: 10_000,
  ride: 100_000,
  swim: 1_900,
  triathlon: 51_500,
  other: 20_000,
};

let eventIdCounter = 0;

function createEventId(): string {
  eventIdCounter += 1;
  return `evt-${Date.now().toString(36)}-${eventIdCounter}`;
}

function displayDistance(meters: number, unitSystem: UnitSystem): string {
  const value = metersToDisplayDistance(meters, unitSystem);
  return String(Math.round(value * 10) / 10);
}

/** Annual plan sports that map directly to a stream zone sport. */
function annualSessionZoneSport(sport: AnnualPlanSport): PlanZoneSport | null {
  if (sport === "run" || sport === "ride" || sport === "swim" || sport === "other") {
    return sport;
  }
  return null;
}

function eventRowFromEvent(
  event: AnnualGoalEvent,
  unitSystem: UnitSystem,
): EventFormRow {
  return {
    id: event.id,
    name: event.name,
    date: event.date,
    priority: event.priority,
    sport: event.sport,
    distance: displayDistance(event.distanceMeters, unitSystem),
    targetTime: formatAnnualEventTime(event.targetTimeSeconds),
    targetLoad: event.targetLoad === null ? "" : String(event.targetLoad),
  };
}

function newEventRow(
  unitSystem: UnitSystem,
  date: string,
  options: { priority?: EventPriority; sport?: AnnualEventSport } = {},
): EventFormRow {
  const sport = options.sport ?? "run";
  return {
    id: createEventId(),
    name: "",
    date,
    priority: options.priority ?? "B",
    sport,
    distance: displayDistance(SPORT_DEFAULT_DISTANCE_METERS[sport], unitSystem),
    targetTime: "",
    targetLoad: "",
  };
}

function formFromInput(
  input: AnnualPlanInput,
  unitSystem: UnitSystem,
): AnnualFormState {
  return {
    seasonStart: input.seasonStart,
    events: input.events.map((event) => eventRowFromEvent(event, unitSystem)),
    level: input.level,
    weeklyHours: String(input.weeklyHours),
    trainingDays: [...input.trainingDays],
    longDay: input.longDay,
  };
}

function defaultForm(today: string, unitSystem: UnitSystem): AnnualFormState {
  const defaults = defaultAnnualPlanInput(today);
  return formFromInput(defaults, unitSystem);
}

function StatTile({ label, value }: { label: string; value: string }) {
  return (
    <div className="rounded-lg bg-surface-container/45 px-3.5 py-3">
      <dt className="text-[0.68rem] font-medium text-muted">{label}</dt>
      <dd className="tnum mt-1 text-base font-semibold text-on-surface">
        {value}
      </dd>
    </div>
  );
}

function AnnualPlanOverview({
  plan,
  unitSystem,
  calendarWeeks,
  canAddToCalendar,
  calendar,
}: {
  plan: AnnualPlan;
  unitSystem: UnitSystem;
  calendarWeeks: ReturnType<typeof annualPlanToCalendarWeeks>;
  canAddToCalendar: boolean;
  calendar: ReturnType<typeof usePlanCalendar>;
}) {
  const sportBuckets = (
    Object.keys(plan.summary.bySport) as Array<
      keyof AnnualPlan["summary"]["bySport"]
    >
  )
    .map((sport) => ({ sport, ...plan.summary.bySport[sport] }))
    .filter((bucket) => bucket.sessions > 0);

  return (
    <section
      aria-labelledby="annual-plan-overview-heading"
      className="overflow-hidden rounded-2xl surface-3d shadow-panel"
    >
      <div className="space-y-4 p-5 sm:p-6">
        <div className="min-w-0">
          <p className="text-[0.68rem] font-medium text-muted">Season plan</p>
          <h3
            id="annual-plan-overview-heading"
            className="display-title mt-1 text-xl text-on-surface"
          >
            {plan.title}
          </h3>
          <p className="tnum mt-1 text-sm text-muted">
            {formatDayLong(plan.seasonStart)} to {formatDayLong(plan.seasonEnd)}
            {" · "}
            {plan.summary.totalWeeks}{" "}
            {plan.summary.totalWeeks === 1 ? "week" : "weeks"}
          </p>
        </div>

        <dl className="grid grid-cols-2 gap-2.5 sm:grid-cols-4">
          <StatTile
            label="Target time"
            value={formatDurationShort(plan.summary.totalTimeMinutes * 60)}
          />
          <StatTile
            label="Target distance"
            value={formatDistanceShort(
              plan.summary.totalDistanceMeters,
              unitSystem,
            )}
          />
          <StatTile label="Target load" value={String(plan.summary.totalLoad)} />
          <StatTile
            label="Sessions"
            value={String(plan.summary.sessionCount)}
          />
        </dl>

        <div>
          <h4 className="text-xs font-semibold text-on-surface">Goal events</h4>
          <ul className="mt-2 divide-y divide-outline overflow-hidden rounded-xl border border-outline bg-surface">
            {plan.events.map((event) => (
              <li
                key={event.id}
                className="flex flex-wrap items-center gap-x-3 gap-y-1 px-3.5 py-2.5"
              >
                <span
                  className={cn(
                    "inline-grid size-5 shrink-0 place-items-center rounded-full text-[0.66rem] font-bold",
                    event.priority === "A"
                      ? "bg-primary text-on-primary"
                      : event.priority === "B"
                        ? "bg-primary-container text-on-primary-container"
                        : "bg-surface-muted text-muted",
                  )}
                  title={EVENT_PRIORITY_LABELS[event.priority]}
                >
                  {event.priority}
                </span>
                <span className="min-w-0 flex-1 basis-40 break-words text-sm font-semibold text-on-surface">
                  {event.name}
                </span>
                <span className="tnum text-xs text-muted">
                  {formatDayLong(event.date)} ·{" "}
                  {EVENT_SPORT_LABELS[event.sport]} ·{" "}
                  {formatDistanceShort(event.distanceMeters, unitSystem)}
                  {" · "}
                  {event.targetTimeSeconds !== null
                    ? `Target ${formatAnnualEventTime(event.targetTimeSeconds)}`
                    : "No target time"}
                  {" · "}
                  Load {estimateEventLoad(event)}
                </span>
              </li>
            ))}
          </ul>
        </div>

        <div>
          <h4 className="text-xs font-semibold text-on-surface">
            Volume by sport
          </h4>
          <ul className="mt-2 grid gap-2 sm:grid-cols-2">
            {sportBuckets.map((bucket) => (
              <li
                key={bucket.sport}
                className="flex items-center gap-2.5 rounded-lg bg-surface-muted/40 px-3 py-2"
              >
                <span
                  aria-hidden="true"
                  className="size-2 shrink-0 rounded-full"
                  style={{ backgroundColor: SPORT_STYLE[bucket.sport].color }}
                />
                <span className="min-w-0 flex-1 truncate text-sm font-medium text-on-surface">
                  {SPORT_STYLE[bucket.sport].label}
                </span>
                <span className="tnum shrink-0 text-xs text-muted">
                  {formatDurationShort(bucket.timeMinutes * 60)}
                  {bucket.distanceMeters > 0
                    ? ` · ${formatDistanceShort(bucket.distanceMeters, unitSystem)}`
                    : ""}
                  {` · load ${bucket.load}`}
                </span>
              </li>
            ))}
          </ul>
        </div>

        {plan.notes.length > 0 ? (
          <ul className="space-y-1 text-xs leading-relaxed text-muted">
            {plan.notes.slice(0, 3).map((note) => (
              <li key={note}>{note}</li>
            ))}
          </ul>
        ) : null}

        <div className="border-t border-outline pt-4">
          <PlanCalendarAction
            canAdd={canAddToCalendar}
            weeks={calendarWeeks}
            planTitle={plan.title}
            calendar={calendar}
          />
        </div>
      </div>
    </section>
  );
}

function EventFields({
  row,
  index,
  onChange,
  onRemove,
  canRemove,
  unitSystem,
  seasonStart,
}: {
  row: EventFormRow;
  index: number;
  onChange: (patch: Partial<EventFormRow>) => void;
  onRemove: () => void;
  canRemove: boolean;
  unitSystem: UnitSystem;
  seasonStart: string;
}) {
  const prefix = `annual-event-${row.id}`;
  const distanceUnit = distanceUnitLabel(unitSystem);
  const parsedDistance = Number(row.distance.trim().replace(",", "."));
  const distanceMeters =
    Number.isFinite(parsedDistance) && parsedDistance > 0
      ? displayDistanceToMeters(parsedDistance, unitSystem)
      : null;
  const parsedTime = parseAnnualEventTime(row.targetTime);
  const estimatedLoad =
    distanceMeters !== null && parsedTime.ok
      ? estimateEventLoad({
          sport: row.sport,
          distanceMeters,
          targetTimeSeconds: parsedTime.seconds,
          targetLoad: null,
        })
      : null;

  return (
    <li className="rounded-xl border border-outline bg-surface-muted/25 p-3.5 sm:p-4">
      <div className="flex items-center justify-between gap-3">
        <p className="text-xs font-semibold text-on-surface">Event {index + 1}</p>
        <Button
          type="button"
          variant="ghost"
          size="sm"
          onClick={onRemove}
          disabled={!canRemove}
          aria-label={`Remove event ${index + 1}`}
        >
          <Trash2 aria-hidden="true" className="size-3.5" />
          Remove
        </Button>
      </div>

      <div className="mt-2 grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
        <PlanningField
          label="Event name"
          htmlFor={`${prefix}-name`}
          className="sm:col-span-2"
        >
          <input
            id={`${prefix}-name`}
            type="text"
            value={row.name}
            maxLength={80}
            autoComplete="off"
            placeholder="e.g. Autumn marathon"
            onChange={(event) => onChange({ name: event.target.value })}
            className={inputClassName(false)}
          />
        </PlanningField>

        <PlanningField label="Date" htmlFor={`${prefix}-date`}>
          <input
            id={`${prefix}-date`}
            type="date"
            value={row.date}
            min={seasonStart || undefined}
            onChange={(event) => onChange({ date: event.target.value })}
            className={cn(inputClassName(false), "tnum")}
          />
        </PlanningField>

        <PlanningField label="Priority" htmlFor={`${prefix}-priority`}>
          <select
            id={`${prefix}-priority`}
            value={row.priority}
            onChange={(event) =>
              onChange({ priority: event.target.value as EventPriority })
            }
            className={inputClassName(false)}
          >
            {EVENT_PRIORITIES.map((priority) => (
              <option key={priority} value={priority}>
                {EVENT_PRIORITY_LABELS[priority]}
              </option>
            ))}
          </select>
        </PlanningField>

        <PlanningField label="Sport" htmlFor={`${prefix}-sport`}>
          <select
            id={`${prefix}-sport`}
            value={row.sport}
            onChange={(event) => {
              const nextSport = event.target.value as AnnualEventSport;
              const previousDefault = displayDistance(
                SPORT_DEFAULT_DISTANCE_METERS[row.sport],
                unitSystem,
              );
              const patch: Partial<EventFormRow> = { sport: nextSport };
              if (row.distance.trim() === previousDefault) {
                patch.distance = displayDistance(
                  SPORT_DEFAULT_DISTANCE_METERS[nextSport],
                  unitSystem,
                );
              }
              onChange(patch);
            }}
            className={inputClassName(false)}
          >
            {ANNUAL_EVENT_SPORTS.map((sport) => (
              <option key={sport} value={sport}>
                {EVENT_SPORT_LABELS[sport]}
              </option>
            ))}
          </select>
        </PlanningField>

        <PlanningField
          label={`Distance (${distanceUnit})`}
          htmlFor={`${prefix}-distance`}
        >
          <input
            id={`${prefix}-distance`}
            type="number"
            inputMode="decimal"
            min="0.1"
            step="any"
            value={row.distance}
            onChange={(event) => onChange({ distance: event.target.value })}
            className={cn(inputClassName(false), "tnum")}
          />
        </PlanningField>

        <PlanningField
          label="Target time"
          htmlFor={`${prefix}-time`}
          optional
          hint="Hours:minutes, like 3:45."
        >
          <input
            id={`${prefix}-time`}
            type="text"
            inputMode="numeric"
            value={row.targetTime}
            placeholder="3:45"
            autoComplete="off"
            onChange={(event) => onChange({ targetTime: event.target.value })}
            className={cn(inputClassName(false), "tnum")}
          />
        </PlanningField>

        <PlanningField
          label="Target load"
          htmlFor={`${prefix}-load`}
          optional
          hint={
            estimatedLoad !== null
              ? `Blank uses the estimate, ${estimatedLoad}.`
              : "Blank uses an estimate."
          }
        >
          <input
            id={`${prefix}-load`}
            type="number"
            inputMode="numeric"
            min="1"
            max="5000"
            step="1"
            value={row.targetLoad}
            placeholder={estimatedLoad !== null ? String(estimatedLoad) : ""}
            onChange={(event) => onChange({ targetLoad: event.target.value })}
            className={cn(inputClassName(false), "tnum")}
          />
        </PlanningField>
      </div>
    </li>
  );
}

type AnnualWorkspace = {
  form: AnnualFormState;
  generatedInput: AnnualPlanInput | null;
  plan: AnnualPlan | null;
  moves: AnnualPlanMove[];
};

const subscribeNoop = () => () => {};

function createInitialWorkspace(
  today: string,
  unitSystem: UnitSystem,
): AnnualWorkspace {
  let stored = null;
  try {
    stored = parseAnnualPlanDraft(
      window.localStorage.getItem(ANNUAL_PLAN_STORAGE_KEY),
    );
  } catch {
    stored = null;
  }
  if (stored) {
    const built = buildAnnualPlan(stored.input);
    if (built.ok) {
      return {
        form: formFromInput(stored.input, unitSystem),
        generatedInput: stored.input,
        plan: built.plan,
        moves: stored.moves,
      };
    }
  }
  return {
    form: defaultForm(today, unitSystem),
    generatedInput: null,
    plan: null,
    moves: [],
  };
}

function AnnualPlanLoading() {
  return (
    <div
      aria-busy="true"
      className="rounded-2xl surface-3d p-5 shadow-panel sm:p-6"
    >
      <p className="text-sm text-muted">Loading the annual plan builder...</p>
    </div>
  );
}

/**
 * Annual training plan builder: goal events with priorities, generated weekly
 * targets (time, distance, load), multi-sport sessions, and a drag-and-drop
 * week board. The draft and moves save to the browser and the signed-in
 * account.
 */
export function AnnualPlanBuilder({
  canAddToCalendar,
}: {
  canAddToCalendar: boolean;
}) {
  const mounted = useSyncExternalStore(
    subscribeNoop,
    () => true,
    () => false,
  );
  if (!mounted) return <AnnualPlanLoading />;
  return <AnnualPlanBuilderInner canAddToCalendar={canAddToCalendar} />;
}

function AnnualPlanBuilderInner({
  canAddToCalendar,
}: {
  canAddToCalendar: boolean;
}) {
  const todayKey = useTodayKey();
  const unitSystem = useUnitSystem();
  const { sets: zoneSets } = useStreamZones();
  const calendar = usePlanCalendar();
  const resetCalendarRef = useRef(calendar.reset);
  useEffect(() => {
    resetCalendarRef.current = calendar.reset;
  }, [calendar.reset]);

  const [workspace, setWorkspace] = useState<AnnualWorkspace>(() =>
    createInitialWorkspace(dateKeyFromLocalDate(new Date()), unitSystem),
  );
  const [formError, setFormError] = useState<string | null>(null);
  const { form, generatedInput, plan, moves } = workspace;
  const lastPlanRawRef = useRef<string | null>(null);

  useEffect(() => {
    if (!generatedInput) return;
    const raw = serializeAnnualPlanDraft({ input: generatedInput, moves });
    lastPlanRawRef.current = raw;
    try {
      window.localStorage.setItem(ANNUAL_PLAN_STORAGE_KEY, raw);
    } catch {
      // Storage is unavailable (private mode or full). The plan still works.
    }
    window.dispatchEvent(new Event(ANNUAL_PLAN_CHANGE_EVENT));
  }, [generatedInput, moves]);

  // Pick up a draft synced from the account on another device.
  useEffect(() => {
    const applyStored = () => {
      let raw: string | null = null;
      try {
        raw = window.localStorage.getItem(ANNUAL_PLAN_STORAGE_KEY);
      } catch {
        return;
      }
      if (raw === null || raw === lastPlanRawRef.current) return;
      lastPlanRawRef.current = raw;
      const stored = parseAnnualPlanDraft(raw);
      if (!stored) return;
      const built = buildAnnualPlan(stored.input);
      if (!built.ok) return;
      setWorkspace({
        form: formFromInput(stored.input, unitSystem),
        generatedInput: stored.input,
        plan: built.plan,
        moves: stored.moves,
      });
    };
    const onStorage = (event: StorageEvent) => {
      if (event.key !== null && event.key !== ANNUAL_PLAN_STORAGE_KEY) return;
      applyStored();
    };
    window.addEventListener(ANNUAL_PLAN_CHANGE_EVENT, applyStored);
    window.addEventListener("storage", onStorage);
    return () => {
      window.removeEventListener(ANNUAL_PLAN_CHANGE_EVENT, applyStored);
      window.removeEventListener("storage", onStorage);
    };
  }, [unitSystem]);

  const movedPlan = useMemo(
    () => (plan ? applyAnnualPlanMoves(plan, moves) : null),
    [plan, moves],
  );
  const calendarWeeks = useMemo(
    () =>
      movedPlan
        ? applyPlanZonePrescriptions(
            annualPlanToCalendarWeeks(movedPlan),
            zoneSets,
            unitSystem,
          )
        : [],
    [movedPlan, zoneSets, unitSystem],
  );
  const zonePrescriptions = useMemo(() => {
    const map = new Map<string, string>();
    if (!movedPlan || zoneSets.length === 0) return map;
    for (const week of movedPlan.weeks) {
      for (const session of week.sessions) {
        const prescription = sessionZonePrescription(
          zoneSets,
          annualSessionZoneSport(session.sport),
          session.type,
          unitSystem,
        );
        if (prescription) map.set(session.id, prescription);
      }
    }
    return map;
  }, [movedPlan, zoneSets, unitSystem]);

  const addingToCalendar = calendar.state.status === "adding";

  const handleMove = useCallback((sessionId: string, date: string) => {
    setWorkspace((previous) =>
      previous.moves.length >= ANNUAL_MOVE_LIMIT
        ? previous
        : { ...previous, moves: [...previous.moves, { sessionId, date }] },
    );
    resetCalendarRef.current();
  }, []);

  function updateEvent(id: string, patch: Partial<EventFormRow>) {
    setWorkspace((previous) => ({
      ...previous,
      form: {
        ...previous.form,
        events: previous.form.events.map((row) =>
          row.id === id ? { ...row, ...patch } : row,
        ),
      },
    }));
  }

  function addEvent() {
    if (form.events.length >= ANNUAL_EVENT_LIMIT) return;
    const last = form.events[form.events.length - 1];
    const anchor =
      last && isValidDateKey(last.date)
        ? addDays(last.date, 56)
        : addDays(
            isValidDateKey(form.seasonStart)
              ? form.seasonStart
              : (todayKey ?? "2026-01-05"),
            112,
          );
    setWorkspace((previous) => ({
      ...previous,
      form: {
        ...previous.form,
        events: [...previous.form.events, newEventRow(unitSystem, anchor)],
      },
    }));
  }

  function removeEvent(id: string) {
    setWorkspace((previous) =>
      previous.form.events.length <= 1
        ? previous
        : {
            ...previous,
            form: {
              ...previous.form,
              events: previous.form.events.filter((row) => row.id !== id),
            },
          },
    );
  }

  function toggleTrainingDay(day: number) {
    setWorkspace((previous) => {
      const current = previous.form;
      const selected = current.trainingDays.includes(day);
      const nextDays = selected
        ? current.trainingDays.filter((item) => item !== day)
        : [...current.trainingDays, day].sort((a, b) => a - b);
      return {
        ...previous,
        form: { ...current, trainingDays: nextDays },
      };
    });
  }

  function handleGenerate(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();

    let eventError: string | null = null;
    const events: AnnualGoalEvent[] = [];
    for (let index = 0; index < form.events.length; index += 1) {
      const row = form.events[index]!;
      const label = `Event ${index + 1}`;
      const name = row.name.trim();
      if (!name) {
        eventError = `${label}: enter an event name.`;
        break;
      }
      if (!isValidDateKey(row.date)) {
        eventError = `${label}: pick a valid event date.`;
        break;
      }
      const distanceValue = Number(row.distance.trim().replace(",", "."));
      if (!Number.isFinite(distanceValue) || distanceValue <= 0) {
        eventError = `${label}: enter a positive distance.`;
        break;
      }
      const distanceMeters = Math.round(
        displayDistanceToMeters(distanceValue, unitSystem),
      );
      if (distanceMeters > 1_000_000) {
        eventError = `${label}: keep the distance at 1,000 km or less.`;
        break;
      }
      const time = parseAnnualEventTime(row.targetTime);
      if (!time.ok) {
        eventError = `${label}: ${time.message}`;
        break;
      }
      let targetLoad: number | null = null;
      const loadText = row.targetLoad.trim();
      if (loadText) {
        const parsedLoad = Number(loadText);
        if (
          !Number.isInteger(parsedLoad) ||
          parsedLoad < 1 ||
          parsedLoad > 5_000
        ) {
          eventError = `${label}: target load must be a whole number from 1 to 5000.`;
          break;
        }
        targetLoad = parsedLoad;
      }
      events.push({
        id: row.id,
        name: name.slice(0, 80),
        date: row.date,
        priority: row.priority,
        sport: row.sport,
        distanceMeters,
        targetTimeSeconds: time.seconds,
        targetLoad,
      });
    }
    if (eventError) {
      setFormError(eventError);
      return;
    }

    const hoursText = form.weeklyHours.trim().replace(",", ".");
    const weeklyHours = hoursText === "" ? Number.NaN : Number(hoursText);
    const input: AnnualPlanInput = {
      seasonStart: form.seasonStart,
      events,
      level: form.level,
      weeklyHours,
      trainingDays: form.trainingDays,
      longDay: form.longDay,
    };
    const result = buildAnnualPlan(input);
    if (!result.ok) {
      const firstError =
        Object.values(result.errors).find(
          (message): message is string => Boolean(message),
        ) ?? "Check the plan details and try again.";
      setFormError(firstError);
      return;
    }
    setFormError(null);
    setWorkspace({
      form,
      generatedInput: input,
      plan: result.plan,
      moves: [],
    });
    resetCalendarRef.current();
  }

  const longDayEffective = new Set([...form.trainingDays, form.longDay]).size;

  return (
    <div className="space-y-4">
      <div className="overflow-hidden rounded-2xl surface-3d shadow-panel">
        <div className="space-y-6 px-5 py-5 sm:px-6 sm:py-6">
          <div className="flex items-start gap-3">
            <span
              aria-hidden="true"
              className="hidden size-10 shrink-0 place-items-center rounded-xl bg-primary-container text-on-primary-container sm:grid"
            >
              <CalendarRange className="size-5" strokeWidth={1.8} />
            </span>
            <div className="min-w-0">
              <h2
                id="annual-plan-heading"
                className="display-title text-[1.3rem] text-on-surface"
              >
                Build your season
              </h2>
              <p className="mt-1 max-w-2xl text-sm leading-relaxed text-muted">
                Add your goal events, then set your weekly hours and training
                days. We build the phases, tapers, weekly targets, and sessions
                across every sport you race.
              </p>
            </div>
            <MascotBadge
              pose="plan"
              size={52}
              className="ml-auto hidden shrink-0 sm:inline-grid"
            />
          </div>

          <form
            onSubmit={handleGenerate}
            noValidate
            aria-label="Annual plan builder"
            className="space-y-6"
          >
            <PlanningStep
              step={1}
              title="Goal events"
              description="A events are your main goals, B events are important races, and C events are tune-ups."
            >
              <ul className="space-y-3">
                {form.events.map((row, index) => (
                  <EventFields
                    key={row.id}
                    row={row}
                    index={index}
                    unitSystem={unitSystem}
                    seasonStart={form.seasonStart}
                    canRemove={form.events.length > 1}
                    onChange={(patch) => updateEvent(row.id, patch)}
                    onRemove={() => removeEvent(row.id)}
                  />
                ))}
              </ul>
              <div className="mt-3 flex flex-wrap items-center gap-x-3 gap-y-1.5">
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  onClick={addEvent}
                  disabled={form.events.length >= ANNUAL_EVENT_LIMIT}
                >
                  <Plus aria-hidden="true" className="size-3.5" />
                  Add goal event
                </Button>
                <p className="text-xs text-muted">
                  Up to {ANNUAL_EVENT_LIMIT} events across the season.
                </p>
              </div>
            </PlanningStep>

            <PlanningStep
              step={2}
              title="Training background"
              description="Sets your starting volume and how the plan grows."
              className="border-t border-outline pt-6"
            >
              <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
                <PlanningField
                  label="Season start"
                  htmlFor="annual-season-start"
                  hint="Week 1 begins on the Monday of this week."
                >
                  <input
                    id="annual-season-start"
                    type="date"
                    value={form.seasonStart}
                    onChange={(event) =>
                      setWorkspace((previous) => ({
                        ...previous,
                        form: {
                          ...previous.form,
                          seasonStart: event.target.value,
                        },
                      }))
                    }
                    className={cn(inputClassName(false), "tnum")}
                  />
                </PlanningField>

                <PlanningField
                  label="Training level"
                  htmlFor="annual-level"
                >
                  <select
                    id="annual-level"
                    value={form.level}
                    onChange={(event) =>
                      setWorkspace((previous) => ({
                        ...previous,
                        form: {
                          ...previous.form,
                          level: event.target.value as PlanLevel,
                        },
                      }))
                    }
                    className={inputClassName(false)}
                  >
                    {PLAN_LEVEL_OPTIONS.map((option) => (
                      <option key={option.value} value={option.value}>
                        {option.label}
                      </option>
                    ))}
                  </select>
                </PlanningField>

                <PlanningField
                  label="Weekly training hours"
                  htmlFor="annual-weekly-hours"
                  hint="Average hours in a normal training week before the build starts."
                >
                  <input
                    id="annual-weekly-hours"
                    type="number"
                    inputMode="decimal"
                    min="1"
                    max="30"
                    step="0.5"
                    value={form.weeklyHours}
                    onChange={(event) =>
                      setWorkspace((previous) => ({
                        ...previous,
                        form: {
                          ...previous.form,
                          weeklyHours: event.target.value,
                        },
                      }))
                    }
                    className={cn(inputClassName(false), "tnum")}
                  />
                </PlanningField>

                <PlanningField
                  label="Long-session day"
                  htmlFor="annual-long-day"
                  hint="Added to your training days automatically if it is not selected."
                >
                  <select
                    id="annual-long-day"
                    value={String(form.longDay)}
                    onChange={(event) =>
                      setWorkspace((previous) => ({
                        ...previous,
                        form: {
                          ...previous.form,
                          longDay: Number(event.target.value),
                        },
                      }))
                    }
                    className={inputClassName(false)}
                  >
                    {ANNUAL_WEEK_ORDER.map((day) => (
                      <option key={day} value={String(day)}>
                        {WEEKDAY_LONG[day]}
                      </option>
                    ))}
                  </select>
                </PlanningField>
              </div>

              <div className="mt-4">
                <span
                  id="annual-training-days-label"
                  className="block text-xs font-semibold text-on-surface"
                >
                  Training days
                </span>
                <div
                  role="group"
                  aria-labelledby="annual-training-days-label"
                  className="mt-1.5 flex flex-wrap gap-1.5"
                >
                  {ANNUAL_WEEK_ORDER.map((day) => {
                    const selected =
                      form.trainingDays.includes(day) || day === form.longDay;
                    const explicit = form.trainingDays.includes(day);
                    return (
                      <button
                        key={day}
                        type="button"
                        aria-pressed={explicit}
                        onClick={() => toggleTrainingDay(day)}
                        className={cn(
                          "inline-flex h-9 min-w-12 items-center justify-center rounded-lg border px-2.5 text-xs font-medium transition-colors duration-150 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring",
                          selected
                            ? "border-transparent bg-on-surface font-semibold text-surface"
                            : "border-outline bg-surface text-muted hover:border-outline-strong hover:bg-surface-muted hover:text-on-surface",
                        )}
                      >
                        {WEEKDAY_LONG[day]!.slice(0, 3)}
                        {day === form.longDay ? (
                          <span className="sr-only"> (long day)</span>
                        ) : null}
                      </button>
                    );
                  })}
                </div>
                <p
                  className={cn(
                    "mt-1.5 text-xs",
                    longDayEffective < 3 ? "font-medium text-error" : "text-muted",
                  )}
                >
                  {longDayEffective} training{" "}
                  {longDayEffective === 1 ? "day" : "days"} a week including the
                  long-session day. Use at least 3.
                </p>
              </div>
            </PlanningStep>

            {formError ? <InlineAlert tone="error">{formError}</InlineAlert> : null}

            <div className="flex flex-wrap items-center gap-x-3 gap-y-2 border-t border-outline pt-5">
              <Button
                type="submit"
                disabled={!todayKey}
                className="h-10 px-5"
              >
                <Sparkles aria-hidden="true" className="size-4" strokeWidth={1.8} />
                {plan ? "Regenerate plan" : "Generate plan"}
              </Button>
              {plan ? (
                <p className="text-xs leading-relaxed text-muted">
                  Regenerating starts again from the original session dates.
                </p>
              ) : null}
            </div>
          </form>
        </div>
      </div>

      {movedPlan ? (
        <>
          <AnnualPlanOverview
            plan={movedPlan}
            unitSystem={unitSystem}
            calendarWeeks={calendarWeeks}
            canAddToCalendar={canAddToCalendar}
            calendar={calendar}
          />

          <div className="flex flex-wrap items-end justify-between gap-3">
            <div className="min-w-0">
              <h3 className="text-sm font-semibold text-on-surface">
                Workout plan
              </h3>
              <p className="mt-0.5 max-w-2xl text-xs leading-relaxed text-muted">
                Drag a session to another day, or use Move on a card. Dropping
                on a planned day swaps the sessions. Weekly targets follow the
                moves. The draft and moves save to your account.
              </p>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              {moves.length > 0 ? (
                <span className="tnum text-xs text-muted">
                  {moves.length} {moves.length === 1 ? "move" : "moves"} applied
                </span>
              ) : null}
              <Button
                variant="outline"
                size="sm"
                onClick={() => {
                  setWorkspace((previous) => ({
                    ...previous,
                    moves: undoAnnualPlanMove(previous.moves),
                  }));
                  resetCalendarRef.current();
                }}
                disabled={moves.length === 0 || addingToCalendar}
              >
                <Undo2 aria-hidden="true" className="size-3.5" />
                Undo move
              </Button>
              <Button
                variant="ghost"
                size="sm"
                onClick={() => {
                  setWorkspace((previous) => ({ ...previous, moves: [] }));
                  resetCalendarRef.current();
                }}
                disabled={moves.length === 0 || addingToCalendar}
              >
                <RotateCcw aria-hidden="true" className="size-3.5" />
                Reset moves
              </Button>
            </div>
          </div>

          <AnnualPlanBoard
            key={`${movedPlan.startWeek}:${movedPlan.endWeek}:${movedPlan.weeks.length}`}
            plan={movedPlan}
            unitSystem={unitSystem}
            canEdit={!addingToCalendar}
            onMove={handleMove}
            zonePrescriptions={zonePrescriptions}
          />
        </>
      ) : null}
    </div>
  );
}

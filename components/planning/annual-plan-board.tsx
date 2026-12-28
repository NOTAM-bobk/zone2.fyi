"use client";

import {
  memo,
  useCallback,
  useMemo,
  useState,
  type CSSProperties,
  type ReactNode,
} from "react";
import {
  DndContext,
  DragOverlay,
  KeyboardSensor,
  PointerSensor,
  pointerWithin,
  rectIntersection,
  useDraggable,
  useDroppable,
  useSensor,
  useSensors,
  type CollisionDetection,
  type DragEndEvent,
  type DragStartEvent,
} from "@dnd-kit/core";
import {
  Activity,
  Bike,
  Dumbbell,
  Flag,
  Footprints,
  GripVertical,
  Layers,
  Waves,
  type LucideIcon,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { formatDayShort } from "@/lib/calendar-format";
import {
  ANNUAL_PHASE_LABELS,
  ANNUAL_WEEK_ORDER,
  WEEKDAY_SHORT,
  type AnnualPhase,
  type AnnualPlan,
  type AnnualPlanSport,
  type AnnualSession,
  type AnnualWeek,
} from "@/lib/annual-plan";
import { addDays } from "@/lib/date-keys";
import {
  formatDistanceShort,
  formatDurationShort,
  type UnitSystem,
} from "@/lib/units";
import { cn } from "@/lib/utils";

export const SPORT_STYLE: Record<
  AnnualPlanSport,
  { label: string; color: string; icon: LucideIcon }
> = {
  run: { label: "Run", color: "var(--sport-run)", icon: Footprints },
  ride: { label: "Ride", color: "var(--sport-ride)", icon: Bike },
  swim: { label: "Swim", color: "var(--sport-swim)", icon: Waves },
  strength: { label: "Strength", color: "var(--sport-strength)", icon: Dumbbell },
  other: { label: "Cross", color: "var(--sport-other)", icon: Activity },
  triathlon: { label: "Triathlon", color: "var(--sport-other)", icon: Layers },
};

const PHASE_PILL: Record<AnnualPhase, string> = {
  base: "bg-surface-muted text-muted",
  build: "bg-primary-container/50 text-on-primary-container",
  peak: "bg-primary-container text-on-primary-container",
  taper: "bg-secondary-container/70 text-on-secondary-container",
  race: "bg-primary text-on-primary",
  recovery: "bg-surface-container text-muted",
};

const INITIAL_VISIBLE_WEEKS = 8;
const WEEK_BATCH = 8;

const collisionDetection: CollisionDetection = (args) => {
  const within = pointerWithin(args);
  return within.length > 0 ? within : rectIntersection(args);
};

function SessionCard({
  session,
  unitSystem,
  canEdit,
  onMove,
  seasonStart,
  seasonEnd,
  prescription,
}: {
  session: AnnualSession;
  unitSystem: UnitSystem;
  canEdit: boolean;
  onMove: (sessionId: string, date: string) => void;
  seasonStart: string;
  seasonEnd: string;
  prescription?: string | null;
}) {
  const { attributes, listeners, setNodeRef, isDragging } = useDraggable({
    id: session.id,
    data: { session },
    disabled: !canEdit,
  });
  const [moveOpen, setMoveOpen] = useState(false);
  const [moveDate, setMoveDate] = useState(session.date);

  const style = SPORT_STYLE[session.sport];
  const Icon = style.icon;
  const distance =
    session.distanceMeters !== null && session.distanceMeters > 0
      ? formatDistanceShort(session.distanceMeters, unitSystem)
      : null;

  return (
    <div
      ref={setNodeRef}
      style={{ "--sport": style.color } as CSSProperties}
      className={cn(
        "rounded-lg border border-outline bg-surface p-1.5",
        isDragging && "opacity-40",
        session.type === "race" && "border-primary/40 bg-primary-container/15",
      )}
    >
      <div className="flex items-start gap-1">
        <button
          type="button"
          {...listeners}
          {...attributes}
          disabled={!canEdit}
          aria-label={`Drag ${session.name} to another day`}
          className="mt-0.5 grid size-5 shrink-0 cursor-grab touch-none place-items-center rounded text-muted transition-colors duration-150 hover:bg-surface-muted hover:text-on-surface focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring active:cursor-grabbing disabled:cursor-default disabled:opacity-40"
        >
          <GripVertical aria-hidden="true" className="size-3.5" />
        </button>
        <div className="min-w-0 flex-1">
          <p className="flex items-center gap-1 text-[0.64rem] font-medium text-muted">
            <Icon
              aria-hidden="true"
              className="size-3 shrink-0"
              style={{ color: style.color }}
              strokeWidth={2}
            />
            <span className="truncate">{style.label}</span>
            {session.key ? (
              <span className="ml-auto shrink-0 rounded bg-surface-muted px-1 text-[0.58rem] font-semibold text-secondary">
                Key
              </span>
            ) : null}
          </p>
          <p className="mt-0.5 break-words text-[0.74rem] font-semibold leading-snug text-on-surface">
            {session.name}
          </p>
          <p className="tnum mt-0.5 text-[0.64rem] text-muted">
            {session.durationMinutes} min
            {distance ? ` · ${distance}` : ""}
          </p>
          {prescription ? (
            <p className="tnum mt-0.5 text-[0.62rem] font-semibold text-primary">
              Target {prescription}
            </p>
          ) : null}
        </div>
      </div>

      {canEdit ? (
        <div className="mt-1.5">
          <button
            type="button"
            onClick={() => {
              if (!moveOpen) setMoveDate(session.date);
              setMoveOpen((open) => !open);
            }}
            aria-expanded={moveOpen}
            aria-label={`Move ${session.name} to another day`}
            className="rounded px-1 text-[0.64rem] font-medium text-secondary underline-offset-2 transition-colors duration-150 hover:text-on-surface hover:underline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
          >
            {moveOpen ? "Close move" : "Move"}
          </button>
          {moveOpen ? (
            <form
              className="mt-1 space-y-1"
              onSubmit={(event) => {
                event.preventDefault();
                if (moveDate && moveDate !== session.date) {
                  onMove(session.id, moveDate);
                }
                setMoveOpen(false);
              }}
            >
              <label className="sr-only" htmlFor={`move-${session.id}`}>
                New date for {session.name}
              </label>
              <input
                id={`move-${session.id}`}
                type="date"
                value={moveDate}
                min={seasonStart}
                max={seasonEnd}
                onChange={(event) => setMoveDate(event.target.value)}
                className="tnum h-8 w-full rounded-md border border-outline-strong bg-surface px-1.5 text-[0.7rem] text-on-surface focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
              />
              <Button
                type="submit"
                size="sm"
                variant="outline"
                disabled={moveDate === session.date}
                className="h-7 w-full px-2 text-[0.68rem]"
              >
                Apply date
              </Button>
            </form>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}

function DayCell({
  date,
  children,
}: {
  date: string;
  children: ReactNode;
}) {
  const { setNodeRef, isOver } = useDroppable({
    id: `day:${date}`,
    data: { date },
  });
  const weekday = new Date(`${date}T00:00:00Z`).getUTCDay();
  return (
    <div
      ref={setNodeRef}
      data-day={date}
      className={cn(
        "min-h-[6.75rem] min-w-0 rounded-xl border border-outline/70 bg-surface-muted/25 p-1.5 transition-colors duration-150",
        isOver && "border-primary bg-primary-container/25",
      )}
    >
      <p className="flex items-baseline justify-between px-0.5 text-[0.66rem] font-medium text-muted">
        <span>{WEEKDAY_SHORT[weekday] ?? ""}</span>
        <span className="tnum">{Number(date.slice(8, 10))}</span>
      </p>
      <div className="mt-1 space-y-1">
        {children || (
          <p className="px-1 pt-1.5 text-[0.64rem] text-muted/70">Rest</p>
        )}
      </div>
    </div>
  );
}

function WeekSection({
  week,
  unitSystem,
  canEdit,
  onMove,
  seasonStart,
  seasonEnd,
  zonePrescriptions,
}: {
  week: AnnualWeek;
  unitSystem: UnitSystem;
  canEdit: boolean;
  onMove: (sessionId: string, date: string) => void;
  seasonStart: string;
  seasonEnd: string;
  zonePrescriptions?: ReadonlyMap<string, string>;
}) {
  const byDate = useMemo(() => {
    const map = new Map<string, AnnualSession[]>();
    for (const session of week.sessions) {
      const list = map.get(session.date);
      if (list) list.push(session);
      else map.set(session.date, [session]);
    }
    return map;
  }, [week.sessions]);

  const days = ANNUAL_WEEK_ORDER.map((_, index) =>
    addDays(week.startDate, index),
  );

  return (
    <section
      aria-labelledby={`annual-week-heading-${week.weekNumber}`}
      className={cn(
        "rounded-2xl surface-3d p-3.5 shadow-panel sm:p-5",
        week.phase === "race" && "border border-primary/30",
      )}
    >
      <div className="flex flex-wrap items-start justify-between gap-x-4 gap-y-2">
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
            <h3
              id={`annual-week-heading-${week.weekNumber}`}
              className="text-sm font-semibold text-on-surface"
            >
              Week {week.weekNumber}
            </h3>
            <span className="tnum text-xs text-muted">
              {formatDayShort(week.startDate)} – {formatDayShort(week.endDate)}
            </span>
            <span
              className={cn(
                "inline-flex items-center rounded-full px-2 py-0.5 text-[0.66rem] font-semibold",
                PHASE_PILL[week.phase],
              )}
            >
              {ANNUAL_PHASE_LABELS[week.phase]}
            </span>
          </div>
          <p className="mt-1 max-w-2xl text-xs leading-relaxed text-muted">
            {week.focus}
          </p>
          {week.eventLabels.length > 0 ? (
            <ul className="mt-1.5 flex flex-wrap gap-1.5" aria-label="Goal events">
              {week.eventLabels.map((label) => (
                <li
                  key={label}
                  className="inline-flex items-center gap-1 rounded-full border border-outline bg-surface px-2 py-0.5 text-[0.68rem] font-medium text-on-surface"
                >
                  <Flag aria-hidden="true" className="size-3 text-primary" />
                  {label}
                </li>
              ))}
            </ul>
          ) : null}
        </div>
        <dl className="flex shrink-0 flex-wrap gap-x-4 gap-y-1 text-right">
          <div>
            <dt className="text-[0.62rem] font-medium text-muted">Target time</dt>
            <dd className="tnum text-sm font-semibold text-on-surface">
              {formatDurationShort(week.targetTimeMinutes * 60)}
            </dd>
          </div>
          <div>
            <dt className="text-[0.62rem] font-medium text-muted">Distance</dt>
            <dd className="tnum text-sm font-semibold text-on-surface">
              {formatDistanceShort(week.targetDistanceMeters, unitSystem)}
            </dd>
          </div>
          <div>
            <dt className="text-[0.62rem] font-medium text-muted">Load</dt>
            <dd className="tnum text-sm font-semibold text-on-surface">
              {week.targetLoad}
            </dd>
          </div>
        </dl>
      </div>

      <div className="scrollbar-none mt-3 overflow-x-auto pb-1">
        <div className="grid min-w-[54rem] grid-cols-7 gap-1.5">
          {days.map((date) => (
            <DayCell key={date} date={date}>
              {(byDate.get(date) ?? []).map((session) => (
                <SessionCard
                  key={session.id}
                  session={session}
                  unitSystem={unitSystem}
                  canEdit={canEdit}
                  onMove={onMove}
                  seasonStart={seasonStart}
                  seasonEnd={seasonEnd}
                  prescription={zonePrescriptions?.get(session.id) ?? null}
                />
              ))}
            </DayCell>
          ))}
        </div>
      </div>
    </section>
  );
}

const MemoWeekSection = memo(WeekSection);

function DragPreview({ session }: { session: AnnualSession }) {
  const style = SPORT_STYLE[session.sport];
  const Icon = style.icon;
  return (
    <div
      style={{ "--sport": style.color } as CSSProperties}
      className="pointer-events-none w-48 rounded-lg border border-outline-strong bg-surface p-2 text-on-surface shadow-lift"
    >
      <p className="flex items-center gap-1 text-[0.64rem] font-medium text-muted">
        <Icon
          aria-hidden="true"
          className="size-3"
          style={{ color: style.color }}
        />
        {style.label}
      </p>
      <p className="mt-0.5 break-words text-xs font-semibold leading-snug">
        {session.name}
      </p>
      <p className="tnum mt-0.5 text-[0.64rem] text-muted">Drop on a day</p>
    </div>
  );
}

/**
 * Week-by-week annual plan board. Sessions can be dragged to any visible day
 * cell, or moved with the date picker on each card. Dropping on a day that
 * already has sessions swaps them back to the source day.
 */
export function AnnualPlanBoard({
  plan,
  unitSystem,
  canEdit,
  onMove,
  zonePrescriptions,
}: {
  plan: AnnualPlan;
  unitSystem: UnitSystem;
  canEdit: boolean;
  onMove: (sessionId: string, date: string) => void;
  zonePrescriptions?: ReadonlyMap<string, string>;
}) {
  const [visibleCount, setVisibleCount] = useState(INITIAL_VISIBLE_WEEKS);
  const [activeId, setActiveId] = useState<string | null>(null);

  const sensors = useSensors(
    useSensor(PointerSensor, { activationConstraint: { distance: 6 } }),
    useSensor(KeyboardSensor),
  );

  const activeSession = useMemo(() => {
    if (!activeId) return null;
    for (const week of plan.weeks) {
      const match = week.sessions.find((session) => session.id === activeId);
      if (match) return match;
    }
    return null;
  }, [activeId, plan.weeks]);

  const handleDragStart = useCallback((event: DragStartEvent) => {
    setActiveId(String(event.active.id));
  }, []);

  const handleDragEnd = useCallback(
    (event: DragEndEvent) => {
      setActiveId(null);
      const overId = event.over?.id;
      if (typeof overId !== "string" || !overId.startsWith("day:")) return;
      const date = overId.slice(4);
      onMove(String(event.active.id), date);
    },
    [onMove],
  );

  const handleDragCancel = useCallback(() => setActiveId(null), []);

  const visibleWeeks = plan.weeks.slice(0, visibleCount);
  const hiddenCount = plan.weeks.length - visibleWeeks.length;

  return (
    <div className="space-y-3">
      <DndContext
        sensors={sensors}
        collisionDetection={collisionDetection}
        onDragStart={handleDragStart}
        onDragEnd={handleDragEnd}
        onDragCancel={handleDragCancel}
      >
        {visibleWeeks.map((week) => (
          <MemoWeekSection
            key={week.weekNumber}
            week={week}
            unitSystem={unitSystem}
            canEdit={canEdit}
            onMove={onMove}
            seasonStart={plan.seasonStart}
            seasonEnd={plan.seasonEnd}
            zonePrescriptions={zonePrescriptions}
          />
        ))}
        <DragOverlay dropAnimation={null}>
          {activeSession ? <DragPreview session={activeSession} /> : null}
        </DragOverlay>
      </DndContext>

      {hiddenCount > 0 ? (
        <div className="flex flex-wrap items-center justify-center gap-2.5">
          <Button
            variant="outline"
            size="sm"
            onClick={() =>
              setVisibleCount((count) =>
                Math.min(plan.weeks.length, count + WEEK_BATCH),
              )
            }
          >
            Show {Math.min(hiddenCount, WEEK_BATCH)} more weeks
          </Button>
          <Button
            variant="ghost"
            size="sm"
            onClick={() => setVisibleCount(plan.weeks.length)}
          >
            Show all {plan.weeks.length} weeks
          </Button>
        </div>
      ) : null}
    </div>
  );
}

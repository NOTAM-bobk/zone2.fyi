"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import {
  ArrowLeft,
  CalendarPlus,
  ChevronRight,
  Clock,
  LoaderCircle,
  MessageSquare,
  Pencil,
  Plus,
  Trash2,
  UserMinus,
} from "lucide-react";
import { AthleteAvatar } from "@/components/app/athlete-avatar";
import { PageHeading } from "@/components/app/page-heading";
import { PlannedActivityForm } from "@/components/coach/planned-activity-form";
import { Button, buttonClassName } from "@/components/ui/button";
import { InlineAlert } from "@/components/ui/inline-alert";
import { MascotBadge } from "@/components/ui/mascot";
import {
  useCoachActivityNotes,
  useCoachEvents,
  useCoachOverview,
  useCoachRemoveAthlete,
  useDeleteCoachEvent,
  useSaveCoachActivityNote,
} from "@/hooks/use-coach";
import { useUnitSystem } from "@/hooks/use-unit-system";
import { formatDayLong, getEventTimeLabel } from "@/lib/calendar-format";
import { isValidDateKey } from "@/lib/date-keys";
import type {
  CoachPlannedEvent,
  CoachSharedActivityNote,
} from "@/lib/coach/types";
import {
  getEventCategoryLabel,
  getEventStartParts,
} from "@/lib/planning";
import { getSportLabel } from "@/lib/sports";
import { formatDistanceShort, formatDurationShort } from "@/lib/units";

function pageError(caught: unknown, fallback: string): string {
  return caught instanceof Error ? caught.message : fallback;
}

const COACH_NOTE_AUTOSAVE_DELAY_MS = 800;

type CoachNoteSaveState = "idle" | "saving" | "saved" | "error";

/** Autosaving note from the coach on an activity the athlete shared. */
function CoachNoteForm({
  athlete,
  note,
}: {
  athlete: string;
  note: CoachSharedActivityNote;
}) {
  const saveCoachNote = useSaveCoachActivityNote();
  const [draft, setDraft] = useState(note.coachNote ?? "");
  const [saveState, setSaveState] = useState<CoachNoteSaveState>("idle");
  const [error, setError] = useState<string | null>(null);
  const draftRef = useRef(draft);
  const savedRef = useRef((note.coachNote ?? "").trim());
  const timerRef = useRef<number | null>(null);
  const inFlightRef = useRef<Promise<boolean> | null>(null);
  const queuedRef = useRef<string | null>(null);
  const textareaId = `coach-note-${note.activityId}`;

  useEffect(
    () => () => {
      if (timerRef.current !== null) window.clearTimeout(timerRef.current);
    },
    [],
  );

  function persist(value: string): Promise<boolean> {
    if (value === savedRef.current) return Promise.resolve(true);
    const active = inFlightRef.current;
    if (active) {
      queuedRef.current = value;
      return active.then(() => savedRef.current === value);
    }
    const run = (async () => {
      let pending: string | null = value;
      while (pending !== null) {
        setSaveState("saving");
        try {
          await saveCoachNote.mutateAsync({
            athlete,
            activityId: note.activityId,
            note: pending,
            activityName: note.activityName,
            activityDate: note.activityDate,
          });
          savedRef.current = pending;
          setError(null);
          setSaveState("saved");
        } catch (caught) {
          setSaveState("error");
          setError(pageError(caught, "Could not save the note. Try again."));
          queuedRef.current = null;
          return false;
        }
        const queued = queuedRef.current;
        queuedRef.current = null;
        pending =
          queued !== null && queued !== savedRef.current ? queued : null;
      }
      return true;
    })();
    inFlightRef.current = run;
    return run.finally(() => {
      if (inFlightRef.current === run) inFlightRef.current = null;
    });
  }

  function handleChange(value: string) {
    setDraft(value);
    draftRef.current = value;
    if (timerRef.current !== null) {
      window.clearTimeout(timerRef.current);
      timerRef.current = null;
    }
    const trimmed = value.trim();
    if (!trimmed) {
      setSaveState("idle");
      setError(savedRef.current ? "Write a note first." : null);
      return;
    }
    setError(null);
    if (trimmed === savedRef.current) {
      setSaveState("idle");
      return;
    }
    setSaveState("idle");
    timerRef.current = window.setTimeout(() => {
      timerRef.current = null;
      void persist(trimmed);
    }, COACH_NOTE_AUTOSAVE_DELAY_MS);
  }

  function flushSave() {
    if (timerRef.current !== null) {
      window.clearTimeout(timerRef.current);
      timerRef.current = null;
    }
    const trimmed = draftRef.current.trim();
    if (!trimmed) {
      if (savedRef.current) setError("Write a note first.");
      return;
    }
    void persist(trimmed);
  }

  return (
    <div className="mt-3 border-t border-outline pt-3">
      <label
        htmlFor={textareaId}
        className="block text-[0.68rem] font-medium text-muted"
      >
        Your coaching note
      </label>
      <textarea
        id={textareaId}
        value={draft}
        onChange={(event) => handleChange(event.target.value)}
        onBlur={flushSave}
        rows={2}
        maxLength={4000}
        placeholder="Add a note for this activity. It shows on the athlete's activity page."
        className="mt-1 min-h-12 w-full resize-y rounded-none border-0 border-b border-outline-strong bg-transparent px-0 pb-2 text-sm leading-relaxed text-on-surface outline-none transition-colors duration-150 placeholder:text-faint focus:border-primary"
      />
      <div className="mt-1.5 flex flex-wrap items-center justify-between gap-x-3 gap-y-1">
        <p
          role="status"
          aria-live="polite"
          className="text-[0.68rem] text-muted"
        >
          {saveState === "saving"
            ? "Saving..."
            : saveState === "saved"
              ? "Saved. The athlete sees this on the activity page."
              : saveState === "error"
                ? "Not saved."
                : note.coachNote
                  ? "The athlete sees this on the activity page."
                  : "Saves as you type."}
        </p>
        {error ? (
          <p role="alert" className="text-[0.68rem] font-medium text-error">
            {error}
          </p>
        ) : null}
      </div>
    </div>
  );
}

function PlannedEventCard({
  planned,
  athleteName,
  confirming,
  deleting,
  onEdit,
  onAskDelete,
  onCancelDelete,
  onConfirmDelete,
}: {
  planned: CoachPlannedEvent;
  athleteName: string;
  confirming: boolean;
  deleting: boolean;
  onEdit: () => void;
  onAskDelete: () => void;
  onCancelDelete: () => void;
  onConfirmDelete: () => void;
}) {
  const unitSystem = useUnitSystem();
  const { event } = planned;
  const parts = getEventStartParts(event.startDateLocal);
  const dayLabel = parts ? formatDayLong(parts.date) : "Date not set";
  const timeLabel = getEventTimeLabel(event.startDateLocal) ?? "All day";
  const targets: string[] = [];
  if (event.plannedTimeSeconds !== null) {
    targets.push(formatDurationShort(event.plannedTimeSeconds));
  }
  if (event.plannedDistanceMeters !== null) {
    targets.push(formatDistanceShort(event.plannedDistanceMeters, unitSystem));
  }
  if (event.plannedLoad !== null) {
    targets.push(`${Math.round(event.plannedLoad)} load`);
  }

  return (
    <li className="rounded-2xl surface-3d p-4 shadow-panel">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0 flex-1">
          <div className="flex min-w-0 flex-wrap items-center gap-2">
            <h3 className="min-w-0 break-words text-sm font-semibold text-on-surface">
              {event.name}
            </h3>
            <span className="rounded-md border border-outline bg-surface-muted px-1.5 py-0.5 text-[0.68rem] font-medium leading-none text-muted">
              {getEventCategoryLabel(event.category)}
            </span>
          </div>
          <p className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs text-muted">
            <span className="inline-flex items-center gap-1">
              <Clock aria-hidden="true" className="size-3.5" strokeWidth={1.8} />
              {dayLabel} · {timeLabel}
            </span>
            {event.type ? <span>· {getSportLabel(event.type)}</span> : null}
          </p>
          {targets.length > 0 ? (
            <div className="mt-2 flex flex-wrap gap-1.5">
              {targets.map((target) => (
                <span
                  key={target}
                  className="tnum rounded-full bg-surface-container px-2.5 py-0.5 text-[0.7rem] font-semibold text-on-surface"
                >
                  {target}
                </span>
              ))}
            </div>
          ) : null}
          {event.description ? (
            <p className="mt-2 line-clamp-4 whitespace-pre-line rounded-xl bg-surface-container/45 px-3 py-2 text-xs leading-relaxed text-muted">
              {event.description}
            </p>
          ) : null}
        </div>

        <div className="flex shrink-0 flex-wrap items-center gap-1.5">
          {confirming ? (
            <>
              <Button
                variant="danger"
                size="sm"
                disabled={deleting}
                onClick={onConfirmDelete}
              >
                {deleting ? (
                  <LoaderCircle
                    aria-hidden="true"
                    className="size-3.5 animate-spin motion-reduce:animate-none"
                  />
                ) : null}
                {deleting ? "Removing..." : "Remove"}
              </Button>
              <Button
                variant="ghost"
                size="sm"
                disabled={deleting}
                onClick={onCancelDelete}
              >
                Keep
              </Button>
            </>
          ) : (
            <>
              <Button
                variant="outline"
                size="sm"
                onClick={onEdit}
                aria-label={`Edit ${event.name}`}
              >
                <Pencil aria-hidden="true" className="size-3.5" strokeWidth={1.8} />
                Edit
              </Button>
              <Button
                variant="ghost"
                size="sm"
                onClick={onAskDelete}
                aria-label={`Delete ${event.name}`}
              >
                <Trash2 aria-hidden="true" className="size-3.5" strokeWidth={1.8} />
                Delete
              </Button>
            </>
          )}
        </div>
      </div>

      {confirming ? (
        <p
          role="status"
          className="mt-3 rounded-xl border border-outline bg-surface-muted/60 px-3 py-2 text-xs leading-relaxed text-muted"
        >
          Remove &quot;{event.name}&quot; from {athleteName}&apos;s calendar?
          This cannot be undone.
        </p>
      ) : null}
    </li>
  );
}

/**
 * Coach view of one athlete: accept status, planned activities (add, edit,
 * remove), a direct message link, and removing the athlete.
 */
export function AthleteDetail({ athletePublicId }: { athletePublicId: string }) {
  const router = useRouter();
  const overviewQuery = useCoachOverview();
  const overview = overviewQuery.data ?? null;
  const athlete =
    overview?.athletes.find((item) => item.publicId === athletePublicId) ?? null;
  const accepted = athlete?.status === "accepted";
  const eventsQuery = useCoachEvents(accepted ? athletePublicId : null);
  const notesQuery = useCoachActivityNotes(accepted ? athletePublicId : null);
  const removeAthlete = useCoachRemoveAthlete();
  const deleteEvent = useDeleteCoachEvent();

  const [formState, setFormState] = useState<{
    open: boolean;
    editing: CoachPlannedEvent | null;
    nonce: number;
  }>({ open: false, editing: null, nonce: 0 });
  const [confirmRemove, setConfirmRemove] = useState(false);
  const [confirmEventId, setConfirmEventId] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);

  const events = eventsQuery.data ?? [];
  const sharedNotes = notesQuery.data ?? [];
  const removing = removeAthlete.isPending;
  const deleting = deleteEvent.isPending;

  function backLink() {
    return (
      <Link
        href="/athletes"
        className="inline-flex w-fit items-center gap-1.5 rounded-md text-sm font-medium text-muted transition-colors hover:text-on-surface focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
      >
        <ArrowLeft aria-hidden="true" className="size-4" strokeWidth={1.8} />
        Athletes
      </Link>
    );
  }

  function openCreate() {
    setConfirmEventId(null);
    setNotice(null);
    setActionError(null);
    setFormState((previous) => ({
      open: true,
      editing: null,
      nonce: previous.nonce + 1,
    }));
  }

  function openEdit(planned: CoachPlannedEvent) {
    setConfirmEventId(null);
    setNotice(null);
    setActionError(null);
    setFormState((previous) => ({
      open: true,
      editing: planned,
      nonce: previous.nonce + 1,
    }));
  }

  function closeForm() {
    setFormState((previous) => ({
      ...previous,
      open: false,
      editing: null,
    }));
  }

  function handleFormDone(message: string) {
    closeForm();
    setNotice(message);
  }

  async function handleRemoveAthlete() {
    if (!athlete || removing) return;
    setActionError(null);
    setNotice(null);
    try {
      await removeAthlete.mutateAsync({ id: athlete.id });
      router.push("/athletes");
    } catch (caught) {
      setActionError(
        pageError(caught, "Could not remove the athlete. Try again."),
      );
    }
  }

  async function handleDeleteEvent(planned: CoachPlannedEvent) {
    if (deleting) return;
    setActionError(null);
    setNotice(null);
    try {
      await deleteEvent.mutateAsync({ eventId: planned.id });
      setConfirmEventId(null);
      setNotice(`Removed "${planned.event.name}" from the calendar.`);
    } catch (caught) {
      setActionError(
        pageError(caught, "Could not remove the planned activity. Try again."),
      );
    }
  }

  if (overviewQuery.isPending && !overview) {
    return (
      <div aria-busy="true" aria-label="Loading athlete" className="space-y-4">
        <span className="skeleton block h-5 w-24 rounded" />
        <span className="skeleton block h-9 w-56 rounded-lg" />
        <span className="skeleton block h-40 w-full rounded-2xl" />
      </div>
    );
  }

  if (overviewQuery.isError && !overview) {
    return (
      <div className="space-y-4">
        {backLink()}
        <InlineAlert tone="error">
          {pageError(
            overviewQuery.error,
            "Could not load this athlete. Try again.",
          )}
        </InlineAlert>
        <Button
          variant="outline"
          onClick={() => void overviewQuery.refetch()}
          disabled={overviewQuery.isFetching}
        >
          {overviewQuery.isFetching ? "Trying again..." : "Try again"}
        </Button>
      </div>
    );
  }

  if (!athlete) {
    return (
      <div className="space-y-4">
        {backLink()}
        <div className="rounded-2xl border border-dashed border-outline bg-surface-muted/40 px-5 py-9 text-center">
          <MascotBadge pose="search" size={56} className="mx-auto" />
          <h1 className="display-title mt-3 text-2xl text-on-surface">
            Athlete not found
          </h1>
          <p className="mx-auto mt-1.5 max-w-sm text-sm leading-relaxed text-muted">
            This athlete is not on your list. They may have been removed, or the
            public ID is wrong.
          </p>
          <Link
            href="/athletes"
            className={buttonClassName({ variant: "outline", className: "mt-4" })}
          >
            Back to Athletes
          </Link>
        </div>
      </div>
    );
  }

  if (!accepted) {
    return (
      <div className="space-y-4">
        {backLink()}
        <PageHeading title={athlete.name}>
          <span className="inline-flex items-center gap-1 rounded-full border border-outline bg-surface-muted px-2.5 py-1 text-[0.7rem] font-medium text-muted">
            <Clock aria-hidden="true" className="size-3.5" strokeWidth={2} />
            Pending
          </span>
        </PageHeading>

        {actionError ? <InlineAlert tone="error">{actionError}</InlineAlert> : null}

        <section className="rounded-2xl border border-dashed border-outline bg-surface-muted/40 px-5 py-8 text-center">
          <MascotBadge pose="rest" size={56} className="mx-auto" />
          <h2 className="display-title mt-3 text-xl text-on-surface">
            Waiting for {athlete.name} to accept
          </h2>
          <p className="mx-auto mt-1.5 max-w-md text-sm leading-relaxed text-muted">
            You sent a coach request to{" "}
            <code className="rounded bg-surface-container px-1.5 py-0.5 font-mono text-[0.72rem] text-on-surface">
              {athlete.publicId}
            </code>
            . It stays pending until they accept. Then you can plan activities
            for their calendar and message them directly.
          </p>
          <div className="mt-4 flex flex-wrap justify-center gap-2">
            {confirmRemove ? (
              <>
                <Button
                  variant="danger"
                  disabled={removing}
                  onClick={() => void handleRemoveAthlete()}
                >
                  {removing ? (
                    <LoaderCircle
                      aria-hidden="true"
                      className="size-4 animate-spin motion-reduce:animate-none"
                    />
                  ) : null}
                  {removing ? "Cancelling..." : "Cancel request"}
                </Button>
                <Button
                  variant="outline"
                  disabled={removing}
                  onClick={() => setConfirmRemove(false)}
                >
                  Keep request
                </Button>
              </>
            ) : (
              <Button variant="outline" onClick={() => setConfirmRemove(true)}>
                Cancel request
              </Button>
            )}
          </div>
          {confirmRemove ? (
            <p className="mt-3 text-xs text-muted">
              {athlete.name} will no longer see a pending coach request.
            </p>
          ) : null}
        </section>
      </div>
    );
  }

  return (
    <div className="space-y-5">
      {backLink()}

      <PageHeading title={athlete.name}>
        <div className="flex flex-wrap items-center gap-2">
          <Link
            href={`/messages?source=mytempo&contact=${encodeURIComponent(athlete.publicId)}`}
            className={buttonClassName({ variant: "tonal" })}
          >
            <MessageSquare
              aria-hidden="true"
              className="size-4"
              strokeWidth={1.8}
            />
            Message
          </Link>
          <Button variant="outline" onClick={() => setConfirmRemove(true)}>
            <UserMinus
              aria-hidden="true"
              className="size-4"
              strokeWidth={1.8}
            />
            Remove athlete
          </Button>
        </div>
      </PageHeading>

      <div className="flex flex-wrap items-center gap-3">
        <AthleteAvatar name={athlete.name} size="md" />
        <div className="min-w-0">
          <p className="flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-muted">
            <span>Public ID</span>
            <code className="rounded bg-surface-container px-1.5 py-0.5 font-mono text-[0.72rem] font-semibold tracking-wide text-on-surface">
              {athlete.publicId}
            </code>
            <span className="inline-flex items-center rounded-full border border-[color-mix(in_oklab,var(--data)_35%,transparent)] bg-data-soft px-2 py-0.5 text-[0.68rem] font-medium text-on-surface">
              Accepted
            </span>
          </p>
          <p className="mt-1 text-xs leading-relaxed text-muted">
            Planned activities you add show on their calendar and say they are
            from you.
          </p>
        </div>
      </div>

      {notice ? (
        <p
          role="status"
          className="rounded-xl border border-[color-mix(in_oklab,var(--data)_30%,transparent)] bg-data-soft px-3.5 py-2.5 text-sm text-on-surface"
        >
          {notice}
        </p>
      ) : null}
      {actionError ? <InlineAlert tone="error">{actionError}</InlineAlert> : null}

      {confirmRemove ? (
        <div className="rounded-2xl border border-[color-mix(in_oklab,var(--error)_30%,transparent)] bg-error-surface px-4 py-3.5 text-on-error-surface">
          <p className="text-sm font-semibold">Remove {athlete.name}?</p>
          <p className="mt-0.5 text-xs leading-relaxed">
            This also removes the planned activities you added for them from
            their calendar. This cannot be undone.
          </p>
          <div className="mt-3 flex flex-wrap gap-2">
            <Button
              variant="danger"
              size="sm"
              disabled={removing}
              onClick={() => void handleRemoveAthlete()}
            >
              {removing ? (
                <LoaderCircle
                  aria-hidden="true"
                  className="size-3.5 animate-spin motion-reduce:animate-none"
                />
              ) : null}
              {removing ? "Removing..." : "Remove athlete"}
            </Button>
            <Button
              variant="outline"
              size="sm"
              disabled={removing}
              onClick={() => setConfirmRemove(false)}
            >
              Keep athlete
            </Button>
          </div>
        </div>
      ) : null}

      <section aria-labelledby="shared-notes-heading" className="space-y-3">
        <div className="flex items-baseline gap-2">
          <h2
            id="shared-notes-heading"
            className="display-title text-[1.25rem] text-on-surface"
          >
            Shared activity notes
          </h2>
          <span className="tnum text-xs font-medium text-muted">
            {sharedNotes.length}
          </span>
        </div>
        {notesQuery.isPending ? (
          <div aria-busy="true" aria-label="Loading shared notes" className="space-y-2.5">
            <span className="skeleton block h-28 w-full rounded-2xl" />
          </div>
        ) : notesQuery.isError ? (
          <p className="text-xs leading-relaxed text-muted">
            Shared activity notes could not load. Try again later.
          </p>
        ) : sharedNotes.length > 0 ? (
          <ul className="space-y-3">
            {sharedNotes.map((note) => {
              const dayText = note.activityDate.slice(0, 10);
              const dateLabel = isValidDateKey(dayText)
                ? formatDayLong(dayText)
                : null;
              return (
                <li
                  key={note.activityId}
                  className="rounded-2xl surface-3d px-4 py-4 shadow-panel sm:px-5"
                >
                  <div className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1">
                    <Link
                      href={`/activities/${encodeURIComponent(note.activityId)}`}
                      className="group inline-flex min-w-0 items-center gap-1 rounded-md text-sm font-semibold text-on-surface focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
                    >
                      <span className="min-w-0 break-words underline-offset-4 group-hover:underline">
                        {note.activityName || "Activity"}
                      </span>
                      <ChevronRight
                        aria-hidden="true"
                        className="size-3.5 shrink-0 text-muted transition-colors group-hover:text-on-surface"
                        strokeWidth={1.8}
                      />
                    </Link>
                    {dateLabel ? (
                      <span className="tnum shrink-0 text-xs text-muted">
                        {dateLabel}
                      </span>
                    ) : null}
                  </div>
                  <p className="mt-2.5 whitespace-pre-line border-l-2 border-outline-strong pl-3 text-sm leading-relaxed text-on-surface">
                    {note.note}
                  </p>
                  <CoachNoteForm
                    key={note.activityId}
                    athlete={athletePublicId}
                    note={note}
                  />
                </li>
              );
            })}
          </ul>
        ) : (
          <p className="rounded-xl border border-dashed border-outline bg-surface-muted/40 px-4 py-4 text-xs leading-relaxed text-muted">
            {athlete.name} has not shared any activity notes with you yet.
          </p>
        )}
      </section>

      <section aria-labelledby="planned-activities-heading" className="space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <h2
              id="planned-activities-heading"
              className="display-title text-[1.25rem] text-on-surface"
            >
              Planned activities
            </h2>
            <span className="tnum rounded-full bg-surface-container px-2.5 py-1 text-xs font-semibold text-muted">
              {events.length}
            </span>
          </div>
          {formState.open ? null : (
            <Button onClick={openCreate}>
              <Plus aria-hidden="true" className="size-4" strokeWidth={2} />
              Add planned activity
            </Button>
          )}
        </div>

        {formState.open ? (
          <PlannedActivityForm
            key={`${formState.editing?.id ?? "new"}-${formState.nonce}`}
            athletePublicId={athletePublicId}
            athleteName={athlete.name}
            editing={formState.editing}
            onDone={handleFormDone}
            onCancel={closeForm}
          />
        ) : null}

        {eventsQuery.isPending ? (
          <div aria-busy="true" aria-label="Loading planned activities" className="space-y-2.5">
            {[0, 1].map((item) => (
              <span key={item} className="skeleton block h-24 w-full rounded-2xl" />
            ))}
          </div>
        ) : eventsQuery.isError ? (
          <div className="space-y-3">
            <InlineAlert tone="error">
              {pageError(
                eventsQuery.error,
                "Could not load planned activities. Try again.",
              )}
            </InlineAlert>
            <Button
              variant="outline"
              size="sm"
              onClick={() => void eventsQuery.refetch()}
              disabled={eventsQuery.isFetching}
            >
              {eventsQuery.isFetching ? "Trying again..." : "Try again"}
            </Button>
          </div>
        ) : events.length > 0 ? (
          <ul className="space-y-2.5">
            {events.map((planned) => (
              <PlannedEventCard
                key={planned.id}
                planned={planned}
                athleteName={athlete.name}
                confirming={confirmEventId === planned.id}
                deleting={deleting}
                onEdit={() => openEdit(planned)}
                onAskDelete={() => setConfirmEventId(planned.id)}
                onCancelDelete={() => setConfirmEventId(null)}
                onConfirmDelete={() => void handleDeleteEvent(planned)}
              />
            ))}
          </ul>
        ) : formState.open ? null : (
          <div className="rounded-2xl border border-dashed border-outline bg-surface-muted/40 px-5 py-8 text-center">
            <MascotBadge pose="plan" size={52} className="mx-auto" />
            <p className="mt-3 text-sm font-semibold text-on-surface">
              No planned activities yet
            </p>
            <p className="mx-auto mt-1 max-w-sm text-xs leading-relaxed text-muted">
              Add a session, race, or note for {athlete.name}. It shows on their
              calendar right away with your name on it.
            </p>
            <Button className="mt-3.5" size="sm" onClick={openCreate}>
              <CalendarPlus
                aria-hidden="true"
                className="size-4"
                strokeWidth={2}
              />
              Add planned activity
            </Button>
          </div>
        )}
      </section>
    </div>
  );
}

"use client";

import {
  useEffect,
  useId,
  useRef,
  type CSSProperties,
  type MouseEvent,
} from "react";
import { CalendarDays, ChevronRight, X } from "lucide-react";
import {
  EVENT_TYPE_GROUPS,
  EVENT_TYPE_META,
  toneTile,
} from "@/components/calendar/event-type-meta";
import { formatDayLong } from "@/lib/calendar-format";
import type { DateKey } from "@/lib/date-keys";
import {
  EVENT_CATEGORY_OPTIONS,
  type PlannedEventCategory,
} from "@/lib/planning";

const LABELS = new Map(
  EVENT_CATEGORY_OPTIONS.map((option) => [option.value, option.label]),
);

function labelFor(category: PlannedEventCategory): string {
  return LABELS.get(category) ?? category;
}

const OPTION_BASE =
  "group relative flex w-full min-w-0 rounded-2xl border border-outline bg-surface text-left shadow-[0_1px_0_rgb(0_0_0/0.02)] transition-[border-color,background-color,box-shadow,transform] duration-150 hover:border-[color-mix(in_oklab,var(--type-tone)_45%,var(--outline))] hover:bg-[color-mix(in_oklab,var(--type-tone)_4%,var(--surface))] hover:shadow-[0_6px_18px_-10px_color-mix(in_oklab,var(--type-tone)_55%,transparent)] active:scale-[0.985] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring";

function TypeIcon({
  category,
  size = "md",
}: {
  category: PlannedEventCategory;
  size?: "md" | "lg";
}) {
  const Icon = EVENT_TYPE_META[category].icon;
  return (
    <span
      aria-hidden="true"
      style={{ background: toneTile(size === "lg" ? 16 : 14) }}
      className={
        size === "lg"
          ? "grid size-12 shrink-0 place-items-center rounded-2xl text-[var(--type-tone)] ring-1 ring-inset ring-[color-mix(in_oklab,var(--type-tone)_18%,transparent)]"
          : "grid size-9 shrink-0 place-items-center rounded-xl text-[var(--type-tone)] ring-1 ring-inset ring-[color-mix(in_oklab,var(--type-tone)_16%,transparent)]"
      }
    >
      <Icon
        className={size === "lg" ? "size-[1.35rem]" : "size-[1.05rem]"}
        strokeWidth={1.9}
      />
    </span>
  );
}

/**
 * First step of adding an event: pick the type. The chosen type opens the
 * event editor with that type already selected.
 */
export function EventTypePicker({
  date,
  onPick,
  onClose,
}: {
  date: DateKey;
  onPick: (category: PlannedEventCategory) => void;
  onClose: () => void;
}) {
  const dialogRef = useRef<HTMLDialogElement>(null);
  const firstOptionRef = useRef<HTMLButtonElement>(null);
  const titleId = useId();

  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) return;
    if (!dialog.open) dialog.showModal();
    const previousOverflow = document.documentElement.style.overflow;
    document.documentElement.style.overflow = "hidden";
    (firstOptionRef.current ?? dialog).focus();
    return () => {
      if (dialog.open) dialog.close();
      document.documentElement.style.overflow = previousOverflow;
    };
  }, []);

  function toneStyle(category: PlannedEventCategory): CSSProperties {
    return { "--type-tone": EVENT_TYPE_META[category].tone } as CSSProperties;
  }

  return (
    <dialog
      ref={dialogRef}
      className="sheet-dialog"
      aria-labelledby={titleId}
      tabIndex={-1}
      onCancel={(event) => {
        event.preventDefault();
        onClose();
      }}
      onClick={(event: MouseEvent<HTMLDialogElement>) => {
        if (event.target === event.currentTarget) onClose();
      }}
    >
      <div className="pointer-events-none flex h-full w-full items-end justify-center sm:items-center sm:p-6">
        <div className="sheet-panel pointer-events-auto flex max-h-[92dvh] w-full min-w-0 max-w-[34rem] flex-col overflow-hidden rounded-t-[1.75rem] border border-outline bg-surface text-on-surface shadow-panel sm:max-h-[88dvh] sm:rounded-[1.75rem]">
          <div
            aria-hidden="true"
            className="mx-auto mt-2.5 h-1 w-10 shrink-0 rounded-full bg-outline-strong sm:hidden"
          />
          <div className="flex items-start justify-between gap-4 px-5 pb-3 pt-4 sm:px-6 sm:pt-6">
            <div className="min-w-0">
              <p className="inline-flex items-center gap-1.5 rounded-full border border-outline bg-surface-muted px-2.5 py-1 text-[0.72rem] font-medium text-muted">
                <CalendarDays aria-hidden="true" className="size-3.5" strokeWidth={1.9} />
                <span className="truncate">{formatDayLong(date)}</span>
              </p>
              <h2
                id={titleId}
                className="display-title mt-2.5 text-[1.5rem] leading-tight text-on-surface"
              >
                Add to your calendar
              </h2>
            </div>
            <button
              type="button"
              onClick={onClose}
              aria-label="Close event type picker"
              className="grid size-9 shrink-0 place-items-center rounded-full bg-surface-muted text-muted transition-colors hover:bg-surface-high hover:text-on-surface focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
            >
              <X aria-hidden="true" className="size-4" strokeWidth={2} />
            </button>
          </div>

          <div className="sheet-scroll min-h-0 flex-1 px-5 pb-[calc(1.25rem+env(safe-area-inset-bottom))] pt-2 sm:px-6 sm:pb-6">
            <div className="space-y-6">
              {EVENT_TYPE_GROUPS.map((group) => (
                <section key={group.id} aria-labelledby={`${titleId}-${group.id}`}>
                  <h3
                    id={`${titleId}-${group.id}`}
                    className="mb-2.5 text-[0.7rem] font-semibold uppercase tracking-[0.08em] text-muted"
                  >
                    {group.label}
                  </h3>

                  {group.id === "training" ? (
                    <ul className="grid grid-cols-2 gap-2.5">
                      {group.categories.map((category, index) => {
                        const meta = EVENT_TYPE_META[category];
                        const featured = index === 0;
                        return (
                          <li key={category} className={featured ? "col-span-2" : undefined}>
                            <button
                              ref={featured ? firstOptionRef : undefined}
                              type="button"
                              onClick={() => onPick(category)}
                              style={toneStyle(category)}
                              className={
                                featured
                                  ? `${OPTION_BASE} items-center gap-3.5 p-3.5`
                                  : `${OPTION_BASE} h-full flex-col items-start gap-2.5 p-3.5`
                              }
                            >
                              <TypeIcon category={category} size={featured ? "lg" : "md"} />
                              <span className="min-w-0 flex-1">
                                <span className="block text-[0.95rem] font-semibold leading-tight text-on-surface">
                                  {labelFor(category)}
                                </span>
                                <span className="mt-1 block text-xs leading-snug text-muted">
                                  {meta.description}
                                </span>
                              </span>
                              {featured ? (
                                <ChevronRight
                                  aria-hidden="true"
                                  className="size-4 shrink-0 text-muted transition-transform duration-150 group-hover:translate-x-0.5 group-hover:text-on-surface"
                                />
                              ) : null}
                            </button>
                          </li>
                        );
                      })}
                    </ul>
                  ) : group.id === "races" ? (
                    <ul className="grid grid-cols-3 gap-2.5">
                      {group.categories.map((category) => {
                        const meta = EVENT_TYPE_META[category];
                        return (
                          <li key={category}>
                            <button
                              type="button"
                              onClick={() => onPick(category)}
                              style={toneStyle(category)}
                              className={`${OPTION_BASE} h-full flex-col items-center gap-2 px-2 py-3.5 text-center`}
                            >
                              <TypeIcon category={category} />
                              <span className="block min-w-0">
                                <span className="block text-sm font-semibold leading-tight text-on-surface">
                                  {labelFor(category)}
                                </span>
                                <span className="mt-0.5 block text-[0.7rem] font-medium leading-tight text-[color-mix(in_oklab,var(--type-tone)_70%,var(--muted))]">
                                  {meta.short}
                                </span>
                              </span>
                            </button>
                          </li>
                        );
                      })}
                    </ul>
                  ) : (
                    <ul className="grid grid-cols-2 gap-2.5 sm:grid-cols-4">
                      {group.categories.map((category) => {
                        const meta = EVENT_TYPE_META[category];
                        return (
                          <li key={category}>
                            <button
                              type="button"
                              onClick={() => onPick(category)}
                              style={toneStyle(category)}
                              title={meta.description}
                              className={`${OPTION_BASE} h-full items-center gap-2.5 p-2.5 sm:flex-col sm:items-start sm:gap-2 sm:p-3`}
                            >
                              <TypeIcon category={category} />
                              <span className="min-w-0 truncate text-sm font-semibold text-on-surface">
                                {labelFor(category)}
                              </span>
                            </button>
                          </li>
                        );
                      })}
                    </ul>
                  )}
                </section>
              ))}
            </div>
          </div>
        </div>
      </div>
    </dialog>
  );
}

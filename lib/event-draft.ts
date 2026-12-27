import { z } from "zod";
import { isValidDateKey } from "@/lib/date-keys";
import {
  EVENT_CATEGORY_OPTIONS,
  EVENT_REPEAT_OPTIONS,
  type EventFormValues,
  type PlannedEventCategory,
  type EventRepeatFrequency,
} from "@/lib/planning";

/**
 * New-event drafts live in this browser so a refresh or accidental tab close
 * keeps the form. The schema is strict so old or hand-edited values can never
 * reach the editor's validation rules.
 */
export const EVENT_DRAFT_STORAGE_KEY = "splitline:event-draft:v1";

const categoryValues = EVENT_CATEGORY_OPTIONS.map((option) => option.value) as [
  PlannedEventCategory,
  ...PlannedEventCategory[],
];
const repeatValues = EVENT_REPEAT_OPTIONS.map((option) => option.value) as [
  EventRepeatFrequency,
  ...EventRepeatFrequency[],
];

const eventFormValuesSchema = z
  .object({
    category: z.enum(categoryValues),
    type: z.string().max(80),
    name: z.string().max(400),
    description: z.string().max(4_000),
    startDate: z.string().refine(isValidDateKey, "Choose a valid date."),
    startTime: z.string().max(12),
    allDay: z.boolean(),
    endDate: z.string().max(12),
    durationMinutes: z.string().max(32),
    distance: z.string().max(32),
    load: z.string().max(32),
    repeat: z.enum(repeatValues),
    repeatUntil: z.string().max(12),
  })
  .strict();

const eventDraftSchema = z
  .object({
    version: z.literal(1),
    values: eventFormValuesSchema,
    syncEnabled: z
      .object({
        googleCalendar: z.boolean(),
        intervals: z.boolean(),
      })
      .strict(),
  })
  .strict();

export type EventDraftSyncTargets = {
  googleCalendar: boolean;
  intervals: boolean;
};

export type EventDraft = {
  values: EventFormValues;
  syncEnabled: EventDraftSyncTargets;
};

function resolveStorage(storage?: Storage | null): Storage | null {
  if (storage !== undefined) return storage;
  try {
    return typeof window !== "undefined" ? window.localStorage : null;
  } catch {
    return null;
  }
}

/** Read a saved new-event draft. Invalid or unreadable data is removed. */
export function loadEventDraft(storage?: Storage | null): EventDraft | null {
  const store = resolveStorage(storage);
  if (!store) return null;
  let parsedJson: unknown;
  try {
    const raw = store.getItem(EVENT_DRAFT_STORAGE_KEY);
    if (!raw) return null;
    parsedJson = JSON.parse(raw);
  } catch {
    return null;
  }
  const parsed = eventDraftSchema.safeParse(parsedJson);
  if (!parsed.success) {
    clearEventDraft(store);
    return null;
  }
  return {
    values: { ...parsed.data.values },
    syncEnabled: { ...parsed.data.syncEnabled },
  };
}

/** Save the draft. Storage failures (private mode, full quota) are ignored. */
export function saveEventDraft(
  draft: EventDraft,
  storage?: Storage | null,
): void {
  const store = resolveStorage(storage);
  if (!store) return;
  try {
    store.setItem(
      EVENT_DRAFT_STORAGE_KEY,
      JSON.stringify({ version: 1, ...draft }),
    );
  } catch {
    // The form still works without a draft; do not interrupt typing.
  }
}

/** Remove the draft after Cancel or a successful save. */
export function clearEventDraft(storage?: Storage | null): void {
  const store = resolveStorage(storage);
  if (!store) return;
  try {
    store.removeItem(EVENT_DRAFT_STORAGE_KEY);
  } catch {
    // Nothing else to do when storage is unavailable.
  }
}

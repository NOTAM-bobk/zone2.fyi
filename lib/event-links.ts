import { z } from "zod";
import {
  getActivityDateKey,
  getEventCoveredDays,
  getEventLastDay,
  getEventStartKey,
} from "@/lib/calendar";
import { diffDays, type DateKey } from "@/lib/date-keys";
import type {
  ActivityDetail,
  ActivitySummary,
  CalendarEventSummary,
} from "@/lib/intervals/types";
import { buildComplianceLinks } from "@/lib/planning";
import { getSportGroup } from "@/lib/sports";
import {
  formatDistanceShort,
  formatDurationShort,
  type UnitSystem,
} from "@/lib/units";

/**
 * Links the athlete made between a planned calendar event and a completed
 * activity. They live in this browser only and are applied before compliance
 * is computed, so an explicit link wins over automatic matching.
 */
export const EVENT_ACTIVITY_LINKS_STORAGE_KEY = "splitline:event-links:v1";
export const EVENT_ACTIVITY_LINKS_CHANGE_EVENT = "splitline:event-links-changed";
export const MAX_EVENT_ACTIVITY_LINKS = 300;
export const MAX_EVENT_LINK_DAY_GAP = 7;

const eventActivityLinkSchema = z.object({
  eventId: z.string().trim().min(1).max(80),
  activityId: z.string().trim().min(1).max(160),
});

export type EventActivityLink = z.infer<typeof eventActivityLinkSchema>;

/** Read links from localStorage text. Bad entries are dropped. */
export function parseEventActivityLinks(
  raw: string | null,
): EventActivityLink[] {
  if (!raw) return [];
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return [];
  }
  if (!Array.isArray(parsed)) return [];

  const links: EventActivityLink[] = [];
  const seenEvents = new Set<string>();
  const seenActivities = new Set<string>();
  for (const item of parsed) {
    if (links.length >= MAX_EVENT_ACTIVITY_LINKS) break;
    const result = eventActivityLinkSchema.safeParse(item);
    if (!result.success) continue;
    const { eventId, activityId } = result.data;
    if (seenEvents.has(eventId) || seenActivities.has(activityId)) continue;
    seenEvents.add(eventId);
    seenActivities.add(activityId);
    links.push({ eventId, activityId });
  }
  return links;
}

export function serializeEventActivityLinks(
  links: readonly EventActivityLink[],
): string {
  return JSON.stringify(links.slice(0, MAX_EVENT_ACTIVITY_LINKS));
}

/**
 * Apply manual links to activity summaries before compliance runs. The linked
 * activity points at its event; an intervals.icu compliance value belongs to
 * the old pairing, so it is cleared.
 */
export function applyEventActivityLinks(
  activities: readonly ActivitySummary[],
  events: readonly CalendarEventSummary[],
  links: readonly EventActivityLink[],
): ActivitySummary[] {
  if (links.length === 0) return [...activities];
  const eventIds = new Set(events.map((event) => event.id));
  const eventByActivity = new Map<string, string>();
  for (const link of links) {
    if (!eventIds.has(link.eventId)) continue;
    eventByActivity.set(link.activityId, link.eventId);
  }
  if (eventByActivity.size === 0) return [...activities];
  return activities.map((activity) => {
    const eventId = eventByActivity.get(activity.id);
    if (!eventId) return activity;
    if (activity.pairedEventId === eventId) return activity;
    return { ...activity, pairedEventId: eventId, compliance: null };
  });
}

export type LinkedEventSource = "manual" | "paired" | "matched";

export type LinkedActivityEvent = {
  event: CalendarEventSummary;
  source: LinkedEventSource;
};

/**
 * Find the planned event for one activity: an explicit link first, then the
 * intervals.icu pairing, then the closest same-day match used by the calendar.
 */
export function findLinkedEventForActivity(input: {
  events: readonly CalendarEventSummary[];
  activities: readonly ActivitySummary[];
  activityId: string;
  pairedEventId?: string | null;
  todayKey: DateKey;
  links?: readonly EventActivityLink[];
}): LinkedActivityEvent | null {
  const {
    events,
    activities,
    activityId,
    pairedEventId = null,
    todayKey,
    links = [],
  } = input;
  if (events.length === 0) return null;
  const byId = new Map(events.map((event) => [event.id, event]));

  const manual = links.find((link) => link.activityId === activityId);
  if (manual) {
    const event = byId.get(manual.eventId);
    return event ? { event, source: "manual" } : null;
  }
  if (pairedEventId) {
    const event = byId.get(pairedEventId);
    if (event) return { event, source: "paired" };
  }

  const linkedActivities = applyEventActivityLinks(
    activities,
    events,
    links,
  );
  const compliance = buildComplianceLinks(events, linkedActivities, todayKey);
  for (const [eventId, link] of compliance) {
    if (!link.activities.some((activity) => activity.id === activityId)) {
      continue;
    }
    const event = byId.get(eventId);
    if (event) return { event, source: "matched" };
  }
  return null;
}

/** Minimal activity summary used to match an open activity detail page. */
export function activitySummaryFromDetail(
  detail: ActivityDetail,
): ActivitySummary {
  return {
    id: detail.id,
    name: detail.name,
    startDateLocal: detail.startDateLocal,
    startDate: detail.startDate,
    type: detail.type,
    distanceMeters: detail.distanceMeters,
    movingTimeSeconds: detail.movingTimeSeconds,
    elevationGainMeters: detail.elevationGainMeters,
    averageSpeedMps: detail.averageSpeedMps,
    averageHeartRate: detail.averageHeartRate,
    averageWatts: detail.averageWatts,
    trainingLoad: detail.trainingLoad,
    limited: detail.limited,
    pairedEventId: detail.pairedEventId ?? null,
    compliance: null,
  };
}

export type EventActivityCandidate = {
  activity: ActivitySummary;
  /** Days from the event, 0 when the activity falls on a day the event covers. */
  dayGap: number;
  sameSport: boolean;
};

/**
 * Activities near an event, closest day first, then same sport, then newest.
 * Limited entries are skipped because they have no usable targets.
 */
export function getEventActivityCandidates(
  event: CalendarEventSummary,
  activities: readonly ActivitySummary[],
  options: {
    maxDayGap?: number;
    excludeActivityId?: string | null;
    limit?: number;
  } = {},
): EventActivityCandidate[] {
  const maxDayGap = options.maxDayGap ?? MAX_EVENT_LINK_DAY_GAP;
  const limit = options.limit ?? 8;
  const excludeActivityId = options.excludeActivityId ?? null;
  const start = getEventStartKey(event);
  const last = getEventLastDay(event);
  if (!start || !last) return [];
  const covered = new Set(getEventCoveredDays(event));
  const eventGroup = event.type ? getSportGroup(event.type) : null;

  const candidates: EventActivityCandidate[] = [];
  for (const activity of activities) {
    if (activity.limited || activity.id === excludeActivityId) continue;
    const day = getActivityDateKey(activity);
    if (!day) continue;
    let dayGap: number;
    if (covered.has(day)) dayGap = 0;
    else if (day < start) dayGap = diffDays(start, day);
    else dayGap = diffDays(day, last);
    if (dayGap > maxDayGap) continue;
    candidates.push({
      activity,
      dayGap,
      sameSport:
        eventGroup !== null && getSportGroup(activity.type) === eventGroup,
    });
  }

  candidates.sort((a, b) => {
    if (a.dayGap !== b.dayGap) return a.dayGap - b.dayGap;
    if (a.sameSport !== b.sameSport) return a.sameSport ? -1 : 1;
    const left = a.activity.startDateLocal ?? a.activity.startDate ?? "";
    const right = b.activity.startDateLocal ?? b.activity.startDate ?? "";
    const byTime = right.localeCompare(left);
    if (byTime !== 0) return byTime;
    return a.activity.id.localeCompare(b.activity.id);
  });

  return candidates.slice(0, limit);
}

export type PlannedVsActualRow = {
  label: string;
  actual: string;
  planned: string;
  percent: number | null;
};

export type PlannedVsActual = {
  event: CalendarEventSummary;
  eventName: string;
  rows: PlannedVsActualRow[];
};

function ratioPercent(actual: number, planned: number): number | null {
  if (!(planned > 0) || !Number.isFinite(actual)) return null;
  return Math.round((actual / planned) * 100);
}

/**
 * Compare an activity with its planned event targets. Rows appear only when
 * both the plan and the activity have that value.
 */
export function buildPlannedVsActual(
  detail: ActivityDetail,
  event: CalendarEventSummary,
  unitSystem: UnitSystem,
): PlannedVsActual {
  const rows: PlannedVsActualRow[] = [];

  const plannedDistance = event.plannedDistanceMeters;
  if (
    plannedDistance !== null &&
    plannedDistance > 0 &&
    detail.distanceMeters !== null &&
    detail.distanceMeters > 0
  ) {
    rows.push({
      label: "Distance",
      actual: formatDistanceShort(detail.distanceMeters, unitSystem),
      planned: formatDistanceShort(plannedDistance, unitSystem),
      percent: ratioPercent(detail.distanceMeters, plannedDistance),
    });
  }

  const plannedTime = event.plannedTimeSeconds;
  if (
    plannedTime !== null &&
    plannedTime > 0 &&
    detail.movingTimeSeconds !== null &&
    detail.movingTimeSeconds > 0
  ) {
    rows.push({
      label: "Time",
      actual: formatDurationShort(detail.movingTimeSeconds),
      planned: formatDurationShort(plannedTime),
      percent: ratioPercent(detail.movingTimeSeconds, plannedTime),
    });
  }

  const plannedLoad = event.plannedLoad;
  if (
    plannedLoad !== null &&
    plannedLoad > 0 &&
    detail.trainingLoad !== null &&
    detail.trainingLoad > 0
  ) {
    rows.push({
      label: "Load",
      actual: String(Math.round(detail.trainingLoad)),
      planned: String(Math.round(plannedLoad)),
      percent: ratioPercent(detail.trainingLoad, plannedLoad),
    });
  }

  return { event, eventName: event.name, rows };
}

import {
  ACCOUNT_DATA_SECTIONS,
  type AccountDataSection,
} from "@/lib/account/data";
import { CUSTOM_METRICS_CHANGE_EVENT, CUSTOM_METRICS_STORAGE_KEY } from "@/lib/activity-files/custom-metrics";
import { ACTIVITY_LAYOUT_CHANGE_EVENT, ACTIVITY_LAYOUT_STORAGE_KEY } from "@/lib/activity-layout";
import { ANNUAL_PLAN_CHANGE_EVENT, ANNUAL_PLAN_STORAGE_KEY } from "@/lib/annual-plan";
import { AUTOMATION_STORAGE_KEY } from "@/lib/automation";
import { BRAIN_STORAGE_KEY } from "@/lib/brain";
import { IMPORTED_CALENDAR_CHANGE_EVENT, IMPORTED_CALENDAR_STORAGE_KEY } from "@/lib/calendar-import";
import { ACTIVITY_LAPS_CHANGE_EVENT, ACTIVITY_LAPS_STORAGE_KEY } from "@/lib/custom-laps";
import { DASHBOARD_CHANGE_EVENT, DASHBOARD_STORAGE_KEY } from "@/lib/dashboard";
import { EVENT_ACTIVITY_LINKS_CHANGE_EVENT, EVENT_ACTIVITY_LINKS_STORAGE_KEY } from "@/lib/event-links";
import { GEAR_CHANGE_EVENT, GEAR_STORAGE_KEY } from "@/lib/gear";
import {
  parsePreferences,
  PREFERENCES_STORAGE_KEY,
  type Preferences,
} from "@/lib/prefs";
import { PROGRESS_STORAGE_KEY } from "@/lib/progress/ledger";
import { ROUTE_OVERRIDES_CHANGE_EVENT, ROUTE_OVERRIDES_STORAGE_KEY } from "@/lib/route-overrides";
import { SAVED_ACTIVITIES_CHANGE_EVENT, SAVED_ACTIVITIES_STORAGE_KEY } from "@/lib/saved-activities";
import { STREAM_ZONE_EVENT, STREAM_ZONE_STORAGE_KEY } from "@/lib/stream-zones";
import { WORKOUT_LIBRARY_CHANGE_EVENT, WORKOUT_LIBRARY_STORAGE_KEY } from "@/lib/workout-library";
import { ACCOUNT_SYNC_META_STORAGE_KEY } from "@/lib/account/sync";

/**
 * Local storage keys synced to the signed-in zone2 account. Gear, custom HR
 * zones (inside settings), saved workouts, stream zones, dashboard layout,
 * and the other athlete-made lists follow the account to every device.
 */
export const ACCOUNT_SYNC_STORAGE_KEYS: Record<AccountDataSection, string> = {
  settings: PREFERENCES_STORAGE_KEY,
  progress: PROGRESS_STORAGE_KEY,
  brain: BRAIN_STORAGE_KEY,
  automation: AUTOMATION_STORAGE_KEY,
  customMetrics: CUSTOM_METRICS_STORAGE_KEY,
  gear: GEAR_STORAGE_KEY,
  workoutLibrary: WORKOUT_LIBRARY_STORAGE_KEY,
  streamZones: STREAM_ZONE_STORAGE_KEY,
  savedActivities: SAVED_ACTIVITIES_STORAGE_KEY,
  dashboard: DASHBOARD_STORAGE_KEY,
  routeOverrides: ROUTE_OVERRIDES_STORAGE_KEY,
  annualPlan: ANNUAL_PLAN_STORAGE_KEY,
  eventLinks: EVENT_ACTIVITY_LINKS_STORAGE_KEY,
  customLaps: ACTIVITY_LAPS_STORAGE_KEY,
  activityLayout: ACTIVITY_LAYOUT_STORAGE_KEY,
  importedCalendar: IMPORTED_CALENDAR_STORAGE_KEY,
};

/** Same-tab events dispatched when each local store changes. */
export const ACCOUNT_SYNC_EVENTS: Record<AccountDataSection, string> = {
  settings: "splitline:preferences-changed",
  progress: "splitline:progress-changed",
  brain: "mytempo:athlete-brain-changed",
  automation: "mytempo:automation-changed",
  customMetrics: CUSTOM_METRICS_CHANGE_EVENT,
  gear: GEAR_CHANGE_EVENT,
  workoutLibrary: WORKOUT_LIBRARY_CHANGE_EVENT,
  streamZones: STREAM_ZONE_EVENT,
  savedActivities: SAVED_ACTIVITIES_CHANGE_EVENT,
  dashboard: DASHBOARD_CHANGE_EVENT,
  routeOverrides: ROUTE_OVERRIDES_CHANGE_EVENT,
  annualPlan: ANNUAL_PLAN_CHANGE_EVENT,
  eventLinks: EVENT_ACTIVITY_LINKS_CHANGE_EVENT,
  customLaps: ACTIVITY_LAPS_CHANGE_EVENT,
  activityLayout: ACTIVITY_LAYOUT_CHANGE_EVENT,
  importedCalendar: IMPORTED_CALENDAR_CHANGE_EVENT,
};

/**
 * Settings to keep on this device when the signed-in account's saved copy
 * loads. The server copy wins for every field except account mode: the mode
 * is picked on this device and must survive a reload.
 */
export function mergeSyncedSettings(
  serverSettings: unknown,
  localRaw: string | null,
): Preferences {
  const server = parsePreferences(JSON.stringify(serverSettings ?? null));
  if (localRaw === null) return server;
  const local = parsePreferences(localRaw);
  return { ...server, accountMode: local.accountMode };
}

let accountSyncSuspended = false;

/**
 * True after this device's account data was cleared (sign out or account
 * deletion). Sync stops so clearing local copies never saves empty values
 * over the account.
 */
export function isAccountSyncSuspended(): boolean {
  return accountSyncSuspended;
}

/** Let sync run again for the next signed-in account on this device. */
export function resumeAccountSync(): void {
  accountSyncSuspended = false;
}

/**
 * Remove account-synced local data after sign out. The next account that
 * signs in hydrates from the server, so nothing leaks between accounts on a
 * shared device.
 */
export function clearAccountLocalData(): void {
  if (typeof window === "undefined") return;
  accountSyncSuspended = true;
  try {
    window.localStorage.removeItem(ACCOUNT_SYNC_META_STORAGE_KEY);
  } catch {
    // Storage can be blocked; the server copy is still safe.
  }
  for (const section of ACCOUNT_DATA_SECTIONS) {
    try {
      window.localStorage.removeItem(ACCOUNT_SYNC_STORAGE_KEYS[section]);
    } catch {
      // Storage can be blocked; the server copy is still safe.
    }
    window.dispatchEvent(new Event(ACCOUNT_SYNC_EVENTS[section]));
  }
}

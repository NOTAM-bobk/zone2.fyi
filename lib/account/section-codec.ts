import type { AccountDataSection } from "@/lib/account/data";
import { parseStoredCustomMetrics } from "@/lib/activity-files/custom-metrics";
import {
  createDefaultActivityLayout,
  parseActivityLayout,
} from "@/lib/activity-layout";
import { parseAnnualPlanDraft } from "@/lib/annual-plan";
import { parseStoredRules } from "@/lib/automation";
import { DEFAULT_BRAIN_STATE, parseBrainState } from "@/lib/brain";
import { parseStoredImportedCalendar } from "@/lib/calendar-import";
import { parseActivityLapsStore } from "@/lib/custom-laps";
import {
  createDefaultDashboardConfig,
  parseDashboardConfig,
} from "@/lib/dashboard";
import { parseEventActivityLinks } from "@/lib/event-links";
import { DEFAULT_GEAR_STATE, parseGearState } from "@/lib/gear";
import { DEFAULT_PREFERENCES, parsePreferences } from "@/lib/prefs";
import {
  defaultProgressState,
  parseProgressState,
  serializeProgressState,
} from "@/lib/progress/ledger";
import { DEFAULT_ROUTE_OVERRIDES, parseRouteOverrides } from "@/lib/route-overrides";
import { parseSavedActivities } from "@/lib/saved-activities";
import { parseStreamZones } from "@/lib/stream-zones";
import { parseWorkoutLibrary } from "@/lib/workout-library";

/** Read one synced section from its saved text. Missing data gives defaults. */
export function readSectionValue(
  section: AccountDataSection,
  raw: string | null,
): unknown {
  switch (section) {
    case "settings":
      return parsePreferences(raw);
    case "progress":
      return parseProgressState(raw);
    case "brain":
      return parseBrainState(raw);
    case "automation":
      return parseStoredRules(raw);
    case "customMetrics":
      return parseStoredCustomMetrics(raw);
    case "gear":
      return parseGearState(raw);
    case "workoutLibrary":
      return parseWorkoutLibrary(raw);
    case "streamZones":
      return parseStreamZones(raw);
    case "savedActivities":
      return parseSavedActivities(raw);
    case "dashboard":
      return parseDashboardConfig(raw);
    case "routeOverrides":
      return parseRouteOverrides(raw);
    case "annualPlan":
      return parseAnnualPlanDraft(raw);
    case "eventLinks":
      return parseEventActivityLinks(raw);
    case "customLaps":
      return parseActivityLapsStore(raw);
    case "activityLayout":
      return parseActivityLayout(raw);
    case "importedCalendar":
      return parseStoredImportedCalendar(raw);
  }
}

/** The empty value for a section before the athlete saves anything. */
export function defaultSectionValue(section: AccountDataSection): unknown {
  switch (section) {
    case "settings":
      return { ...DEFAULT_PREFERENCES };
    case "progress":
      return defaultProgressState();
    case "brain":
      return { ...DEFAULT_BRAIN_STATE };
    case "automation":
      return [];
    case "customMetrics":
      return [];
    case "gear":
      return { ...DEFAULT_GEAR_STATE, assignments: {} };
    case "workoutLibrary":
      return [];
    case "streamZones":
      return [];
    case "savedActivities":
      return [];
    case "dashboard":
      return createDefaultDashboardConfig();
    case "routeOverrides":
      return { ...DEFAULT_ROUTE_OVERRIDES };
    case "annualPlan":
      return null;
    case "eventLinks":
      return [];
    case "customLaps":
      return {};
    case "activityLayout":
      return createDefaultActivityLayout();
    case "importedCalendar":
      return null;
  }
}

/** Text written to local storage and the server for one section value. */
export function serializeSectionValue(
  section: AccountDataSection,
  value: unknown,
): string {
  if (section === "progress") {
    return serializeProgressState(value as ReturnType<typeof defaultProgressState>);
  }
  return JSON.stringify(value);
}

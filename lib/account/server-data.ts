import type { AccountDataSection, AccountDataSnapshot } from "@/lib/account/data";
import {
  isAccountStoreConfigured,
  getAccountAvatar,
  getAccountData,
} from "@/lib/account/supabase";
import { parseCustomMetricList } from "@/lib/activity-files/custom-metrics";
import {
  activityLayoutSchema,
  createDefaultActivityLayout,
  parseActivityLayout,
} from "@/lib/activity-layout";
import { parseAnnualPlanDraft } from "@/lib/annual-plan";
import { parseStoredRules } from "@/lib/automation";
import { DEFAULT_BRAIN_STATE, parseBrainStateValue } from "@/lib/brain";
import {
  parseStoredImportedCalendar,
} from "@/lib/calendar-import";
import { parseActivityLapsStore } from "@/lib/custom-laps";
import {
  createDefaultDashboardConfig,
  dashboardConfigSchema,
  parseDashboardConfig,
} from "@/lib/dashboard";
import { parseEventActivityLinks } from "@/lib/event-links";
import { parseGearState } from "@/lib/gear";
import { parseStoredAvatar } from "@/lib/profile-avatar";
import {
  DEFAULT_PREFERENCES,
  preferencesSchema,
} from "@/lib/prefs";
import {
  defaultProgressState,
  parseProgressStateValue,
} from "@/lib/progress/ledger";
import {
  parseRouteOverrides,
  routeOverridesSchema,
} from "@/lib/route-overrides";
import { parseSavedActivities } from "@/lib/saved-activities";
import { parseStreamZones } from "@/lib/stream-zones";
import { parseWorkoutLibrary } from "@/lib/workout-library";

export class AccountDataValidationError extends Error {
  constructor(
    readonly field: AccountDataSection,
    message: string,
  ) {
    super(message);
    this.name = "AccountDataValidationError";
  }
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function invalid(section: AccountDataSection): AccountDataValidationError {
  return new AccountDataValidationError(
    section,
    "This saved data is not valid. Reload the app and try again.",
  );
}

function parseWith<T>(
  section: AccountDataSection,
  raw: (json: string) => T,
  value: unknown,
): T {
  try {
    return raw(JSON.stringify(value));
  } catch {
    throw invalid(section);
  }
}

/** Validate and normalize one synced section before it reaches the store. */
export function normalizeAccountSection(
  section: AccountDataSection,
  value: unknown,
): unknown {
  if (section === "settings") {
    const parsed = preferencesSchema.safeParse(value);
    if (!parsed.success) {
      const issue = parsed.error.issues[0];
      throw new AccountDataValidationError(
        "settings",
        issue?.message ?? "Check your settings and try again.",
      );
    }
    return parsed.data;
  }
  if (section === "progress") {
    const parsed = parseProgressStateValue(value);
    if (!parsed) {
      throw new AccountDataValidationError(
        "progress",
        "Progress data is not valid. Reload the app and try again.",
      );
    }
    return parsed;
  }
  if (section === "brain") {
    const parsed = parseBrainStateValue(value);
    if (!parsed) {
      throw new AccountDataValidationError(
        "brain",
        "Athlete Brain data is not valid. Reload the app and try again.",
      );
    }
    return parsed;
  }
  if (section === "automation") {
    if (!Array.isArray(value)) {
      throw new AccountDataValidationError(
        "automation",
        "Automation rules are not valid. Reload the app and try again.",
      );
    }
    return parseStoredRules(JSON.stringify(value));
  }
  if (section === "customMetrics") {
    const parsed = parseCustomMetricList(value);
    if (!parsed) {
      throw new AccountDataValidationError(
        "customMetrics",
        "Custom metrics are not valid. Reload the app and try again.",
      );
    }
    return parsed;
  }
  if (section === "gear") {
    if (!isPlainObject(value) || !Array.isArray(value.gear)) {
      throw invalid("gear");
    }
    return parseWith("gear", parseGearState, value);
  }
  if (section === "workoutLibrary") {
    if (!Array.isArray(value)) throw invalid("workoutLibrary");
    return parseWith("workoutLibrary", parseWorkoutLibrary, value);
  }
  if (section === "streamZones") {
    if (!Array.isArray(value)) throw invalid("streamZones");
    return parseWith("streamZones", parseStreamZones, value);
  }
  if (section === "savedActivities") {
    if (!Array.isArray(value)) throw invalid("savedActivities");
    return parseWith("savedActivities", parseSavedActivities, value);
  }
  if (section === "dashboard") {
    const parsed = dashboardConfigSchema.safeParse(value);
    if (!parsed.success) throw invalid("dashboard");
    return parseWith("dashboard", parseDashboardConfig, parsed.data);
  }
  if (section === "routeOverrides") {
    const parsed = routeOverridesSchema.safeParse(value);
    if (!parsed.success) throw invalid("routeOverrides");
    return parseWith("routeOverrides", parseRouteOverrides, parsed.data);
  }
  if (section === "annualPlan") {
    if (value === null) return null;
    if (!isPlainObject(value)) throw invalid("annualPlan");
    const parsed = parseAnnualPlanDraft(JSON.stringify(value));
    if (!parsed) throw invalid("annualPlan");
    return parsed;
  }
  if (section === "eventLinks") {
    if (!Array.isArray(value)) throw invalid("eventLinks");
    return parseWith("eventLinks", parseEventActivityLinks, value);
  }
  if (section === "customLaps") {
    if (!isPlainObject(value)) throw invalid("customLaps");
    return parseWith("customLaps", parseActivityLapsStore, value);
  }
  if (section === "activityLayout") {
    const parsed = activityLayoutSchema.safeParse(value);
    if (!parsed.success) throw invalid("activityLayout");
    return parseWith("activityLayout", parseActivityLayout, parsed.data);
  }
  if (section === "importedCalendar") {
    if (value === null) return null;
    if (!isPlainObject(value)) throw invalid("importedCalendar");
    const parsed = parseStoredImportedCalendar(JSON.stringify(value));
    if (!parsed) throw invalid("importedCalendar");
    return parsed;
  }
  throw new AccountDataValidationError(
    "settings",
    "Choose a data section to save.",
  );
}

/** Default backend data created with a new account. */
export function defaultAccountData(): Record<AccountDataSection, unknown> {
  return {
    settings: { ...DEFAULT_PREFERENCES },
    progress: defaultProgressState(),
    brain: { ...DEFAULT_BRAIN_STATE },
    automation: [],
    customMetrics: [],
    gear: { gear: [], assignments: {} },
    workoutLibrary: [],
    streamZones: [],
    savedActivities: [],
    dashboard: createDefaultDashboardConfig(),
    routeOverrides: {
      renames: {},
      merges: {},
      removed: [],
      commuteRoutes: [],
      activityNames: {},
    },
    annualPlan: null,
    eventLinks: [],
    customLaps: {},
    activityLayout: createDefaultActivityLayout(),
    importedCalendar: null,
  };
}

export function emptyAccountDataSnapshot(): AccountDataSnapshot {
  return {
    settings: null,
    progress: null,
    brain: null,
    automation: null,
    customMetrics: null,
    gear: null,
    workoutLibrary: null,
    streamZones: null,
    savedActivities: null,
    dashboard: null,
    routeOverrides: null,
    annualPlan: null,
    eventLinks: null,
    customLaps: null,
    activityLayout: null,
    importedCalendar: null,
    sectionUpdatedAt: {},
    updatedAt: null,
  };
}

/**
 * Normalize one stored section. An invalid section becomes null so healthy
 * sections still load and the client can seed only the missing one.
 */
export function normalizeStoredSection(
  section: AccountDataSection,
  value: unknown,
): unknown | null {
  if (value === null || value === undefined) return null;
  try {
    return normalizeAccountSection(section, value);
  } catch {
    return null;
  }
}

/**
 * Read the saved account data for server rendering. Returns null when storage
 * is not configured or unavailable, so the app still loads without sync.
 */
export async function loadAccountDataSnapshot(
  accountId: string,
): Promise<AccountDataSnapshot | null> {
  if (!isAccountStoreConfigured()) return null;
  try {
    const row = await getAccountData(accountId);
    if (!row) return emptyAccountDataSnapshot();
    return {
      settings: normalizeStoredSection("settings", row.settings),
      progress: normalizeStoredSection("progress", row.progress),
      brain: normalizeStoredSection("brain", row.brain),
      automation: normalizeStoredSection("automation", row.automation),
      customMetrics: normalizeStoredSection(
        "customMetrics",
        row.customMetrics,
      ),
      gear: normalizeStoredSection("gear", row.gear),
      workoutLibrary: normalizeStoredSection("workoutLibrary", row.workoutLibrary),
      streamZones: normalizeStoredSection("streamZones", row.streamZones),
      savedActivities: normalizeStoredSection("savedActivities", row.savedActivities),
      dashboard: normalizeStoredSection("dashboard", row.dashboard),
      routeOverrides: normalizeStoredSection("routeOverrides", row.routeOverrides),
      annualPlan: normalizeStoredSection("annualPlan", row.annualPlan),
      eventLinks: normalizeStoredSection("eventLinks", row.eventLinks),
      customLaps: normalizeStoredSection("customLaps", row.customLaps),
      activityLayout: normalizeStoredSection("activityLayout", row.activityLayout),
      importedCalendar: normalizeStoredSection("importedCalendar", row.importedCalendar),
      sectionUpdatedAt: row.sectionUpdatedAt,
      updatedAt: row.updatedAt,
    };
  } catch {
    return null;
  }
}

/**
 * Profile icon saved with the account for server rendering. Returns null when
 * none is set, storage is not configured, or the value is not a safe image.
 */
export async function loadAccountAvatar(
  accountId: string,
): Promise<string | null> {
  if (!isAccountStoreConfigured()) return null;
  try {
    return parseStoredAvatar(await getAccountAvatar(accountId));
  } catch {
    return null;
  }
}


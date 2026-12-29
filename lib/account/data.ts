/** Client-safe account data types shared by sync code and server routes. */

export const ACCOUNT_DATA_SECTIONS = [
  "settings",
  "progress",
  "brain",
  "automation",
  "customMetrics",
  "gear",
  "workoutLibrary",
  "streamZones",
  "savedActivities",
  "dashboard",
  "routeOverrides",
  "annualPlan",
  "eventLinks",
  "customLaps",
  "activityLayout",
  "importedCalendar",
] as const;

export type AccountDataSection = (typeof ACCOUNT_DATA_SECTIONS)[number];

export type AccountDataSnapshot = {
  settings: unknown | null;
  progress: unknown | null;
  brain: unknown | null;
  automation: unknown | null;
  customMetrics: unknown | null;
  gear: unknown | null;
  workoutLibrary: unknown | null;
  streamZones: unknown | null;
  savedActivities: unknown | null;
  dashboard: unknown | null;
  routeOverrides: unknown | null;
  annualPlan: unknown | null;
  eventLinks: unknown | null;
  customLaps: unknown | null;
  activityLayout: unknown | null;
  importedCalendar: unknown | null;
  /** When each section last changed on the server, for merging devices. */
  sectionUpdatedAt?: Partial<Record<AccountDataSection, string>> | null;
  updatedAt?: string | null;
};

/** Largest accepted payload for one synced section. */
export const ACCOUNT_SECTION_MAX_BYTES: Record<AccountDataSection, number> = {
  settings: 64 * 1024,
  progress: 128 * 1024,
  brain: 256 * 1024,
  automation: 192 * 1024,
  customMetrics: 64 * 1024,
  gear: 128 * 1024,
  workoutLibrary: 192 * 1024,
  streamZones: 64 * 1024,
  savedActivities: 64 * 1024,
  dashboard: 32 * 1024,
  routeOverrides: 128 * 1024,
  annualPlan: 64 * 1024,
  eventLinks: 64 * 1024,
  customLaps: 128 * 1024,
  activityLayout: 64 * 1024,
  importedCalendar: 192 * 1024,
};

/** Sections that can be empty (null) until the athlete saves something. */
export const NULLABLE_ACCOUNT_SECTIONS: readonly AccountDataSection[] = [
  "annualPlan",
  "importedCalendar",
];

/** True when a section can be cleared and saved as null (a delete). */
export function sectionAllowsDelete(section: AccountDataSection): boolean {
  return NULLABLE_ACCOUNT_SECTIONS.includes(section);
}

export function isAccountDataSection(value: unknown): value is AccountDataSection {
  return (
    typeof value === "string" &&
    (ACCOUNT_DATA_SECTIONS as readonly string[]).includes(value)
  );
}

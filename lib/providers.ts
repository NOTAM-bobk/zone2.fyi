import { hasServerAiKey } from "@/lib/ai/providers";
import type { AccountMode } from "@/lib/prefs";

export type ProviderId =
  | "intervals"
  | "garmin"
  | "fitbit"
  | "coros"
  | "wahoo"
  | "polar"
  | "suunto"
  | "withings"
  | "oura"
  | "whoop"
  | "concept2"
  | "strava"
  | "garminMcp"
  | "todoist"
  | "googleTasks"
  | "googleCalendar"
  | "ai";

export type ProviderStatus = Record<ProviderId, boolean>;

type SessionProviders = {
  apiKey?: string;
  athleteId?: string;
  garminApiKey?: string;
  stravaAccessToken?: string;
  stravaRefreshToken?: string;
  stravaAthleteId?: string;
  garminMcpUrl?: string;
  todoistApiKey?: string;
  googleTasksAccessToken?: string;
  googleTasksRefreshToken?: string;
  googleTasksConnectedAt?: number;
  googleCalendarAccessToken?: string;
  googleCalendarRefreshToken?: string;
  googleCalendarConnectedAt?: number;
  fitbitAccessToken?: string;
  fitbitRefreshToken?: string;
  fitbitConnectedAt?: number;
  corosAccessToken?: string;
  corosRefreshToken?: string;
  corosExpiresAt?: number;
  corosConnectedAt?: number;
  corosClientId?: string;
  corosMcpUrl?: string;
  corosTokenEndpoint?: string;
  wahooAccessToken?: string;
  wahooRefreshToken?: string;
  wahooExpiresAt?: number;
  wahooConnectedAt?: number;
  wahooUserId?: string;
  wearables?: Partial<
    Record<
      "polar" | "suunto" | "withings" | "oura" | "whoop" | "concept2",
      {
        accessToken?: string;
        refreshToken?: string;
        expiresAt?: number;
        connectedAt?: number;
      }
    >
  >;
  aiApiKey?: string;
  demo?: boolean;
};

function hasWearable(
  session: SessionProviders | null | undefined,
  provider:
    | "polar"
    | "suunto"
    | "withings"
    | "oura"
    | "whoop"
    | "concept2",
): boolean {
  const entry = session?.wearables?.[provider];
  return Boolean(
    entry?.accessToken &&
      entry.refreshToken &&
      entry.expiresAt &&
      entry.connectedAt,
  );
}

export function providersFromSession(
  session: SessionProviders | null | undefined,
): ProviderStatus {
  const demo = session?.demo === true;
  return {
    intervals: demo || Boolean(session?.apiKey && session?.athleteId),
    garmin: demo || Boolean(session?.garminApiKey),
    fitbit:
      !demo &&
      Boolean(
        session?.fitbitAccessToken &&
          session?.fitbitRefreshToken &&
          session?.fitbitConnectedAt,
      ),
    coros:
      !demo &&
      Boolean(
        session?.corosAccessToken &&
          session?.corosRefreshToken &&
          session?.corosExpiresAt &&
          session?.corosConnectedAt &&
          session?.corosClientId &&
          session?.corosMcpUrl &&
          session?.corosTokenEndpoint,
      ),
    wahoo:
      !demo &&
      Boolean(
        session?.wahooAccessToken &&
          session?.wahooRefreshToken &&
          session?.wahooExpiresAt &&
          session?.wahooConnectedAt &&
          session?.wahooUserId,
      ),
    polar: !demo && hasWearable(session, "polar"),
    suunto: !demo && hasWearable(session, "suunto"),
    withings: !demo && hasWearable(session, "withings"),
    oura: !demo && hasWearable(session, "oura"),
    whoop: !demo && hasWearable(session, "whoop"),
    concept2: !demo && hasWearable(session, "concept2"),
    strava:
      !demo &&
      Boolean(
        session?.stravaAccessToken &&
          session?.stravaRefreshToken &&
          session?.stravaAthleteId,
      ),
    garminMcp: !demo && Boolean(session?.garminMcpUrl),
    todoist: !demo && Boolean(session?.todoistApiKey),
    googleTasks:
      !demo &&
      Boolean(
        session?.googleTasksAccessToken &&
          session?.googleTasksRefreshToken &&
          session?.googleTasksConnectedAt,
      ),
    googleCalendar:
      !demo &&
      Boolean(
        session?.googleCalendarAccessToken &&
          session?.googleCalendarRefreshToken &&
          session?.googleCalendarConnectedAt,
      ),
    ai: demo || Boolean(session?.aiApiKey || hasServerAiKey()),
  };
}

export function sessionHomePath(
  providers: ProviderStatus,
  hasAccount = false,
  accountMode: AccountMode | null = null,
): string {
  if (accountMode === "coach" && hasAccount) return "/coach";
  if (providers.intervals) return "/calendar";
  if (providers.garmin) return "/fitness";
  if (providers.fitbit) return "/fitness";
  if (providers.coros) return "/fitness";
  if (
    providers.polar ||
    providers.suunto ||
    providers.withings ||
    providers.oura ||
    providers.whoop ||
    providers.concept2
  ) {
    return "/fitness";
  }
  if (providers.wahoo) return "/activities";
  if (providers.strava) return "/automation";
  // An account with no wearable yet lands on its calendar, where planned
  // sessions from coaches can show and Settings opens as a popup.
  if (hasAccount) return "/calendar";
  return "/";
}

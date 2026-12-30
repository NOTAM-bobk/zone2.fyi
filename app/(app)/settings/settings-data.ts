import { serverAiConfig } from "@/lib/ai/config";
import { buildCorosNotice } from "@/lib/coros/notices";
import {
  FITBIT_HEALTH_SIGNUP_URL,
  isFitbitConfigured,
} from "@/lib/fitbit/config";
import {
  buildFitbitNotice,
  isAccountNotLinkedReason,
} from "@/lib/fitbit/notices";
import { isGoogleConnectionsConfigured } from "@/lib/google/config";
import {
  buildGoogleCalendarNotice,
  buildGoogleCleanupNotice,
  buildGoogleTasksNotice,
} from "@/lib/google/notices";
import { providersFromSession } from "@/lib/providers";
import { requireSession } from "@/lib/session-server";
import { isStravaConfigured } from "@/lib/strava/config";
import { buildStravaNotice } from "@/lib/strava/notices";
import { isWahooConfigured } from "@/lib/wahoo/config";
import { buildWahooNotice } from "@/lib/wahoo/notices";
import {
  WEARABLE_PROVIDER_IDS,
  type WearableProviderId,
} from "@/lib/wearables/catalog";
import { isWearableConfigured } from "@/lib/wearables/config";
import {
  buildWearableNotice,
  type WearableNotice,
} from "@/lib/wearables/notices";
import type { ComponentProps } from "react";
import type { SettingsPanel } from "@/components/settings/settings-panel";

type McpNotice = { tone: "success" | "error"; message: string };

const MCP_ERROR_MESSAGES: Record<string, string> = {
  denied: "Sign-in was cancelled. No Garmin MCP connection was saved.",
  state: "The sign-in expired or did not match this browser. Try again.",
  discovery:
    "This server did not share its sign-in details. Check the server URL, or use Garmin Community MCP.",
  registration:
    "This server did not accept a new zone2.fyi sign-in. Try again, or use Garmin Community MCP.",
  token: "The server did not give an access token. Try again.",
  auth: "The Garmin MCP server rejected the sign-in. Try again, or use a different server.",
  validation:
    "The server did not answer like a Garmin MCP server. Check the server and try again.",
  config:
    "Sign-in is not set up for this address. Add a public HTTPS address for the app, then try again.",
  account: "Create a zone2 account before connecting Garmin MCP.",
  rate: "Too many connection attempts. Wait a minute, then try again.",
  url: "Use the public HTTPS address of the Garmin MCP server.",
  server: "Could not connect Garmin MCP. Try again in a moment.",
};

function buildMcpNotice(
  params: { garminMcp?: string | string[]; reason?: string | string[] },
): McpNotice | null {
  const status = Array.isArray(params.garminMcp)
    ? params.garminMcp[0]
    : params.garminMcp;
  const reasonRaw = Array.isArray(params.reason)
    ? params.reason[0]
    : params.reason;
  if (status === "connected") {
    return { tone: "success", message: "Garmin MCP is connected." };
  }
  if (status === "error") {
    const reason = reasonRaw ?? "";
    return {
      tone: "error",
      message: Object.hasOwn(MCP_ERROR_MESSAGES, reason)
        ? (MCP_ERROR_MESSAGES[reason] ?? MCP_ERROR_MESSAGES.server!)
        : (MCP_ERROR_MESSAGES.server ?? "Could not connect Garmin MCP."),
    };
  }
  return null;
}

export type SettingsSearchParams = {
  direct?: string | string[];
  garminMcp?: string | string[];
  reason?: string | string[];
  strava?: string | string[];
  googleTasks?: string | string[];
  googleCalendar?: string | string[];
  googleCleanup?: string | string[];
  fitbit?: string | string[];
  coros?: string | string[];
  wahoo?: string | string[];
  polar?: string | string[];
  suunto?: string | string[];
  withings?: string | string[];
  oura?: string | string[];
  whoop?: string | string[];
  concept2?: string | string[];
  welcome?: string | string[];
};

/** Server data for the settings popup. */
export async function loadSettingsPanelProps(
  params: SettingsSearchParams,
): Promise<ComponentProps<typeof SettingsPanel>> {
  const session = await requireSession();
  const welcome =
    params.welcome === "1" ||
    (Array.isArray(params.welcome) && params.welcome[0] === "1");
  const aiSource = session.aiApiKey
    ? "session"
    : serverAiConfig()
      ? "server"
      : null;
  const providers = providersFromSession(session);
  const hasSavedKeys = Boolean(
    providers.intervals ||
      providers.garmin ||
      providers.strava ||
      providers.garminMcp ||
      providers.todoist ||
      providers.googleTasks ||
      providers.googleCalendar ||
      providers.fitbit ||
      providers.coros ||
      providers.wahoo ||
      providers.polar ||
      providers.suunto ||
      providers.withings ||
      providers.oura ||
      providers.whoop ||
      providers.concept2 ||
      session.aiApiKey,
  );
  const fitbitNotice = buildFitbitNotice(params);
  const wearableConfigured = Object.fromEntries(
    WEARABLE_PROVIDER_IDS.map((provider) => [
      provider,
      isWearableConfigured(provider),
    ]),
  ) as Record<WearableProviderId, boolean>;
  const wearableNotices: Partial<Record<WearableProviderId, WearableNotice>> = {};
  for (const provider of WEARABLE_PROVIDER_IDS) {
    const notice = buildWearableNotice(
      provider,
      params[provider],
      params.reason,
    );
    if (notice) wearableNotices[provider] = notice;
  }
  return {
    keyStorage: session.keyStore === "local" ? "local" : "account",
    hasSavedKeys,
    providers,
    aiSource,
    garminMcpNotice: buildMcpNotice(params),
    stravaNotice: buildStravaNotice(params),
    stravaConfigured: isStravaConfigured(),
    stravaAthleteName: session.stravaAthleteName ?? null,
    googleConfigured: isGoogleConnectionsConfigured(),
    googleTasksNotice: buildGoogleTasksNotice(params),
    googleCalendarNotice:
      buildGoogleCalendarNotice(params) ?? buildGoogleCleanupNotice(params),
    fitbitConfigured: isFitbitConfigured(),
    fitbitNotice,
    fitbitNoticeSignupUrl:
      fitbitNotice?.tone === "error" && isAccountNotLinkedReason(params.reason)
        ? FITBIT_HEALTH_SIGNUP_URL
        : null,
    corosNotice: buildCorosNotice(params),
    wahooConfigured: isWahooConfigured(),
    wahooNotice: buildWahooNotice(params),
    wearableConfigured,
    wearableNotices,
    account: session.account ?? null,
    welcome,
    readOnly: Boolean(session.demo),
  };
}

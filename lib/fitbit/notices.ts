import { FITBIT_ACCOUNT_NOT_LINKED_MESSAGE } from "./errors";

export type FitbitNotice = { tone: "success" | "error"; message: string };

const FITBIT_ERROR_MESSAGES: Record<string, string> = {
  denied: "Google sign-in was cancelled. No Fitbit connection was saved.",
  state: "The Google sign-in expired or did not match this browser. Try again.",
  config:
    "Fitbit is not set up on this server yet. Add FITBIT_CLIENT_ID and FITBIT_CLIENT_SECRET, and register /api/fitbit/oauth/callback as a redirect URI in the OAuth client.",
  scope:
    "Google did not grant the permissions Fitbit needs. Connect again and allow activity, sleep, and health data access.",
  token: "Google did not return a lasting sign-in. Connect again and allow access.",
  auth: "Google did not accept the sign-in. Try again.",
  rate: "Too many connection attempts. Wait a minute, then try again.",
  demo: "Demo mode is read-only. Connect your own account to link Fitbit.",
  account: "Create a zone2 account before connecting Fitbit.",
  account_not_linked: FITBIT_ACCOUNT_NOT_LINKED_MESSAGE,
  server: "Could not connect Fitbit right now. Try again in a moment.",
};

function first(value: string | string[] | undefined): string {
  return (Array.isArray(value) ? value[0] : value) ?? "";
}

/** Notice shown in Settings after the Fitbit OAuth flow returns. */
export function buildFitbitNotice(params: {
  fitbit?: string | string[];
  reason?: string | string[];
}): FitbitNotice | null {
  const status = first(params.fitbit);
  const reason = first(params.reason);
  if (status === "connected") {
    return {
      tone: "success",
      message: "Fitbit is connected through Google Health.",
    };
  }
  if (status === "error") {
    return {
      tone: "error",
      message: Object.hasOwn(FITBIT_ERROR_MESSAGES, reason)
        ? (FITBIT_ERROR_MESSAGES[reason] ?? FITBIT_ERROR_MESSAGES.server!)
        : (FITBIT_ERROR_MESSAGES.server ?? "Could not connect Fitbit."),
    };
  }
  return null;
}

/** True when the Settings notice is the unlinked Google Health account error. */
export function isAccountNotLinkedReason(
  reason: string | string[] | undefined,
): boolean {
  return first(reason) === "account_not_linked";
}

export type WahooNotice = { tone: "success" | "error"; message: string };

const WAHOO_ERROR_MESSAGES: Record<string, string> = {
  denied: "Wahoo sign-in was cancelled. No Wahoo connection was saved.",
  state: "The Wahoo sign-in expired or did not match this browser. Try again.",
  config: "Wahoo isn't set up on this server yet. Try again in a moment.",
  scope:
    "Wahoo did not grant the permissions zone2.fyi needs. Connect again and allow workouts, plans, power zones, routes, and offline data.",
  token: "Wahoo did not return a lasting sign-in. Connect again and allow access.",
  auth: "Wahoo did not accept the sign-in. Try again.",
  link: "Could not link your Wahoo account. Try again in a moment.",
  rate: "Too many connection attempts. Wait a minute, then try again.",
  demo: "Demo mode is read-only. Connect your own account to link Wahoo.",
  account: "Create a zone2 account before connecting Wahoo.",
  server: "Could not connect Wahoo right now. Try again in a moment.",
};

function first(value: string | string[] | undefined): string {
  return (Array.isArray(value) ? value[0] : value) ?? "";
}

/** Notice shown in Settings after the Wahoo OAuth flow returns. */
export function buildWahooNotice(params: {
  wahoo?: string | string[];
  reason?: string | string[];
}): WahooNotice | null {
  const status = first(params.wahoo);
  const reason = first(params.reason);
  if (status === "connected") {
    return { tone: "success", message: "Wahoo is connected." };
  }
  if (status === "error") {
    return {
      tone: "error",
      message: Object.hasOwn(WAHOO_ERROR_MESSAGES, reason)
        ? (WAHOO_ERROR_MESSAGES[reason] ?? WAHOO_ERROR_MESSAGES.server!)
        : (WAHOO_ERROR_MESSAGES.server ?? "Could not connect Wahoo."),
    };
  }
  return null;
}

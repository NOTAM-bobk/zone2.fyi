export type CorosNotice = { tone: "success" | "error"; message: string };

const COROS_ERROR_MESSAGES: Record<string, string> = {
  denied: "COROS sign-in was cancelled. No COROS connection was saved.",
  discovery: "COROS did not share its sign-in details. Try again in a minute.",
  registration: "COROS did not accept a new zone2.fyi sign-in. Try again in a minute.",
  state: "The COROS sign-in expired or did not match this browser. Try again.",
  config:
    "COROS sign-in is not set up for this address. Open zone2.fyi on its public HTTPS address, then try again.",
  scope:
    "COROS did not grant the permissions zone2.fyi needs. Connect again and allow access.",
  token: "COROS did not return a lasting sign-in. Connect again and allow access.",
  auth: "COROS did not accept the sign-in. Try again.",
  rate: "Too many connection attempts. Wait a minute, then try again.",
  demo: "Demo mode is read-only. Connect your own account to link COROS.",
  account: "Create a zone2 account before connecting COROS.",
  server: "Could not connect COROS right now. Try again in a moment.",
};

function first(value: string | string[] | undefined): string {
  return (Array.isArray(value) ? value[0] : value) ?? "";
}

/** Notice shown in Settings after the COROS OAuth flow returns. */
export function buildCorosNotice(params: {
  coros?: string | string[];
  reason?: string | string[];
}): CorosNotice | null {
  const status = first(params.coros);
  const reason = first(params.reason);
  if (status === "connected") {
    return {
      tone: "success",
      message: "COROS is connected. Activities, sleep, and workouts sync through COROS.",
    };
  }
  if (status === "error") {
    return {
      tone: "error",
      message: Object.hasOwn(COROS_ERROR_MESSAGES, reason)
        ? (COROS_ERROR_MESSAGES[reason] ?? COROS_ERROR_MESSAGES.server!)
        : (COROS_ERROR_MESSAGES.server ?? "Could not connect COROS."),
    };
  }
  return null;
}

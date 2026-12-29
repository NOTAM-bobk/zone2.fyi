import type { WearableProviderId } from "./catalog";
import { WEARABLE_NAME } from "./catalog";

export type WearableNotice = { tone: "success" | "error"; message: string };

function errorMessages(name: string): Record<string, string> {
  return {
    denied: `${name} sign-in was cancelled. No connection was saved.`,
    state: `The ${name} sign-in expired or did not match this browser. Try again.`,
    config: `${name} isn't available right now. Try again in a moment.`,
    scope: `${name} did not grant the permissions zone2.fyi needs. Connect again and allow all requested access.`,
    token: `${name} did not return a lasting sign-in. Connect again and allow access.`,
    auth: `${name} did not accept the sign-in. Try again.`,
    link: `Could not link your ${name} account. Try again in a moment.`,
    rate: "Too many connection attempts. Wait a minute, then try again.",
    demo: "Demo mode is read-only. Connect your own account to link a wearable.",
    account: "Create a zone2 account before connecting a wearable.",
    server: `Could not connect ${name} right now. Try again in a moment.`,
  };
}

function first(value: string | string[] | undefined): string {
  return (Array.isArray(value) ? value[0] : value) ?? "";
}

/** Notice shown in Settings after a wearable OAuth flow returns. */
export function buildWearableNotice(
  provider: WearableProviderId,
  statusValue: string | string[] | undefined,
  reasonValue?: string | string[] | undefined,
): WearableNotice | null {
  const status = first(statusValue);
  const reason = first(reasonValue);
  const name = WEARABLE_NAME[provider];
  if (status === "connected") {
    return { tone: "success", message: `${name} is connected.` };
  }
  if (status === "error") {
    const messages = errorMessages(name);
    return {
      tone: "error",
      message: Object.hasOwn(messages, reason)
        ? (messages[reason] ?? messages.server!)
        : (messages.server ?? `Could not connect ${name}.`),
    };
  }
  return null;
}

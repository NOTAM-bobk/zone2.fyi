/**
 * Client-safe metadata for the wearable and health connections. No secrets or
 * server configuration live here; the Settings UI can import this module.
 */

export const WEARABLE_PROVIDER_IDS = [
  "polar",
  "suunto",
  "withings",
  "oura",
  "whoop",
  "concept2",
] as const;

export type WearableProviderId = (typeof WEARABLE_PROVIDER_IDS)[number];

export function isWearableProviderId(
  value: unknown,
): value is WearableProviderId {
  return (
    typeof value === "string" &&
    (WEARABLE_PROVIDER_IDS as readonly string[]).includes(value)
  );
}

export function parseWearableProviderId(
  value: string | null | undefined,
): WearableProviderId | null {
  return isWearableProviderId(value) ? value : null;
}

export type WearableMeta = {
  id: WearableProviderId;
  name: string;
  /** One short line for the connection row. */
  summary: string;
  /** Sentence-case explanation on the connect panel. */
  description: string;
  /** What zone2.fyi reads, in plain words. */
  readNote: string;
  /** Provider approval or review note, shown when it applies. */
  approvalNote?: string;
  /** Where a person creates an app for this provider. */
  developerUrl: string;
  /** False when the provider needs extra approval before live use. */
  liveByDefault: boolean;
};

export const WEARABLE_META: Record<WearableProviderId, WearableMeta> = {
  polar: {
    id: "polar",
    name: "Polar",
    summary: "Exercises, activity, sleep, and weight",
    description:
      "Sign in with Polar to pull exercises, daily activity, sleep, and body weight into zone2.fyi.",
    readNote:
      "Read-only. Exercises, daily activity, sleep, and weight from Polar Flow. Nightly Recharge HRV is not in the AccessLink API, so zone2.fyi does not show it.",
    developerUrl: "https://admin.polaraccesslink.com",
    liveByDefault: true,
  },
  suunto: {
    id: "suunto",
    name: "Suunto",
    summary: "Workouts, activity, and sleep",
    description:
      "Sign in with Suunto to pull workouts with GPS, heart rate, power, and laps, plus daily activity and sleep.",
    readNote:
      "Read-only. Workouts, daily activity, and sleep from Suunto. Tap Sync to request new workouts after you add them.",
    developerUrl: "https://apizone.suunto.com",
    liveByDefault: true,
  },
  withings: {
    id: "withings",
    name: "Withings",
    summary: "Weight, body fat, sleep, and steps",
    description:
      "Sign in with Withings to pull body weight, body fat, sleep, and daily steps.",
    readNote:
      "Read-only. Weight, body fat, sleep, and daily steps from Withings. Measurements update when you tap Sync.",
    developerUrl: "https://developer.withings.com",
    liveByDefault: true,
  },
  oura: {
    id: "oura",
    name: "Oura",
    summary: "Sleep, HRV, readiness, and activity",
    description:
      "Sign in with Oura to pull sleep, HRV, readiness, resting heart rate, and activity.",
    readNote:
      "Read-only. Sleep, HRV, readiness, resting heart rate, body temperature trend, and activity from Oura. zone2.fyi shows the metrics its wellness model uses.",
    developerUrl: "https://cloud.ouraring.com/oauth/applications",
    liveByDefault: true,
  },
  whoop: {
    id: "whoop",
    name: "WHOOP",
    summary: "Recovery, sleep, cycles, and workouts",
    description:
      "Sign in with WHOOP to pull recovery, sleep, cycles, and workouts.",
    readNote:
      "Read-only. Recovery, sleep, cycles, and workouts from WHOOP. Open WHOOP does not give body weight, so zone2.fyi leaves weight empty.",
    approvalNote:
      "WHOOP apps need approval before live use. This connection stays off until the zone2.fyi WHOOP app is approved and switched on.",
    developerUrl: "https://developer.whoop.com",
    liveByDefault: false,
  },
  concept2: {
    id: "concept2",
    name: "Concept2",
    summary: "Rowing workouts from the Concept2 Logbook",
    description:
      "Sign in with Concept2 to pull rowing, SkiErg, and BikeErg workouts from your Concept2 Logbook.",
    readNote:
      "Read-only. Rowing, SkiErg, and BikeErg workouts from your Concept2 Logbook. Concept2 does not give sleep or wellness data, so zone2.fyi leaves those empty.",
    developerUrl: "https://log.concept2.com/developers",
    liveByDefault: true,
  },
};

export const WEARABLE_NAME: Record<WearableProviderId, string> = {
  polar: "Polar",
  suunto: "Suunto",
  withings: "Withings",
  oura: "Oura",
  whoop: "WHOOP",
  concept2: "Concept2",
};

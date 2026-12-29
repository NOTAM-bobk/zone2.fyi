import { addDays, isValidDateKey, type DateKey } from "@/lib/date-keys";
import type { WearableProviderId } from "./catalog";
import { filterDuplicateActivities } from "./dedupe";
import { pullWearableData } from "./sources";
import {
  getWearableSyncState,
  listWearableActivities,
  saveWearableSyncState,
  upsertWearableActivities,
  upsertWearableWellness,
  type WearableSyncState,
} from "./store";
import type { WearableFetchOptions, WearableRange } from "./types";

/** First sync reads this many days; later syncs read from the last sync. */
export const WEARABLE_FIRST_SYNC_DAYS = 14;
/** A sync never reads more than this many days back. */
export const WEARABLE_MAX_SYNC_DAYS = 30;
/** Re-read this many days before the last sync to catch late uploads. */
const SYNC_OVERLAP_DAYS = 2;

export type WearableSyncInput = {
  accountId: string;
  provider: WearableProviderId;
  accessToken: string;
  userId: string | null;
  fetchImpl?: typeof fetch;
  signal?: AbortSignal;
  timeoutMs?: number;
  now?: Date;
};

export type WearableSyncResult = {
  provider: WearableProviderId;
  activitiesPulled: number;
  activitiesStored: number;
  duplicatesSkipped: number;
  wellnessDays: number;
  warnings: string[];
  lastSyncedAt: string;
};

/** Date range to read for this sync, based on the last successful sync. */
export function syncRangeFor(
  lastSyncedAt: string | null,
  now: Date = new Date(),
): WearableRange {
  const today = now.toISOString().slice(0, 10) as DateKey;
  const earliest = addDays(today, -(WEARABLE_MAX_SYNC_DAYS - 1));
  const initial = addDays(today, -(WEARABLE_FIRST_SYNC_DAYS - 1));
  let from = initial;
  if (lastSyncedAt) {
    const lastKey = lastSyncedAt.slice(0, 10);
    if (isValidDateKey(lastKey)) {
      const overlap = addDays(lastKey, -SYNC_OVERLAP_DAYS);
      from = overlap > today ? today : overlap;
    }
  }
  if (from < earliest) from = earliest;
  return { from, to: today };
}

/**
 * Pull recent workouts and wellness for one connected provider, skip workouts
 * that another provider already stored, and save the new rows plus the sync
 * result. Throws WearableApiError / WearableTokenError / AccountStoreError.
 */
export async function syncWearableConnection(
  input: WearableSyncInput,
): Promise<WearableSyncResult> {
  const now = input.now ?? new Date();
  const nowIso = now.toISOString();
  const previous = await getWearableSyncState(input.accountId, input.provider);
  const range = syncRangeFor(previous?.lastSyncedAt ?? null, now);

  const options: WearableFetchOptions = {
    fetchImpl: input.fetchImpl,
    signal: input.signal,
    timeoutMs: input.timeoutMs,
  };
  const pulled = await pullWearableData(
    input.provider,
    {
      accessToken: input.accessToken,
      userId: input.userId,
      ...options,
    },
    range,
  );

  const existing = await listWearableActivities(input.accountId, {
    oldest: addDays(range.from, -1),
    newest: addDays(range.to, 1),
  });
  // Only workouts from other providers can duplicate a new row; rows for
  // this provider upsert by external id.
  const otherProviders = existing.filter(
    (row) => row.provider !== input.provider,
  );
  const { unique, duplicates } = filterDuplicateActivities(
    pulled.activities,
    otherProviders,
  );

  await upsertWearableActivities(input.accountId, unique);
  await upsertWearableWellness(input.accountId, pulled.wellness);

  const state: WearableSyncState = {
    provider: input.provider,
    lastSyncedAt: nowIso,
    lastAttemptAt: nowIso,
    lastStatus: "ok",
    lastError: null,
    activitiesSynced: unique.length,
    wellnessSynced: pulled.wellness.length,
    skippedDuplicates: duplicates.length,
  };
  await saveWearableSyncState(input.accountId, state);

  return {
    provider: input.provider,
    activitiesPulled: pulled.activities.length,
    activitiesStored: unique.length,
    duplicatesSkipped: duplicates.length,
    wellnessDays: pulled.wellness.length,
    warnings: pulled.warnings,
    lastSyncedAt: nowIso,
  };
}

/** Record a failed sync attempt without clearing the last good sync time. */
export async function markWearableSyncFailure(
  accountId: string,
  provider: WearableProviderId,
  message: string,
  now: Date = new Date(),
): Promise<void> {
  try {
    const previous = await getWearableSyncState(accountId, provider);
    await saveWearableSyncState(accountId, {
      provider,
      lastSyncedAt: previous?.lastSyncedAt ?? null,
      lastAttemptAt: now.toISOString(),
      lastStatus: "error",
      lastError: message.slice(0, 300),
      activitiesSynced: previous?.activitiesSynced ?? 0,
      wellnessSynced: previous?.wellnessSynced ?? 0,
      skippedDuplicates: previous?.skippedDuplicates ?? 0,
    });
  } catch {
    // A failed status write must not hide the sync error.
  }
}

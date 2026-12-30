import { accountStoreRest } from "@/lib/account/supabase";
import type { DateKey } from "@/lib/date-keys";
import type { WearableProviderId } from "./catalog";
import {
  emptyWellness,
  finiteNumber,
  textValue,
  type WearableActivity,
  type WearableWellness,
} from "./types";

/**
 * Supabase REST storage for synced wearable and health data. Three tables,
 * all service-role only (RLS on, no public policies):
 * - mytempo_wearable_activities: one row per account, provider, workout.
 * - mytempo_wearable_wellness: one row per account, provider, local day.
 * - mytempo_wearable_sync: last sync result for each account and provider.
 * Create them with supabase/migrations/20270110000000_wearables.sql.
 */

const ACTIVITIES_TABLE = "mytempo_wearable_activities";
const WELLNESS_TABLE = "mytempo_wearable_wellness";
const SYNC_TABLE = "mytempo_wearable_sync";

const ACTIVITY_COLUMNS = [
  "provider",
  "external_id",
  "name",
  "activity_type",
  "starts_at",
  "day_key",
  "duration_seconds",
  "elapsed_seconds",
  "distance_meters",
  "elevation_gain_meters",
  "average_heart_rate",
  "max_heart_rate",
  "average_power",
  "average_speed_mps",
  "calories",
].join(",");

const WELLNESS_COLUMNS = [
  "provider",
  "day_key",
  "hrv",
  "resting_heart_rate",
  "sleep_seconds",
  "sleep_score",
  "steps",
  "weight_kg",
  "body_fat_percent",
  "readiness",
  "body_temperature_deviation_c",
].join(",");

const SYNC_COLUMNS = [
  "provider",
  "last_synced_at",
  "last_attempt_at",
  "last_status",
  "last_error",
  "activities_synced",
  "wellness_synced",
  "skipped_duplicates",
].join(",");

type Row = Record<string, unknown>;

export type StoredWearableActivity = WearableActivity & {
  /** All workouts stored for an account, across providers. */
  provider: WearableProviderId;
};

export type WearableSyncState = {
  provider: WearableProviderId;
  lastSyncedAt: string | null;
  lastAttemptAt: string | null;
  lastStatus: string | null;
  lastError: string | null;
  activitiesSynced: number;
  wellnessSynced: number;
  skippedDuplicates: number;
};

const PROVIDER_PATTERN = /^(polar|suunto|withings|oura|whoop|concept2)$/;

function providerOf(value: unknown): WearableProviderId | null {
  return typeof value === "string" && PROVIDER_PATTERN.test(value)
    ? (value as WearableProviderId)
    : null;
}

function isoOrNull(value: unknown): string | null {
  const text = textValue(value, 64);
  if (!text) return null;
  const ms = Date.parse(text);
  return Number.isFinite(ms) ? new Date(ms).toISOString() : null;
}

function intOrNull(value: unknown): number | null {
  const parsed = finiteNumber(value);
  return parsed === null ? null : Math.round(parsed);
}

/** Band order used when several providers store wellness for the same day. */
const WELLNESS_PRIORITY: Record<WearableProviderId, number> = {
  oura: 0,
  whoop: 1,
  polar: 2,
  suunto: 3,
  withings: 4,
  concept2: 5,
};

function rowToActivity(row: Row): StoredWearableActivity | null {
  const provider = providerOf(row.provider);
  const externalId = textValue(row.external_id, 64);
  const name = textValue(row.name, 300);
  const activityType = textValue(row.activity_type, 60);
  const startsAt = isoOrNull(row.starts_at);
  const dayKey = textValue(row.day_key, 10);
  if (!provider || !externalId || !name || !activityType || !dayKey) {
    return null;
  }
  return {
    provider,
    externalId,
    name,
    activityType,
    startsAt: startsAt ?? `${dayKey}T00:00:00.000Z`,
    dayKey,
    durationSeconds: finiteNumber(row.duration_seconds),
    elapsedSeconds: finiteNumber(row.elapsed_seconds),
    distanceMeters: finiteNumber(row.distance_meters),
    elevationGainMeters: finiteNumber(row.elevation_gain_meters),
    averageHeartRate: finiteNumber(row.average_heart_rate),
    maxHeartRate: finiteNumber(row.max_heart_rate),
    averagePower: finiteNumber(row.average_power),
    averageSpeedMps: finiteNumber(row.average_speed_mps),
    calories: finiteNumber(row.calories),
  };
}

function rowToWellness(row: Row): WearableWellness | null {
  const provider = providerOf(row.provider);
  const dayKey = textValue(row.day_key, 10);
  if (!provider || !dayKey || dayKey.length !== 10) return null;
  return {
    provider,
    dayKey,
    hrv: finiteNumber(row.hrv),
    restingHeartRate: finiteNumber(row.resting_heart_rate),
    sleepSeconds: finiteNumber(row.sleep_seconds),
    sleepScore: finiteNumber(row.sleep_score),
    steps: intOrNull(row.steps),
    weightKg: finiteNumber(row.weight_kg),
    bodyFatPercent: finiteNumber(row.body_fat_percent),
    readiness: finiteNumber(row.readiness),
    bodyTemperatureDeviationC: finiteNumber(
      row.body_temperature_deviation_c,
    ),
  };
}

/**
 * Merge wellness rows from several providers into one reading per day. The
 * first provider in priority order that has a value fills each field, so a
 * missing metric in one app is filled from another without overwriting.
 */
export function mergeWearableWellnessRows(
  rows: readonly WearableWellness[],
): WearableWellness[] {
  const byDay = new Map<DateKey, WearableWellness>();
  const ordered = [...rows].sort(
    (a, b) =>
      WELLNESS_PRIORITY[a.provider] - WELLNESS_PRIORITY[b.provider] ||
      a.provider.localeCompare(b.provider),
  );
  for (const row of ordered) {
    const existing = byDay.get(row.dayKey);
    if (!existing) {
      byDay.set(row.dayKey, {
        ...emptyWellness(row.provider, row.dayKey),
        ...row,
      });
      continue;
    }
    byDay.set(row.dayKey, {
      ...existing,
      hrv: existing.hrv ?? row.hrv,
      restingHeartRate: existing.restingHeartRate ?? row.restingHeartRate,
      sleepSeconds: existing.sleepSeconds ?? row.sleepSeconds,
      sleepScore: existing.sleepScore ?? row.sleepScore,
      steps: existing.steps ?? row.steps,
      weightKg: existing.weightKg ?? row.weightKg,
      bodyFatPercent: existing.bodyFatPercent ?? row.bodyFatPercent,
      readiness: existing.readiness ?? row.readiness,
      bodyTemperatureDeviationC:
        existing.bodyTemperatureDeviationC ?? row.bodyTemperatureDeviationC,
    });
  }
  return [...byDay.values()].sort((a, b) => a.dayKey.localeCompare(b.dayKey));
}

/** Upsert synced workouts. Duplicate external ids replace their own row. */
export async function upsertWearableActivities(
  accountId: string,
  activities: readonly WearableActivity[],
): Promise<number> {
  if (activities.length === 0) return 0;
  const now = new Date().toISOString();
  const rows = activities.map((activity) => ({
    account_id: accountId,
    provider: activity.provider,
    external_id: activity.externalId,
    name: activity.name,
    activity_type: activity.activityType,
    starts_at: activity.startsAt,
    day_key: activity.dayKey,
    duration_seconds: activity.durationSeconds,
    elapsed_seconds: activity.elapsedSeconds,
    distance_meters: activity.distanceMeters,
    elevation_gain_meters: activity.elevationGainMeters,
    average_heart_rate: activity.averageHeartRate,
    max_heart_rate: activity.maxHeartRate,
    average_power: activity.averagePower,
    average_speed_mps: activity.averageSpeedMps,
    calories: activity.calories,
    updated_at: now,
  }));
  await accountStoreRest<null>(ACTIVITIES_TABLE, {
    method: "POST",
    query: {
      on_conflict: "account_id,provider,external_id",
      select: "external_id",
    },
    prefer: "resolution=merge-duplicates,return=minimal",
    body: rows,
  });
  return rows.length;
}

/** Upsert wellness readings, one row per account, provider, and local day. */
export async function upsertWearableWellness(
  accountId: string,
  readings: readonly WearableWellness[],
): Promise<number> {
  if (readings.length === 0) return 0;
  const now = new Date().toISOString();
  const rows = readings.map((reading) => ({
    account_id: accountId,
    provider: reading.provider,
    day_key: reading.dayKey,
    hrv: reading.hrv,
    resting_heart_rate: reading.restingHeartRate,
    sleep_seconds: reading.sleepSeconds,
    sleep_score: reading.sleepScore,
    steps: reading.steps,
    weight_kg: reading.weightKg,
    body_fat_percent: reading.bodyFatPercent,
    readiness: reading.readiness,
    body_temperature_deviation_c: reading.bodyTemperatureDeviationC,
    updated_at: now,
  }));
  await accountStoreRest<null>(WELLNESS_TABLE, {
    method: "POST",
    query: { on_conflict: "account_id,provider,day_key", select: "day_key" },
    prefer: "resolution=merge-duplicates,return=minimal",
    body: rows,
  });
  return rows.length;
}

/** Stored workouts for an account, oldest first, optionally in a day range. */
export async function listWearableActivities(
  accountId: string,
  range?: { oldest?: string; newest?: string },
): Promise<StoredWearableActivity[]> {
  const rows = await accountStoreRest<Row[]>(ACTIVITIES_TABLE, {
    query: {
      select: ACTIVITY_COLUMNS,
      account_id: `eq.${accountId}`,
      ...(range?.oldest ? { day_key: `gte.${range.oldest}` } : {}),
      ...(range?.newest ? { day_key: `lte.${range.newest}` } : {}),
      order: "starts_at.asc",
      limit: "2000",
    },
  });
  if (!Array.isArray(rows)) return [];
  return rows
    .map(rowToActivity)
    .filter((row): row is StoredWearableActivity => row !== null)
    .filter(
      (row) =>
        (!range?.oldest || row.dayKey >= range.oldest) &&
        (!range?.newest || row.dayKey <= range.newest),
    );
}

/** One stored workout by provider and external id, or null. */
export async function getWearableActivity(
  accountId: string,
  provider: WearableProviderId,
  externalId: string,
): Promise<StoredWearableActivity | null> {
  const rows = await accountStoreRest<Row[]>(ACTIVITIES_TABLE, {
    query: {
      select: ACTIVITY_COLUMNS,
      account_id: `eq.${accountId}`,
      provider: `eq.${provider}`,
      external_id: `eq.${externalId}`,
      limit: "1",
    },
  });
  const row = Array.isArray(rows) ? rows[0] : null;
  return row ? rowToActivity(row) : null;
}

/** Stored wellness days for an account, merged across providers by day. */
export async function listWearableWellness(
  accountId: string,
  range?: { oldest?: string; newest?: string },
): Promise<WearableWellness[]> {
  const rows = await accountStoreRest<Row[]>(WELLNESS_TABLE, {
    query: {
      select: WELLNESS_COLUMNS,
      account_id: `eq.${accountId}`,
      ...(range?.oldest ? { day_key: `gte.${range.oldest}` } : {}),
      ...(range?.newest ? { day_key: `lte.${range.newest}` } : {}),
      order: "day_key.asc",
      limit: "2000",
    },
  });
  if (!Array.isArray(rows)) return [];
  const parsed = rows
    .map(rowToWellness)
    .filter((row): row is WearableWellness => row !== null)
    .filter(
      (row) =>
        (!range?.oldest || row.dayKey >= range.oldest) &&
        (!range?.newest || row.dayKey <= range.newest),
    );
  return mergeWearableWellnessRows(parsed);
}

function rowToSyncState(row: Row): WearableSyncState | null {
  const provider = providerOf(row.provider);
  if (!provider) return null;
  return {
    provider,
    lastSyncedAt: isoOrNull(row.last_synced_at),
    lastAttemptAt: isoOrNull(row.last_attempt_at),
    lastStatus: textValue(row.last_status, 20),
    lastError: textValue(row.last_error, 300),
    activitiesSynced: intOrNull(row.activities_synced) ?? 0,
    wellnessSynced: intOrNull(row.wellness_synced) ?? 0,
    skippedDuplicates: intOrNull(row.skipped_duplicates) ?? 0,
  };
}

/** Last sync result for one account and provider, or null. */
export async function getWearableSyncState(
  accountId: string,
  provider: WearableProviderId,
): Promise<WearableSyncState | null> {
  const rows = await accountStoreRest<Row[]>(SYNC_TABLE, {
    query: {
      select: SYNC_COLUMNS,
      account_id: `eq.${accountId}`,
      provider: `eq.${provider}`,
      limit: "1",
    },
  });
  const row = Array.isArray(rows) ? rows[0] : null;
  return row ? rowToSyncState(row) : null;
}

export async function saveWearableSyncState(
  accountId: string,
  state: WearableSyncState,
): Promise<void> {
  await accountStoreRest<null>(SYNC_TABLE, {
    method: "POST",
    query: { on_conflict: "account_id,provider", select: "provider" },
    prefer: "resolution=merge-duplicates,return=minimal",
    body: {
      account_id: accountId,
      provider: state.provider,
      last_synced_at: state.lastSyncedAt,
      last_attempt_at: state.lastAttemptAt,
      last_status: state.lastStatus,
      last_error: state.lastError,
      activities_synced: state.activitiesSynced,
      wellness_synced: state.wellnessSynced,
      skipped_duplicates: state.skippedDuplicates,
      updated_at: new Date().toISOString(),
    },
  });
}

/** Remove stored workouts and wellness for one provider, or all wearables. */
export async function deleteWearableData(
  accountId: string,
  provider?: WearableProviderId,
): Promise<void> {
  const query = provider
    ? { account_id: `eq.${accountId}`, provider: `eq.${provider}` }
    : { account_id: `eq.${accountId}` };
  await accountStoreRest<null>(ACTIVITIES_TABLE, {
    method: "DELETE",
    query,
    prefer: "return=minimal",
  });
  await accountStoreRest<null>(WELLNESS_TABLE, {
    method: "DELETE",
    query,
    prefer: "return=minimal",
  });
  if (provider) {
    await accountStoreRest<null>(SYNC_TABLE, {
      method: "DELETE",
      query,
      prefer: "return=minimal",
    });
  } else {
    await accountStoreRest<null>(SYNC_TABLE, {
      method: "DELETE",
      query: { account_id: `eq.${accountId}` },
      prefer: "return=minimal",
    });
  }
}

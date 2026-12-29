import { accountStoreRest } from "@/lib/account/supabase";

/**
 * Supabase REST storage for Wahoo webhook imports: one link row per zone2
 * account (Wahoo user id -> account) and the workout summaries Wahoo sends to
 * the webhook. Both tables are service-role only (RLS on, no public policies).
 */

const LINKS_TABLE = "mytempo_wahoo_links";
const ACTIVITIES_TABLE = "mytempo_wahoo_activities";

const ACTIVITY_COLUMNS = [
  "account_id",
  "wahoo_workout_id",
  "summary_id",
  "name",
  "sport_type_id",
  "activity_type",
  "starts_at",
  "day_key",
  "time_zone",
  "duration_seconds",
  "elapsed_seconds",
  "distance_meters",
  "elevation_gain_meters",
  "average_heart_rate",
  "average_power",
  "average_speed_mps",
  "calories",
].join(",");

export type WahooStoredActivity = {
  accountId: string;
  wahooWorkoutId: string;
  summaryId: string | null;
  name: string;
  sportTypeId: number | null;
  activityType: string;
  startsAt: string | null;
  dayKey: string | null;
  timeZone: string | null;
  durationSeconds: number | null;
  elapsedSeconds: number | null;
  distanceMeters: number | null;
  elevationGainMeters: number | null;
  averageHeartRate: number | null;
  averagePower: number | null;
  averageSpeedMps: number | null;
  calories: number | null;
};

export type WahooActivityImport = Omit<WahooStoredActivity, "accountId"> & {
  accountId: string;
};

type Row = Record<string, unknown>;

function text(value: unknown, max: number): string | null {
  if (typeof value === "number" && Number.isFinite(value)) return String(value);
  if (typeof value !== "string") return null;
  const trimmed = value.trim();
  return trimmed ? trimmed.slice(0, max) : null;
}

function numberOrNull(value: unknown): number | null {
  if (typeof value === "number") return Number.isFinite(value) ? value : null;
  if (typeof value === "string" && value.trim() !== "") {
    const parsed = Number(value);
    return Number.isFinite(parsed) ? parsed : null;
  }
  return null;
}

function integerOrNull(value: unknown): number | null {
  const parsed = numberOrNull(value);
  return parsed === null ? null : Math.round(parsed);
}

function toStoredActivity(row: Row): WahooStoredActivity | null {
  const accountId = text(row.account_id, 64);
  const wahooWorkoutId = text(row.wahoo_workout_id, 32);
  const name = text(row.name, 300);
  const activityType = text(row.activity_type, 40);
  if (!accountId || !wahooWorkoutId || !name || !activityType) return null;
  return {
    accountId,
    wahooWorkoutId,
    summaryId: text(row.summary_id, 32),
    name,
    sportTypeId: integerOrNull(row.sport_type_id),
    activityType,
    startsAt: text(row.starts_at, 64),
    dayKey: text(row.day_key, 10),
    timeZone: text(row.time_zone, 64),
    durationSeconds: numberOrNull(row.duration_seconds),
    elapsedSeconds: numberOrNull(row.elapsed_seconds),
    distanceMeters: numberOrNull(row.distance_meters),
    elevationGainMeters: numberOrNull(row.elevation_gain_meters),
    averageHeartRate: numberOrNull(row.average_heart_rate),
    averagePower: numberOrNull(row.average_power),
    averageSpeedMps: numberOrNull(row.average_speed_mps),
    calories: numberOrNull(row.calories),
  };
}

/** Zone2 account linked to a Wahoo user id, or null. */
export async function findWahooAccountId(wahooUserId: string): Promise<string | null> {
  const rows = await accountStoreRest<Array<{ account_id?: unknown }>>(LINKS_TABLE, {
    query: {
      select: "account_id",
      wahoo_user_id: `eq.${wahooUserId}`,
      limit: "1",
    },
  });
  const accountId = Array.isArray(rows) ? text(rows[0]?.account_id, 64) : null;
  return accountId;
}

/** Link a Wahoo user to a zone2 account, replacing any earlier link on either side. */
export async function linkWahooAccount(
  accountId: string,
  wahooUserId: string,
): Promise<void> {
  await accountStoreRest<null>(LINKS_TABLE, {
    method: "DELETE",
    query: { account_id: `eq.${accountId}` },
    prefer: "return=minimal",
  });
  await accountStoreRest<null>(LINKS_TABLE, {
    method: "DELETE",
    query: { wahoo_user_id: `eq.${wahooUserId}` },
    prefer: "return=minimal",
  });
  await accountStoreRest<null>(LINKS_TABLE, {
    method: "POST",
    prefer: "return=minimal",
    body: { account_id: accountId, wahoo_user_id: wahooUserId },
  });
}

/** Remove the Wahoo link and imported Wahoo activities for an account. */
export async function unlinkWahooAccount(accountId: string): Promise<void> {
  await accountStoreRest<null>(LINKS_TABLE, {
    method: "DELETE",
    query: { account_id: `eq.${accountId}` },
    prefer: "return=minimal",
  });
  await accountStoreRest<null>(ACTIVITIES_TABLE, {
    method: "DELETE",
    query: { account_id: `eq.${accountId}` },
    prefer: "return=minimal",
  });
}

/**
 * Insert a Wahoo workout summary for an account. Duplicate deliveries (same
 * Wahoo workout id) are ignored and reported as not inserted.
 */
export async function importWahooActivity(
  input: WahooActivityImport,
): Promise<{ inserted: boolean }> {
  const rows = await accountStoreRest<Array<{ wahoo_workout_id?: unknown }> | null>(
    ACTIVITIES_TABLE,
    {
      method: "POST",
      query: {
        on_conflict: "account_id,wahoo_workout_id",
        select: "wahoo_workout_id",
      },
      prefer: "resolution=ignore-duplicates,return=representation",
      body: {
        account_id: input.accountId,
        wahoo_workout_id: input.wahooWorkoutId,
        summary_id: input.summaryId,
        name: input.name,
        sport_type_id: input.sportTypeId,
        activity_type: input.activityType,
        starts_at: input.startsAt,
        day_key: input.dayKey,
        time_zone: input.timeZone,
        duration_seconds: input.durationSeconds,
        elapsed_seconds: input.elapsedSeconds,
        distance_meters: input.distanceMeters,
        elevation_gain_meters: input.elevationGainMeters,
        average_heart_rate: input.averageHeartRate,
        average_power: input.averagePower,
        average_speed_mps: input.averageSpeedMps,
        calories: input.calories,
        updated_at: new Date().toISOString(),
      },
    },
  );
  return { inserted: Array.isArray(rows) && rows.length > 0 };
}

/** Imported Wahoo activities for an account, oldest first, optionally in a day range. */
export async function listWahooActivities(
  accountId: string,
  range?: { oldest?: string; newest?: string },
): Promise<WahooStoredActivity[]> {
  const rows = await accountStoreRest<Row[]>(ACTIVITIES_TABLE, {
    query: {
      select: ACTIVITY_COLUMNS,
      account_id: `eq.${accountId}`,
      ...(range?.oldest ? { day_key: `gte.${range.oldest}` } : {}),
      ...(range?.newest
        ? { day_key: `lte.${range.newest}` }
        : {}),
      order: "starts_at.asc",
      limit: "2000",
    },
  });
  if (!Array.isArray(rows)) return [];
  return rows
    .map(toStoredActivity)
    .filter((row): row is WahooStoredActivity => row !== null)
    .filter(
      (row) =>
        (!range?.oldest || (row.dayKey !== null && row.dayKey >= range.oldest)) &&
        (!range?.newest || (row.dayKey !== null && row.dayKey <= range.newest)),
    );
}

/** One imported Wahoo activity by Wahoo workout id, or null. */
export async function getWahooActivity(
  accountId: string,
  wahooWorkoutId: string,
): Promise<WahooStoredActivity | null> {
  const rows = await accountStoreRest<Row[]>(ACTIVITIES_TABLE, {
    query: {
      select: ACTIVITY_COLUMNS,
      account_id: `eq.${accountId}`,
      wahoo_workout_id: `eq.${wahooWorkoutId}`,
      limit: "1",
    },
  });
  const row = Array.isArray(rows) ? rows[0] : null;
  return row ? toStoredActivity(row) : null;
}

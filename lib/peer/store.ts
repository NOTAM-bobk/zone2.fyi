import {
  AccountStoreError,
  accountStoreRest,
  isAccountStoreConfigured,
  type RestOptions,
} from "@/lib/account/supabase";
import { GENERIC_ERROR_MESSAGE } from "@/lib/error-copy";
import {
  isPeerAgeBand,
  isPeerGender,
  peerHeightBandForCm,
  type PeerAgeBand,
  type PeerGender,
  type PeerHeightBand,
  type PeerSeason,
  type PeerSport,
} from "@/lib/peer/compare";
import { trainingProfileSchema } from "@/lib/training-profile";

/**
 * Server-only storage for peer comparison best times. Table rows have RLS on
 * with no public policies and are reached with the service role key through
 * PostgREST. Reads select only time_seconds, never account ids or names.
 */

export class PeerStoreError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    message: string,
  ) {
    super(message);
    this.name = "PeerStoreError";
  }
}

export const PEER_NOT_CONFIGURED_MESSAGE = GENERIC_ERROR_MESSAGE;
export const PEER_NOT_READY_MESSAGE = GENERIC_ERROR_MESSAGE;

const ACCOUNT_ID_PATTERN =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function isPeerStoreConfigured(): boolean {
  return isAccountStoreConfigured();
}

async function peerRest<T>(path: string, options: RestOptions): Promise<T> {
  try {
    return await accountStoreRest<T>(path, options);
  } catch (error) {
    if (error instanceof AccountStoreError) {
      if (error.code === "account_store_not_configured") {
        throw new PeerStoreError(503, "peer_store_not_configured", PEER_NOT_CONFIGURED_MESSAGE);
      }
      if (error.code === "account_store_not_ready") {
        throw new PeerStoreError(503, "peer_store_not_ready", PEER_NOT_READY_MESSAGE);
      }
      throw new PeerStoreError(
        error.status === 429 ? 429 : 502,
        error.status === 429 ? "rate_limited" : "peer_store_error",
        error.code === "rate_limited"
          ? "Too many requests. Wait a minute, then try again."
          : GENERIC_ERROR_MESSAGE,
      );
    }
    throw error;
  }
}

function assertAccountId(accountId: string): void {
  if (!ACCOUNT_ID_PATTERN.test(accountId)) {
    throw new PeerStoreError(400, "validation_error", "Check the account and try again.");
  }
}

export type PeerProfileGroup = {
  ageBand: PeerAgeBand;
  gender: PeerGender;
  heightBand: PeerHeightBand | null;
};

/**
 * Peer group chosen in the athlete's saved Settings (synced account data).
 * Best-time uploads use this group instead of trusting the request body, and
 * this returns null until the athlete joined with a complete age group and
 * gender. The height band comes from the saved height, when one is set.
 */
export async function loadPeerProfileGroup(
  accountId: string,
): Promise<PeerProfileGroup | null> {
  assertAccountId(accountId);
  const rows = await peerRest<{ settings?: unknown }[]>("mytempo_account_data", {
    query: {
      select: "settings",
      account_id: `eq.${accountId}`,
      limit: "1",
    },
  });
  const settings = Array.isArray(rows) ? rows[0]?.settings : null;
  if (!settings || typeof settings !== "object" || Array.isArray(settings)) {
    return null;
  }
  const profile = trainingProfileSchema.safeParse(
    (settings as Record<string, unknown>).trainingProfile,
  );
  if (!profile.success || profile.data.peerComparison !== true) return null;
  if (
    !isPeerAgeBand(profile.data.ageBand) ||
    !isPeerGender(profile.data.gender)
  ) {
    return null;
  }
  return {
    ageBand: profile.data.ageBand,
    gender: profile.data.gender,
    heightBand: peerHeightBandForCm(profile.data.heightCm),
  };
}

export type PeerBestRow = {
  sport: PeerSport;
  distanceId: string;
  season: PeerSeason;
  seasonKey: string;
  timeSeconds: number;
};

/**
 * Replace every saved best for one account with the new set and group. An
 * empty set removes the athlete from the peer pool. The height band is
 * optional; null keeps the athlete in height-agnostic groups only.
 */
export async function replacePeerBests(input: {
  accountId: string;
  ageBand: PeerAgeBand;
  gender: PeerGender;
  heightBand: PeerHeightBand | null;
  bests: readonly PeerBestRow[];
}): Promise<number> {
  assertAccountId(input.accountId);
  await peerRest<null>("mytempo_peer_bests", {
    method: "DELETE",
    query: { account_id: `eq.${input.accountId}` },
    prefer: "return=minimal",
  });
  if (input.bests.length === 0) return 0;
  const now = new Date().toISOString();
  const rows = input.bests.map((best) => ({
    account_id: input.accountId,
    sport: best.sport,
    distance_id: best.distanceId,
    season: best.season,
    season_key: best.seasonKey,
    time_seconds: best.timeSeconds,
    age_band: input.ageBand,
    gender: input.gender,
    height_band: input.heightBand,
    updated_at: now,
  }));
  await peerRest<null>("mytempo_peer_bests", {
    method: "POST",
    prefer: "return=minimal",
    body: rows,
  });
  return rows.length;
}

/** Remove an account from the peer pool. */
export async function deletePeerBests(accountId: string): Promise<void> {
  assertAccountId(accountId);
  await peerRest<null>("mytempo_peer_bests", {
    method: "DELETE",
    query: { account_id: `eq.${accountId}` },
    prefer: "return=minimal",
  });
}

export type PeerTimesFilter = {
  sport: PeerSport;
  distanceId: string;
  season: PeerSeason;
  ageBand: PeerAgeBand;
  gender: PeerGender;
  /** Optional height band filter. Null keeps every height. */
  heightBand: PeerHeightBand | null;
  /** Exact key for all-time and this-year windows, or the floor date for 90d. */
  seasonKey: string;
  seasonKeyFloor: string | null;
};

/** Best times for one group. Only time_seconds is selected. */
export async function listPeerTimes(filter: PeerTimesFilter): Promise<number[]> {
  const rows = await peerRest<{ time_seconds?: unknown }[]>(
    "mytempo_peer_bests",
    {
      query: {
        select: "time_seconds",
        sport: `eq.${filter.sport}`,
        distance_id: `eq.${filter.distanceId}`,
        season: `eq.${filter.season}`,
        age_band: `eq.${filter.ageBand}`,
        gender: `eq.${filter.gender}`,
        ...(filter.heightBand ? { height_band: `eq.${filter.heightBand}` } : {}),
        season_key: filter.seasonKeyFloor
          ? `gte.${filter.seasonKeyFloor}`
          : `eq.${filter.seasonKey}`,
        limit: "5000",
      },
    },
  );
  const times: number[] = [];
  for (const row of Array.isArray(rows) ? rows : []) {
    const value = row?.time_seconds;
    if (typeof value === "number" && Number.isFinite(value) && value > 0) {
      times.push(value);
    }
  }
  return times;
}

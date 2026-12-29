import { addDays, type DateKey } from "@/lib/date-keys";
import {
  buildPersonalRecords,
  PR_DISTANCES,
  PR_SEASON_IDS,
  prSeasonStart,
  type PrSeasonId,
} from "@/lib/fitness-prs";
import type { ActivitySummary } from "@/lib/intervals/types";

/**
 * Peer comparison groups and pure helpers shared by the browser and the
 * server. Athletes are grouped by age band, gender, and an optional height
 * band. The server returns only aggregate numbers for groups with at least
 * PEER_MIN_GROUP_SIZE athletes, never names, account ids, or individual
 * times.
 */

export const PEER_AGE_BANDS = [
  "under20",
  "20-29",
  "30-39",
  "40-49",
  "50-59",
  "60-69",
  "70plus",
] as const;
export type PeerAgeBand = (typeof PEER_AGE_BANDS)[number];

export const PEER_AGE_BAND_LABELS: Record<PeerAgeBand, string> = {
  under20: "Under 20",
  "20-29": "20–29",
  "30-39": "30–39",
  "40-49": "40–49",
  "50-59": "50–59",
  "60-69": "60–69",
  "70plus": "70 and over",
};

/** Height bands for peer groups. Entered heights are stored in centimetres. */
export const PEER_HEIGHT_BANDS = [
  "under160",
  "160-169",
  "170-179",
  "180-189",
  "190plus",
] as const;
export type PeerHeightBand = (typeof PEER_HEIGHT_BANDS)[number];

export const PEER_HEIGHT_BAND_LABELS: Record<PeerHeightBand, string> = {
  under160: "Under 160 cm",
  "160-169": "160–169 cm",
  "170-179": "170–179 cm",
  "180-189": "180–189 cm",
  "190plus": "190 cm and over",
};

export const PEER_HEIGHT_MIN_CM = 100;
export const PEER_HEIGHT_MAX_CM = 250;

/** Groups that athletes can join and be compared in. */
export const PEER_GENDERS = ["woman", "man", "nonbinary"] as const;
export type PeerGender = (typeof PEER_GENDERS)[number];

/** Every answer the onboarding and Settings gender question accepts. */
export const PEER_GENDER_ANSWERS = [
  "woman",
  "man",
  "nonbinary",
  "prefer-not-to-say",
] as const;
export type PeerGenderAnswer = (typeof PEER_GENDER_ANSWERS)[number];

export const PEER_GENDER_LABELS: Record<PeerGenderAnswer, string> = {
  woman: "Woman",
  man: "Man",
  nonbinary: "Non-binary",
  "prefer-not-to-say": "Prefer not to say",
};

export const PEER_SPORTS = ["run", "ride", "swim"] as const;
export type PeerSport = (typeof PEER_SPORTS)[number];

export const PEER_SPORT_LABELS: Record<PeerSport, string> = {
  run: "Running",
  ride: "Cycling",
  swim: "Swimming",
};

/** Short noun used in sentences such as "Log a 5K or longer run". */
export const PEER_SPORT_NOUNS: Record<PeerSport, string> = {
  run: "run",
  ride: "ride",
  swim: "swim",
};

export const PEER_SEASONS = PR_SEASON_IDS;
export type PeerSeason = PrSeasonId;

/** A group needs at least this many athletes before any number is shown. */
export const PEER_MIN_GROUP_SIZE = 5;

/** 90-day bests count only when a peer refreshed them this recently. */
export const PEER_90D_FRESH_DAYS = 7;

/** Browser storage key for the digest of the last contribution sent. */
export const PEER_BESTS_DIGEST_KEY = "splitline:peer-bests:v1";

/** Default distance for each sport in the comparison picker. */
export const PEER_DEFAULT_DISTANCE: Record<PeerSport, string> = {
  run: "run-5k",
  ride: "ride-40k",
  swim: "swim-1500m",
};

export function isPeerAgeBand(value: unknown): value is PeerAgeBand {
  return (
    typeof value === "string" &&
    (PEER_AGE_BANDS as readonly string[]).includes(value)
  );
}

export function isPeerHeightBand(value: unknown): value is PeerHeightBand {
  return (
    typeof value === "string" &&
    (PEER_HEIGHT_BANDS as readonly string[]).includes(value)
  );
}

/** Height band for one height in centimetres, or null when unusable. */
export function peerHeightBandForCm(
  heightCm: number | null | undefined,
): PeerHeightBand | null {
  if (
    typeof heightCm !== "number" ||
    !Number.isFinite(heightCm) ||
    heightCm < PEER_HEIGHT_MIN_CM ||
    heightCm > PEER_HEIGHT_MAX_CM
  ) {
    return null;
  }
  if (heightCm < 160) return "under160";
  if (heightCm < 170) return "160-169";
  if (heightCm < 180) return "170-179";
  if (heightCm < 190) return "180-189";
  return "190plus";
}

export function isPeerGender(value: unknown): value is PeerGender {
  return (
    typeof value === "string" &&
    (PEER_GENDERS as readonly string[]).includes(value)
  );
}

export function isPeerGenderAnswer(value: unknown): value is PeerGenderAnswer {
  return (
    typeof value === "string" &&
    (PEER_GENDER_ANSWERS as readonly string[]).includes(value)
  );
}

export function isPeerSport(value: unknown): value is PeerSport {
  return (
    typeof value === "string" &&
    (PEER_SPORTS as readonly string[]).includes(value)
  );
}

export function isPeerDistanceId(sport: PeerSport, distanceId: string): boolean {
  return PR_DISTANCES[sport].some((distance) => distance.id === distanceId);
}

/** Standard distances for one sport, in display order. */
export function peerDistancesForSport(
  sport: PeerSport,
): readonly { id: string; label: string; distanceMeters: number }[] {
  return PR_DISTANCES[sport].map((distance) => ({
    id: distance.id,
    label: distance.label,
    distanceMeters: distance.distanceMeters,
  }));
}

/**
 * Key stored with each best so stale windows are never mixed:
 * all time → "all", this year → "2026", last 90 days → the local date the
 * window was computed. 90-day rows stay valid for PEER_90D_FRESH_DAYS days.
 */
export function peerSeasonKey(season: PeerSeason, today: DateKey): string {
  if (season === "year") return today.slice(0, 4);
  if (season === "90d") return today;
  return "all";
}

/**
 * Oldest season key still accepted for a windowed season, or null when the
 * season key must match exactly.
 */
export function peerSeasonKeyFloor(
  season: PeerSeason,
  today: DateKey,
): string | null {
  if (season === "90d") return addDays(today, -(PEER_90D_FRESH_DAYS - 1));
  return null;
}

export type PeerBest = {
  sport: PeerSport;
  distanceId: string;
  season: PeerSeason;
  timeSeconds: number;
};

/**
 * Best times at standard distances for every season, from the athlete's own
 * activity summaries. Mirrors the Activity PRs card so both always agree.
 */
export function buildPeerBests(
  activities: readonly ActivitySummary[],
  today: DateKey,
): PeerBest[] {
  const rows: PeerBest[] = [];
  for (const season of PEER_SEASONS) {
    const from = prSeasonStart(season, today);
    const sports = buildPersonalRecords(activities, { from, to: today });
    for (const sport of sports) {
      for (const record of sport.records) {
        rows.push({
          sport: sport.group,
          distanceId: record.id,
          season,
          timeSeconds: Math.max(1, Math.round(record.timeSeconds)),
        });
      }
    }
  }
  return rows;
}

/**
 * Plausible range for one best time, in seconds, by standard distance ID.
 * Floors sit near world-record pace and ceilings near a slow walking pace,
 * so a made-up value is rejected while every real result still fits.
 */
export const PEER_TIME_LIMITS: Record<
  string,
  { readonly minSeconds: number; readonly maxSeconds: number }
> = {
  "run-1k": { minSeconds: 130, maxSeconds: 1_200 },
  "run-5k": { minSeconds: 700, maxSeconds: 6_000 },
  "run-10k": { minSeconds: 1_500, maxSeconds: 12_000 },
  "run-half": { minSeconds: 3_200, maxSeconds: 25_317 },
  "run-marathon": { minSeconds: 6_500, maxSeconds: 50_634 },
  "ride-10k": { minSeconds: 450, maxSeconds: 6_000 },
  "ride-25k": { minSeconds: 1_250, maxSeconds: 15_000 },
  "ride-40k": { minSeconds: 2_000, maxSeconds: 24_000 },
  "ride-80k": { minSeconds: 4_000, maxSeconds: 48_000 },
  "ride-100k": { minSeconds: 5_000, maxSeconds: 60_000 },
  "swim-100m": { minSeconds: 44, maxSeconds: 900 },
  "swim-400m": { minSeconds: 180, maxSeconds: 3_600 },
  "swim-1500m": { minSeconds: 750, maxSeconds: 13_500 },
};

export function peerTimeLimit(
  distanceId: string,
): { readonly minSeconds: number; readonly maxSeconds: number } | null {
  return PEER_TIME_LIMITS[distanceId] ?? null;
}

/**
 * A longer timeframe includes every activity in a shorter one, so an
 * all-time best cannot be slower than this year's, and this year's cannot be
 * slower than the last 90 days. Returns a message for the first mismatch.
 */
export function peerSeasonOrderError(
  bests: readonly {
    sport: PeerSport;
    distanceId: string;
    season: PeerSeason;
    timeSeconds: number;
  }[],
): string | null {
  const byDistance = new Map<string, Partial<Record<PeerSeason, number>>>();
  for (const best of bests) {
    const key = `${best.sport}|${best.distanceId}`;
    const seasons = byDistance.get(key) ?? {};
    const current = seasons[best.season];
    if (current === undefined || best.timeSeconds < current) {
      seasons[best.season] = best.timeSeconds;
    }
    byDistance.set(key, seasons);
  }
  for (const seasons of byDistance.values()) {
    if (
      seasons.all !== undefined &&
      seasons.year !== undefined &&
      seasons.all > seasons.year
    ) {
      return "An all-time best cannot be slower than this year's best for the same distance.";
    }
    if (
      seasons.year !== undefined &&
      seasons["90d"] !== undefined &&
      seasons.year > seasons["90d"]
    ) {
      return "This year's best cannot be slower than the last 90 days for the same distance.";
    }
    if (
      seasons.all !== undefined &&
      seasons["90d"] !== undefined &&
      seasons.all > seasons["90d"]
    ) {
      return "An all-time best cannot be slower than the last 90 days for the same distance.";
    }
  }
  return null;
}

export type PeerSummary = {
  enough: boolean;
  minGroupSize: number;
  /** Number of athletes in the group. Null until the group is large enough. */
  count: number | null;
  medianSeconds: number | null;
};

/**
 * Turn a peer group's best times into the fixed group numbers the card
 * shows: group size and median only. Groups smaller than minGroupSize return
 * no count or median. No viewer-supplied value is used, so the answer cannot
 * be queried to probe individual times.
 */
export function summarizePeerTimes(
  times: readonly number[],
  minGroupSize: number = PEER_MIN_GROUP_SIZE,
): PeerSummary {
  const valid = times.filter((time) => Number.isFinite(time) && time > 0);
  if (valid.length < Math.max(1, minGroupSize)) {
    return {
      enough: false,
      minGroupSize,
      count: null,
      medianSeconds: null,
    };
  }
  const sorted = [...valid].sort((a, b) => a - b);
  const middle = Math.floor(sorted.length / 2);
  const median =
    sorted.length % 2 === 1
      ? sorted[middle]!
      : (sorted[middle - 1]! + sorted[middle]!) / 2;
  return {
    enough: true,
    minGroupSize,
    count: sorted.length,
    medianSeconds: Math.round(median),
  };
}

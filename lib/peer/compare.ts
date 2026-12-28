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

export type PeerSummary = {
  enough: boolean;
  minGroupSize: number;
  /** Number of athletes in the group. Null until the group is large enough. */
  count: number | null;
  medianSeconds: number | null;
  /** Share of the group with a slower best time, 0–100. Null without own time. */
  fasterThanPercent: number | null;
};

/**
 * Turn a peer group's best times into the numbers the card shows. Groups
 * smaller than minGroupSize return no count, median, or rank at all.
 */
export function summarizePeerTimes(
  times: readonly number[],
  ownSeconds: number | null,
  minGroupSize: number = PEER_MIN_GROUP_SIZE,
): PeerSummary {
  const valid = times.filter((time) => Number.isFinite(time) && time > 0);
  if (valid.length < Math.max(1, minGroupSize)) {
    return {
      enough: false,
      minGroupSize,
      count: null,
      medianSeconds: null,
      fasterThanPercent: null,
    };
  }
  const sorted = [...valid].sort((a, b) => a - b);
  const middle = Math.floor(sorted.length / 2);
  const median =
    sorted.length % 2 === 1
      ? sorted[middle]!
      : (sorted[middle - 1]! + sorted[middle]!) / 2;
  let fasterThanPercent: number | null = null;
  if (
    ownSeconds !== null &&
    Number.isFinite(ownSeconds) &&
    ownSeconds > 0
  ) {
    const slower = sorted.filter((time) => time > ownSeconds).length;
    fasterThanPercent = Math.round((slower / sorted.length) * 100);
  }
  return {
    enough: true,
    minGroupSize,
    count: sorted.length,
    medianSeconds: Math.round(median),
    fasterThanPercent,
  };
}

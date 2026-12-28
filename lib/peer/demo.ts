import {
  PEER_MIN_GROUP_SIZE,
  summarizePeerTimes,
  type PeerAgeBand,
  type PeerGender,
  type PeerHeightBand,
  type PeerSport,
  type PeerSummary,
} from "@/lib/peer/compare";

/**
 * Deterministic sample peer groups for demo mode only. Real comparisons use
 * rows that opted-in athletes sent to /api/peer/bests. The demo card labels
 * these numbers as sample peers.
 */

const BASE_SECONDS: Record<string, number> = {
  "run-1k": 225,
  "run-5k": 1230,
  "run-10k": 2580,
  "run-half": 5700,
  "run-marathon": 12000,
  "ride-10k": 960,
  "ride-25k": 2400,
  "ride-40k": 3900,
  "ride-80k": 8100,
  "ride-100k": 10320,
  "swim-100m": 100,
  "swim-400m": 420,
  "swim-1500m": 1740,
};

const AGE_FACTORS: Record<PeerAgeBand, number> = {
  under20: 1.03,
  "20-29": 1.0,
  "30-39": 1.015,
  "40-49": 1.045,
  "50-59": 1.085,
  "60-69": 1.15,
  "70plus": 1.24,
};

const GENDER_FACTORS: Record<PeerGender, number> = {
  man: 1.0,
  woman: 1.085,
  nonbinary: 1.04,
};

/** Tiny sample-peer shifts so the height picker shows a change in demo mode. */
const HEIGHT_FACTORS: Record<PeerHeightBand, number> = {
  under160: 1.015,
  "160-169": 1.006,
  "170-179": 1.0,
  "180-189": 0.997,
  "190plus": 0.994,
};

/** Sixteen sample athletes, spread around the group median. */
const SPREAD = [
  0.82, 0.87, 0.9, 0.93, 0.95, 0.97, 0.99, 1.0, 1.02, 1.05, 1.08, 1.12, 1.17,
  1.24, 1.32, 1.41,
] as const;

export function demoPeerSummary({
  sport,
  distanceId,
  ageBand,
  gender,
  heightBand = null,
  ownSeconds,
}: {
  sport: PeerSport;
  distanceId: string;
  ageBand: PeerAgeBand;
  gender: PeerGender;
  heightBand?: PeerHeightBand | null;
  ownSeconds: number | null;
}): PeerSummary {
  const fallback =
    sport === "ride" ? 2400 : sport === "swim" ? 420 : BASE_SECONDS["run-5k"]!;
  const base = BASE_SECONDS[distanceId] ?? fallback;
  const scale =
    base *
    AGE_FACTORS[ageBand] *
    GENDER_FACTORS[gender] *
    (heightBand ? HEIGHT_FACTORS[heightBand] : 1);
  const times = SPREAD.map((factor) => Math.round(scale * factor));
  return summarizePeerTimes(times, ownSeconds, PEER_MIN_GROUP_SIZE);
}

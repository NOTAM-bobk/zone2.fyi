import { describe, expect, it } from "vitest";
import type { ActivitySummary } from "@/lib/intervals/types";
import {
  PEER_AGE_BANDS,
  PEER_DEFAULT_DISTANCE,
  PEER_HEIGHT_BANDS,
  PEER_MIN_GROUP_SIZE,
  buildPeerBests,
  isPeerAgeBand,
  isPeerDistanceId,
  isPeerGender,
  isPeerGenderAnswer,
  isPeerHeightBand,
  peerDistancesForSport,
  peerHeightBandForCm,
  peerSeasonKey,
  peerSeasonKeyFloor,
  peerSeasonOrderError,
  peerTimeLimit,
  summarizePeerTimes,
} from "@/lib/peer/compare";
import { demoPeerSummary } from "@/lib/peer/demo";

function activity(overrides: Partial<ActivitySummary>): ActivitySummary {
  return {
    id: "a1",
    name: "Session",
    startDateLocal: "2026-12-01T07:00:00",
    startDate: null,
    type: "Run",
    distanceMeters: null,
    movingTimeSeconds: null,
    elevationGainMeters: null,
    averageSpeedMps: null,
    averageHeartRate: null,
    averageWatts: null,
    trainingLoad: null,
    limited: false,
    ...overrides,
  };
}

describe("peer comparison groups", () => {
  it("checks age bands, genders, and standard distances", () => {
    expect(PEER_AGE_BANDS).toEqual([
      "under20",
      "20-29",
      "30-39",
      "40-49",
      "50-59",
      "60-69",
      "70plus",
    ]);
    expect(PEER_AGE_BANDS).toHaveLength(7);
    expect(isPeerAgeBand("40-49")).toBe(true);
    expect(isPeerAgeBand("41")).toBe(false);
    expect(isPeerGender("woman")).toBe(true);
    expect(isPeerGender("prefer-not-to-say")).toBe(false);
    expect(isPeerGenderAnswer("prefer-not-to-say")).toBe(true);
    expect(isPeerGenderAnswer("other")).toBe(false);
    expect(isPeerDistanceId("run", "run-5k")).toBe(true);
    expect(isPeerDistanceId("ride", "run-5k")).toBe(false);
    expect(peerDistancesForSport("swim").map((item) => item.id)).toEqual([
      "swim-100m",
      "swim-400m",
      "swim-1500m",
    ]);
    expect(isPeerDistanceId("run", PEER_DEFAULT_DISTANCE.run)).toBe(true);
    expect(isPeerDistanceId("ride", PEER_DEFAULT_DISTANCE.ride)).toBe(true);
    expect(isPeerDistanceId("swim", PEER_DEFAULT_DISTANCE.swim)).toBe(true);
  });

  it("keys seasons so stale windows are never mixed", () => {
    expect(peerSeasonKey("all", "2026-12-28")).toBe("all");
    expect(peerSeasonKey("year", "2026-12-28")).toBe("2026");
    expect(peerSeasonKey("90d", "2026-12-28")).toBe("2026-12-28");
    expect(peerSeasonKeyFloor("all", "2026-12-28")).toBeNull();
    expect(peerSeasonKeyFloor("year", "2026-12-28")).toBeNull();
    // 90-day rows stay valid for 7 days after they were computed.
    expect(peerSeasonKeyFloor("90d", "2026-12-28")).toBe("2026-12-22");
  });

  it("builds rounded best times for every season from own activities", () => {
    const rows = buildPeerBests(
      [
        activity({
          id: "old",
          startDateLocal: "2025-11-01T07:00:00",
          distanceMeters: 10_000,
          movingTimeSeconds: 2500,
        }),
        activity({
          id: "this-year",
          startDateLocal: "2026-03-01T07:00:00",
          distanceMeters: 5_000,
          movingTimeSeconds: 1400.6,
        }),
        activity({
          id: "recent",
          startDateLocal: "2026-12-05T07:00:00",
          type: "Ride",
          distanceMeters: 40_000,
          movingTimeSeconds: 3901.2,
        }),
        activity({
          id: "limited",
          startDateLocal: "2026-12-06T07:00:00",
          distanceMeters: 5_000,
          movingTimeSeconds: 600,
          limited: true,
        }),
      ],
      "2026-12-28",
    );

    const find = (season: string, distanceId: string) =>
      rows.find((row) => row.season === season && row.distanceId === distanceId);
    // All time keeps the fastest push from the 2025 ten kilometre.
    expect(find("all", "run-5k")).toEqual({
      sport: "run",
      distanceId: "run-5k",
      season: "all",
      timeSeconds: 1250,
    });
    expect(find("all", "run-10k")?.timeSeconds).toBe(2500);
    expect(find("all", "ride-40k")?.timeSeconds).toBe(3901);
    // This year only counts the 2026 sessions.
    expect(find("year", "run-5k")?.timeSeconds).toBe(1401);
    expect(find("year", "run-10k")).toBeUndefined();
    // Last 90 days holds the recent ride and nothing from earlier.
    expect(find("90d", "ride-40k")?.timeSeconds).toBe(3901);
    expect(find("90d", "run-5k")).toBeUndefined();
    // The limited stub never adds a best (its 600 s five kilometre and 120 s
    // kilometre would both be faster than the real sessions).
    expect(rows.some((row) => row.timeSeconds === 600)).toBe(false);
    expect(rows.some((row) => row.timeSeconds === 120)).toBe(false);
    expect(find("all", "run-1k")?.timeSeconds).toBe(250);
  });

  it("summarizes a group only when it has enough athletes", () => {
    const small = summarizePeerTimes([1200, 1300, 1400, 1500]);
    expect(small).toEqual({
      enough: false,
      minGroupSize: PEER_MIN_GROUP_SIZE,
      count: null,
      medianSeconds: null,
    });

    const odd = summarizePeerTimes([1200, 1300, 1400, 1500, 1600]);
    expect(odd).toEqual({
      enough: true,
      minGroupSize: 5,
      count: 5,
      medianSeconds: 1400,
    });

    const even = summarizePeerTimes([1200, 1300, 1400, 1500, 1600, 1700]);
    expect(even.enough).toBe(true);
    expect(even.count).toBe(6);
    expect(even.medianSeconds).toBe(1450);
  });

  it("checks plausible times and keeps seasons in order", () => {
    expect(peerTimeLimit("run-5k")).toEqual({
      minSeconds: 700,
      maxSeconds: 6000,
    });
    expect(peerTimeLimit("run-unknown")).toBeNull();
    expect(
      peerSeasonOrderError([
        { sport: "run", distanceId: "run-5k", season: "all", timeSeconds: 1300 },
        { sport: "run", distanceId: "run-5k", season: "year", timeSeconds: 1400 },
        { sport: "run", distanceId: "run-5k", season: "90d", timeSeconds: 1500 },
      ]),
    ).toBeNull();
    expect(
      peerSeasonOrderError([
        { sport: "run", distanceId: "run-5k", season: "all", timeSeconds: 1450 },
        { sport: "run", distanceId: "run-5k", season: "year", timeSeconds: 1400 },
      ]),
    ).toContain("all-time");
    expect(
      peerSeasonOrderError([
        { sport: "run", distanceId: "run-5k", season: "year", timeSeconds: 1600 },
        { sport: "run", distanceId: "run-5k", season: "90d", timeSeconds: 1500 },
      ]),
    ).toContain("last 90 days");
    // Bad values are ignored, and a group that drops below five stays hidden.
    expect(
      summarizePeerTimes([1200, 1300, 1400, 1500, 0, Number.NaN]).enough,
    ).toBe(false);
    expect(
      summarizePeerTimes([1200, 1300, 1400, 1500, 1600, 0, Number.NaN]).count,
    ).toBe(5);
  });

  it("groups heights into bands and rejects heights outside the range", () => {
    expect(PEER_HEIGHT_BANDS).toEqual([
      "under160",
      "160-169",
      "170-179",
      "180-189",
      "190plus",
    ]);
    expect(peerHeightBandForCm(159.9)).toBe("under160");
    expect(peerHeightBandForCm(160)).toBe("160-169");
    expect(peerHeightBandForCm(169.9)).toBe("160-169");
    expect(peerHeightBandForCm(170)).toBe("170-179");
    expect(peerHeightBandForCm(180)).toBe("180-189");
    expect(peerHeightBandForCm(189.9)).toBe("180-189");
    expect(peerHeightBandForCm(190)).toBe("190plus");
    expect(peerHeightBandForCm(250)).toBe("190plus");
    expect(peerHeightBandForCm(99)).toBeNull();
    expect(peerHeightBandForCm(251)).toBeNull();
    expect(peerHeightBandForCm(null)).toBeNull();
    expect(peerHeightBandForCm(Number.NaN)).toBeNull();
    expect(isPeerHeightBand("170-179")).toBe(true);
    expect(isPeerHeightBand("170")).toBe(false);
  });

  it("builds deterministic sample peers for demo mode", () => {
    const first = demoPeerSummary({
      sport: "run",
      distanceId: "run-5k",
      ageBand: "40-49",
      gender: "woman",
    });
    const second = demoPeerSummary({
      sport: "run",
      distanceId: "run-5k",
      ageBand: "40-49",
      gender: "woman",
    });
    expect(first).toEqual(second);
    expect(first.enough).toBe(true);
    expect(first.count).toBe(16);
    expect(first.medianSeconds).not.toBeNull();
    const older = demoPeerSummary({
      sport: "run",
      distanceId: "run-5k",
      ageBand: "70plus",
      gender: "woman",
    });
    expect(older.medianSeconds!).toBeGreaterThan(first.medianSeconds!);
    // An unknown distance still gives a usable sample group.
    expect(
      demoPeerSummary({
        sport: "ride",
        distanceId: "ride-unknown",
        ageBand: "30-39",
        gender: "man",
      }).count,
    ).toBe(16);
    // A height band shifts the sample group, and no height is the middle.
    const base = demoPeerSummary({
      sport: "run",
      distanceId: "run-5k",
      ageBand: "40-49",
      gender: "woman",
    });
    const shorter = demoPeerSummary({
      sport: "run",
      distanceId: "run-5k",
      ageBand: "40-49",
      gender: "woman",
      heightBand: "under160",
    });
    const taller = demoPeerSummary({
      sport: "run",
      distanceId: "run-5k",
      ageBand: "40-49",
      gender: "woman",
      heightBand: "190plus",
    });
    expect(shorter.medianSeconds!).toBeGreaterThan(base.medianSeconds!);
    expect(taller.medianSeconds!).toBeLessThan(base.medianSeconds!);
  });
});

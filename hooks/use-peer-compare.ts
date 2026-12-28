"use client";

import { useQuery } from "@tanstack/react-query";
import { apiJson } from "@/lib/api-client";
import type { DateKey } from "@/lib/date-keys";
import type {
  PeerAgeBand,
  PeerGender,
  PeerHeightBand,
  PeerSeason,
  PeerSport,
  PeerSummary,
} from "@/lib/peer/compare";
import { apiRetryDelay, shouldRetryApiQuery } from "@/lib/query-retry";

export type PeerCompareParams = {
  sport: PeerSport;
  distanceId: string;
  season: PeerSeason;
  ageBand: PeerAgeBand;
  gender: PeerGender;
  /** Optional height band filter. Null compares with every height. */
  heightBand: PeerHeightBand | null;
  /** Local date from the browser, so timeframes follow the athlete's clock. */
  today: DateKey;
  /** The athlete's own best time, or null when they have none yet. */
  seconds: number | null;
};

export function peerCompareQueryKey(params: PeerCompareParams) {
  return [
    "peer-compare",
    params.sport,
    params.distanceId,
    params.season,
    params.ageBand,
    params.gender,
    params.heightBand,
    params.today,
    params.seconds,
  ] as const;
}

/** Group median and rank for one peer group. Returns only group numbers. */
export function usePeerCompare(
  params: PeerCompareParams | null,
  enabled = true,
) {
  return useQuery<PeerSummary, Error>({
    queryKey: params
      ? peerCompareQueryKey(params)
      : (["peer-compare", "idle"] as const),
    queryFn: async () => {
      if (!params) throw new Error("No peer group selected.");
      const query = new URLSearchParams({
        sport: params.sport,
        distanceId: params.distanceId,
        season: params.season,
        ageBand: params.ageBand,
        gender: params.gender,
        today: params.today,
      });
      if (params.heightBand !== null) {
        query.set("heightBand", params.heightBand);
      }
      if (params.seconds !== null) {
        query.set("seconds", String(Math.round(params.seconds)));
      }
      const data = await apiJson<{ ok: true; summary: PeerSummary }>(
        `/api/peer/compare?${query.toString()}`,
      );
      return data.summary;
    },
    enabled: enabled && params !== null,
    staleTime: 5 * 60 * 1_000,
    retry: shouldRetryApiQuery,
    retryDelay: apiRetryDelay,
  });
}

"use client";

import { useCallback, useRef, useState } from "react";
import { apiJson, ApiClientError } from "@/lib/api-client";
import {
  STRAVA_HISTORY_MAX_PAGES,
  type StravaHistoryPlan,
  type StravaHistoryRange,
} from "@/lib/strava/history";
import type { StravaActivity } from "@/lib/strava/types";

export type StravaHistoryMeta = {
  range: StravaHistoryRange;
  plan: StravaHistoryPlan;
  limited: boolean;
  limitDays: number | null;
  pageSize: number;
};

export type StravaHistoryResponse = {
  activities: StravaActivity[];
  page: {
    fetched: number;
    done: boolean;
    nextBefore: number | null;
    oldestEpoch: number | null;
  };
  meta: StravaHistoryMeta;
};

/** Fetch one page of Strava history. Pass `before` for older pages. */
export async function fetchStravaHistoryPage(input: {
  range: StravaHistoryRange;
  before?: number | null;
}): Promise<StravaHistoryResponse> {
  const params = new URLSearchParams({ range: input.range });
  if (input.before !== null && input.before !== undefined) {
    params.set("before", String(input.before));
  }
  return apiJson<StravaHistoryResponse>(
    `/api/strava/history?${params.toString()}`,
  );
}

export type StravaHistoryDownloadState =
  | { status: "idle" }
  | {
      status: "downloading";
      range: StravaHistoryRange;
      fetched: number;
      pages: number;
    }
  | {
      status: "done";
      range: StravaHistoryRange;
      activities: StravaActivity[];
      meta: StravaHistoryMeta;
      pages: number;
      /** True when the page cap stopped the download before the end. */
      truncated: boolean;
    }
  | {
      status: "error";
      range: StravaHistoryRange;
      code: string | null;
      message: string;
    };

/**
 * Download the athlete's Strava history page by page. Each page is one
 * request to `/api/strava/history`; duplicates at page boundaries are dropped
 * by activity id. The server enforces the free 3-month limit.
 */
export function useStravaHistoryDownload() {
  const [state, setState] = useState<StravaHistoryDownloadState>({
    status: "idle",
  });
  const busyRef = useRef(false);

  const reset = useCallback(() => {
    if (busyRef.current) return;
    setState({ status: "idle" });
  }, []);

  const start = useCallback(async (range: StravaHistoryRange) => {
    if (busyRef.current) return;
    busyRef.current = true;
    setState({ status: "downloading", range, fetched: 0, pages: 0 });

    const byId = new Map<string, StravaActivity>();
    let before: number | null = null;
    let pages = 0;
    let meta: StravaHistoryMeta | null = null;

    try {
      for (let step = 0; step < STRAVA_HISTORY_MAX_PAGES; step += 1) {
        const page = await fetchStravaHistoryPage({ range, before });
        pages += 1;
        meta = page.meta;
        for (const activity of page.activities) {
          if (!byId.has(activity.id)) byId.set(activity.id, activity);
        }
        setState({
          status: "downloading",
          range,
          fetched: byId.size,
          pages,
        });
        if (page.page.done || page.page.nextBefore === null) {
          setState({
            status: "done",
            range,
            activities: [...byId.values()],
            meta: page.meta,
            pages,
            truncated: false,
          });
          return;
        }
        before = page.page.nextBefore;
      }
      if (!meta) throw new Error("No Strava history pages were returned.");
      setState({
        status: "done",
        range,
        activities: [...byId.values()],
        meta,
        pages,
        truncated: true,
      });
    } catch (caught) {
      setState({
        status: "error",
        range,
        code: caught instanceof ApiClientError ? caught.code : null,
        message:
          caught instanceof ApiClientError
            ? caught.message
            : caught instanceof Error && caught.message
              ? caught.message
              : "Could not download Strava history. Try again.",
      });
    } finally {
      busyRef.current = false;
    }
  }, []);

  return { state, start, reset };
}

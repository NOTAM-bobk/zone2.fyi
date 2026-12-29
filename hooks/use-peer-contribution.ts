"use client";

import { useEffect } from "react";
import { useAccountSync } from "@/components/account/account-sync-provider";
import { usePreferences } from "@/components/providers/preferences-provider";
import { ApiClientError, apiJson } from "@/lib/api-client";
import type { DateKey } from "@/lib/date-keys";
import type { ActivitySummary } from "@/lib/intervals/types";
import {
  clearPeerDigest,
  peerBestsDigest,
  readPeerDigest,
  writePeerDigest,
} from "@/lib/peer/client";
import {
  buildPeerBests,
  isPeerAgeBand,
  isPeerGender,
  peerHeightBandForCm,
} from "@/lib/peer/compare";

/**
 * Keeps the signed-in athlete's peer comparison rows in step with their
 * answers and best times. Runs quietly on the Fitness → Volume tab once the
 * all-time activity list has loaded:
 *
 * - Joined with an age group and gender: sends the best times (rounded
 *   seconds only) and height band when anything changed or a new day starts.
 * - Not joined (or the group is incomplete): deletes saved rows if any were
 *   sent before.
 *
 * Demo sessions, signed-out sessions, and deployments without backend sync
 * never send anything.
 */
export function usePeerContribution({
  activities,
  ready,
  enabled,
  today,
}: {
  activities: readonly ActivitySummary[];
  /** True once the all-time activity list loaded for the signed-in athlete. */
  ready: boolean;
  enabled: boolean;
  today: DateKey | null;
}) {
  const sync = useAccountSync();
  const syncStatus = sync.status;
  const { preferences } = usePreferences();
  const profile = preferences.trainingProfile;
  const optedIn = profile?.peerComparison === true;
  const ageBand = isPeerAgeBand(profile?.ageBand) ? profile.ageBand : null;
  const gender = isPeerGender(profile?.gender) ? profile.gender : null;
  const heightBand = peerHeightBandForCm(profile?.heightCm);

  useEffect(() => {
    if (!enabled || !ready || !today || !sync.enabled) return;
    // Wait for a settings save in progress: the server reads the group and
    // opt-in from the saved Settings copy, not from this request.
    if (syncStatus === "saving") return;
    let cancelled = false;

    if (optedIn && ageBand && gender) {
      const bests = buildPeerBests(activities, today);
      const digest = peerBestsDigest({
        ageBand,
        gender,
        heightBand,
        today,
        bestsJson: JSON.stringify(bests),
      });
      if (readPeerDigest() === digest) return;
      void apiJson<{ ok: true; saved: number }>("/api/peer/bests", {
        method: "PUT",
        body: JSON.stringify({ today, bests }),
      })
        .then(() => {
          if (!cancelled) writePeerDigest(digest);
        })
        .catch(() => {
          // Stay quiet. The next visit to this tab tries again.
        });
      return () => {
        cancelled = true;
      };
    }

    if (readPeerDigest() === null) return;
    void apiJson<{ ok: true }>("/api/peer/bests", { method: "DELETE" })
      .then(() => {
        if (!cancelled) clearPeerDigest();
      })
      .catch((error: unknown) => {
        // Nothing can be stored on a deployment without the peer table, so
        // stop trying there.
        if (
          error instanceof ApiClientError &&
          (error.code === "peer_store_not_configured" ||
            error.code === "peer_store_not_ready")
        ) {
          if (!cancelled) clearPeerDigest();
        }
      });
    return () => {
      cancelled = true;
    };
  }, [
    activities,
    ageBand,
    enabled,
    gender,
    heightBand,
    optedIn,
    ready,
    sync.enabled,
    syncStatus,
    today,
  ]);
}

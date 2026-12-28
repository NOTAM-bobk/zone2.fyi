import { loadStoredConnectionKeys } from "@/lib/account/connections";
import { toPublicSportSettings } from "@/lib/intervals/sanitize";
import { intervalsGet } from "@/lib/intervals/server";
import type { SportZoneGroup } from "@/lib/intervals/types";
import { getSportGroup, type SportGroupId } from "@/lib/sports";
import {
  positiveOrNull,
  type TssThresholdOverrides,
  type TssThresholds,
} from "@/lib/tss";

/**
 * Athlete thresholds for TSS estimates on uploaded activity files.
 *
 * When the account has an intervals.icu key, the sport settings give FTP,
 * LTHR, and threshold pace for each sport. Every failure (no key, no account
 * store, upstream error, timeout) returns null so uploads fall back to the
 * default thresholds and still finish.
 */

type RawThresholds = {
  ftpWatts?: number | null;
  lthr?: number | null;
  thresholdPaceMps?: number | null;
};

function cleanValues(values: RawThresholds): Partial<TssThresholds> {
  const clean: Partial<TssThresholds> = {};
  const ftpWatts = positiveOrNull(values.ftpWatts);
  const lthr = positiveOrNull(values.lthr);
  const thresholdPaceMps = positiveOrNull(values.thresholdPaceMps);
  if (ftpWatts !== null) clean.ftpWatts = ftpWatts;
  if (lthr !== null) clean.lthr = lthr;
  if (thresholdPaceMps !== null) clean.thresholdPaceMps = thresholdPaceMps;
  return clean;
}

/**
 * Map intervals.icu sport settings to per-sport TSS thresholds. Only values
 * the athlete actually set are included; the rest stay unset so the TSS
 * engine uses the sport's default threshold.
 */
export function thresholdsFromSportSettings(
  groups: readonly SportZoneGroup[],
): TssThresholdOverrides | null {
  const overrides: TssThresholdOverrides = {};
  const put = (group: SportGroupId, values: RawThresholds) => {
    const clean = cleanValues(values);
    if (Object.keys(clean).length === 0) return;
    overrides[group] = { ...overrides[group], ...clean };
  };

  for (const group of groups) {
    const targets = new Set<SportGroupId>();
    if (group.other) targets.add("other");
    for (const type of group.types) {
      const target = getSportGroup(type);
      if (target !== "other") targets.add(target);
    }
    for (const target of targets) {
      put(target, {
        ftpWatts:
          target === "ride"
            ? (group.ftpWatts ?? group.indoorFtpWatts)
            : group.ftpWatts,
        lthr: group.lthr,
        thresholdPaceMps:
          target === "run" || target === "swim" ? group.thresholdPaceMps : null,
      });
    }
  }

  return Object.keys(overrides).length > 0 ? overrides : null;
}

/** Load the account's intervals.icu sport settings as TSS thresholds. */
export async function loadAthleteTssThresholds(
  accountId: string,
): Promise<TssThresholdOverrides | null> {
  try {
    const keys = await loadStoredConnectionKeys(accountId);
    if (!keys?.apiKey || !keys.athleteId) return null;
    const raw = await intervalsGet(
      `/athlete/${encodeURIComponent(keys.athleteId)}/sport-settings`,
      keys.apiKey,
      { timeoutMs: 8_000 },
    );
    const groups = toPublicSportSettings(raw);
    if (!groups) return null;
    return thresholdsFromSportSettings(groups);
  } catch {
    return null;
  }
}

"use client";

import Link from "next/link";
import { useId, useState } from "react";
import { Users } from "lucide-react";
import { usePreferences } from "@/components/providers/preferences-provider";
import { Reveal } from "@/components/ui/reveal";
import { SegmentedControl } from "@/components/ui/segmented-control";
import { Skeleton } from "@/components/ui/skeleton";
import { usePeerCompare } from "@/hooks/use-peer-compare";
import { useTodayKey } from "@/hooks/use-today-key";
import { ApiClientError } from "@/lib/api-client";
import {
  formatPersonalRecordTime,
  PR_SEASON_OPTIONS,
  type PrSeasonId,
  type SportPersonalRecords,
} from "@/lib/fitness-prs";
import {
  PEER_AGE_BANDS,
  PEER_AGE_BAND_LABELS,
  PEER_DEFAULT_DISTANCE,
  PEER_GENDER_LABELS,
  PEER_GENDERS,
  PEER_HEIGHT_BANDS,
  PEER_HEIGHT_BAND_LABELS,
  PEER_SPORT_LABELS,
  PEER_SPORT_NOUNS,
  PEER_SPORTS,
  isPeerAgeBand,
  isPeerGender,
  isPeerHeightBand,
  peerDistancesForSport,
  peerHeightBandForCm,
  type PeerAgeBand,
  type PeerGender,
  type PeerHeightBand,
  type PeerSport,
  type PeerSummary,
} from "@/lib/peer/compare";
import { demoPeerSummary } from "@/lib/peer/demo";
import { mainSportGroup } from "@/lib/training-profile";
import { cn } from "@/lib/utils";

const selectClass =
  "h-9 rounded-lg border border-outline-strong bg-surface px-2.5 text-sm font-medium text-on-surface focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring disabled:opacity-60";

function initialSport(
  sports: readonly SportPersonalRecords[],
  profileSport: Parameters<typeof mainSportGroup>[0],
): PeerSport {
  const preferred = mainSportGroup(profileSport);
  if (preferred === "run" || preferred === "ride" || preferred === "swim") {
    return preferred;
  }
  const withRecords = sports[0]?.group;
  return withRecords ?? "run";
}

function medianComparisonLine(
  ownSeconds: number,
  medianSeconds: number,
): string {
  const delta = Math.round(Math.abs(medianSeconds - ownSeconds));
  if (delta <= 0) return "Same as the group median.";
  const text = formatPersonalRecordTime(delta);
  return ownSeconds < medianSeconds
    ? `${text} faster than the group median.`
    : `${text} slower than the group median.`;
}

function PeerSummaryPanel({
  summary,
  ownSeconds,
  distanceLabel,
  sport,
}: {
  summary: PeerSummary;
  ownSeconds: number | null;
  distanceLabel: string;
  sport: PeerSport;
}) {
  if (!summary.enough || summary.count === null || summary.medianSeconds === null) {
    return (
      <div className="flex flex-wrap items-baseline justify-between gap-x-6 gap-y-1">
        <p className="max-w-xl text-sm leading-relaxed text-muted">
          Not enough athletes in this group yet. A group needs at least{" "}
          {summary.minGroupSize} athletes before numbers show. Try another age
          group, gender, height, or timeframe.
        </p>
        {ownSeconds !== null ? (
          <p className="text-sm text-muted">
            Your {distanceLabel} best{" "}
            <span className="figure font-semibold text-on-surface">
              {formatPersonalRecordTime(ownSeconds)}
            </span>
          </p>
        ) : (
          <p className="text-sm text-muted">
            No {distanceLabel} time in this period yet. Log a {distanceLabel} or
            longer {PEER_SPORT_NOUNS[sport]} to compare.
          </p>
        )}
      </div>
    );
  }

  const percent = summary.fasterThanPercent;
  return (
    <div className="grid gap-4 sm:grid-cols-3 sm:gap-6">
      <div className="min-w-0">
        <p className="text-xs font-medium text-muted">
          Your {distanceLabel} best
        </p>
        {ownSeconds !== null ? (
          <>
            <p className="figure mt-1 text-2xl font-semibold text-on-surface sm:text-3xl">
              {formatPersonalRecordTime(ownSeconds)}
            </p>
            <p className="mt-1 text-sm leading-snug text-muted">
              {medianComparisonLine(ownSeconds, summary.medianSeconds)}
            </p>
          </>
        ) : (
          <p className="mt-1.5 text-sm leading-relaxed text-muted">
            No {distanceLabel} time in this period yet. Log a {distanceLabel} or
            longer {PEER_SPORT_NOUNS[sport]} to compare.
          </p>
        )}
      </div>
      <div className="min-w-0 sm:border-l sm:border-outline sm:pl-6">
        <p className="text-xs font-medium text-muted">Group median</p>
        <p className="figure mt-1 text-2xl font-semibold text-on-surface sm:text-3xl">
          {formatPersonalRecordTime(summary.medianSeconds)}
        </p>
        <p className="mt-1 text-sm leading-snug text-muted">
          {summary.count} {summary.count === 1 ? "athlete" : "athletes"} in
          this group
        </p>
      </div>
      <div className="min-w-0 sm:border-l sm:border-outline sm:pl-6">
        <p className="text-xs font-medium text-muted">Slower than you</p>
        {percent !== null ? (
          <>
            <p className="figure mt-1 text-2xl font-semibold text-on-surface sm:text-3xl">
              {percent}%
            </p>
            <div
              aria-hidden="true"
              className="mt-2 h-1.5 w-full overflow-hidden rounded-full bg-surface-container"
            >
              <div
                className="h-full rounded-full bg-primary"
                style={{ width: `${percent}%` }}
              />
            </div>
            <p className="mt-1 text-sm leading-snug text-muted">
              of the group&apos;s best times
            </p>
          </>
        ) : (
          <p className="mt-1.5 text-sm leading-relaxed text-muted">
            Log a {distanceLabel} or longer {PEER_SPORT_NOUNS[sport]} to see
            your share.
          </p>
        )}
      </div>
    </div>
  );
}

/**
 * Peer comparison card on Fitness → Volume. Compares the athlete's best time
 * at a standard distance with opted-in athletes in one age group, gender,
 * optional height band, and timeframe. The server returns group numbers
 * only; in demo mode the numbers come from sample peers and are labelled
 * that way.
 */
export function PeerComparisonSection({
  sports,
  season,
  onSeasonChange,
  demo = false,
}: {
  sports: readonly SportPersonalRecords[];
  season: PrSeasonId;
  onSeasonChange: (season: PrSeasonId) => void;
  demo?: boolean;
}) {
  const today = useTodayKey();
  const { preferences } = usePreferences();
  const profile = preferences.trainingProfile;
  const sportNameId = useId();
  const ageSelectId = useId();
  const genderSelectId = useId();
  const heightSelectId = useId();

  // Null choices follow the athlete's main sport and the default distance,
  // so saved preferences that load after hydration still pick the right tab.
  const [sportChoice, setSportChoice] = useState<PeerSport | null>(null);
  const [distanceChoice, setDistanceChoice] = useState<string | null>(null);
  const [groupOverride, setGroupOverride] = useState<{
    ageBand?: PeerAgeBand;
    gender?: PeerGender;
  }>({});
  const [heightChoice, setHeightChoice] = useState<
    PeerHeightBand | "any" | null
  >(null);
  const sport =
    sportChoice ?? initialSport(sports, profile?.mainSport ?? null);

  const ownAgeBand = isPeerAgeBand(profile?.ageBand) ? profile.ageBand : null;
  const ownGender = isPeerGender(profile?.gender) ? profile.gender : null;
  const ownHeightBand = peerHeightBandForCm(profile?.heightCm);
  const hasGroupAnswers = ownAgeBand !== null && ownGender !== null;

  // Demo mode falls back to a sample group so the card always shows sample
  // peers. Real mode requires the athlete's own age group and gender.
  const ageBand: PeerAgeBand | null = demo
    ? (groupOverride.ageBand ?? ownAgeBand ?? "30-39")
    : (groupOverride.ageBand ?? ownAgeBand);
  const gender: PeerGender | null = demo
    ? (groupOverride.gender ?? ownGender ?? "man")
    : (groupOverride.gender ?? ownGender);
  // Null means any height. Without a saved height the card starts on any
  // height so nothing is filtered until the athlete picks a band.
  const heightBand: PeerHeightBand | null =
    heightChoice === "any"
      ? null
      : (heightChoice ?? ownHeightBand ?? (demo ? "170-179" : null));

  const distances = peerDistancesForSport(sport);
  const chosenDistance =
    distances.find((distance) => distance.id === distanceChoice) ??
    distances.find((distance) => distance.id === PEER_DEFAULT_DISTANCE[sport]) ??
    distances[0]!;

  const sportRecords = sports.find((item) => item.group === sport);
  const ownRecord =
    sportRecords?.records.find((record) => record.id === chosenDistance.id) ??
    null;
  const ownSeconds = ownRecord ? ownRecord.timeSeconds : null;

  const params =
    !demo && hasGroupAnswers && today && ageBand && gender
      ? {
          sport,
          distanceId: chosenDistance.id,
          season,
          ageBand,
          gender,
          heightBand,
          today,
          seconds: ownSeconds,
        }
      : null;

  const query = usePeerCompare(params, !demo);

  const summary: PeerSummary | null = demo
    ? ageBand && gender
      ? demoPeerSummary({
          sport,
          distanceId: chosenDistance.id,
          ageBand,
          gender,
          heightBand,
          ownSeconds,
        })
      : null
    : (query.data ?? null);

  const error = demo ? null : query.error;
  const storeUnavailable =
    error instanceof ApiClientError &&
    (error.code === "peer_store_not_configured" ||
      error.code === "peer_store_not_ready");

  function selectSport(next: PeerSport) {
    setSportChoice(next);
    setDistanceChoice(null);
  }

  return (
    <Reveal>
      <section
        aria-labelledby="peer-comparison-heading"
        className="rounded-2xl surface-3d p-4 shadow-panel transition-[border-color] duration-200 hover:border-outline-strong sm:p-6"
      >
        <div className="mb-4 flex flex-wrap items-start justify-between gap-3">
          <div>
            <h2
              id="peer-comparison-heading"
              className="display-title flex items-center gap-2 text-[1.35rem] text-on-surface"
            >
              <Users
                aria-hidden="true"
                className="size-5 text-primary"
                strokeWidth={1.9}
              />
              Peer comparison
              {demo ? (
                <span className="text-xs font-medium text-muted">
                  Sample peers
                </span>
              ) : null}
            </h2>
            <p className="mt-1 max-w-2xl text-sm leading-relaxed text-muted">
              {demo
                ? "Sample athletes show how the card reads. Real comparisons use best times from athletes who joined, grouped by age group, gender, and height group. Only group numbers show."
                : "Your best time next to athletes in the same age group, gender, and height group who joined peer comparison. Only group numbers show. Names, activities, and individual times stay private."}
            </p>
          </div>
          <div className="min-w-0 max-w-full">
            <span id="peer-season-label" className="sr-only">
              Comparison timeframe
            </span>
            <SegmentedControl<PrSeasonId>
              name="peer-season"
              value={season}
              options={PR_SEASON_OPTIONS}
              onChange={onSeasonChange}
              labelledBy="peer-season-label"
            />
          </div>
        </div>

        {!demo && !hasGroupAnswers ? (
          today === null ? (
            <Skeleton className="h-36 w-full" rounded="xl" />
          ) : (
            <div className="rounded-xl border border-dashed border-outline bg-surface-muted/40 px-4 py-4 sm:px-5">
              <p className="text-sm font-medium text-on-surface">
                Add your age group and gender to compare
              </p>
              <p className="mt-1 max-w-2xl text-sm leading-relaxed text-muted">
                Peer comparison groups athletes by age group and gender, with
                an optional height group. Set age group and gender, and choose
                whether to join, in Settings → Account → Peer comparison.
              </p>
              <Link
                href="/settings"
                className="mt-3 inline-flex items-center gap-1 text-sm font-medium text-on-surface underline decoration-outline-strong underline-offset-4 hover:decoration-primary"
              >
                Open Settings
              </Link>
            </div>
          )
        ) : (
          <>
            <div className="flex flex-wrap items-center gap-x-4 gap-y-3">
              <div>
                <span id={sportNameId} className="sr-only">
                  Sport
                </span>
                <SegmentedControl<PeerSport>
                  name="peer-sport"
                  value={sport}
                  options={PEER_SPORTS.map((item) => ({
                    value: item,
                    label: PEER_SPORT_LABELS[item],
                  }))}
                  onChange={selectSport}
                  labelledBy={sportNameId}
                />
              </div>
              <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
                <label
                  htmlFor={ageSelectId}
                  className="flex items-center gap-2 text-xs font-medium text-muted"
                >
                  Age group
                  <select
                    id={ageSelectId}
                    value={ageBand ?? ""}
                    onChange={(event) =>
                      setGroupOverride((current) => ({
                        ...current,
                        ageBand: isPeerAgeBand(event.target.value)
                          ? event.target.value
                          : undefined,
                      }))
                    }
                    className={selectClass}
                  >
                    {PEER_AGE_BANDS.map((band) => (
                      <option key={band} value={band}>
                        {PEER_AGE_BAND_LABELS[band]}
                      </option>
                    ))}
                  </select>
                </label>
                <label
                  htmlFor={genderSelectId}
                  className="flex items-center gap-2 text-xs font-medium text-muted"
                >
                  Gender
                  <select
                    id={genderSelectId}
                    value={gender ?? ""}
                    onChange={(event) =>
                      setGroupOverride((current) => ({
                        ...current,
                        gender: isPeerGender(event.target.value)
                          ? event.target.value
                          : undefined,
                      }))
                    }
                    className={selectClass}
                  >
                    {PEER_GENDERS.map((item) => (
                      <option key={item} value={item}>
                        {PEER_GENDER_LABELS[item]}
                      </option>
                    ))}
                  </select>
                </label>
                <label
                  htmlFor={heightSelectId}
                  className="flex items-center gap-2 text-xs font-medium text-muted"
                >
                  Height
                  <select
                    id={heightSelectId}
                    value={heightBand ?? "any"}
                    onChange={(event) => {
                      const value = event.target.value;
                      setHeightChoice(
                        value === "any"
                          ? "any"
                          : isPeerHeightBand(value)
                            ? value
                            : null,
                      );
                    }}
                    className={selectClass}
                  >
                    <option value="any">Any height</option>
                    {PEER_HEIGHT_BANDS.map((band) => (
                      <option key={band} value={band}>
                        {PEER_HEIGHT_BAND_LABELS[band]}
                      </option>
                    ))}
                  </select>
                </label>
              </div>
            </div>

            <div
              role="radiogroup"
              aria-label="Distance"
              className="mt-3 flex flex-wrap gap-2"
            >
              {distances.map((distance) => {
                const active = distance.id === chosenDistance.id;
                return (
                  <label
                    key={distance.id}
                    className={cn(
                      "inline-flex min-h-9 cursor-pointer select-none items-center rounded-full border px-3.5 text-[0.8125rem] font-medium leading-none transition-colors duration-150 has-[:focus-visible]:outline-2 has-[:focus-visible]:outline-offset-2 has-[:focus-visible]:outline-ring",
                      active
                        ? "border-primary bg-primary text-on-primary"
                        : "border-outline bg-surface text-on-surface hover:border-outline-strong hover:bg-surface-muted",
                    )}
                  >
                    <input
                      type="radio"
                      name="peer-distance"
                      value={distance.id}
                      checked={active}
                      onChange={() => setDistanceChoice(distance.id)}
                      className="sr-only"
                    />
                    {distance.label}
                  </label>
                );
              })}
            </div>

            <div className="mt-4 rounded-xl border border-outline bg-surface-muted/40 p-4 sm:p-5">
              {!demo && (today === null || query.isPending) ? (
                <div
                  aria-busy="true"
                  aria-label="Loading peer comparison"
                >
                  <span className="sr-only">Loading peer comparison...</span>
                  <Skeleton className="h-16 w-full" rounded="lg" />
                </div>
              ) : error ? (
                storeUnavailable ? (
                  <p className="text-sm leading-relaxed text-muted">
                    {error instanceof ApiClientError
                      ? error.message
                      : "Peer comparison is not available yet."}
                  </p>
                ) : (
                  <div className="flex flex-wrap items-center justify-between gap-3">
                    <p role="alert" className="text-sm text-muted">
                      {error instanceof ApiClientError &&
                      error.code === "account_required"
                        ? "Sign in with a zone2 account to compare with other athletes."
                        : "Peer comparison could not load."}
                    </p>
                    {!(error instanceof ApiClientError) ||
                    error.code !== "account_required" ? (
                      <button
                        type="button"
                        onClick={() => void query.refetch()}
                        className="inline-flex h-8 items-center rounded-lg border border-outline-strong px-3 text-xs font-medium text-on-surface transition-colors hover:bg-surface-muted focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
                      >
                        Try again
                      </button>
                    ) : null}
                  </div>
                )
              ) : summary ? (
                <PeerSummaryPanel
                  summary={summary}
                  ownSeconds={ownSeconds}
                  distanceLabel={chosenDistance.label}
                  sport={sport}
                />
              ) : null}
            </div>

            {!demo && today !== null && summary ? (
              <p className="mt-3 text-xs leading-relaxed text-muted">
                {profile?.peerComparison === true ? (
                  <>
                    Your best times are in the group. Manage this in{" "}
                    <Link
                      href="/settings"
                      className="font-medium text-on-surface underline decoration-outline-strong underline-offset-4 hover:decoration-primary"
                    >
                      Settings → Account
                    </Link>
                    .
                  </>
                ) : (
                  <>
                    Your times are not in the group yet. Turn on Join peer
                    comparison in{" "}
                    <Link
                      href="/settings"
                      className="font-medium text-on-surface underline decoration-outline-strong underline-offset-4 hover:decoration-primary"
                    >
                      Settings → Account
                    </Link>{" "}
                    to add them.
                  </>
                )}
              </p>
            ) : null}
          </>
        )}
      </section>
    </Reveal>
  );
}

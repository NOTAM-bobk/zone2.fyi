"use client";

import { useMemo, useState } from "react";
import {
  ArrowRight,
  HeartPulse,
  Minus,
  TrendingDown,
  TrendingUp,
} from "lucide-react";
import { EmptyPanel } from "@/components/fitness/empty-panel";
import {
  HealthContributionsChart,
  HealthSignalTrendChart,
} from "@/components/fitness/health-charts";
import { HealthHistoryChart } from "@/components/fitness/health-history-chart";
import { HealthShape } from "@/components/fitness/health-shape";
import { AnimatedValue } from "@/components/ui/animated-value";
import { Reveal } from "@/components/ui/reveal";
import { StatHelp } from "@/components/ui/stat-help";
import type { DateRange } from "@/lib/calendar";
import { formatDayShort } from "@/lib/calendar-format";
import { dateKeyToUtcMs, MIN_DATE_KEY, type DateKey } from "@/lib/date-keys";
import {
  buildHealthAssessment,
  buildHealthContributions,
  buildHealthHistory,
  HEALTH_GRADE_BANDS,
  type HealthContribution,
  type HealthDimension,
  type HealthDimensionId,
  type HealthGrade,
  type HealthHistory,
  type HealthReasonTone,
  type HealthTone,
} from "@/lib/health";
import type { WellnessDay } from "@/lib/intervals/types";
import { cn } from "@/lib/utils";

const GRADE_TONE: Record<HealthTone, string> = {
  strong: "bg-secondary-container text-on-secondary-container",
  steady: "bg-surface-container text-muted",
  watch: "bg-error-container text-on-error-container",
};

const REASON_DOT: Record<HealthReasonTone, string> = {
  good: "bg-secondary",
  neutral: "bg-outline-strong",
  watch: "bg-[var(--chart-form-negative)]",
};

const CHANGE_TONE: Record<"up" | "down" | "flat", string> = {
  up: "bg-secondary-container text-on-secondary-container",
  down: "bg-error-container text-on-error-container",
  flat: "bg-surface-container text-muted",
};

/** Plain-language help for how each health signal is scored. */
const SIGNAL_HELP: Record<HealthDimensionId, string> = {
  sleep:
    "Sleep scores 7.5 to 9.5 hours as full marks, then blends in sleep quality when your wearable records a sleep score.",
  hrv: "HRV is compared with your own 4-week baseline. A value above baseline raises the score.",
  restingHeartRate:
    "Resting heart rate is compared with your own 4-week baseline. A lower value than usual raises the score.",
  activity: "Steps score higher as your daily movement rises, up to 10,000 a day.",
  recovery:
    "Recovery uses your readiness score. When readiness is not synced, it estimates recovery from HRV and resting heart rate.",
  load: "Load compares your 7-day training load with your 6-week fitness base. 0.8 to 1.3× is on target.",
};

function gradeBandRange(min: number, max: number): string {
  return max >= 100 ? `${min}–100` : `${min}–${max - 1}`;
}

function GradeChip({ grade }: { grade: HealthGrade }) {
  return (
    <span
      className={cn(
        "inline-flex items-baseline gap-1 rounded-md px-1.5 py-1 text-[0.68rem] font-medium leading-none",
        GRADE_TONE[grade.tone],
      )}
    >
      <span className="text-xs font-semibold">{grade.letter}</span>
      <span>{grade.label}</span>
    </span>
  );
}

function ScoreChangeBadge({ change }: { change: number }) {
  const direction = change > 0 ? "up" : change < 0 ? "down" : "flat";
  const Icon =
    direction === "up"
      ? TrendingUp
      : direction === "down"
        ? TrendingDown
        : Minus;
  const amount = Math.abs(change);
  return (
    <span
      className={cn(
        "inline-flex items-center gap-1 rounded-lg px-2 py-1 text-xs font-semibold leading-none",
        CHANGE_TONE[direction],
      )}
    >
      <Icon aria-hidden="true" className="size-3.5" strokeWidth={2} />
      {change > 0 ? "+" : change < 0 ? "−" : ""}
      {amount} {amount === 1 ? "point" : "points"}
    </span>
  );
}

function summarizeHealthHistory(history: HealthHistory): string {
  const { first, last, gradeChanges } = history;
  if (!first || !last) {
    return "Health history. No health readings in the selected range.";
  }
  if (first.date === last.date) {
    return `Health history. One scored day in the selected range: score ${first.score}, grade ${first.grade.letter}, on ${formatDayShort(first.date, true)}.`;
  }
  const movement = last.score - first.score;
  const movementText =
    movement === 0
      ? "no change"
      : `${movement > 0 ? "up" : "down"} ${Math.abs(movement)} ${
          Math.abs(movement) === 1 ? "point" : "points"
        }`;
  const parts = [
    `Health score history from ${formatDayShort(first.date, true)} to ${formatDayShort(last.date, true)}.`,
    `Score went from ${first.score} to ${last.score}, ${movementText}.`,
  ];
  if (gradeChanges.length === 0) {
    parts.push(`Grade stayed at ${last.grade.letter}.`);
  } else {
    const changes = gradeChanges
      .map(
        (item) =>
          `${item.from} to ${item.to} on ${formatDayShort(item.date, true)}`,
      )
      .join("; ");
    parts.push(
      first.grade.letter === last.grade.letter
        ? `Grade started and ended at ${last.grade.letter}, with changes along the way: ${changes}.`
        : `Grade went from ${first.grade.letter} to ${last.grade.letter}. Grade changes: ${changes}.`,
    );
  }
  return parts.join(" ");
}

function SignalTile({
  item,
  contribution,
}: {
  item: HealthDimension;
  contribution?: HealthContribution;
}) {
  const score = item.score;
  return (
    <div className="min-w-0 rounded-xl border border-outline bg-surface-muted/40 p-3.5">
      <dt className="flex items-center justify-between gap-2">
        <span className="truncate text-xs font-medium text-muted">
          {item.label}
        </span>
        <span className="tnum shrink-0 text-sm font-semibold text-on-surface">
          {score !== null ? score : "—"}
          {score !== null ? (
            <span className="text-[0.68rem] font-medium text-muted"> /100</span>
          ) : null}
        </span>
      </dt>
      <dd className="mt-2">
        <div
          aria-hidden="true"
          className="h-1.5 overflow-hidden rounded-full bg-surface-container"
        >
          {score !== null ? (
            <div
              className={cn(
                "h-full rounded-full",
                score >= 60
                  ? "bg-[var(--data)]"
                  : "bg-[var(--chart-form-negative)]",
              )}
              style={{ width: `${score}%` }}
            />
          ) : null}
        </div>
        <p className="tnum mt-2 truncate text-[0.8125rem] font-medium text-on-surface">
          {item.valueLabel}
        </p>
        <p className="mt-0.5 truncate text-[0.68rem] text-muted">
          {item.detail}
        </p>
        {contribution ? (
          <p className="tnum mt-1.5 truncate text-[0.68rem] text-muted">
            Adds{" "}
            <span className="font-semibold text-on-surface">
              {contribution.points.toFixed(1)} pts
            </span>{" "}
            · {Math.round(contribution.weightShare)}% weight
          </p>
        ) : null}
      </dd>
    </div>
  );
}

/**
 * Fitness → Health. Grades overall health from whatever wearable signals are
 * available, builds the shape from the signal scores, and says why the grade
 * landed where it did.
 */
export function HealthSection({
  wellness,
  today,
  range,
}: {
  wellness: readonly WellnessDay[];
  today: DateKey;
  range: DateRange;
}) {
  const [selectedSignal, setSelectedSignal] = useState<HealthDimensionId | null>(
    null,
  );
  const health = useMemo(
    () => buildHealthAssessment(wellness, today),
    [today, wellness],
  );
  const history = useMemo(
    () => buildHealthHistory(wellness, range, today),
    [range, today, wellness],
  );
  const contributions = useMemo(
    () => (health ? buildHealthContributions(health) : []),
    [health],
  );
  const contributionById = useMemo(
    () => new Map(contributions.map((item) => [item.id, item])),
    [contributions],
  );

  if (!health) {
    return (
      <section
        aria-label="Health"
        className="rounded-2xl surface-3d p-4 shadow-panel sm:p-6"
      >
        <EmptyPanel
          pose="sleep"
          icon={HeartPulse}
          title="No health readings yet"
          body="Wear your watch for a few nights, then sync sleep, HRV, resting heart rate, steps, or readiness. The score and shape build from whatever your wearable tracks."
        />
      </section>
    );
  }

  const { score, grade, dimensions, reasons, missing, availableCount, latestDate } =
    health;
  const visibleGradeChanges = history.gradeChanges.slice(-4);
  const earlierGradeChanges = Math.max(0, history.gradeChanges.length - 4);
  const historyEnd = range.to < today ? range.to : today;

  const availableSignals = health.dimensions.filter(
    (item) => item.score !== null,
  );
  const activeSignalId: HealthDimensionId =
    selectedSignal &&
    availableSignals.some((item) => item.id === selectedSignal)
      ? selectedSignal
      : (availableSignals[0]?.id ?? "sleep");
  const activeSignal =
    health.dimensions.find((item) => item.id === activeSignalId) ?? null;
  let signalMin: number | null = null;
  let signalMax: number | null = null;
  let signalSum = 0;
  let signalCount = 0;
  let signalLatest: number | null = null;
  for (const point of history.points) {
    const value = point.signals[activeSignalId];
    if (value === null) continue;
    signalLatest = value;
    signalSum += value;
    signalCount += 1;
    if (signalMin === null || value < signalMin) signalMin = value;
    if (signalMax === null || value > signalMax) signalMax = value;
  }
  const signalAverage =
    signalCount > 0 ? Math.round(signalSum / signalCount) : null;

  return (
    <div className="space-y-4 sm:space-y-5">
      <Reveal>
        <section
          aria-labelledby="health-heading"
          className="rounded-2xl surface-3d p-4 shadow-panel sm:p-6"
        >
          <div className="flex flex-wrap items-start justify-between gap-2">
            <div className="min-w-0">
              <h2
                id="health-heading"
                className="display-title text-[1.35rem] text-on-surface"
              >
                Health
              </h2>
              <p className="mt-0.5 max-w-xl text-xs leading-relaxed text-muted">
                One grade for how your body is coping, built from the signals
                your wearable tracks.
              </p>
            </div>
            {latestDate ? (
              <p className="text-xs text-muted">
                Latest reading {formatDayShort(latestDate, true)}
              </p>
            ) : null}
          </div>

          <div className="mt-4 grid items-center gap-5 lg:grid-cols-[minmax(0,23rem)_minmax(0,1fr)] lg:gap-8">
            <figure className="m-0 min-w-0">
              <HealthShape dimensions={dimensions} />
            </figure>

            <div className="min-w-0">
              <div className="flex flex-wrap items-end gap-x-3 gap-y-2">
                <div className="flex items-end gap-1.5">
                  <AnimatedValue
                    text={String(score)}
                    className="display-number text-[clamp(3.25rem,14vw,4.5rem)] leading-[0.85] text-on-surface"
                  />
                  <span className="pb-1 text-sm font-medium text-muted">
                    / 100
                  </span>
                </div>
                <span
                  className={cn(
                    "mb-1 inline-flex items-baseline gap-1.5 rounded-xl px-3 py-1.5",
                    GRADE_TONE[grade.tone],
                  )}
                >
                  <span className="text-lg font-semibold leading-none">
                    {grade.letter}
                  </span>
                  <span className="text-xs font-medium leading-none">
                    {grade.label}
                  </span>
                </span>
              </div>
              <p className="mt-3 text-sm leading-relaxed text-on-surface">
                {grade.summary}
              </p>
              <p className="mt-1 text-xs leading-relaxed text-muted">
                Built from {availableCount} of {dimensions.length} signals.
                Missing signals stay out of the score instead of counting as
                zero.
              </p>

              <div className="mt-4">
                <h3 className="text-xs font-semibold text-on-surface">
                  Grade scale
                </h3>
                <ul className="mt-2 flex flex-wrap gap-1.5">
                  {HEALTH_GRADE_BANDS.map((band) => {
                    const current = band.letter === grade.letter;
                    return (
                      <li
                        key={band.letter}
                        className={cn(
                          "tnum inline-flex items-center gap-1.5 rounded-lg px-2 py-1 text-[0.68rem] leading-none",
                          current
                            ? GRADE_TONE[band.tone]
                            : "bg-surface-muted/60 text-muted",
                        )}
                      >
                        <span className="font-semibold">{band.letter}</span>
                        <span className={current ? undefined : "font-medium"}>
                          {band.label}
                        </span>
                        <span className="opacity-75">
                          {gradeBandRange(band.min, band.max)}
                        </span>
                        {current ? (
                          <span className="sr-only">(current grade)</span>
                        ) : null}
                      </li>
                    );
                  })}
                </ul>
              </div>

              <div className="mt-5">
                <h3 className="text-xs font-semibold text-on-surface">
                  Why this score
                </h3>
                <ul className="mt-2.5 space-y-2.5">
                  {reasons.map((reason) => (
                    <li key={reason.id} className="flex gap-2.5">
                      <span
                        aria-hidden="true"
                        className={cn(
                          "mt-1.5 size-1.5 shrink-0 rounded-full",
                          REASON_DOT[reason.tone],
                        )}
                      />
                      <div className="min-w-0">
                        <p className="text-[0.8125rem] font-medium leading-snug text-on-surface">
                          {reason.title}
                        </p>
                        <p className="mt-0.5 text-xs leading-relaxed text-muted">
                          {reason.detail}
                        </p>
                      </div>
                    </li>
                  ))}
                </ul>
              </div>
            </div>
          </div>
        </section>
      </Reveal>

      <Reveal>
        <section
          aria-labelledby="health-history-heading"
          className="rounded-2xl surface-3d p-4 shadow-panel transition-[border-color] duration-200 hover:border-outline-strong sm:p-6"
        >
          <div className="min-w-0">
            <h2
              id="health-history-heading"
              className="display-title text-[1.2rem] text-on-surface"
            >
              Health history
            </h2>
            <p className="mt-0.5 max-w-2xl text-xs leading-relaxed text-muted">
              Your overall score and grade for each day in the selected range,
              from the same signals and weights.
            </p>
          </div>

          {history.first && history.last ? (
            <>
              {history.first.date === history.last.date ? (
                <p className="mt-4 text-xs leading-relaxed text-muted">
                  One scored day in this range (
                  {formatDayShort(history.first.date, true)} ·{" "}
                  <span className="font-semibold text-on-surface">
                    {history.first.score}
                  </span>{" "}
                  / 100). Choose a longer range to see a trend.
                </p>
              ) : (
                <div className="mt-4 flex flex-wrap items-center gap-x-3 gap-y-2">
                  <div className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1">
                    <span className="text-[0.68rem] font-medium uppercase tracking-wide text-muted">
                      Start
                    </span>
                    <span className="tnum text-sm font-semibold text-on-surface">
                      {history.first.score}
                    </span>
                    <GradeChip grade={history.first.grade} />
                    <span className="text-[0.68rem] text-muted">
                      {formatDayShort(history.first.date, true)}
                    </span>
                  </div>
                  <ArrowRight
                    aria-hidden="true"
                    className="size-4 shrink-0 text-muted"
                  />
                  <div className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1">
                    <span className="text-[0.68rem] font-medium uppercase tracking-wide text-muted">
                      End
                    </span>
                    <span className="tnum text-sm font-semibold text-on-surface">
                      {history.last.score}
                    </span>
                    <GradeChip grade={history.last.grade} />
                    <span className="text-[0.68rem] text-muted">
                      {formatDayShort(history.last.date, true)}
                    </span>
                  </div>
                  {history.change !== null ? (
                    <div className="ml-auto">
                      <ScoreChangeBadge change={history.change} />
                    </div>
                  ) : null}
                </div>
              )}

              <div className="mt-2">
                <HealthHistoryChart
                  history={history}
                  rangeStartMs={
                    range.from === MIN_DATE_KEY
                      ? history.first.timeMs
                      : dateKeyToUtcMs(range.from)
                  }
                  rangeEndMs={dateKeyToUtcMs(historyEnd)}
                />
                <p className="sr-only">{summarizeHealthHistory(history)}</p>
              </div>

              <div className="mt-3 border-t border-outline pt-3">
                {history.gradeChanges.length === 0 ? (
                  <p className="text-xs text-muted">
                    Grade stayed at{" "}
                    <span className="font-medium text-on-surface">
                      {history.last.grade.letter} · {history.last.grade.label}
                    </span>{" "}
                    across this range.
                  </p>
                ) : (
                  <div className="flex flex-wrap items-center gap-x-2 gap-y-1.5">
                    <span className="text-xs font-medium text-on-surface">
                      Grade changes
                    </span>
                    {visibleGradeChanges.map((change) => (
                      <span
                        key={change.date}
                        className="inline-flex items-center gap-1.5 rounded-md bg-surface-container px-2 py-1 text-[0.68rem] font-medium leading-none text-muted"
                      >
                        <span className="font-semibold text-on-surface">
                          {change.from} → {change.to}
                        </span>
                        <span className="tnum">
                          {formatDayShort(change.date)}
                        </span>
                      </span>
                    ))}
                    {earlierGradeChanges > 0 ? (
                      <span className="text-[0.68rem] text-muted">
                        +{earlierGradeChanges} earlier
                      </span>
                    ) : null}
                  </div>
                )}
              </div>
            </>
          ) : (
            <div className="mt-4">
              <EmptyPanel
                pose="sleep"
                icon={HeartPulse}
                title="No health readings in this range"
                body="Choose a longer range or sync new readings to see how your score and grade changed."
              />
            </div>
          )}
        </section>
      </Reveal>

      <Reveal>
        <section
          aria-labelledby="health-signal-trend-heading"
          className="rounded-2xl surface-3d p-4 shadow-panel transition-[border-color] duration-200 hover:border-outline-strong sm:p-6"
        >
          <div className="min-w-0">
            <h2
              id="health-signal-trend-heading"
              className="display-title flex items-center gap-2 text-[1.2rem] text-on-surface"
            >
              Signal trends
              <StatHelp label="Signal trends">
                Each signal gets a 0–100 score every day from the same seven
                day window and weights as your health score. The background
                bands match the grade scale, so a line in the green band is
                strong.
              </StatHelp>
            </h2>
            <p className="mt-0.5 max-w-2xl text-xs leading-relaxed text-muted">
              Pick a signal to see how its score moved across this range. The
              background bands match the grade scale.
            </p>
          </div>

          <div
            role="group"
            aria-label="Health signal"
            className="mt-4 flex flex-wrap items-center gap-1.5"
          >
            {availableSignals.map((item) => {
              const active = item.id === activeSignalId;
              return (
                <button
                  key={item.id}
                  type="button"
                  aria-pressed={active}
                  onClick={() => setSelectedSignal(item.id)}
                  className={cn(
                    "inline-flex h-8 items-center gap-1.5 rounded-lg border px-2.5 text-xs font-medium transition-[background-color,border-color,color] duration-150 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring",
                    active
                      ? "border-transparent bg-on-surface text-surface"
                      : "border-outline bg-surface-muted/40 text-muted hover:border-outline-strong hover:text-on-surface",
                  )}
                >
                  {item.label}
                  <span className="tnum text-[0.68rem] opacity-80">
                    {item.score}
                  </span>
                </button>
              );
            })}
          </div>

          {activeSignal ? (
            <div className="mt-4 flex flex-wrap items-start justify-between gap-x-4 gap-y-2">
              <p className="max-w-2xl text-xs leading-relaxed text-muted">
                {SIGNAL_HELP[activeSignal.id]}
              </p>
              <dl className="flex flex-wrap items-baseline gap-x-4 gap-y-1 text-xs text-muted">
                <div>
                  <dt className="inline">Latest </dt>
                  <dd className="tnum inline font-semibold text-on-surface">
                    {signalLatest ?? "—"}
                  </dd>
                </div>
                <div>
                  <dt className="inline">Average </dt>
                  <dd className="tnum inline font-semibold text-on-surface">
                    {signalAverage ?? "—"}
                  </dd>
                </div>
                <div>
                  <dt className="inline">Range </dt>
                  <dd className="tnum inline font-semibold text-on-surface">
                    {signalMin !== null && signalMax !== null
                      ? `${signalMin}–${signalMax}`
                      : "—"}
                  </dd>
                </div>
              </dl>
            </div>
          ) : null}

          {history.first &&
          history.last &&
          history.first.date !== history.last.date ? (
            <div className="mt-2">
              <HealthSignalTrendChart
                history={history}
                signalId={activeSignalId}
                signalLabel={activeSignal?.label ?? "Signal"}
                rangeStartMs={
                  range.from === MIN_DATE_KEY
                    ? history.first.timeMs
                    : dateKeyToUtcMs(range.from)
                }
                rangeEndMs={dateKeyToUtcMs(historyEnd)}
              />
              <p className="sr-only">
                {activeSignal?.label ?? "Signal"} score trend from{" "}
                {formatDayShort(history.first.date, true)} to{" "}
                {formatDayShort(history.last.date, true)}. Latest{" "}
                {signalLatest ?? "no reading"}, average{" "}
                {signalAverage ?? "not available"}, range{" "}
                {signalMin !== null && signalMax !== null
                  ? `${signalMin} to ${signalMax}`
                  : "not available"}
                .
              </p>
            </div>
          ) : (
            <p className="mt-4 rounded-xl border border-dashed border-outline bg-surface-muted/40 px-4 py-3 text-xs leading-relaxed text-muted">
              One scored day in this range. Choose a longer range to see how
              this signal moves.
            </p>
          )}
        </section>
      </Reveal>

      <Reveal>
        <section
          aria-labelledby="health-signals-heading"
          className="rounded-2xl surface-3d p-4 shadow-panel sm:p-6"
        >
          <div className="min-w-0">
            <h2
              id="health-signals-heading"
              className="display-title text-[1.2rem] text-on-surface"
            >
              What shapes it
            </h2>
            <p className="mt-0.5 max-w-2xl text-xs leading-relaxed text-muted">
              Each area scores 0 to 100 from your last 7 days and sets one
              point of the shape. HRV and resting heart rate compare with your
              own 4-week baseline.
            </p>
          </div>
          <dl className="mt-4 grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
            {dimensions.map((item) => (
              <SignalTile
                key={item.id}
                item={item}
                contribution={contributionById.get(item.id)}
              />
            ))}
          </dl>
          {contributions.length > 0 ? (
            <div className="mt-4 rounded-xl border border-outline bg-surface-muted/30 p-3.5 sm:p-4">
              <div className="flex flex-wrap items-baseline justify-between gap-2">
                <h3 className="flex items-center gap-1.5 text-xs font-semibold text-on-surface">
                  Points from each signal
                  <StatHelp label="Points from each signal">
                    Each signal&apos;s 0–100 score is multiplied by its weight,
                    then scaled so the signals with data share 100 points. The
                    light track is the most that signal can add at a score of
                    100.
                  </StatHelp>
                </h3>
                <p className="text-[0.68rem] text-muted">
                  Signals with data share 100 points by weight.
                </p>
              </div>
              <div className="mt-2">
                <HealthContributionsChart contributions={contributions} />
                <p className="sr-only">
                  {contributions
                    .map(
                      (item) =>
                        `${item.label} adds ${item.points.toFixed(1)} of ${item.maxPoints.toFixed(1)} points from a signal score of ${item.score}.`,
                    )
                    .join(" ")}
                </p>
              </div>
            </div>
          ) : null}
          {missing.length > 0 ? (
            <div className="mt-4 rounded-xl border border-dashed border-outline-strong px-3.5 py-3">
              <p className="text-xs font-medium text-on-surface">
                Not in the shape yet
              </p>
              <ul className="mt-1.5 space-y-1 text-xs leading-relaxed text-muted">
                {missing.map((item) => (
                  <li key={item.id}>
                    <span className="font-medium text-on-surface">
                      {item.label}:
                    </span>{" "}
                    {item.missingHint}
                  </li>
                ))}
              </ul>
            </div>
          ) : null}
        </section>
      </Reveal>
    </div>
  );
}

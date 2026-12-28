"use client";

import { useMemo, useState } from "react";
import Link from "next/link";
import {
  CartesianGrid,
  ComposedChart,
  Line,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";
import { HeartPulse, RefreshCw } from "lucide-react";
import { DataError } from "@/components/app/data-error";
import { ChartTooltipCard } from "@/components/fitness/chart-tooltip";
import { Button } from "@/components/ui/button";
import { InlineAlert } from "@/components/ui/inline-alert";
import { MascotBadge } from "@/components/ui/mascot";
import { SegmentedControl } from "@/components/ui/segmented-control";
import { useFatigueTests } from "@/hooks/use-fatigue-tests";
import { useTodayKey } from "@/hooks/use-today-key";
import { useUnitSystem } from "@/hooks/use-unit-system";
import { formatActivityDate } from "@/lib/calendar-format";
import {
  formatEfficiency,
  formatTestOutput,
  type AnalyzedTestEffort,
  type FatigueTestSeries,
  type FatigueTestSignal,
  type FatigueTestSport,
} from "@/lib/fatigue-tests";
import type { UnitSystem } from "@/lib/units";
import { cn } from "@/lib/utils";

type ChartRow = {
  id: string;
  date: string;
  output: string;
  avgHeartRate: number;
  efficiency: number;
  drift: number;
  recovery60: number | null;
  rpe: number | null;
  signalLabel: string;
};

function shortDate(date: string): string {
  return date.slice(5).replace("-", "/");
}

function signed(value: number | null, digits = 0, suffix = ""): string {
  if (value === null || !Number.isFinite(value)) return "";
  const factor = 10 ** digits;
  const rounded = Math.round(value * factor) / factor;
  const text = rounded > 0 ? `+${rounded}` : String(rounded);
  return `${text}${suffix}`;
}

function FatigueChartTooltip({
  active,
  payload,
  sport,
}: {
  active?: boolean;
  payload?: ReadonlyArray<{ payload?: ChartRow }>;
  sport: FatigueTestSport;
}) {
  const row = active ? payload?.[0]?.payload : undefined;
  if (!row) return null;
  const items = [
    { key: "output", label: "Output", value: row.output },
    { key: "hr", label: "Avg heart rate", value: `${Math.round(row.avgHeartRate)} bpm`, color: "var(--chart-hr)" },
    { key: "eff", label: "Efficiency", value: `index ${row.efficiency.toFixed(2)}`, color: "var(--chart-pace)" },
    { key: "drift", label: "HR drift", value: `${signed(row.drift, 1)}%` },
  ];
  if (row.recovery60 !== null) {
    items.push({
      key: "recovery",
      label: "1 min recovery",
      value: `${Math.round(row.recovery60)} bpm drop`,
    });
  }
  if (row.rpe !== null) {
    items.push({ key: "rpe", label: "RPE", value: `${row.rpe}/10` });
  }
  return (
    <ChartTooltipCard
      title={formatShortDate(row.date)}
      subtitle={`${sport === "ride" ? "Ride" : "Run"} test · ${row.signalLabel}`}
      items={items}
    />
  );
}

function formatShortDate(date: string): string {
  const [year, month, day] = date.split("-");
  if (!year || !month || !day) return date;
  return `${day}/${month}/${year}`;
}

function signalTone(signal: FatigueTestSignal): string {
  switch (signal) {
    case "fatigue":
      return "border-[color-mix(in_oklab,var(--error)_35%,transparent)] bg-error-surface text-on-error-surface";
    case "fitness":
      return "border-[color-mix(in_oklab,var(--data)_35%,transparent)] bg-data-soft text-on-surface";
    case "baseline":
      return "border-outline bg-surface-muted text-muted";
    default:
      return "border-outline bg-surface text-muted";
  }
}

function FatigueTrendChart({
  series,
  unitSystem,
}: {
  series: FatigueTestSeries;
  unitSystem: UnitSystem;
}) {
  const rows = useMemo<ChartRow[]>(
    () =>
      series.efforts.map((effort) => ({
        id: `${effort.activityId}-${effort.date}`,
        date: effort.date,
        output: formatTestOutput(effort, unitSystem, series.sport),
        avgHeartRate: effort.avgHeartRate,
        efficiency: effort.efficiency,
        drift: effort.hrDriftPercent,
        recovery60: effort.hrRecovery60,
        rpe: effort.rpe,
        signalLabel: effort.signalLabel,
      })),
    [series, unitSystem],
  );
  const efficiencyLabel =
    series.metric === "power" ? "Efficiency (W/bpm)" : "Efficiency (m/beat)";

  return (
    <div className="min-w-0">
      <ul className="mb-3 flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-muted">
        <li className="inline-flex items-center gap-1.5">
          <span
            aria-hidden="true"
            className="h-0.5 w-3 rounded-full bg-[var(--chart-hr)]"
          />
          Average heart rate
        </li>
        <li className="inline-flex items-center gap-1.5">
          <span
            aria-hidden="true"
            className="h-0.5 w-3 rounded-full bg-[var(--chart-pace)]"
          />
          {efficiencyLabel}
        </li>
      </ul>
      <div className="summary-chart h-64 w-full min-w-0 sm:h-72">
        <ResponsiveContainer width="100%" height="100%">
          <ComposedChart
            data={rows}
            margin={{ top: 8, right: 0, bottom: 0, left: -8 }}
            accessibilityLayer
            aria-label={`Average heart rate and efficiency for the ${series.label} test series`}
          >
            <CartesianGrid
              vertical={false}
              stroke="var(--chart-grid)"
              strokeDasharray="3 6"
            />
            <XAxis
              dataKey="date"
              tickLine={false}
              axisLine={false}
              tick={{ fill: "var(--chart-axis)", fontSize: 10 }}
              tickFormatter={(value: string) => shortDate(value)}
              tickMargin={8}
              minTickGap={8}
            />
            <YAxis
              yAxisId="hr"
              width={40}
              tickLine={false}
              axisLine={false}
              tick={{ fill: "var(--chart-axis)", fontSize: 10 }}
              domain={["auto", "auto"]}
              tickFormatter={(value: number) => `${Math.round(value)}`}
            />
            <YAxis
              yAxisId="eff"
              orientation="right"
              width={42}
              tickLine={false}
              axisLine={false}
              tick={{ fill: "var(--chart-axis)", fontSize: 10 }}
              domain={["auto", "auto"]}
              tickFormatter={(value: number) => value.toFixed(2)}
            />
            <Tooltip
              cursor={{
                stroke: "var(--chart-cursor)",
                strokeDasharray: "3 3",
                strokeWidth: 1,
              }}
              content={<FatigueChartTooltip sport={series.sport} />}
              wrapperStyle={{ outline: "none" }}
              isAnimationActive={false}
            />
            <Line
              yAxisId="hr"
              type="monotone"
              dataKey="avgHeartRate"
              name="Average heart rate"
              stroke="var(--chart-hr)"
              strokeWidth={2}
              dot={{ r: 3, strokeWidth: 0, fill: "var(--chart-hr)" }}
              activeDot={{ r: 4, strokeWidth: 0 }}
              isAnimationActive={false}
            />
            <Line
              yAxisId="eff"
              type="monotone"
              dataKey="efficiency"
              name={efficiencyLabel}
              stroke="var(--chart-pace)"
              strokeWidth={2}
              strokeDasharray="4 4"
              dot={{ r: 2.5, strokeWidth: 0, fill: "var(--chart-pace)" }}
              activeDot={{ r: 4, strokeWidth: 0 }}
              isAnimationActive={false}
            />
          </ComposedChart>
        </ResponsiveContainer>
      </div>
    </div>
  );
}

function StatCell({
  label,
  value,
  hint,
}: {
  label: string;
  value: string;
  hint?: string;
}) {
  return (
    <div className="min-w-0">
      <dt className="text-xs font-medium text-muted">{label}</dt>
      <dd className="display-number mt-1.5 text-xl leading-none text-on-surface">
        {value}
      </dd>
      {hint ? <p className="tnum mt-1.5 text-xs text-muted">{hint}</p> : null}
    </div>
  );
}

function LatestTestStats({
  series,
  unitSystem,
}: {
  series: FatigueTestSeries;
  unitSystem: UnitSystem;
}) {
  const latest: AnalyzedTestEffort = series.latest;
  const recoveryHint =
    latest.hrRecovery60 === null
      ? "Needs heart rate after the effort"
      : latest.recoveryDelta !== null
        ? `${signed(latest.recoveryDelta)} bpm vs baseline`
        : "Baseline: " +
          (series.efforts[0]?.hrRecovery60 !== null &&
          series.efforts[0]?.hrRecovery60 !== undefined
            ? `${Math.round(series.efforts[0].hrRecovery60)} bpm drop`
            : "no data yet");
  return (
    <dl className="grid grid-cols-2 gap-x-4 gap-y-5 sm:grid-cols-3 xl:grid-cols-6">
      <StatCell
        label="Output"
        value={formatTestOutput(latest, unitSystem, series.sport)}
        hint={`${signed(latest.outputDeltaPercent, 1)}% vs baseline`}
      />
      <StatCell
        label="Average heart rate"
        value={`${Math.round(latest.avgHeartRate)} bpm`}
        hint={
          latest.hrDelta !== null
            ? `${signed(latest.hrDelta)} bpm vs baseline`
            : "Baseline test"
        }
      />
      <StatCell
        label="Heart-rate drift"
        value={`${signed(latest.hrDriftPercent, 1)}%`}
        hint={
          latest.driftDelta !== null
            ? `${signed(latest.driftDelta, 1)} pts vs baseline`
            : "Second half vs first half"
        }
      />
      <StatCell
        label="Recovery after 1 min"
        value={
          latest.hrRecovery60 === null
            ? "No data"
            : `${Math.round(latest.hrRecovery60)} bpm drop`
        }
        hint={recoveryHint}
      />
      <StatCell
        label="RPE"
        value={latest.rpe === null ? "No data" : `${latest.rpe}/10`}
        hint={
          latest.rpeDelta !== null
            ? `${signed(latest.rpeDelta, 1)} pts vs baseline`
            : latest.rpe === null
              ? "Add RPE on the activity page"
              : "Baseline test"
        }
      />
      <StatCell
        label="Efficiency"
        value={formatEfficiency(latest)}
        hint={
          latest.efficiencyDeltaPercent !== null
            ? `${signed(latest.efficiencyDeltaPercent, 1)}% vs baseline`
            : "Baseline test"
        }
      />
    </dl>
  );
}

function SeriesDetail({
  series,
  unitSystem,
  todayKey,
}: {
  series: FatigueTestSeries;
  unitSystem: UnitSystem;
  todayKey: string | null;
}) {
  const statusTone =
    series.status === "fatigue"
      ? "border-[color-mix(in_oklab,var(--error)_30%,transparent)] bg-error-surface text-on-error-surface"
      : series.status === "improving"
        ? "border-[color-mix(in_oklab,var(--data)_30%,transparent)] bg-data-soft text-on-surface"
        : "border-outline bg-surface-muted/50 text-on-surface";

  return (
    <div className="space-y-4">
      <section
        aria-labelledby="fatigue-status-heading"
        className={cn("rounded-2xl border p-5 shadow-panel sm:p-6", statusTone)}
      >
        <div className="flex items-start gap-3">
          <HeartPulse
            aria-hidden="true"
            className="mt-0.5 size-5 shrink-0"
            strokeWidth={1.8}
          />
          <div className="min-w-0">
            <h2
              id="fatigue-status-heading"
              className="display-title text-[1.25rem] leading-tight"
            >
              {series.statusLabel}
            </h2>
            <p className="mt-1.5 max-w-3xl text-sm leading-relaxed">
              {series.summary}
            </p>
            <p className="mt-2.5 max-w-3xl text-sm leading-relaxed opacity-80">
              {series.recommendation}
            </p>
          </div>
        </div>
      </section>

      <section
        aria-label="Latest test numbers"
        className="rounded-2xl surface-3d p-5 shadow-panel sm:p-6"
      >
        <div className="mb-4 flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1">
          <h2 className="text-sm font-semibold text-on-surface">
            Latest test
          </h2>
          <p className="tnum text-xs text-muted">
            {formatActivityDate(
              series.latest.date,
              todayKey ?? series.latest.date,
            )}{" "}
            · baseline from {series.baseline.effortCount}{" "}
            {series.baseline.effortCount === 1 ? "test" : "tests"}
          </p>
        </div>
        <LatestTestStats series={series} unitSystem={unitSystem} />
      </section>

      <section
        aria-label="Heart rate and efficiency trend"
        className="rounded-2xl surface-3d p-5 shadow-panel sm:p-6"
      >
        <div className="mb-4">
          <h2 className="text-sm font-semibold text-on-surface">
            Heart rate and efficiency over time
          </h2>
          <p className="mt-0.5 text-xs leading-relaxed text-muted">
            Lower heart rate at the same output, or more output per heartbeat,
            means the test costs less than it did at baseline.
          </p>
        </div>
        <FatigueTrendChart series={series} unitSystem={unitSystem} />
      </section>

      <section
        aria-labelledby="fatigue-history-heading"
        className="rounded-2xl surface-3d p-5 shadow-panel sm:p-6"
      >
        <h2
          id="fatigue-history-heading"
          className="text-sm font-semibold text-on-surface"
        >
          Test history
        </h2>
        <div className="mt-3 overflow-x-auto">
          <table className="w-full min-w-[46rem] border-collapse text-left text-sm">
            <caption className="sr-only">
              {series.label} test history, oldest first
            </caption>
            <thead>
              <tr className="border-b border-outline text-xs font-medium text-muted">
                <th scope="col" className="py-2 pr-3 font-medium">
                  Date
                </th>
                <th scope="col" className="py-2 pr-3 font-medium">
                  Activity
                </th>
                <th scope="col" className="py-2 pr-3 text-right font-medium">
                  Output
                </th>
                <th scope="col" className="py-2 pr-3 text-right font-medium">
                  Avg HR
                </th>
                <th scope="col" className="py-2 pr-3 text-right font-medium">
                  Drift
                </th>
                <th scope="col" className="py-2 pr-3 text-right font-medium">
                  1 min recovery
                </th>
                <th scope="col" className="py-2 pr-3 text-right font-medium">
                  RPE
                </th>
                <th scope="col" className="py-2 text-right font-medium">
                  Signal
                </th>
              </tr>
            </thead>
            <tbody>
              {series.efforts.map((effort) => (
                <tr
                  key={`${effort.activityId}-${effort.date}`}
                  className="border-b border-outline last:border-0"
                >
                  <td className="tnum whitespace-nowrap py-2.5 pr-3 text-xs text-muted">
                    {formatActivityDate(
                      effort.date,
                      todayKey ?? effort.date,
                    )}
                  </td>
                  <td className="max-w-[13rem] py-2.5 pr-3">
                    <Link
                      href={`/activities/${encodeURIComponent(effort.activityId)}`}
                      className="block truncate text-sm font-medium text-on-surface underline-offset-4 hover:underline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
                    >
                      {effort.activityName}
                    </Link>
                  </td>
                  <td className="tnum whitespace-nowrap py-2.5 pr-3 text-right font-medium text-on-surface">
                    {formatTestOutput(effort, unitSystem, series.sport)}
                  </td>
                  <td className="tnum whitespace-nowrap py-2.5 pr-3 text-right text-on-surface">
                    {Math.round(effort.avgHeartRate)} bpm
                    {effort.hrDelta !== null ? (
                      <span className="ml-1 text-xs text-muted">
                        ({signed(effort.hrDelta)})
                      </span>
                    ) : null}
                  </td>
                  <td className="tnum whitespace-nowrap py-2.5 pr-3 text-right text-on-surface">
                    {signed(effort.hrDriftPercent, 1)}%
                  </td>
                  <td className="tnum whitespace-nowrap py-2.5 pr-3 text-right text-on-surface">
                    {effort.hrRecovery60 === null
                      ? "—"
                      : `${Math.round(effort.hrRecovery60)} bpm`}
                  </td>
                  <td className="tnum whitespace-nowrap py-2.5 pr-3 text-right text-on-surface">
                    {effort.rpe === null ? "—" : `${effort.rpe}/10`}
                  </td>
                  <td className="whitespace-nowrap py-2.5 text-right">
                    <span
                      className={cn(
                        "inline-flex items-center rounded-full border px-2 py-0.5 text-[0.68rem] font-medium",
                        signalTone(effort.signal),
                      )}
                    >
                      {effort.signalLabel}
                    </span>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <ul className="mt-4 space-y-1.5 border-t border-outline pt-3 text-xs leading-relaxed text-muted">
          {series.latest.reasons.map((reason) => (
            <li key={reason}>
              <span className="text-on-surface">Latest test: </span>
              {reason}
            </li>
          ))}
        </ul>
      </section>
    </div>
  );
}

/**
 * Fatigue tests page: detects steady efforts repeated at the same power or
 * pace, then compares heart rate, drift, post-effort recovery, and RPE with
 * the series baseline.
 */
export function FatigueTestsView() {
  const {
    series,
    candidateCount,
    isLoading,
    isError,
    error,
    isFetching,
    refetch,
  } = useFatigueTests();
  const unitSystem = useUnitSystem();
  const todayKey = useTodayKey();
  const [sport, setSport] = useState<"all" | FatigueTestSport>("all");
  const [selectedId, setSelectedId] = useState<string | null>(null);

  const runCount = series.filter((item) => item.sport === "run").length;
  const rideCount = series.filter((item) => item.sport === "ride").length;
  const filtered = useMemo(
    () =>
      sport === "all"
        ? series
        : series.filter((item) => item.sport === sport),
    [series, sport],
  );
  const active =
    filtered.find((item) => item.id === selectedId) ?? filtered[0] ?? null;

  return (
    <div className="space-y-5 sm:space-y-6">
      <section aria-labelledby="fatigue-tests-heading" className="space-y-3">
        <div className="flex flex-wrap items-end justify-between gap-3">
          <div className="min-w-0">
            <h1
              id="fatigue-tests-heading"
              className="display-title text-[1.5rem] text-on-surface sm:text-[1.7rem]"
            >
              Fatigue tests
            </h1>
            <p className="mt-1 max-w-2xl text-sm leading-relaxed text-muted">
              Steady efforts repeated at the same power or pace work as fatigue
              tests. When heart rate, RPE, drift, or recovery after the effort
              get worse at the same output, fatigue is building. When they get
              better, fitness is.
            </p>
          </div>
          <Button
            variant="outline"
            size="sm"
            onClick={refetch}
            disabled={isFetching}
          >
            <RefreshCw
              aria-hidden="true"
              className={cn("size-3.5", isFetching && "animate-spin")}
              strokeWidth={1.8}
            />
            Refresh
          </Button>
        </div>
      </section>

      {isLoading ? (
        <p
          role="status"
          className="rounded-2xl surface-3d px-4 py-6 text-sm text-muted shadow-panel"
        >
          Reading steady efforts from your recent runs and rides…
        </p>
      ) : isError ? (
        <DataError
          title="Could not load fatigue tests"
          error={error ?? new Error("Fatigue tests could not load.")}
          onRetry={refetch}
          isRetrying={isFetching}
        />
      ) : series.length === 0 ? (
        <section
          aria-label="No fatigue tests yet"
          className="flex flex-col items-center rounded-2xl surface-3d px-5 py-10 text-center shadow-panel sm:px-8"
        >
          <MascotBadge pose="search" size={64} className="mb-4" />
          <h2 className="display-title text-[1.3rem] text-on-surface">
            No repeated steady efforts yet
          </h2>
          <p className="mt-2 max-w-md text-sm leading-relaxed text-muted">
            {candidateCount === 0
              ? "This looks at runs and rides of 10 minutes or longer from the last six months. It needs heart-rate data and steady blocks of 10, 20, 30, or 60 minutes."
              : `Checked ${candidateCount} recent ${candidateCount === 1 ? "activity" : "activities"} for steady 10, 20, 30, and 60 minute blocks. A test series needs two efforts at a similar power or pace. Repeat a steady effort and it will show here.`}
          </p>
        </section>
      ) : (
        <>
          <div className="flex flex-wrap items-center gap-3">
            <span id="fatigue-sport-label" className="sr-only">
              Sport
            </span>
            <SegmentedControl<"all" | FatigueTestSport>
              name="fatigue-sport"
              labelledBy="fatigue-sport-label"
              value={sport}
              options={[
                { value: "all", label: `All (${series.length})` },
                { value: "run", label: `Run (${runCount})` },
                { value: "ride", label: `Ride (${rideCount})` },
              ]}
              onChange={(value) => {
                setSport(value);
                setSelectedId(null);
              }}
            />
          </div>

          {filtered.length === 0 || !active ? (
            <InlineAlert tone="info">
              No {sport === "run" ? "run" : "ride"} test series yet. Repeat a
              steady effort at the same power or pace to start one.
            </InlineAlert>
          ) : (
            <>
              <div
                role="group"
                aria-label="Test series"
                className="flex flex-wrap gap-2"
              >
                {filtered.map((item) => {
                  const selected = item.id === active.id;
                  return (
                    <button
                      key={item.id}
                      type="button"
                      aria-pressed={selected}
                      onClick={() => setSelectedId(item.id)}
                      className={cn(
                        "min-w-0 rounded-xl border px-3.5 py-2.5 text-left transition-colors duration-150 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring",
                        selected
                          ? "border-primary bg-primary-container/30"
                          : "border-outline bg-surface hover:border-outline-strong hover:bg-surface-muted/60",
                      )}
                    >
                      <span className="block text-sm font-semibold leading-snug text-on-surface">
                        {item.label}
                      </span>
                      <span className="tnum mt-0.5 block text-xs text-muted">
                        {item.efforts.length} tests · {item.statusLabel}
                      </span>
                    </button>
                  );
                })}
              </div>

              <SeriesDetail
                key={active.id}
                series={active}
                unitSystem={unitSystem}
                todayKey={todayKey}
              />
            </>
          )}
        </>
      )}

      <section
        aria-labelledby="fatigue-method-heading"
        className="rounded-2xl border border-outline bg-surface-muted/40 p-5 sm:p-6"
      >
        <h2
          id="fatigue-method-heading"
          className="text-sm font-semibold text-on-surface"
        >
          How tests are read
        </h2>
        <ul className="mt-2.5 list-disc space-y-1.5 pl-5 text-sm leading-relaxed text-muted">
          <li>
            A test is the steadiest 10, 20, 30, or 60 minute block in a run or
            ride. Power must stay within about 5% variation for rides, or pace
            within about 4% for runs, with heart rate recorded through the
            block.
          </li>
          <li>
            Efforts join one series when they share the sport, length, and
            intensity (within about 5% power or 4% pace). The first one to
            three efforts set the baseline.
          </li>
          <li>
            During the test, heart rate and RPE above baseline at the same
            output, or more heart-rate drift between the first and second
            half, point to fatigue. A smaller heart-rate drop in the first or
            second minute after the effort points the same way.
          </li>
          <li>
            Efficiency is watts per heartbeat for power tests, and metres per
            beat for pace or speed tests. RPE appears when you add it to an
            activity. Compare tests at a similar time of day, temperature, and
            terrain.
          </li>
        </ul>
        <p className="mt-3 text-xs leading-relaxed text-muted">
          Everything is calculated on this device from your activity streams.
          Nothing new is stored.
        </p>
      </section>
    </div>
  );
}

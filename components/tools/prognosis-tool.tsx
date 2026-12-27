"use client";

import { useMemo, useState, useSyncExternalStore } from "react";
import Link from "next/link";
import { ArrowUpRight, Gauge, TrendingUp } from "lucide-react";
import {
  CartesianGrid,
  ComposedChart,
  Line,
  ResponsiveContainer,
  Scatter,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";
import { ChartTooltipCard } from "@/components/fitness/chart-tooltip";
import { EmptyPanel } from "@/components/fitness/empty-panel";
import { SectionError } from "@/components/fitness/section-error";
import { usePreferences } from "@/components/providers/preferences-provider";
import { buttonClassName } from "@/components/ui/button";
import { inputClassName } from "@/components/ui/secret-input";
import { Skeleton } from "@/components/ui/skeleton";
import { StatHelp } from "@/components/ui/stat-help";
import { useFitnessActivities } from "@/hooks/use-fitness-data";
import { useTodayKey } from "@/hooks/use-today-key";
import { useSportSettings } from "@/hooks/use-tools-data";
import { useUnitSystem } from "@/hooks/use-unit-system";
import { formatDayMonth, formatDayShort, formatMonthShortYear } from "@/lib/calendar-format";
import { addDays, dateKeyToUtcMs, utcMsToDateKey, type DateKey } from "@/lib/date-keys";
import {
  CORRECTION_FACTOR_MAX,
  CORRECTION_FACTOR_MIN,
  DEFAULT_CORRECTION_FACTOR,
  DEFAULT_MAX_HEART_RATE,
  MODEL_COMPARISON_TARGETS,
  PROGNOSIS_DISTANCE_OPTIONS,
  buildPrognosisTable,
  buildVo2maxShape,
  compareModelsFromResult,
  computeMarathonShape,
  predictBock,
  raceEquivalentVo2max,
  type PrognosisDistanceId,
} from "@/lib/prognosis";
import { getSportGroup } from "@/lib/sports";
import { formatRaceTime, parseDecimalInput, parseDurationInput } from "@/lib/tools";
import { formatDistanceShort, formatPace } from "@/lib/units";
import { cn } from "@/lib/utils";

const SETTINGS_STORAGE_KEY = "splitline:prognosis:v1";
const SETTINGS_EVENT = "splitline:prognosis-settings-changed";
const RANGE_LOOKBACK_DAYS = 200;

type StoredPrognosisSettings = {
  maxHeartRate: number | null;
  correctionFactor: number | null;
};

const EMPTY_SETTINGS: StoredPrognosisSettings = {
  maxHeartRate: null,
  correctionFactor: null,
};
const settingsListeners = new Set<() => void>();
let cachedSettingsRaw: string | null | undefined;
let cachedSettings: StoredPrognosisSettings = EMPTY_SETTINGS;

function readSettingsSnapshot(): StoredPrognosisSettings {
  let raw: string | null;
  try {
    raw = window.localStorage.getItem(SETTINGS_STORAGE_KEY);
  } catch {
    return EMPTY_SETTINGS;
  }
  if (raw === cachedSettingsRaw) return cachedSettings;
  cachedSettingsRaw = raw;
  let next: StoredPrognosisSettings = EMPTY_SETTINGS;
  if (raw) {
    try {
      const parsed = JSON.parse(raw) as {
        maxHeartRate?: unknown;
        correctionFactor?: unknown;
      };
      const maxHr =
        typeof parsed.maxHeartRate === "number" &&
        Number.isFinite(parsed.maxHeartRate)
          ? Math.round(parsed.maxHeartRate)
          : null;
      const correction =
        typeof parsed.correctionFactor === "number" &&
        parsed.correctionFactor >= CORRECTION_FACTOR_MIN &&
        parsed.correctionFactor <= CORRECTION_FACTOR_MAX
          ? parsed.correctionFactor
          : null;
      next = {
        maxHeartRate: maxHr !== null && maxHr >= 100 && maxHr <= 250 ? maxHr : null,
        correctionFactor: correction,
      };
    } catch {
      next = EMPTY_SETTINGS;
    }
  }
  cachedSettings = next;
  return next;
}

function getServerSettingsSnapshot(): StoredPrognosisSettings {
  return EMPTY_SETTINGS;
}

function subscribeSettings(listener: () => void): () => void {
  settingsListeners.add(listener);
  const onStorage = (event: StorageEvent) => {
    if (event.key !== null && event.key !== SETTINGS_STORAGE_KEY) return;
    cachedSettingsRaw = undefined;
    listener();
  };
  const onLocalChange = () => listener();
  window.addEventListener("storage", onStorage);
  window.addEventListener(SETTINGS_EVENT, onLocalChange);
  return () => {
    settingsListeners.delete(listener);
    window.removeEventListener("storage", onStorage);
    window.removeEventListener(SETTINGS_EVENT, onLocalChange);
  };
}

function clearSettingsCache(): void {
  cachedSettingsRaw = undefined;
  for (const listener of settingsListeners) listener();
}
const MAX_HR_MIN = 100;
const MAX_HR_MAX = 250;

type ShapeChartPoint = {
  timeMs: number;
  date: DateKey;
  value: number;
  trend: number;
  count: number;
};

function formatVo2(value: number | null): string {
  return value === null ? "—" : value.toFixed(1);
}

function shapeTick(value: number, multiYear: boolean): string {
  const key = utcMsToDateKey(value);
  return multiYear ? formatMonthShortYear(key) : formatDayMonth(key);
}

function PrognosisSkeleton() {
  return (
    <div aria-busy="true" aria-label="Loading prognosis" className="space-y-4">
      <span className="sr-only">Loading prognosis...</span>
      <div aria-hidden="true">
        <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
          {Array.from({ length: 4 }, (_, index) => (
            <Skeleton key={index} className="h-28 w-full" rounded="2xl" />
          ))}
        </div>
        <Skeleton className="mt-4 h-[280px] w-full" rounded="2xl" />
        <Skeleton className="mt-4 h-[240px] w-full" rounded="2xl" />
      </div>
    </div>
  );
}

function ShapeTooltip({
  active,
  payload,
}: {
  active?: boolean;
  payload?: ReadonlyArray<{ payload?: ShapeChartPoint }>;
}) {
  const point = active ? payload?.[0]?.payload : undefined;
  if (!point) return null;
  return (
    <ChartTooltipCard
      title={formatDayShort(point.date, true)}
      subtitle="Effective VO2max"
      items={[
        {
          key: "run",
          label: "Run estimate",
          value: formatVo2(point.value),
          color: "var(--chart-pace)",
        },
        {
          key: "shape",
          label: "30-day shape",
          value: formatVo2(point.trend),
          color: "var(--chart-ctl)",
        },
        {
          key: "count",
          label: "Runs in window",
          value: String(point.count),
        },
      ]}
    />
  );
}

function persistSettings(maxHrText: string, correctionText: string): void {
  if (typeof window === "undefined") return;
  try {
    const payload: { maxHeartRate?: number; correctionFactor?: number } = {};
    const maxHr = parseDecimalInput(maxHrText);
    if (maxHr !== null && maxHr >= MAX_HR_MIN && maxHr <= MAX_HR_MAX) {
      payload.maxHeartRate = Math.round(maxHr);
    }
    const correction = parseDecimalInput(correctionText);
    if (
      correction !== null &&
      correction >= CORRECTION_FACTOR_MIN &&
      correction <= CORRECTION_FACTOR_MAX
    ) {
      payload.correctionFactor = correction;
    }
    if (Object.keys(payload).length === 0) {
      window.localStorage.removeItem(SETTINGS_STORAGE_KEY);
    } else {
      window.localStorage.setItem(SETTINGS_STORAGE_KEY, JSON.stringify(payload));
    }
  } catch {
    // Private mode or full storage: settings simply stay in memory.
  }
  clearSettingsCache();
}

export function PrognosisTool({
  intervalsConnected = true,
}: {
  intervalsConnected?: boolean;
  filesOnly?: boolean;
}) {
  const today = useTodayKey();
  const unitSystem = useUnitSystem();
  const { preferences } = usePreferences();
  const sportSettings = useSportSettings(intervalsConnected);

  const range = useMemo(
    () =>
      today && intervalsConnected
        ? { from: addDays(today, -RANGE_LOOKBACK_DAYS), to: today }
        : null,
    [intervalsConnected, today],
  );
  const query = useFitnessActivities(range);

  const derivedMaxHeartRate = useMemo(() => {
    const runGroup = (sportSettings.data ?? []).find(
      (group) =>
        getSportGroup(group.types[0]) === "run" ||
        group.label.toLowerCase() === "run",
    );
    if (runGroup?.maxHeartRate) {
      return Math.min(MAX_HR_MAX, Math.max(MAX_HR_MIN, Math.round(runGroup.maxHeartRate)));
    }
    const storedHr =
      preferences.sportHrZones?.run?.maxHr ?? preferences.hrZones?.maxHr ?? null;
    if (storedHr) return storedHr;
    return DEFAULT_MAX_HEART_RATE;
  }, [preferences.hrZones, preferences.sportHrZones, sportSettings.data]);

  const storedSettings = useSyncExternalStore(
    subscribeSettings,
    readSettingsSnapshot,
    getServerSettingsSnapshot,
  );
  const [maxHrText, setMaxHrText] = useState<string | null>(null);
  const [correctionText, setCorrectionText] = useState<string | null>(null);
  const [distanceId, setDistanceId] =
    useState<PrognosisDistanceId>("10k");
  const [timeInput, setTimeInput] = useState("40:00");
  const [secondDistanceId, setSecondDistanceId] =
    useState<PrognosisDistanceId>("half");
  const [secondTimeInput, setSecondTimeInput] = useState("");

  const maxHrValue =
    maxHrText ??
    (storedSettings.maxHeartRate !== null
      ? String(storedSettings.maxHeartRate)
      : String(derivedMaxHeartRate));
  const correctionValue =
    correctionText ??
    (storedSettings.correctionFactor !== null
      ? String(storedSettings.correctionFactor)
      : String(DEFAULT_CORRECTION_FACTOR));
  const parsedMaxHr = parseDecimalInput(maxHrValue);
  const maxHrValid =
    parsedMaxHr !== null && parsedMaxHr >= MAX_HR_MIN && parsedMaxHr <= MAX_HR_MAX;
  const maxHeartRate = maxHrValid ? Math.round(parsedMaxHr) : derivedMaxHeartRate;
  const parsedCorrection = parseDecimalInput(correctionValue);
  const correctionValid =
    parsedCorrection !== null &&
    parsedCorrection >= CORRECTION_FACTOR_MIN &&
    parsedCorrection <= CORRECTION_FACTOR_MAX;
  const correctionFactor = correctionValid
    ? parsedCorrection
    : DEFAULT_CORRECTION_FACTOR;

  const activities = useMemo(() => query.data ?? [], [query.data]);
  const shape = useMemo(
    () =>
      today
        ? buildVo2maxShape(activities, { maxHeartRate, correctionFactor, today })
        : null,
    [activities, correctionFactor, maxHeartRate, today],
  );
  const currentVo2 = shape?.current ?? null;
  const marathonShape = useMemo(
    () =>
      today && currentVo2 !== null
        ? computeMarathonShape(activities, currentVo2, today)
        : null,
    [activities, currentVo2, today],
  );
  const prognosisRows = useMemo(
    () =>
      currentVo2 !== null && marathonShape
        ? buildPrognosisTable(currentVo2, marathonShape.percent)
        : [],
    [currentVo2, marathonShape],
  );
  const chartPoints = useMemo<ShapeChartPoint[]>(
    () =>
      shape
        ? shape.points.map((point) => ({
            timeMs: dateKeyToUtcMs(point.date),
            date: point.date,
            value: point.value,
            trend: point.trend,
            count: point.count,
          }))
        : [],
    [shape],
  );

  const referenceOption =
    PROGNOSIS_DISTANCE_OPTIONS.find((option) => option.id === distanceId) ??
    PROGNOSIS_DISTANCE_OPTIONS[2]!;
  const secondOption =
    PROGNOSIS_DISTANCE_OPTIONS.find(
      (option) => option.id === secondDistanceId,
    ) ?? PROGNOSIS_DISTANCE_OPTIONS[4]!;
  const referenceSeconds = parseDurationInput(timeInput);
  const referenceValid =
    referenceSeconds !== null &&
    referenceSeconds >= 60 &&
    referenceSeconds <= 12 * 3_600;
  const comparisonRows = useMemo(
    () =>
      referenceValid && referenceSeconds !== null
        ? compareModelsFromResult(referenceOption.km, referenceSeconds)
        : [],
    [referenceOption.km, referenceSeconds, referenceValid],
  );
  const referenceVo2 =
    referenceValid && referenceSeconds !== null
      ? raceEquivalentVo2max(referenceOption.km * 1_000, referenceSeconds)
      : null;
  const secondSeconds = parseDurationInput(secondTimeInput);
  const secondValid =
    secondSeconds !== null &&
    secondSeconds >= 60 &&
    secondSeconds <= 12 * 3_600 &&
    secondOption.km !== referenceOption.km;
  const bockRows = useMemo(() => {
    if (
      !secondValid ||
      secondSeconds === null ||
      !referenceValid ||
      referenceSeconds === null
    ) {
      return null;
    }
    return MODEL_COMPARISON_TARGETS.map((target) => ({
      id: target.id,
      seconds: predictBock(
        referenceOption.km,
        referenceSeconds,
        secondOption.km,
        secondSeconds,
        target.km,
      ),
    }));
  }, [
    referenceOption.km,
    referenceSeconds,
    referenceValid,
    secondOption.km,
    secondSeconds,
    secondValid,
  ]);

  const loading = !today || (intervalsConnected && query.isPending);
  const hasData =
    shape !== null &&
    shape.estimates.length > 0 &&
    currentVo2 !== null &&
    marathonShape !== null &&
    chartPoints.length > 0;

  let content: React.ReactNode;
  if (!intervalsConnected) {
    content = (
      <EmptyPanel
        pose="plan"
        icon={TrendingUp}
        title="Connect intervals.icu to see your prognosis"
        body="The prognosis reads your runs, heart rate, and distance from intervals.icu. Connect your account in Settings, then come back."
      >
        <Link
          href="/settings"
          className={buttonClassName({ variant: "outline", size: "sm" })}
        >
          Open settings
        </Link>
      </EmptyPanel>
    );
  } else {
    const controls = (
      <div className="grid gap-3 sm:grid-cols-2">
        <div>
          <label
            htmlFor="prognosis-max-hr"
            className="block text-xs font-medium text-muted"
          >
            Max heart rate
          </label>
          <div className="relative mt-1.5">
            <input
              id="prognosis-max-hr"
              type="number"
              inputMode="numeric"
              min={MAX_HR_MIN}
              max={MAX_HR_MAX}
              value={maxHrValue}
              aria-invalid={!maxHrValid}
              aria-describedby="prognosis-max-hr-hint"
              onChange={(event) => {
                const next = event.target.value;
                setMaxHrText(next);
                persistSettings(next, correctionValue);
              }}
              className={cn(inputClassName(!maxHrValid), "tnum pr-12")}
            />
            <span className="pointer-events-none absolute inset-y-0 right-3.5 flex items-center text-xs text-muted">
              bpm
            </span>
          </div>
          <p id="prognosis-max-hr-hint" className="mt-1 text-[0.68rem] text-muted">
            {maxHrValid
              ? "Heart rate at or above this value is treated as maximal effort."
              : `Enter ${MAX_HR_MIN} to ${MAX_HR_MAX} bpm. Using ${derivedMaxHeartRate} bpm for now.`}
          </p>
        </div>
        <div>
          <label
            htmlFor="prognosis-correction"
            className="block text-xs font-medium text-muted"
          >
            Heart-rate correction
          </label>
          <input
            id="prognosis-correction"
            type="number"
            inputMode="decimal"
            step={0.01}
            min={CORRECTION_FACTOR_MIN}
            max={CORRECTION_FACTOR_MAX}
            value={correctionValue}
            aria-invalid={!correctionValid}
            aria-describedby="prognosis-correction-hint"
            onChange={(event) => {
              const next = event.target.value;
              setCorrectionText(next);
              persistSettings(maxHrValue, next);
            }}
            className={cn(inputClassName(!correctionValid), "tnum mt-1.5")}
          />
          <p id="prognosis-correction-hint" className="mt-1 text-[0.68rem] text-muted">
            {correctionValid
              ? "Scales the estimate for your own heart-rate response. 1.0 is the default."
              : `Enter a value from ${CORRECTION_FACTOR_MIN} to ${CORRECTION_FACTOR_MAX}. Using ${DEFAULT_CORRECTION_FACTOR} for now.`}
          </p>
        </div>
      </div>
    );

    let body: React.ReactNode;
    if (loading) {
      body = <PrognosisSkeleton />;
    } else if (query.isError) {
      body = (
        <SectionError
          title="Prognosis could not load"
          error={query.error}
          onRetry={() => void query.refetch()}
          isRetrying={query.isFetching}
        />
      );
    } else if (!hasData || !shape || !marathonShape || currentVo2 === null) {
      const stale = Boolean(
        shape && shape.estimates.length > 0 && shape.current === null,
      );
      body = (
        <EmptyPanel
          pose="search"
          icon={Gauge}
          title={
            stale ? "No runs in the last 30 days" : "No runs with heart rate yet"
          }
          body={
            stale
              ? "Effective VO2max and race prognosis use your last 30 days of runs. Log a run with heart rate to refresh them."
              : "Effective VO2max needs runs of at least 10 minutes with a recorded heart rate. Try a longer window, or check that heart-rate data syncs to intervals.icu."
          }
        >
          <a
            href="https://intervals.icu"
            target="_blank"
            rel="noopener noreferrer"
            className={buttonClassName({ variant: "outline", size: "sm" })}
          >
            Open intervals.icu
            <ArrowUpRight aria-hidden="true" className="size-4" />
          </a>
        </EmptyPanel>
      );
    } else {
      const firstPoint = chartPoints[0]!;
      const lastPoint = chartPoints[chartPoints.length - 1]!;
      const multiYear = lastPoint.timeMs - firstPoint.timeMs > 366 * 86_400_000;
      const domainStart =
        firstPoint.timeMs === lastPoint.timeMs
          ? firstPoint.timeMs - 86_400_000
          : firstPoint.timeMs;
      const domainEnd =
        firstPoint.timeMs === lastPoint.timeMs
          ? lastPoint.timeMs + 86_400_000
          : lastPoint.timeMs;
      let minVo2 = Infinity;
      let maxVo2 = -Infinity;
      for (const point of chartPoints) {
        minVo2 = Math.min(minVo2, point.value, point.trend);
        maxVo2 = Math.max(maxVo2, point.value, point.trend);
      }
      const yDomain: [number, number] = [
        Math.max(20, Math.floor(minVo2 - 2)),
        Math.min(85, Math.ceil(maxVo2 + 2)),
      ];
      const shapeBar = Math.min(100, Math.max(0, marathonShape.percent));
      const change = shape.change;
      const weeklyShare = Math.round(marathonShape.weeklyScore * 100);
      const longShare = Math.round(marathonShape.longRunScore * 100);

      body = (
        <div className="space-y-6">
          <dl className="grid grid-cols-2 gap-3 lg:grid-cols-4">
            <div className="min-w-0 rounded-2xl surface-3d p-4 shadow-panel">
              <dt className="flex items-center gap-1.5 text-xs font-medium text-muted">
                Effective VO2max
                <StatHelp label="Effective VO2max">
                  Estimated from your pace and average heart rate on each run,
                  using the Daniels–Gilbert oxygen-cost model. The headline value
                  is the average of your last 30 days.
                </StatHelp>
              </dt>
              <dd className="display-number tnum mt-2 text-[1.75rem] leading-none text-on-surface">
                {formatVo2(currentVo2)}
              </dd>
              <dd className="tnum mt-2 text-xs font-medium text-muted">
                {change === null
                  ? "No previous 30-day window"
                  : `${change >= 0 ? "+" : ""}${change.toFixed(1)} vs previous 30 days`}
              </dd>
            </div>
            <div className="min-w-0 rounded-2xl surface-3d p-4 shadow-panel">
              <dt className="flex items-center gap-1.5 text-xs font-medium text-muted">
                Best estimate
                <StatHelp label="Best estimate">
                  The highest effective VO2max from any single run in the loaded
                  window. Short races and hard efforts usually sit at the top.
                </StatHelp>
              </dt>
              <dd className="display-number tnum mt-2 text-[1.75rem] leading-none text-on-surface">
                {formatVo2(shape.best)}
              </dd>
              <dd className="mt-2 text-xs font-medium text-muted">
                ml/kg/min · top run
              </dd>
            </div>
            <div className="min-w-0 rounded-2xl surface-3d p-4 shadow-panel">
              <dt className="flex items-center gap-1.5 text-xs font-medium text-muted">
                Marathon shape
                <StatHelp label="Marathon shape">
                  Combines your weekly running volume over the last 70 to 182
                  days and your recent long runs. 100% means you have the base
                  behind your current VO2max.
                </StatHelp>
              </dt>
              <dd className="display-number tnum mt-2 text-[1.75rem] leading-none text-on-surface">
                {marathonShape.percent}%
              </dd>
              <dd className="mt-2 text-xs font-medium text-muted">
                {formatDistanceShort(
                  marathonShape.weeklyAvgKm * 1_000,
                  unitSystem,
                )}{" "}
                per week
              </dd>
            </div>
            <div className="min-w-0 rounded-2xl surface-3d p-4 shadow-panel">
              <dt className="text-xs font-medium text-muted">
                Runs in last 30 days
              </dt>
              <dd className="display-number tnum mt-2 text-[1.75rem] leading-none text-on-surface">
                {shape.last30Count}
              </dd>
              <dd className="mt-2 text-xs font-medium text-muted">
                {marathonShape.runsInWindow} in the shape window
              </dd>
            </div>
          </dl>

          <div className="grid gap-5 lg:grid-cols-5">
            <section
              aria-labelledby="prognosis-shape-heading"
              className="min-w-0 lg:col-span-3"
            >
              <div className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1">
                <h3
                  id="prognosis-shape-heading"
                  className="text-sm font-semibold text-on-surface"
                >
                  VO2max shape
                </h3>
                <p className="text-xs text-muted">
                  Each dot is one run · line is the 30-day average
                </p>
              </div>
              <ul
                aria-label="Chart legend"
                className="mt-2 flex flex-wrap items-center gap-x-4 gap-y-1.5 text-xs text-muted"
              >
                <li className="inline-flex items-center gap-1.5">
                  <span
                    aria-hidden="true"
                    className="size-2 rounded-full bg-[var(--chart-pace)]"
                  />
                  Run estimate
                </li>
                <li className="inline-flex items-center gap-1.5">
                  <span
                    aria-hidden="true"
                    className="h-0.5 w-4 rounded-full bg-[var(--chart-ctl)]"
                  />
                  30-day shape
                </li>
              </ul>
              <div className="summary-chart mt-2 h-[260px] w-full">
                <ResponsiveContainer width="100%" height="100%">
                  <ComposedChart
                    data={chartPoints}
                    margin={{ top: 12, right: 10, bottom: 0, left: -8 }}
                    accessibilityLayer
                  >
                    <CartesianGrid
                      vertical={false}
                      stroke="var(--chart-grid)"
                      strokeDasharray="3 6"
                    />
                    <XAxis
                      dataKey="timeMs"
                      type="number"
                      scale="time"
                      domain={[domainStart, domainEnd]}
                      tickLine={false}
                      axisLine={false}
                      tick={{ fill: "var(--chart-axis)", fontSize: 11 }}
                      tickFormatter={(value: number) => shapeTick(value, multiYear)}
                      minTickGap={28}
                      tickMargin={8}
                    />
                    <YAxis
                      width={36}
                      tickLine={false}
                      axisLine={false}
                      tick={{ fill: "var(--chart-axis)", fontSize: 11 }}
                      domain={yDomain}
                      allowDecimals
                    />
                    <Tooltip
                      cursor={{
                        stroke: "var(--chart-cursor)",
                        strokeDasharray: "3 3",
                        strokeWidth: 1,
                      }}
                      content={<ShapeTooltip />}
                      wrapperStyle={{ outline: "none" }}
                      isAnimationActive={false}
                    />
                    <Scatter
                      dataKey="value"
                      name="Run estimate"
                      fill="var(--chart-pace)"
                      shape="circle"
                      isAnimationActive={false}
                    />
                    <Line
                      type="monotone"
                      dataKey="trend"
                      name="30-day shape"
                      stroke="var(--chart-ctl)"
                      strokeWidth={2.25}
                      dot={false}
                      activeDot={{ r: 3.5, strokeWidth: 0 }}
                      isAnimationActive={false}
                    />
                  </ComposedChart>
                </ResponsiveContainer>
              </div>
            </section>

            <section
              aria-labelledby="prognosis-marathon-heading"
              className="min-w-0 rounded-2xl border border-outline bg-surface-muted/40 p-4 lg:col-span-2"
            >
              <div className="flex items-baseline justify-between gap-3">
                <h3
                  id="prognosis-marathon-heading"
                  className="text-sm font-semibold text-on-surface"
                >
                  Marathon shape
                </h3>
                <span className="tnum text-xs font-medium text-muted">
                  {marathonShape.percent}%
                </span>
              </div>
              <div
                role="progressbar"
                aria-label="Marathon shape"
                aria-valuemin={0}
                aria-valuemax={100}
                aria-valuenow={shapeBar}
                className="mt-3 h-2 w-full overflow-hidden rounded-full bg-surface-container"
              >
                <div
                  className="h-full rounded-full bg-[var(--chart-ctl)]"
                  style={{ width: `${shapeBar}%` }}
                />
              </div>
              <p className="mt-3 text-sm leading-relaxed text-muted">
                {marathonShape.percent < 100
                  ? `You have built ${marathonShape.percent}% of the volume and long-run base behind your VO2max.`
                  : "Your marathon base matches the fitness behind your VO2max."}
              </p>
              <dl className="mt-4 space-y-3 border-t border-outline pt-4 text-sm">
                <div className="flex items-baseline justify-between gap-3">
                  <dt className="text-muted">Weekly average</dt>
                  <dd className="tnum text-right font-semibold text-on-surface">
                    {formatDistanceShort(
                      marathonShape.weeklyAvgKm * 1_000,
                      unitSystem,
                    )}
                    <span className="font-normal text-muted">
                      {" "}
                      /{" "}
                      {formatDistanceShort(
                        marathonShape.weeklyTargetKm * 1_000,
                        unitSystem,
                      )}
                    </span>
                  </dd>
                </div>
                <div className="flex items-baseline justify-between gap-3">
                  <dt className="text-muted">Long-run target</dt>
                  <dd className="tnum text-right font-semibold text-on-surface">
                    {formatDistanceShort(
                      marathonShape.longRunTargetKm * 1_000,
                      unitSystem,
                    )}
                  </dd>
                </div>
                <div className="flex items-baseline justify-between gap-3">
                  <dt className="text-muted">Volume score</dt>
                  <dd className="tnum text-right font-semibold text-on-surface">
                    {weeklyShare}%
                  </dd>
                </div>
                <div className="flex items-baseline justify-between gap-3">
                  <dt className="text-muted">Long-run score</dt>
                  <dd className="tnum text-right font-semibold text-on-surface">
                    {longShare}%
                  </dd>
                </div>
              </dl>
              <p className="mt-3 text-[0.68rem] leading-relaxed text-muted">
                67% volume over the past {marathonShape.weeklyWindowDays} days
                and 33% long runs over {marathonShape.longRunWindowDays} days.
              </p>
            </section>
          </div>

          <section aria-labelledby="prognosis-table-heading">
            <div className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1">
              <h3
                id="prognosis-table-heading"
                className="text-sm font-semibold text-on-surface"
              >
                Race prognosis
              </h3>
              <p className="text-xs text-muted">
                From a VO2max of {formatVo2(currentVo2)} · longer races use your
                marathon shape
              </p>
            </div>
            <div className="mt-3 overflow-x-auto rounded-2xl border border-outline">
              <table className="w-full min-w-[560px] border-collapse text-left text-sm">
                <caption className="sr-only">
                  Shape-adjusted race prognosis for standard distances.
                </caption>
                <thead>
                  <tr className="bg-surface-container/60 text-xs font-medium text-muted">
                    <th scope="col" className="px-4 py-3">
                      Distance
                    </th>
                    <th scope="col" className="px-3 py-3 text-right">
                      Prognosis
                    </th>
                    <th scope="col" className="px-3 py-3 text-right">
                      Pace
                    </th>
                    <th scope="col" className="px-3 py-3 text-right">
                      VO2max only
                    </th>
                    <th scope="col" className="px-4 py-3 text-right">
                      <span className="inline-flex items-center gap-1">
                        Shape effect
                        <StatHelp label="Shape effect">
                          How much your current marathon shape slows the
                          prediction compared with your raw VO2max. Short races
                          barely need marathon shape.
                        </StatHelp>
                      </span>
                    </th>
                  </tr>
                </thead>
                <tbody>
                  {prognosisRows.map((row) => (
                    <tr key={row.id} className="border-t border-outline">
                      <th
                        scope="row"
                        className="px-4 py-3 font-medium text-on-surface"
                      >
                        {row.label}
                      </th>
                      <td className="tnum px-3 py-3 text-right font-semibold text-on-surface">
                        {formatRaceTime(row.timeSeconds)}
                      </td>
                      <td className="tnum px-3 py-3 text-right text-muted">
                        {formatPace(row.paceSecondsPerKm, unitSystem)}
                      </td>
                      <td className="tnum px-3 py-3 text-right text-muted">
                        {formatRaceTime(row.flatTimeSeconds)}
                      </td>
                      <td className="tnum px-4 py-3 text-right text-muted">
                        {row.shapeAdjustmentPercent >= 0.05
                          ? `+${row.shapeAdjustmentPercent.toFixed(1)}%`
                          : "—"}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </section>

          <section
            aria-labelledby="prognosis-calculator-heading"
            className="rounded-2xl border border-outline bg-surface-muted/40 p-4"
          >
            <div className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1">
              <h3
                id="prognosis-calculator-heading"
                className="text-sm font-semibold text-on-surface"
              >
                Race result calculator
              </h3>
              <p className="text-xs text-muted">
                Compare VO2max, Riegel, Cameron, Steffny, and Bock from one
                result
              </p>
            </div>
            <div className="mt-3 grid gap-4 sm:grid-cols-2">
              <fieldset className="min-w-0">
                <legend className="text-xs font-medium text-muted">
                  Reference result
                </legend>
                <div className="mt-1.5 grid grid-cols-2 gap-2">
                  <div>
                    <label htmlFor="prognosis-ref-distance" className="sr-only">
                      Reference distance
                    </label>
                    <select
                      id="prognosis-ref-distance"
                      value={distanceId}
                      onChange={(event) =>
                        setDistanceId(event.target.value as PrognosisDistanceId)
                      }
                      className={inputClassName()}
                    >
                      {PROGNOSIS_DISTANCE_OPTIONS.map((option) => (
                        <option key={option.id} value={option.id}>
                          {option.label}
                        </option>
                      ))}
                    </select>
                  </div>
                  <div>
                    <label htmlFor="prognosis-ref-time" className="sr-only">
                      Reference finish time
                    </label>
                    <input
                      id="prognosis-ref-time"
                      type="text"
                      inputMode="numeric"
                      placeholder="40:00"
                      value={timeInput}
                      aria-invalid={!referenceValid}
                      aria-describedby="prognosis-ref-hint"
                      onChange={(event) => setTimeInput(event.target.value)}
                      className={cn(inputClassName(!referenceValid), "tnum")}
                    />
                  </div>
                </div>
                <p id="prognosis-ref-hint" className="mt-1 text-[0.68rem] text-muted">
                  {referenceValid && referenceVo2 !== null
                    ? `Implies an effective VO2max of ${formatVo2(referenceVo2)}.`
                    : "Enter a finish time like 40:00 or 1:30:00."}
                </p>
              </fieldset>
              <fieldset className="min-w-0">
                <legend className="text-xs font-medium text-muted">
                  Second result (optional, for Bock)
                </legend>
                <div className="mt-1.5 grid grid-cols-2 gap-2">
                  <div>
                    <label htmlFor="prognosis-second-distance" className="sr-only">
                      Second result distance
                    </label>
                    <select
                      id="prognosis-second-distance"
                      value={secondDistanceId}
                      onChange={(event) =>
                        setSecondDistanceId(
                          event.target.value as PrognosisDistanceId,
                        )
                      }
                      className={inputClassName(
                        secondTimeInput.trim() !== "" && !secondValid,
                      )}
                    >
                      {PROGNOSIS_DISTANCE_OPTIONS.map((option) => (
                        <option key={option.id} value={option.id}>
                          {option.label}
                        </option>
                      ))}
                    </select>
                  </div>
                  <div>
                    <label htmlFor="prognosis-second-time" className="sr-only">
                      Second result finish time
                    </label>
                    <input
                      id="prognosis-second-time"
                      type="text"
                      inputMode="numeric"
                      placeholder="1:30:00"
                      value={secondTimeInput}
                      aria-invalid={secondTimeInput.trim() !== "" && !secondValid}
                      aria-describedby="prognosis-second-hint"
                      onChange={(event) => setSecondTimeInput(event.target.value)}
                      className={cn(
                        inputClassName(secondTimeInput.trim() !== "" && !secondValid),
                        "tnum",
                      )}
                    />
                  </div>
                </div>
                <p id="prognosis-second-hint" className="mt-1 text-[0.68rem] text-muted">
                  {secondTimeInput.trim() === ""
                    ? "Add a race at a different distance to fit a Bock curve."
                    : secondValid
                      ? bockRows && bockRows.every((row) => row.seconds === null)
                        ? "Bock needs two results at clearly different distances and effort levels."
                        : "Bock predictions are shown in the last column."
                      : "Use another distance and a time like 1:30:00."}
                </p>
              </fieldset>
            </div>
            {comparisonRows.length > 0 ? (
              <div className="mt-4 overflow-x-auto rounded-2xl border border-outline bg-surface">
                <table className="w-full min-w-[620px] border-collapse text-left text-sm">
                  <caption className="sr-only">
                    Predicted times from the reference result, compared across
                    five prediction models.
                  </caption>
                  <thead>
                    <tr className="bg-surface-container/60 text-xs font-medium text-muted">
                      <th scope="col" className="px-4 py-3">
                        Distance
                      </th>
                      <th scope="col" className="px-3 py-3 text-right">
                        VO2max
                      </th>
                      <th scope="col" className="px-3 py-3 text-right">
                        Riegel
                      </th>
                      <th scope="col" className="px-3 py-3 text-right">
                        Cameron
                      </th>
                      <th scope="col" className="px-3 py-3 text-right">
                        Steffny
                      </th>
                      {bockRows ? (
                        <th scope="col" className="px-4 py-3 text-right">
                          Bock
                        </th>
                      ) : null}
                    </tr>
                  </thead>
                  <tbody>
                    {comparisonRows.map((row) => {
                      const bockSeconds =
                        bockRows?.find((item) => item.id === row.id)?.seconds ??
                        null;
                      return (
                        <tr key={row.id} className="border-t border-outline">
                          <th
                            scope="row"
                            className="px-4 py-3 font-medium text-on-surface"
                          >
                            {row.label}
                          </th>
                          <td className="tnum px-3 py-3 text-right font-semibold text-on-surface">
                            {row.vo2max === null ? "—" : formatRaceTime(row.vo2max)}
                          </td>
                          <td className="tnum px-3 py-3 text-right text-muted">
                            {row.riegel === null ? "—" : formatRaceTime(row.riegel)}
                          </td>
                          <td className="tnum px-3 py-3 text-right text-muted">
                            {row.cameron === null ? "—" : formatRaceTime(row.cameron)}
                          </td>
                          <td className="tnum px-3 py-3 text-right text-muted">
                            {row.steffny === null ? "—" : formatRaceTime(row.steffny)}
                          </td>
                          {bockRows ? (
                            <td className="tnum px-4 py-3 text-right text-muted">
                              {bockSeconds === null ? "—" : formatRaceTime(bockSeconds)}
                            </td>
                          ) : null}
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            ) : (
              <p className="mt-4 text-sm text-muted">
                Enter a valid distance and finish time to compare the models.
              </p>
            )}
          </section>
        </div>
      );
    }

    content = (
      <div className="space-y-5">
        {controls}
        {body}
      </div>
    );
  }

  return (
    <section
      aria-labelledby="prognosis-heading"
      className="rounded-2xl surface-3d p-4 shadow-panel sm:p-6"
    >
      <div className="flex flex-col gap-1">
        <h2
          id="prognosis-heading"
          className="display-title text-[1.35rem] text-on-surface"
        >
          Prognosis
        </h2>
        <p className="max-w-2xl text-sm leading-relaxed text-muted">
          Race predictions from your effective VO2max, adjusted for the
          marathon base you have built.
        </p>
      </div>
      <div className="mt-5 border-t border-outline pt-5">{content}</div>
    </section>
  );
}

"use client";

import { useMemo, useState } from "react";
import Link from "next/link";
import { ArrowUpRight, Gauge, TrendingUp } from "lucide-react";
import { EmptyPanel } from "@/components/fitness/empty-panel";
import { SectionError } from "@/components/fitness/section-error";
import { PrognosisControls } from "@/components/tools/prognosis/prognosis-controls";
import {
  PrognosisSkeleton,
  Vo2maxShapeChart,
  type ShapeChartPoint,
} from "@/components/tools/prognosis/prognosis-chart";
import {
  RacePrognosisSection,
  RaceResultCalculator,
} from "@/components/tools/prognosis/prognosis-tables";
import {
  PrognosisMarathonCard,
  PrognosisStats,
} from "@/components/tools/prognosis/prognosis-summary";
import {
  persistPrognosisSettings,
  PROGNOSIS_LOOKBACK_DAYS,
  useStoredPrognosisSettings,
} from "@/components/tools/prognosis/prognosis-settings";
import { usePreferences } from "@/components/providers/preferences-provider";
import { buttonClassName } from "@/components/ui/button";
import { useFitnessActivities } from "@/hooks/use-fitness-data";
import { useTodayKey } from "@/hooks/use-today-key";
import { useSportSettings } from "@/hooks/use-tools-data";
import { useUnitSystem } from "@/hooks/use-unit-system";
import { addDays, dateKeyToUtcMs } from "@/lib/date-keys";
import {
  CORRECTION_FACTOR_MAX,
  CORRECTION_FACTOR_MIN,
  DEFAULT_CORRECTION_FACTOR,
  DEFAULT_MAX_HEART_RATE,
  buildPrognosisTable,
  buildVo2maxShape,
  computeMarathonShape,
} from "@/lib/prognosis";
import { getSportGroup } from "@/lib/sports";
import { parseDecimalInput } from "@/lib/tools";
import { MAX_HR_MAX, MAX_HR_MIN } from "@/components/tools/prognosis/prognosis-settings";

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
        ? { from: addDays(today, -PROGNOSIS_LOOKBACK_DAYS), to: today }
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

  const storedSettings = useStoredPrognosisSettings();
  const [maxHrText, setMaxHrText] = useState<string | null>(null);
  const [correctionText, setCorrectionText] = useState<string | null>(null);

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
      body = (
        <div className="space-y-6">
          <PrognosisStats
            currentVo2={currentVo2}
            shape={shape}
            marathonShape={marathonShape}
            unitSystem={unitSystem}
          />
          <div className="grid gap-5 lg:grid-cols-5">
            <Vo2maxShapeChart points={chartPoints} />
            <PrognosisMarathonCard
              marathonShape={marathonShape}
              unitSystem={unitSystem}
            />
          </div>
          <RacePrognosisSection
            currentVo2={currentVo2}
            rows={prognosisRows}
            unitSystem={unitSystem}
          />
          <RaceResultCalculator />
        </div>
      );
    }

    content = (
      <div className="space-y-5">
        <PrognosisControls
          maxHrValue={maxHrValue}
          correctionValue={correctionValue}
          maxHrValid={maxHrValid}
          correctionValid={correctionValid}
          derivedMaxHeartRate={derivedMaxHeartRate}
          onMaxHrChange={(next) => {
            setMaxHrText(next);
            persistPrognosisSettings(next, correctionValue);
          }}
          onCorrectionChange={(next) => {
            setCorrectionText(next);
            persistPrognosisSettings(maxHrValue, next);
          }}
        />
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

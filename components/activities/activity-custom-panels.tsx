"use client";

import { useMemo, useState, type PointerEvent } from "react";
import { LineChart } from "lucide-react";
import { ChartTooltipCard } from "@/components/fitness/chart-tooltip";
import type { ActivityDetail, ActivityStreams } from "@/lib/intervals/types";
import {
  CUSTOM_PANEL_FIELDS,
  buildSparklinePath,
  downsampleSeries,
  type ActivityPanelTab,
  type CustomPanel,
  type CustomPanelFieldId,
  type CustomPanelStream,
} from "@/lib/activity-layout";
import { getSportGroup } from "@/lib/sports";
import {
  formatDistance,
  formatDuration,
  formatDurationShort,
  formatElevation,
  formatPace,
  formatSpeed,
  formatTemperature,
  type UnitSystem,
} from "@/lib/units";

const PANEL_FIELD_LABELS: Record<string, string> = Object.fromEntries(
  CUSTOM_PANEL_FIELDS.map((field) => [field.id, field.label]),
);

const SPARK_WIDTH = 240;
const SPARK_HEIGHT = 56;

function finite(value: number | null | undefined): number | null {
  return typeof value === "number" && Number.isFinite(value) ? value : null;
}

function streamSeries(
  streams: ActivityStreams,
  stream: CustomPanelStream,
): (number | null)[] {
  switch (stream) {
    case "watts":
      return streams.watts;
    case "heartrate":
      return streams.heartrate;
    case "speed":
      return streams.speed;
    case "cadence":
      return streams.cadence;
    case "altitude":
      return streams.altitude;
    case "temp":
      return streams.temp;
  }
}

function average(values: readonly (number | null)[]): number | null {
  let sum = 0;
  let count = 0;
  for (const value of values) {
    if (typeof value === "number" && Number.isFinite(value)) {
      sum += value;
      count += 1;
    }
  }
  return count > 0 ? sum / count : null;
}

function extreme(
  values: readonly (number | null)[],
  kind: "min" | "max",
): number | null {
  let result: number | null = null;
  for (const value of values) {
    if (typeof value !== "number" || !Number.isFinite(value)) continue;
    if (result === null) result = value;
    else if (kind === "min" ? value < result : value > result) result = value;
  }
  return result;
}

function paceOrSpeed(
  speedMps: number | null,
  detail: ActivityDetail,
  unitSystem: UnitSystem,
  kind: "avg" | "max",
): string {
  if (speedMps === null || speedMps <= 0) return "—";
  const group = getSportGroup(detail.type);
  if (group === "run" || group === "walk" || group === "swim") {
    if (kind === "avg") return formatPace(1_000 / speedMps, unitSystem);
    return formatSpeed(speedMps, unitSystem);
  }
  return formatSpeed(speedMps, unitSystem);
}

function streamValueLabel(
  stream: CustomPanelStream,
  value: number | null,
  detail: ActivityDetail,
  unitSystem: UnitSystem,
): string {
  if (value === null) return "—";
  switch (stream) {
    case "watts":
      return `${Math.round(value)} W`;
    case "heartrate":
      return `${Math.round(value)} bpm`;
    case "speed":
      return paceOrSpeed(value, detail, unitSystem, "avg");
    case "cadence":
      return `${Math.round(value)} rpm`;
    case "altitude":
      return formatElevation(value, unitSystem);
    case "temp":
      return formatTemperature(value, unitSystem);
  }
}

function formatFieldValue(
  field: CustomPanelFieldId,
  detail: ActivityDetail,
  streams: ActivityStreams | null,
  unitSystem: UnitSystem,
): string {
  const duration = (seconds: number | null) =>
    seconds !== null && seconds >= 0 ? formatDuration(seconds) : "—";
  const watts = (value: number | null) =>
    value !== null ? `${Math.round(value)} W` : "—";
  const bpm = (value: number | null, label: string) =>
    value !== null ? label : "—";
  const rate = (value: number | null, suffix: string) =>
    value !== null ? `${Math.round(value)} ${suffix}` : "—";

  switch (field) {
    case "distance":
      return formatDistance(detail.distanceMeters, unitSystem);
    case "movingTime":
      return duration(detail.movingTimeSeconds);
    case "elapsedTime":
      return duration(detail.elapsedTimeSeconds);
    case "elevationGain":
      return formatElevation(detail.elevationGainMeters, unitSystem);
    case "avgSpeed":
      return paceOrSpeed(finite(detail.averageSpeedMps), detail, unitSystem, "avg");
    case "maxSpeed":
      return paceOrSpeed(finite(detail.maxSpeedMps), detail, unitSystem, "max");
    case "avgHeartRate":
      return bpm(finite(detail.averageHeartRate), `${Math.round(detail.averageHeartRate ?? 0)} bpm`);
    case "maxHeartRate":
      return bpm(finite(detail.maxHeartRate), `${Math.round(detail.maxHeartRate ?? 0)} bpm`);
    case "avgPower":
      return watts(finite(detail.averageWatts));
    case "weightedPower":
      return watts(finite(detail.weightedAverageWatts));
    case "maxPower":
      return watts(finite(detail.maxWatts));
    case "avgCadence":
      return rate(finite(detail.averageCadence), "rpm");
    case "calories":
      return finite(detail.calories) !== null
        ? `${Math.round(detail.calories ?? 0).toLocaleString("en-US")} kcal`
        : "—";
    case "trainingLoad":
      return detail.trainingLoad !== null
        ? String(Math.round(detail.trainingLoad))
        : "—";
    case "intensity":
      if (detail.intensityPercent === null || detail.intensityPercent <= 0) {
        return "—";
      }
      return `${Math.round(
        detail.intensityPercent > 3
          ? detail.intensityPercent
          : detail.intensityPercent * 100,
      )}%`;
    case "rpe":
      return detail.rpe !== null ? `${Math.round(detail.rpe)} / 10` : "—";
    case "feel":
      return detail.feel !== null ? `${Math.round(detail.feel)} / 5` : "—";
    case "fitness":
      return detail.fitness !== null ? String(Math.round(detail.fitness)) : "—";
    case "fatigue":
      return detail.fatigue !== null ? String(Math.round(detail.fatigue)) : "—";
    case "decoupling":
      return detail.decouplingPercent !== null
        ? `${detail.decouplingPercent.toFixed(1)}%`
        : "—";
    case "streamAvgPower":
      return streams
        ? watts(average(streams.watts))
        : "—";
    case "streamMaxPower":
      return streams ? watts(extreme(streams.watts, "max")) : "—";
    case "streamAvgHr":
      return streams
        ? rate(average(streams.heartrate), "bpm")
        : "—";
    case "streamMaxHr":
      return streams ? rate(extreme(streams.heartrate, "max"), "bpm") : "—";
    case "streamAvgCadence":
      return streams
        ? rate(average(streams.cadence), "rpm")
        : "—";
    case "streamMaxCadence":
      return streams ? rate(extreme(streams.cadence, "max"), "rpm") : "—";
    case "streamMaxSpeed":
      return streams
        ? paceOrSpeed(extreme(streams.speed, "max"), detail, unitSystem, "max")
        : "—";
    case "streamMinAltitude":
      return streams
        ? formatElevation(extreme(streams.altitude, "min"), unitSystem)
        : "—";
    case "streamMaxAltitude":
      return streams
        ? formatElevation(extreme(streams.altitude, "max"), unitSystem)
        : "—";
    case "streamAvgTemp":
      return streams
        ? formatTemperature(average(streams.temp), unitSystem)
        : "—";
  }
}

function StreamPanelBody({
  panel,
  detail,
  streams,
  unitSystem,
}: {
  panel: CustomPanel;
  detail: ActivityDetail;
  streams: ActivityStreams | null;
  unitSystem: UnitSystem;
}) {
  const stream = panel.stream;
  const [hoverIndex, setHoverIndex] = useState<number | null>(null);
  const outcome = useMemo(() => {
    if (!streams || !stream) return null;
    const raw = streamSeries(streams, stream);
    const avg = average(raw);
    const peak = extreme(raw, "max");
    const low = extreme(raw, "min");
    const thin = downsampleSeries(raw, 120);
    const path = buildSparklinePath(thin, SPARK_WIDTH, SPARK_HEIGHT);
    return { avg, peak, low, path, thin, rawCount: raw.length };
  }, [streams, stream]);

  if (!stream || !streams || !outcome) {
    return (
      <p className="mt-3 text-sm text-muted">
        This activity has no recorded stream for this chart.
      </p>
    );
  }

  const items = [
    {
      label: "Average",
      value: streamValueLabel(stream, outcome.avg, detail, unitSystem),
    },
    {
      label: "Peak",
      value: streamValueLabel(stream, outcome.peak, detail, unitSystem),
    },
    ...(stream === "altitude"
      ? [
          {
            label: "Low point",
            value: streamValueLabel(stream, outcome.low, detail, unitSystem),
          },
        ]
      : []),
  ];

  const thinCount = outcome.thin.length;
  const hoverValue =
    hoverIndex !== null && hoverIndex >= 0 && hoverIndex < thinCount
      ? (outcome.thin[hoverIndex] ?? null)
      : null;
  const hoverTime = (() => {
    if (hoverIndex === null || !streams || thinCount === 0) return null;
    const rawIndex =
      outcome.rawCount <= thinCount
        ? hoverIndex
        : Math.round((hoverIndex / Math.max(1, thinCount - 1)) * (outcome.rawCount - 1));
    const time = streams.time?.[rawIndex] ?? null;
    return typeof time === "number" && Number.isFinite(time) ? time : null;
  })();

  function handleSparklineMove(event: PointerEvent<HTMLDivElement>) {
    if (!outcome || thinCount === 0) return;
    const rect = event.currentTarget.getBoundingClientRect();
    if (rect.width <= 0) return;
    const ratio = Math.min(1, Math.max(0, (event.clientX - rect.left) / rect.width));
    setHoverIndex(Math.round(ratio * (thinCount - 1)));
  }

  return (
    <div className="mt-4">
      {outcome.path ? (
        <div className="relative rounded-xl border border-outline bg-surface-muted/30 p-4">
          <svg
            viewBox={`0 0 ${SPARK_WIDTH} ${SPARK_HEIGHT}`}
            role="img"
            aria-label={`${panel.title} stream trend`}
            preserveAspectRatio="none"
            className="h-16 w-full text-primary"
          >
            <path
              d={outcome.path}
              fill="none"
              stroke="currentColor"
              strokeWidth={1.5}
              strokeLinecap="round"
              strokeLinejoin="round"
              vectorEffect="non-scaling-stroke"
            />
          </svg>
          <div
            aria-hidden="true"
            className="absolute inset-0 cursor-crosshair"
            onPointerMove={handleSparklineMove}
            onPointerDown={handleSparklineMove}
            onPointerLeave={() => setHoverIndex(null)}
          />
          {hoverIndex !== null && hoverValue !== null ? (
            <div
              className="pointer-events-none absolute top-1 z-20 -translate-x-1/2"
              style={{
                left: `${Math.min(76, Math.max(24, (hoverIndex / Math.max(1, thinCount - 1)) * 100))}%`,
              }}
            >
              <ChartTooltipCard
                title={
                  hoverTime !== null
                    ? `At ${formatDurationShort(hoverTime)}`
                    : panel.title
                }
                subtitle={panel.title}
                items={[
                  {
                    key: "value",
                    label: "Value",
                    value: streamValueLabel(
                      stream,
                      hoverValue,
                      detail,
                      unitSystem,
                    ),
                    color: "var(--primary)",
                  },
                ]}
              />
            </div>
          ) : null}
        </div>
      ) : null}
      <dl className="mt-3 flex flex-wrap gap-x-8 gap-y-3">
        {items.map((item) => (
          <div key={item.label} className="min-w-0">
            <dt className="text-xs font-medium text-muted">{item.label}</dt>
            <dd className="tnum mt-1 text-lg font-semibold leading-none text-on-surface">
              {item.value}
            </dd>
          </div>
        ))}
      </dl>
    </div>
  );
}

/**
 * Athlete-defined panels placed on an activity tab. Each panel is a small
 * section with stat tiles, a stream chart, or a note.
 */
export function ActivityCustomPanels({
  tab,
  panels,
  detail,
  streams,
  unitSystem,
}: {
  tab: ActivityPanelTab;
  panels: readonly CustomPanel[];
  detail: ActivityDetail;
  streams: ActivityStreams | null;
  unitSystem: UnitSystem;
}) {
  const visible = panels.filter((panel) => panel.tab === tab);
  if (visible.length === 0) return null;

  return (
    <>
      {visible.map((panel) => (
        <section
          key={panel.id}
          aria-label={panel.title}
          className="rounded-2xl surface-3d p-6 shadow-panel sm:p-8"
        >
          <div className="flex items-center gap-2">
            <LineChart
              aria-hidden="true"
              className="size-4 shrink-0 text-muted"
              strokeWidth={1.8}
            />
            <h2 className="display-title break-words text-xl leading-tight text-on-surface sm:text-2xl">
              {panel.title}
            </h2>
          </div>

          {panel.kind === "note" ? (
            panel.text.trim() ? (
              <p className="mt-3 max-w-3xl whitespace-pre-wrap text-sm leading-relaxed text-on-surface">
                {panel.text}
              </p>
            ) : (
              <p className="mt-3 text-sm text-muted">
                This panel has no text yet. Edit it from Customize.
              </p>
            )
          ) : null}

          {panel.kind === "stats" ? (
            <dl className="mt-4 flex flex-wrap gap-x-8 gap-y-4">
              {panel.fields.map((field) => (
                <div key={field} className="min-w-0">
                  <dt className="text-xs font-medium text-muted">
                    {
                      PANEL_FIELD_LABELS[
                        field as CustomPanelFieldId
                      ]
                    }
                  </dt>
                  <dd className="tnum mt-1.5 text-xl font-semibold leading-none text-on-surface">
                    {formatFieldValue(
                      field as CustomPanelFieldId,
                      detail,
                      streams,
                      unitSystem,
                    )}
                  </dd>
                </div>
              ))}
            </dl>
          ) : null}

          {panel.kind === "stream" ? (
            <StreamPanelBody
              panel={panel}
              detail={detail}
              streams={streams}
              unitSystem={unitSystem}
            />
          ) : null}
        </section>
      ))}
    </>
  );
}


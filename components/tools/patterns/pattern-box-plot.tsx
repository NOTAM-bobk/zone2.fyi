"use client";

import { useEffect, useRef, useState } from "react";
import { ChartTooltipCard } from "@/components/fitness/chart-tooltip";
import {
  formatPatternAxisTick,
  formatPatternValue,
  type PatternGroup,
  type PatternMetricId,
} from "@/lib/pattern-analysis";
import type { UnitSystem } from "@/lib/units";
import { axisTicks } from "./pattern-utils";

/**
 * Box plots by group, sized to the card and scrollable when groups overflow.
 * Hover or tap a group to see its summary numbers.
 */
export function PatternBoxPlot({
  groups,
  metricId,
  unitSystem = "metric",
}: {
  groups: readonly PatternGroup[];
  metricId: PatternMetricId;
  unitSystem?: UnitSystem;
}) {
  const containerRef = useRef<HTMLDivElement>(null);
  const [containerWidth, setContainerWidth] = useState(0);
  const [activeKey, setActiveKey] = useState<string | null>(null);

  useEffect(() => {
    const element = containerRef.current;
    if (!element) return;
    const update = () => setContainerWidth(Math.floor(element.clientWidth));
    update();
    if (typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(update);
    observer.observe(element);
    return () => observer.disconnect();
  }, [groups.length]);

  if (groups.length === 0) return null;

  let low = Infinity;
  let high = -Infinity;
  for (const group of groups) {
    const { summary } = group;
    low = Math.min(low, summary.lowerWhisker, summary.min);
    high = Math.max(high, summary.upperWhisker, summary.max);
  }
  if (!Number.isFinite(low) || !Number.isFinite(high)) return null;
  if (high - low < 1e-9) {
    const pad = Math.abs(low) > 0 ? Math.abs(low) * 0.05 : 1;
    low -= pad;
    high += pad;
  }

  const ticks = axisTicks(low, high);
  const domainLow = ticks[0] ?? low;
  const domainHigh = ticks[ticks.length - 1] ?? high;

  const top = 16;
  const plotHeight = 196;
  const bottom = 40;
  const longestLabel = groups.reduce(
    (length, group) => Math.max(length, group.label.length),
    0,
  );
  const innerWidth = containerWidth > 16 ? containerWidth - 16 : 0;
  const narrow = innerWidth > 0 && innerWidth < 420;
  const left = narrow ? 40 : 60;
  const right = narrow ? 6 : 14;
  const minColumn = narrow ? 32 : 48;
  const available = innerWidth > 0 ? innerWidth - left - right : 0;
  const fallbackColumn = Math.max(
    minColumn,
    Math.min(112, longestLabel * 6.6 + 18),
  );
  const columnWidth =
    available > 0
      ? Math.max(minColumn, available / groups.length)
      : fallbackColumn;
  const width = Math.max(
    innerWidth > 0 ? innerWidth : 320,
    Math.ceil(left + groups.length * columnWidth + right),
  );
  const height = top + plotHeight + bottom;
  const boxWidth = Math.min(34, Math.max(12, columnWidth * 0.46));
  const hasOverflow = innerWidth > 0 && width > innerWidth + 1;

  const y = (value: number) =>
    top + ((domainHigh - value) / (domainHigh - domainLow)) * plotHeight;

  const activeIndex = groups.findIndex((group) => group.key === activeKey);
  const activeGroup = activeIndex >= 0 ? groups[activeIndex] : undefined;
  const activeCenter =
    activeIndex >= 0
      ? left + activeIndex * columnWidth + columnWidth / 2
      : width / 2;
  const format = (value: number) =>
    formatPatternValue(metricId, value, unitSystem);

  return (
    <div className="relative">
      <div
        ref={containerRef}
        className="overflow-x-auto rounded-2xl border border-outline bg-surface-muted/30 p-2"
      >
        <svg
          role="img"
          aria-label={`Box plot of ${metricId} by group across ${groups.length} groups. Hover or tap a group for details.`}
          width={width}
          height={height}
          viewBox={`0 0 ${width} ${height}`}
          className="block max-w-none"
        >
          <title>Box plots by group</title>
          {ticks.map((tick) => {
            const yPos = y(tick);
            return (
              <g key={tick}>
                <line
                  x1={left}
                  x2={width - right}
                  y1={yPos}
                  y2={yPos}
                  stroke="var(--chart-grid)"
                  strokeDasharray="3 6"
                />
                <text
                  x={left - 8}
                  y={yPos}
                  textAnchor="end"
                  dominantBaseline="middle"
                  fontSize={11}
                  fill="var(--chart-axis)"
                  className="tnum"
                >
                  {formatPatternAxisTick(metricId, tick)}
                </text>
              </g>
            );
          })}
          <line
            x1={left}
            x2={left}
            y1={top}
            y2={top + plotHeight}
            stroke="var(--chart-grid)"
          />

          {groups.map((group, index) => {
            const { summary } = group;
            const center = left + index * columnWidth + columnWidth / 2;
            const boxLeft = center - boxWidth / 2;
            const q3Y = y(summary.q3);
            const q1Y = y(summary.q1);
            const boxHeight = Math.max(2, q1Y - q3Y);
            const medianY = y(summary.median);
            const meanY = y(summary.mean);
            return (
              <g key={group.key}>
                {/* Whiskers */}
                <line
                  x1={center}
                  x2={center}
                  y1={y(summary.upperWhisker)}
                  y2={q3Y}
                  stroke="var(--chart-pace)"
                  strokeWidth={1.4}
                />
                <line
                  x1={center}
                  x2={center}
                  y1={q1Y}
                  y2={y(summary.lowerWhisker)}
                  stroke="var(--chart-pace)"
                  strokeWidth={1.4}
                />
                <line
                  x1={center - boxWidth * 0.3}
                  x2={center + boxWidth * 0.3}
                  y1={y(summary.upperWhisker)}
                  y2={y(summary.upperWhisker)}
                  stroke="var(--chart-pace)"
                  strokeWidth={1.4}
                />
                <line
                  x1={center - boxWidth * 0.3}
                  x2={center + boxWidth * 0.3}
                  y1={y(summary.lowerWhisker)}
                  y2={y(summary.lowerWhisker)}
                  stroke="var(--chart-pace)"
                  strokeWidth={1.4}
                />
                {/* Box */}
                <rect
                  x={boxLeft}
                  y={q3Y}
                  width={boxWidth}
                  height={boxHeight}
                  rx={2}
                  fill="var(--chart-pace)"
                  fillOpacity={0.16}
                  stroke="var(--chart-pace)"
                  strokeWidth={1.5}
                />
                {/* Median */}
                <line
                  x1={boxLeft}
                  x2={boxLeft + boxWidth}
                  y1={medianY}
                  y2={medianY}
                  stroke="var(--chart-ctl)"
                  strokeWidth={2}
                />
                {/* Mean */}
                <circle
                  cx={center}
                  cy={meanY}
                  r={2.3}
                  fill="var(--surface)"
                  stroke="var(--chart-ctl)"
                  strokeWidth={1.4}
                />
                {/* Outliers */}
                {summary.outliers.map((value, outlierIndex) => (
                  <circle
                    key={`${group.key}-outlier-${outlierIndex}`}
                    cx={center}
                    cy={y(value)}
                    r={2.4}
                    fill="var(--chart-ctl)"
                  />
                ))}
                <text
                  x={center}
                  y={top + plotHeight + 20}
                  textAnchor="middle"
                  fontSize={11}
                  fill="var(--chart-axis)"
                  fontWeight={500}
                >
                  {group.label}
                </text>
                <text
                  x={center}
                  y={top + plotHeight + 33}
                  textAnchor="middle"
                  fontSize={10}
                  fill="var(--chart-axis)"
                  opacity={0.75}
                  className="tnum"
                >
                  n={summary.count}
                </text>
                <rect
                  x={left + index * columnWidth}
                  y={top}
                  width={columnWidth}
                  height={plotHeight + bottom}
                  fill="transparent"
                  className="cursor-pointer"
                  onPointerEnter={() => setActiveKey(group.key)}
                  onPointerLeave={() =>
                    setActiveKey((current) =>
                      current === group.key ? null : current,
                    )
                  }
                  onClick={() => setActiveKey(group.key)}
                />
              </g>
            );
          })}
        </svg>
      </div>
      {activeGroup ? (
        <div
          className="pointer-events-none absolute top-2 z-20 -translate-x-1/2"
          style={{
            left: `${Math.min(80, Math.max(20, (activeCenter / width) * 100))}%`,
          }}
        >
          <ChartTooltipCard
            title={activeGroup.label}
            subtitle={`${activeGroup.summary.count} ${
              activeGroup.summary.count === 1 ? "session" : "sessions"
            }`}
            items={[
              {
                key: "median",
                label: "Median",
                value: format(activeGroup.summary.median),
                color: "var(--chart-ctl)",
              },
              {
                key: "mean",
                label: "Mean",
                value: format(activeGroup.summary.mean),
              },
              {
                key: "middle",
                label: "Middle 50%",
                value: `${format(activeGroup.summary.q1)} – ${format(activeGroup.summary.q3)}`,
                color: "var(--chart-pace)",
              },
              {
                key: "range",
                label: "Range",
                value: `${format(activeGroup.summary.min)} – ${format(activeGroup.summary.max)}`,
              },
            ]}
            footer={
              activeGroup.summary.outliers.length > 0
                ? `${activeGroup.summary.outliers.length} outlier${
                    activeGroup.summary.outliers.length === 1 ? "" : "s"
                  } beyond the whiskers`
                : "No outliers beyond the whiskers"
            }
          />
        </div>
      ) : null}
      {hasOverflow ? (
        <p className="mt-1.5 text-xs text-muted md:hidden">
          Swipe sideways to see every group.
        </p>
      ) : null}
    </div>
  );
}

export function BoxPlotLegend() {
  return (
    <ul
      aria-label="Box plot legend"
      className="flex flex-wrap items-center gap-x-4 gap-y-1.5 text-[0.7rem] text-muted"
    >
      <li className="inline-flex items-center gap-1.5">
        <span
          aria-hidden="true"
          className="h-3 w-3.5 rounded-sm border border-[var(--chart-pace)] bg-[color-mix(in_oklab,var(--chart-pace)_18%,transparent)]"
        />
        Middle 50%
      </li>
      <li className="inline-flex items-center gap-1.5">
        <span
          aria-hidden="true"
          className="h-0.5 w-4 rounded-full bg-[var(--chart-ctl)]"
        />
        Median
      </li>
      <li className="inline-flex items-center gap-1.5">
        <span
          aria-hidden="true"
          className="size-2 rounded-full border border-[var(--chart-ctl)] bg-surface"
        />
        Mean
      </li>
      <li className="inline-flex items-center gap-1.5">
        <span
          aria-hidden="true"
          className="h-0.5 w-3 rounded-full bg-[var(--chart-pace)]"
        />
        Whiskers (1.5× IQR)
      </li>
      <li className="inline-flex items-center gap-1.5">
        <span
          aria-hidden="true"
          className="size-1.5 rounded-full bg-[var(--chart-ctl)]"
        />
        Outliers
      </li>
    </ul>
  );
}

"use client";

import { Lightbulb } from "lucide-react";
import {
  formatPatternValue,
  type BoxPlotSummary,
  type PatternGroup,
  type PatternMetricId,
} from "@/lib/pattern-analysis";
import type { UnitSystem } from "@/lib/units";
import { cn } from "@/lib/utils";
import { formatRange } from "./pattern-utils";

export function PatternStats({
  overall,
  metricId,
  unitSystem,
}: {
  overall: BoxPlotSummary;
  metricId: PatternMetricId;
  unitSystem: UnitSystem;
}) {
  return (
    <dl className="grid grid-cols-2 gap-3 sm:grid-cols-4">
      <div className="rounded-2xl border border-outline bg-surface-muted/40 px-4 py-3">
        <dt className="text-xs font-medium text-muted">Activities</dt>
        <dd className="tnum mt-1 text-lg font-semibold text-on-surface">
          {overall.count}
        </dd>
      </div>
      <div className="rounded-2xl border border-outline bg-surface-muted/40 px-4 py-3">
        <dt className="text-xs font-medium text-muted">Median</dt>
        <dd className="tnum mt-1 text-lg font-semibold text-on-surface">
          {formatPatternValue(metricId, overall.median, unitSystem)}
        </dd>
      </div>
      <div className="rounded-2xl border border-outline bg-surface-muted/40 px-4 py-3">
        <dt className="text-xs font-medium text-muted">Mean</dt>
        <dd className="tnum mt-1 text-lg font-semibold text-on-surface">
          {formatPatternValue(metricId, overall.mean, unitSystem)}
        </dd>
      </div>
      <div className="rounded-2xl border border-outline bg-surface-muted/40 px-4 py-3">
        <dt className="text-xs font-medium text-muted">Middle 50%</dt>
        <dd className="tnum mt-1 text-lg font-semibold text-on-surface">
          {formatRange(metricId, overall.q1, overall.q3, unitSystem)}
        </dd>
      </div>
    </dl>
  );
}

export function PatternInsights({ insights }: { insights: readonly string[] }) {
  if (insights.length === 0) return null;
  return (
    <section
      aria-labelledby="pattern-insights-heading"
      className="rounded-2xl border border-outline bg-surface-container/50 p-4"
    >
      <h3
        id="pattern-insights-heading"
        className="flex items-center gap-2 text-sm font-semibold text-on-surface"
      >
        <Lightbulb
          aria-hidden="true"
          className="size-4 shrink-0 text-muted"
          strokeWidth={1.8}
        />
        What stands out
      </h3>
      <ul className="mt-2 space-y-1.5 text-sm leading-relaxed text-muted">
        {insights.map((insight, index) => (
          <li key={index}>{insight}</li>
        ))}
      </ul>
    </section>
  );
}

export function PatternGroupStats({
  groups,
  metricId,
  unitSystem,
  groupLabel,
}: {
  groups: readonly PatternGroup[];
  metricId: PatternMetricId;
  unitSystem: UnitSystem;
  groupLabel: string;
}) {
  const label = groupLabel.toLowerCase();
  return (
    <section
      aria-labelledby="pattern-table-heading"
      className="min-w-0 rounded-2xl border border-outline bg-surface-muted/30 p-4"
    >
      <div className="mb-3">
        <h3
          id="pattern-table-heading"
          className="text-sm font-semibold text-on-surface"
        >
          Group statistics
        </h3>
        <p className="mt-0.5 text-xs text-muted">
          Median, mean, and quartiles for every {label}.
        </p>
      </div>
      {groups.length > 0 ? (
        <>
          <ul className="space-y-2 md:hidden">
            {groups.map((group) => (
              <li
                key={group.key}
                className="rounded-xl border border-outline bg-surface p-3"
              >
                <div className="flex items-baseline justify-between gap-3">
                  <span className="text-sm font-medium text-on-surface">
                    {group.label}
                  </span>
                  <span className="tnum text-xs text-muted">
                    {group.summary.count} activities
                  </span>
                </div>
                <dl className="mt-2 grid grid-cols-2 gap-x-3 gap-y-2 text-xs">
                  <div>
                    <dt className="text-muted">Median</dt>
                    <dd className="tnum mt-0.5 font-medium text-on-surface">
                      {formatPatternValue(metricId, group.summary.median, unitSystem)}
                    </dd>
                  </div>
                  <div>
                    <dt className="text-muted">Mean</dt>
                    <dd className="tnum mt-0.5 font-medium text-on-surface">
                      {formatPatternValue(metricId, group.summary.mean, unitSystem)}
                    </dd>
                  </div>
                  <div>
                    <dt className="text-muted">Middle 50%</dt>
                    <dd className="tnum mt-0.5 font-medium text-on-surface">
                      {formatRange(
                        metricId,
                        group.summary.q1,
                        group.summary.q3,
                        unitSystem,
                      )}
                    </dd>
                  </div>
                  <div>
                    <dt className="text-muted">Min–max</dt>
                    <dd className="tnum mt-0.5 font-medium text-on-surface">
                      {formatRange(
                        metricId,
                        group.summary.min,
                        group.summary.max,
                        unitSystem,
                      )}
                    </dd>
                  </div>
                  <div>
                    <dt className="text-muted">Outliers</dt>
                    <dd
                      className={cn(
                        "tnum mt-0.5 font-medium",
                        group.summary.outliers.length > 0
                          ? "text-on-surface"
                          : "text-muted",
                      )}
                    >
                      {group.summary.outliers.length}
                    </dd>
                  </div>
                </dl>
              </li>
            ))}
          </ul>

          <div className="hidden overflow-x-auto rounded-2xl border border-outline md:block">
            <table className="w-full border-collapse text-left text-sm">
              <caption className="sr-only">
                {metricId} statistics by {label}
              </caption>
              <thead>
                <tr className="bg-surface-container/60 text-xs font-medium text-muted">
                  <th scope="col" className="px-4 py-2.5">
                    {groupLabel}
                  </th>
                  <th scope="col" className="px-3 py-2.5 text-right">
                    Activities
                  </th>
                  <th scope="col" className="px-3 py-2.5 text-right">
                    Median
                  </th>
                  <th scope="col" className="px-3 py-2.5 text-right">
                    Mean
                  </th>
                  <th scope="col" className="px-3 py-2.5 text-right">
                    Q1–Q3
                  </th>
                  <th scope="col" className="px-3 py-2.5 text-right">
                    Min–max
                  </th>
                  <th scope="col" className="px-4 py-2.5 text-right">
                    Outliers
                  </th>
                </tr>
              </thead>
              <tbody>
                {groups.map((group) => (
                  <tr key={group.key} className="border-t border-outline">
                    <th
                      scope="row"
                      className="whitespace-nowrap px-4 py-2.5 font-medium text-on-surface"
                    >
                      {group.label}
                    </th>
                    <td className="tnum px-3 py-2.5 text-right text-muted">
                      {group.summary.count}
                    </td>
                    <td className="tnum px-3 py-2.5 text-right font-medium text-on-surface">
                      {formatPatternValue(metricId, group.summary.median, unitSystem)}
                    </td>
                    <td className="tnum px-3 py-2.5 text-right text-muted">
                      {formatPatternValue(metricId, group.summary.mean, unitSystem)}
                    </td>
                    <td className="tnum whitespace-nowrap px-3 py-2.5 text-right text-muted">
                      {formatRange(
                        metricId,
                        group.summary.q1,
                        group.summary.q3,
                        unitSystem,
                      )}
                    </td>
                    <td className="tnum whitespace-nowrap px-3 py-2.5 text-right text-muted">
                      {formatRange(
                        metricId,
                        group.summary.min,
                        group.summary.max,
                        unitSystem,
                      )}
                    </td>
                    <td
                      className={cn(
                        "tnum px-4 py-2.5 text-right",
                        group.summary.outliers.length > 0
                          ? "font-medium text-on-surface"
                          : "text-muted",
                      )}
                    >
                      {group.summary.outliers.length}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </>
      ) : (
        <p className="rounded-xl border border-dashed border-outline px-4 py-5 text-sm text-muted">
          No groups to summarize for this combination.
        </p>
      )}
    </section>
  );
}

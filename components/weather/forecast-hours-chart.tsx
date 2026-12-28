"use client";

import {
  Bar,
  BarChart,
  CartesianGrid,
  Cell,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";
import {
  ChartTooltipCard,
  type ChartTooltipItem,
} from "@/components/fitness/chart-tooltip";
import { formatSpeed, formatTemperature, type UnitSystem } from "@/lib/units";
import {
  CONDITIONS_RATING_LABELS,
  type ConditionsRating,
  type ScoredHour,
} from "@/lib/weather-analysis";

/** Token color for a suitability rating. Light and dark both keep contrast. */
export function weatherRatingColorVar(rating: ConditionsRating): string {
  switch (rating) {
    case "ideal":
    case "good":
      return "var(--data)";
    case "marginal":
      return "var(--zone-4)";
    case "poor":
      return "var(--zone-5)";
    case "unsafe":
      return "var(--error)";
  }
}

type ChartRow = {
  label: string;
  score: number;
  rating: ConditionsRating;
  hour: ScoredHour;
};

function ForecastTooltip({
  active,
  payload,
  units,
}: {
  active?: boolean;
  payload?: ReadonlyArray<{ payload?: ChartRow }>;
  units: UnitSystem;
}) {
  const row = active ? payload?.[0]?.payload : undefined;
  if (!row) return null;
  const hour = row.hour;
  const items: ChartTooltipItem[] = [
    {
      key: "temp",
      label: "Temperature",
      value: formatTemperature(hour.temperatureC, units),
    },
  ];
  if (
    hour.feelsLikeC !== null &&
    Math.abs(hour.feelsLikeC - hour.temperatureC) >= 1
  ) {
    items.push({
      key: "feels",
      label: "Feels like",
      value: formatTemperature(hour.feelsLikeC, units),
    });
  }
  if (hour.windSpeedMps !== null) {
    items.push({
      key: "wind",
      label: "Wind",
      value: formatSpeed(hour.windSpeedMps, units),
    });
  }
  if (hour.windGustMps !== null) {
    items.push({
      key: "gust",
      label: "Gusts",
      value: formatSpeed(hour.windGustMps, units),
    });
  }
  if (hour.precipitationChancePercent !== null) {
    items.push({
      key: "rain",
      label: "Rain chance",
      value: `${Math.round(hour.precipitationChancePercent)}%`,
    });
  }
  items.push({
    key: "score",
    label: "Suitability",
    value: `${hour.assessment.score} · ${CONDITIONS_RATING_LABELS[hour.assessment.rating]}`,
    color: weatherRatingColorVar(hour.assessment.rating),
  });
  return (
    <ChartTooltipCard
      title={`${row.label} · ${hour.summary}`}
      subtitle={hour.assessment.summary}
      items={items}
    />
  );
}

/**
 * Suitability score by hour for one day. Each bar uses the color of its
 * rating, so good windows stand out at a glance.
 */
export function ForecastHoursChart({
  hours,
  units,
}: {
  hours: readonly ScoredHour[];
  units: UnitSystem;
}) {
  const rows: ChartRow[] = hours.map((hour) => ({
    label: hour.label,
    score: hour.assessment.score,
    rating: hour.assessment.rating,
    hour,
  }));
  return (
    <div className="summary-chart h-56 w-full min-w-0">
      <ResponsiveContainer width="100%" height="100%">
        <BarChart
          data={rows}
          margin={{ top: 8, right: 0, bottom: 0, left: -18 }}
          accessibilityLayer
          aria-label="Outdoor suitability score by hour"
        >
          <CartesianGrid
            vertical={false}
            stroke="var(--chart-grid)"
            strokeDasharray="3 6"
          />
          <XAxis
            dataKey="label"
            tickLine={false}
            axisLine={false}
            tick={{ fill: "var(--chart-axis)", fontSize: 10 }}
            tickMargin={8}
            interval={2}
            minTickGap={8}
          />
          <YAxis
            domain={[0, 100]}
            ticks={[0, 50, 100]}
            width={42}
            tickLine={false}
            axisLine={false}
            tick={{ fill: "var(--chart-axis)", fontSize: 10 }}
          />
          <Tooltip
            cursor={{ fill: "var(--chart-highlight)" }}
            content={<ForecastTooltip units={units} />}
            wrapperStyle={{ outline: "none" }}
            isAnimationActive={false}
          />
          <Bar
            dataKey="score"
            name="Suitability score"
            radius={[3, 3, 0, 0]}
            maxBarSize={18}
            isAnimationActive={false}
          >
            {rows.map((row) => (
              <Cell
                key={row.hour.time}
                fill={weatherRatingColorVar(row.rating)}
              />
            ))}
          </Bar>
        </BarChart>
      </ResponsiveContainer>
    </div>
  );
}

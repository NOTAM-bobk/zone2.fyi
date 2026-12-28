"use client";

import { useMemo, useState, type FormEvent } from "react";
import {
  Bike,
  Droplets,
  Footprints,
  LocateFixed,
  MapPin,
  RefreshCw,
  Thermometer,
  Wind,
} from "lucide-react";
import { DataError } from "@/components/app/data-error";
import { Button } from "@/components/ui/button";
import { InlineAlert } from "@/components/ui/inline-alert";
import { MascotBadge } from "@/components/ui/mascot";
import { SegmentedControl } from "@/components/ui/segmented-control";
import { inputClassName } from "@/components/ui/secret-input";
import { Skeleton } from "@/components/ui/skeleton";
import {
  ForecastHoursChart,
  weatherRatingColorVar,
} from "@/components/weather/forecast-hours-chart";
import { useTodayKey } from "@/hooks/use-today-key";
import { useUnitSystem } from "@/hooks/use-unit-system";
import {
  useUserLocation,
  userLocationMessage,
} from "@/hooks/use-user-location";
import { useHourlyForecast } from "@/hooks/use-weather-forecast";
import type { RoutePoint } from "@/lib/activity-route";
import { addDays } from "@/lib/date-keys";
import { formatDayLong, formatDayShort } from "@/lib/calendar-format";
import {
  formatSpeed,
  formatTemperature,
  type UnitSystem,
} from "@/lib/units";
import {
  CONDITIONS_RATING_LABELS,
  buildForecastPlan,
  type ConditionsRating,
  type ForecastDayPlan,
  type OutdoorSport,
  type TrainingWindow,
} from "@/lib/weather-analysis";

const SPORT_OPTIONS: readonly { value: OutdoorSport; label: string }[] = [
  { value: "run", label: "Run" },
  { value: "ride", label: "Ride" },
];

function browserTimeZone(): string {
  try {
    return Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC";
  } catch {
    return "UTC";
  }
}

function dayLabel(dateKey: string, todayKey: string | null): string {
  if (todayKey) {
    if (dateKey === todayKey) return "Today";
    if (dateKey === addDays(todayKey, 1)) return "Tomorrow";
  }
  return formatDayShort(dateKey, false);
}

function locationText(latitude: number, longitude: number): string {
  const lat = `${Math.abs(latitude).toFixed(2)}°${latitude >= 0 ? "N" : "S"}`;
  const lon = `${Math.abs(longitude).toFixed(2)}°${longitude >= 0 ? "E" : "W"}`;
  return `${lat}, ${lon}`;
}

function RatingBadge({
  rating,
  score,
}: {
  rating: ConditionsRating;
  score?: number;
}) {
  return (
    <span className="inline-flex shrink-0 items-center gap-1.5 rounded-full border border-outline bg-surface px-2.5 py-1 text-xs font-medium text-on-surface">
      <span
        aria-hidden="true"
        className="size-2 shrink-0 rounded-full"
        style={{ backgroundColor: weatherRatingColorVar(rating) }}
      />
      {CONDITIONS_RATING_LABELS[rating]}
      {score !== undefined ? (
        <span className="tnum text-muted">{score}</span>
      ) : null}
    </span>
  );
}

function ScoreMeter({
  score,
  rating,
  compact = false,
}: {
  score: number;
  rating: ConditionsRating;
  compact?: boolean;
}) {
  return (
    <div className={compact ? "w-full min-w-36 max-w-56" : "w-full max-w-xs"}>
      <div className="flex items-baseline justify-between gap-3">
        <span className="text-xs font-medium text-muted">Suitability</span>
        <span className="tnum text-sm font-semibold text-on-surface">
          {score}
          <span className="font-normal text-muted"> / 100</span>
        </span>
      </div>
      <div
        role="img"
        aria-label={`Suitability score ${score} out of 100, ${CONDITIONS_RATING_LABELS[rating].toLowerCase()}`}
        className="mt-1.5 h-2 w-full overflow-hidden rounded-full bg-surface-strong"
      >
        <div
          className="h-full rounded-full"
          style={{
            width: `${Math.max(2, score)}%`,
            backgroundColor: weatherRatingColorVar(rating),
          }}
        />
      </div>
    </div>
  );
}

function PlannerSkeleton() {
  return (
    <div
      aria-busy="true"
      aria-label="Loading forecast"
      className="space-y-4"
    >
      <span className="sr-only">Loading hourly forecast...</span>
      <div className="rounded-2xl surface-3d p-5 shadow-panel sm:p-6">
        <Skeleton className="h-3 w-40" rounded="md" />
        <Skeleton className="mt-3 h-7 w-72 max-w-full" rounded="md" />
        <Skeleton className="mt-3 h-4 w-96 max-w-full" rounded="md" />
        <Skeleton className="mt-5 h-2 w-56 max-w-full" rounded="full" />
      </div>
      <div className="space-y-2">
        {Array.from({ length: 4 }, (_, index) => (
          <Skeleton key={index} className="h-16 w-full" rounded="2xl" />
        ))}
      </div>
    </div>
  );
}

function DayRow({
  day,
  selected,
  todayKey,
  units,
  onSelect,
}: {
  day: ForecastDayPlan;
  selected: boolean;
  todayKey: string | null;
  units: UnitSystem;
  onSelect: () => void;
}) {
  const window = day.bestWindow;
  const metaParts: string[] = [];
  if (day.highTemperatureC !== null && day.lowTemperatureC !== null) {
    metaParts.push(
      `${formatTemperature(day.highTemperatureC, units)} / ${formatTemperature(day.lowTemperatureC, units)}`,
    );
  }
  if (day.maxPrecipitationChancePercent !== null) {
    metaParts.push(
      `${Math.round(day.maxPrecipitationChancePercent)}% rain`,
    );
  }
  if (day.maxWindSpeedMps !== null) {
    metaParts.push(`wind ${formatSpeed(day.maxWindSpeedMps, units)}`);
  }
  return (
    <li>
      <button
        type="button"
        aria-pressed={selected}
        onClick={onSelect}
        className={`grid w-full grid-cols-[minmax(0,1fr)_auto] items-center gap-3 px-4 py-3.5 text-left transition-colors duration-150 focus-visible:outline-2 focus-visible:outline-offset-[-2px] focus-visible:outline-ring ${
          selected ? "bg-primary-container/30" : "hover:bg-surface-muted/50"
        }`}
      >
        <span className="min-w-0">
          <span className="flex flex-wrap items-baseline gap-x-2 gap-y-0.5">
            <span className="text-sm font-semibold text-on-surface">
              {dayLabel(day.dateKey, todayKey)}
            </span>
            <span className="tnum text-xs text-muted">
              {formatDayLong(day.dateKey)}
            </span>
          </span>
          <span className="tnum mt-1 block text-xs text-muted">
            {metaParts.join(" · ")}
          </span>
          {window ? (
            <span className="mt-1 block text-xs leading-relaxed text-on-surface">
              Best window {window.startLabel}–{window.endLabel}
            </span>
          ) : (
            <span className="mt-1 block text-xs text-muted">
              No daytime window left
            </span>
          )}
        </span>
        <span className="flex flex-col items-end gap-1.5">
          {window ? (
            <RatingBadge rating={window.rating} score={window.score} />
          ) : null}
          {window ? (
            <span className="text-xs leading-snug text-muted">
              {window.summary}
            </span>
          ) : null}
        </span>
      </button>
    </li>
  );
}

function StatTile({
  icon,
  label,
  value,
}: {
  icon: React.ReactNode;
  label: string;
  value: string;
}) {
  return (
    <div className="min-w-0 rounded-xl bg-surface-container/45 p-4">
      <dt className="flex items-center gap-2 truncate text-xs font-medium text-muted">
        {icon}
        {label}
      </dt>
      <dd className="tnum mt-2 break-words text-sm font-semibold leading-snug text-on-surface">
        {value}
      </dd>
    </div>
  );
}

function DayDetail({
  day,
  units,
}: {
  day: ForecastDayPlan;
  units: UnitSystem;
}) {
  const window = day.bestWindow;
  return (
    <section
      aria-labelledby="weather-day-heading"
      className="rounded-2xl surface-3d p-5 shadow-panel sm:p-6"
    >
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0">
          <h2
            id="weather-day-heading"
            className="display-title text-xl text-on-surface"
          >
            {formatDayLong(day.dateKey)}
          </h2>
          <p className="mt-1 text-sm text-muted">
            Hourly outdoor suitability from 05:00 to 22:00.
          </p>
        </div>
        {window ? (
          <RatingBadge rating={window.rating} score={window.score} />
        ) : null}
      </div>

      <dl className="mt-4 grid grid-cols-2 gap-2 sm:grid-cols-4">
        <StatTile
          icon={<Thermometer aria-hidden="true" className="size-4 shrink-0" strokeWidth={1.9} />}
          label="High"
          value={
            day.highTemperatureC === null
              ? "—"
              : formatTemperature(day.highTemperatureC, units)
          }
        />
        <StatTile
          icon={<Thermometer aria-hidden="true" className="size-4 shrink-0" strokeWidth={1.9} />}
          label="Low"
          value={
            day.lowTemperatureC === null
              ? "—"
              : formatTemperature(day.lowTemperatureC, units)
          }
        />
        <StatTile
          icon={<Droplets aria-hidden="true" className="size-4 shrink-0" strokeWidth={1.9} />}
          label="Rain chance"
          value={
            day.maxPrecipitationChancePercent === null
              ? "—"
              : `${Math.round(day.maxPrecipitationChancePercent)}%`
          }
        />
        <StatTile
          icon={<Wind aria-hidden="true" className="size-4 shrink-0" strokeWidth={1.9} />}
          label="Peak wind"
          value={
            day.maxWindSpeedMps === null
              ? "—"
              : formatSpeed(day.maxWindSpeedMps, units)
          }
        />
      </dl>

      {window ? (
        <div className="mt-4 flex flex-wrap items-center justify-between gap-x-6 gap-y-3 rounded-xl bg-surface-muted/60 px-4 py-3.5">
          <div className="min-w-0 flex-1 basis-56">
            <p className="text-xs font-medium text-muted">
              Best two-hour window
            </p>
            <p className="tnum mt-0.5 text-sm font-semibold text-on-surface">
              {window.startLabel}–{window.endLabel} · {window.summary}
            </p>
            <p className="mt-1 text-xs leading-relaxed text-muted">
              {window.reasons.join(" · ")}
            </p>
          </div>
          <ScoreMeter score={window.score} rating={window.rating} compact />
        </div>
      ) : (
        <p className="mt-4 rounded-xl bg-surface-muted/60 px-4 py-3.5 text-sm text-muted">
          No full two-hour daytime window is left for this day.
        </p>
      )}

      <div className="mt-5">
        <h3 className="text-sm font-semibold text-on-surface">
          Suitability by hour
        </h3>
        <p className="mt-0.5 text-xs text-muted">
          Higher is better for an outdoor session. Rain, wind, and heat lower
          the score.
        </p>
        <div className="mt-3">
          <ForecastHoursChart hours={day.hours} units={units} />
        </div>
      </div>

      <div className="mt-5 overflow-hidden rounded-xl border border-outline">
        <div className="max-h-96 overflow-auto">
          <table className="w-full min-w-[34rem] border-collapse text-left text-xs">
            <caption className="sr-only">
              Hourly forecast for {formatDayLong(day.dateKey)}
            </caption>
            <thead className="sticky top-0 z-10 bg-surface">
              <tr className="border-b border-outline text-muted">
                <th scope="col" className="px-3.5 py-2.5 font-medium">
                  Time
                </th>
                <th scope="col" className="px-3.5 py-2.5 font-medium">
                  Conditions
                </th>
                <th scope="col" className="px-3.5 py-2.5 font-medium">
                  Temp
                </th>
                <th scope="col" className="px-3.5 py-2.5 font-medium">
                  Wind
                </th>
                <th scope="col" className="px-3.5 py-2.5 font-medium">
                  Rain
                </th>
                <th scope="col" className="px-3.5 py-2.5 font-medium">
                  Score
                </th>
              </tr>
            </thead>
            <tbody className="divide-y divide-outline">
              {day.hours.map((hour) => (
                <tr key={hour.time} className="align-middle">
                  <th
                    scope="row"
                    className="tnum whitespace-nowrap px-3.5 py-2.5 font-medium text-on-surface"
                  >
                    {hour.label}
                  </th>
                  <td className="px-3.5 py-2.5 text-on-surface">
                    <span className="block max-w-44 truncate sm:max-w-56">
                      {hour.summary}
                    </span>
                  </td>
                  <td className="tnum whitespace-nowrap px-3.5 py-2.5 text-on-surface">
                    {formatTemperature(hour.temperatureC, units)}
                  </td>
                  <td className="tnum whitespace-nowrap px-3.5 py-2.5 text-on-surface">
                    {hour.windSpeedMps === null
                      ? "—"
                      : formatSpeed(hour.windSpeedMps, units)}
                  </td>
                  <td className="tnum whitespace-nowrap px-3.5 py-2.5 text-on-surface">
                    {hour.precipitationChancePercent === null
                      ? "—"
                      : `${Math.round(hour.precipitationChancePercent)}%`}
                  </td>
                  <td className="whitespace-nowrap px-3.5 py-2.5">
                    <span className="inline-flex items-center gap-2">
                      <span
                        aria-hidden="true"
                        className="size-2 shrink-0 rounded-full"
                        style={{
                          backgroundColor: weatherRatingColorVar(
                            hour.assessment.rating,
                          ),
                        }}
                      />
                      <span className="tnum font-semibold text-on-surface">
                        {hour.assessment.score}
                      </span>
                      <span className="text-muted">
                        {CONDITIONS_RATING_LABELS[hour.assessment.rating]}
                      </span>
                    </span>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
    </section>
  );
}

/**
 * Weather training planner: scores the next seven days of hourly forecast for
 * a run or ride, finds the best two-hour windows, and breaks down a day by
 * hour. Uses the browser's location, with manual coordinates as a fallback.
 */
export function WeatherPlanner() {
  const todayKey = useTodayKey();
  const units = useUnitSystem(false);
  const [sport, setSport] = useState<OutdoorSport>("run");
  const [manual, setManual] = useState<RoutePoint | null>(null);
  const [showManual, setShowManual] = useState(false);
  const [latInput, setLatInput] = useState("");
  const [lonInput, setLonInput] = useState("");
  const [manualError, setManualError] = useState<string | null>(null);
  const [selectedDate, setSelectedDate] = useState<string | null>(null);

  const locationQuery = useUserLocation(true);
  const location = manual ?? locationQuery.data?.point ?? null;
  const forecastQuery = useHourlyForecast(location, location !== null);
  const result = forecastQuery.data;
  const timeZone = useMemo(() => browserTimeZone(), []);
  const sportNoun = sport === "ride" ? "ride" : "run";

  const plan = useMemo<ForecastDayPlan[]>(() => {
    if (!result?.ok) return [];
    return buildForecastPlan(result.forecast.hourly, sport, {
      timeZone,
      windowHours: 2,
      minHour: 5,
      maxHour: 22,
      perDay: 1,
      units,
    });
  }, [result, sport, timeZone, units]);

  const bestOverall = useMemo<TrainingWindow | null>(() => {
    const windows = plan
      .map((day) => day.bestWindow)
      .filter((window): window is TrainingWindow => window !== null);
    return (
      [...windows].sort(
        (a, b) =>
          b.score - a.score || a.startTime.localeCompare(b.startTime),
      )[0] ?? null
    );
  }, [plan]);

  const selectedDay =
    plan.find((day) => day.dateKey === selectedDate) ?? plan[0] ?? null;

  const manualOpen =
    showManual || (manual === null && locationQuery.data?.point == null && !locationQuery.isPending);

  function applyManual(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const latitude = Number(latInput);
    const longitude = Number(lonInput);
    if (
      latInput.trim() === "" ||
      lonInput.trim() === "" ||
      !Number.isFinite(latitude) ||
      !Number.isFinite(longitude) ||
      Math.abs(latitude) > 90 ||
      Math.abs(longitude) > 180
    ) {
      setManualError(
        "Enter a latitude from -90 to 90 and a longitude from -180 to 180.",
      );
      return;
    }
    setManualError(null);
    setManual({ latitude, longitude });
    setSelectedDate(null);
    setShowManual(false);
  }

  function switchToBrowserLocation() {
    setManual(null);
    setManualError(null);
    setShowManual(false);
    setSelectedDate(null);
    if (!locationQuery.data?.point) void locationQuery.refetch();
  }

  const placeLabel = manual
    ? locationText(manual.latitude, manual.longitude)
    : result?.ok && result.forecast.locationLabel
      ? result.forecast.locationLabel
      : location
        ? locationText(location.latitude, location.longitude)
        : "Your location";

  const isNws = result?.ok && result.forecast.source === "nws";
  const provider = isNws
    ? { label: "National Weather Service", href: "https://www.weather.gov/" }
    : { label: "Open-Meteo.com", href: "https://open-meteo.com/" };

  let content: React.ReactNode;
  if (manual === null && locationQuery.isPending) {
    content = <PlannerSkeleton />;
  } else if (!location) {
    content = (
      <div className="space-y-3">
        <InlineAlert tone="info">
          {userLocationMessage(locationQuery.data?.reason ?? "unavailable")} You
          can also enter coordinates below to see the forecast for another
          place.
        </InlineAlert>
        <div className="flex flex-wrap items-center gap-2">
          <Button
            variant="outline"
            size="sm"
            onClick={() => void locationQuery.refetch()}
            disabled={locationQuery.isFetching}
          >
            <RefreshCw
              aria-hidden="true"
              className={locationQuery.isFetching ? "size-3.5 animate-spin" : "size-3.5"}
              strokeWidth={1.8}
            />
            Try my location again
          </Button>
        </div>
      </div>
    );
  } else if (forecastQuery.isPending) {
    content = <PlannerSkeleton />;
  } else if (forecastQuery.isError) {
    content = (
      <DataError
        title="Could not load the hourly forecast"
        error={forecastQuery.error}
        onRetry={() => void forecastQuery.refetch()}
        isRetrying={forecastQuery.isFetching}
      />
    );
  } else if (!result) {
    content = (
      <InlineAlert tone="info">
        The hourly forecast is not available right now. Try again soon.
      </InlineAlert>
    );
  } else if (!result.ok) {
    content = <InlineAlert tone="info">{result.message}</InlineAlert>;
  } else if (plan.length === 0 || bestOverall === null || selectedDay === null) {
    content = (
      <section
        aria-label="No forecast hours left"
        className="flex flex-col items-center rounded-2xl surface-3d px-5 py-10 text-center shadow-panel sm:px-8"
      >
        <MascotBadge pose="search" size={64} className="mb-4" />
        <h2 className="display-title text-[1.3rem] text-on-surface">
          No forecast hours are left for this place
        </h2>
        <p className="mt-2 max-w-md text-sm leading-relaxed text-muted">
          The hourly forecast for the next 7 days has no usable hours right
          now. Try again shortly or pick another place.
        </p>
      </section>
    );
  } else {
    const bestDay = plan.find(
      (day) => day.bestWindow?.startTime === bestOverall.startTime,
    );
    const bestSportText =
      bestOverall.rating === "ideal" || bestOverall.rating === "good"
        ? `Good conditions for a ${sportNoun}.`
        : null;
    content = (
      <>
        <section
          aria-labelledby="weather-best-heading"
          className="rounded-2xl surface-3d p-5 shadow-panel sm:p-6"
        >
          <div className="grid gap-5 lg:grid-cols-[minmax(0,1fr)_minmax(0,16rem)] lg:items-center">
            <div className="min-w-0">
              <p className="text-xs font-medium text-muted">
                Best window in the next 7 days for a {sportNoun}
              </p>
              <h2
                id="weather-best-heading"
                className="display-title mt-1 text-[1.45rem] leading-snug text-on-surface sm:text-[1.6rem]"
              >
                {bestDay
                  ? dayLabel(bestDay.dateKey, todayKey)
                  : formatDayShort(bestOverall.dateKey)}
                {" · "}
                <span className="tnum">
                  {bestOverall.startLabel}–{bestOverall.endLabel}
                </span>
              </h2>
              <p className="mt-2 max-w-2xl text-sm leading-relaxed text-muted">
                {bestSportText ?? bestOverall.summary}{" "}
                {bestOverall.reasons.join(" · ")}.
              </p>
            </div>
            <div className="flex flex-col gap-3 rounded-xl bg-surface-muted/60 p-4">
              <div className="flex items-center justify-between gap-3">
                <span className="text-sm font-semibold text-on-surface">
                  {CONDITIONS_RATING_LABELS[bestOverall.rating]}
                </span>
                {bestDay ? (
                  <span className="tnum text-xs text-muted">
                    {formatDayShort(bestDay.dateKey)}
                  </span>
                ) : null}
              </div>
              <ScoreMeter
                score={bestOverall.score}
                rating={bestOverall.rating}
              />
            </div>
          </div>
        </section>

        <section aria-labelledby="weather-days-heading" className="space-y-2.5">
          <div className="flex flex-wrap items-baseline justify-between gap-2">
            <h2
              id="weather-days-heading"
              className="text-sm font-semibold text-on-surface"
            >
              Next 7 days
            </h2>
            <p className="text-xs text-muted">
              Pick a day to see its hourly forecast. Best windows are two hours
              between 05:00 and 22:00.
            </p>
          </div>
          <ul className="divide-y divide-outline overflow-hidden rounded-2xl surface-3d shadow-panel">
            {plan.map((day) => (
              <DayRow
                key={day.dateKey}
                day={day}
                selected={day.dateKey === selectedDay.dateKey}
                todayKey={todayKey}
                units={units}
                onSelect={() => setSelectedDate(day.dateKey)}
              />
            ))}
          </ul>
        </section>

        <DayDetail day={selectedDay} units={units} />

        <p className="text-xs leading-relaxed text-muted">
          Forecast for {placeLabel} · Weather data by{" "}
          <a
            href={provider.href}
            target="_blank"
            rel="noopener noreferrer"
            className="underline decoration-outline-strong underline-offset-2 transition-colors hover:text-on-surface"
          >
            {provider.label}
          </a>
          . Suitability scores are planning guides, not safety advice. Check
          local warnings before you head out.
        </p>
      </>
    );
  }

  return (
    <div className="space-y-5 sm:space-y-6">
      <header className="flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
        <div className="min-w-0">
          <h1 className="display-title text-[1.55rem] leading-tight text-on-surface sm:text-[1.85rem]">
            Weather planner
          </h1>
          <p className="mt-1 max-w-2xl text-sm leading-relaxed text-muted">
            Plan your next ride or run around the weather. We score each hour
            for rain, wind, and heat, then pick the best two-hour windows.
          </p>
        </div>
        <div className="flex shrink-0 items-center gap-2">
          <span id="weather-sport-label" className="sr-only">
            Sport
          </span>
          <SegmentedControl
            name="weather-sport"
            labelledBy="weather-sport-label"
            value={sport}
            options={SPORT_OPTIONS}
            onChange={setSport}
          />
        </div>
      </header>

      <section
        aria-label="Forecast location"
        className="rounded-2xl surface-3d p-4 shadow-panel sm:p-5"
      >
        <div className="flex flex-wrap items-center gap-3">
          <span
            aria-hidden="true"
            className="grid size-9 shrink-0 place-items-center rounded-xl bg-primary-container text-on-primary-container"
          >
            {sport === "ride" ? (
              <Bike className="size-4" strokeWidth={1.9} />
            ) : (
              <Footprints className="size-4" strokeWidth={1.9} />
            )}
          </span>
          <div className="min-w-0 flex-1">
            <p className="truncate text-sm font-semibold text-on-surface">
              {placeLabel}
            </p>
            <p className="text-xs text-muted">
              {manual
                ? "Forecast for the coordinates you entered"
                : "Hourly forecast for your current location"}
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            {manual ? (
              <Button
                variant="outline"
                size="sm"
                onClick={switchToBrowserLocation}
              >
                <LocateFixed
                  aria-hidden="true"
                  className="size-3.5"
                  strokeWidth={1.8}
                />
                Use my location
              </Button>
            ) : null}
            <Button
              variant="ghost"
              size="sm"
              onClick={() => setShowManual((open) => !open)}
              aria-expanded={manualOpen}
              aria-controls="weather-manual-location"
            >
              <MapPin aria-hidden="true" className="size-3.5" strokeWidth={1.8} />
              {manualOpen ? "Hide place fields" : "Use another place"}
            </Button>
          </div>
        </div>

        {manualOpen ? (
          <div id="weather-manual-location" className="mt-4 border-t border-outline pt-4">
            <form
              onSubmit={applyManual}
              noValidate
              aria-label="Forecast coordinates"
              className="grid gap-3 sm:grid-cols-[minmax(0,1fr)_minmax(0,1fr)_auto] sm:items-end"
            >
              <label className="block min-w-0">
                <span className="mb-1 block text-xs font-medium text-muted">
                  Latitude
                </span>
                <input
                  type="number"
                  inputMode="decimal"
                  step="any"
                  min="-90"
                  max="90"
                  value={latInput}
                  onChange={(event) => setLatInput(event.target.value)}
                  placeholder="e.g. 40.7128"
                  aria-invalid={manualError ? true : undefined}
                  className={inputClassName(Boolean(manualError), "tnum h-10")}
                />
              </label>
              <label className="block min-w-0">
                <span className="mb-1 block text-xs font-medium text-muted">
                  Longitude
                </span>
                <input
                  type="number"
                  inputMode="decimal"
                  step="any"
                  min="-180"
                  max="180"
                  value={lonInput}
                  onChange={(event) => setLonInput(event.target.value)}
                  placeholder="e.g. -74.006"
                  aria-invalid={manualError ? true : undefined}
                  className={inputClassName(Boolean(manualError), "tnum h-10")}
                />
              </label>
              <Button type="submit" variant="outline" size="md">
                Show forecast
              </Button>
              {manualError ? (
                <p
                  role="alert"
                  className="text-xs font-medium text-error sm:col-span-3"
                >
                  {manualError}
                </p>
              ) : null}
            </form>
            <p className="mt-2 text-xs leading-relaxed text-muted">
              Coordinates are sent to the forecast service to load the hourly
              weather. They are not saved.
            </p>
          </div>
        ) : null}
      </section>

      {content}
    </div>
  );
}

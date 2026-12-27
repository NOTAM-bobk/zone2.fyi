"use client";

import {
  useCallback,
  useMemo,
  useState,
  useSyncExternalStore,
  type FormEvent,
} from "react";
import {
  CalendarPlus,
  Download,
  FilePlus2,
  FileText,
  MapPin,
  Trash2,
  Undo2,
} from "lucide-react";
import { ActivityRouteMap } from "@/components/tools/activity-route-map";
import { ToolCard } from "@/components/tools/tool-card";
import { Button, buttonClassName } from "@/components/ui/button";
import { InlineAlert } from "@/components/ui/inline-alert";
import { inputClassName } from "@/components/ui/secret-input";
import { SegmentedControl } from "@/components/ui/segmented-control";
import { useTodayKey } from "@/hooks/use-today-key";
import { useUnitSystem } from "@/hooks/use-unit-system";
import {
  ActivityExportError,
  activityFileBaseName,
  EXPORT_FORMAT_META,
  hasGpsTrack,
  writeActivityFile,
  type DownloadFormat,
} from "@/lib/activity-files/export";
import {
  buildCreatorActivityFromForm,
  CREATOR_SPORTS,
  MAX_CREATOR_NOTES_LENGTH,
  MAX_CREATOR_ROUTE_POINTS,
  MAX_CREATOR_TITLE_LENGTH,
  roundRouteCoordinate,
  routeDistanceMeters,
  type CreatorFormValues,
  type CreatorRoutePoint,
  type CreatorSportId,
} from "@/lib/activity-files/creator";
import { downloadFile } from "@/lib/download";
import { parseDecimalInput } from "@/lib/tools";
import { distanceUnitLabel, formatDistanceShort } from "@/lib/units";
import { cn } from "@/lib/utils";

const FORMAT_OPTIONS: readonly { value: DownloadFormat; label: string }[] = [
  { value: "fit", label: "FIT" },
  { value: "gpx", label: "GPX" },
  { value: "tcx", label: "TCX" },
  { value: "ics", label: "Calendar" },
];

/**
 * Current local time rounded down to five minutes. Returns null during SSR
 * and the first hydration render so the input starts clean.
 */
let cachedStartTime: { checkedAt: number; value: string } | null = null;

function subscribeToClock(): () => void {
  return () => {};
}

function getStartTimeSnapshot(): string {
  const now = Date.now();
  if (!cachedStartTime || now - cachedStartTime.checkedAt > 60_000) {
    const date = new Date(now);
    date.setMinutes(date.getMinutes() - (date.getMinutes() % 5));
    cachedStartTime = {
      checkedAt: now,
      value: `${String(date.getHours()).padStart(2, "0")}:${String(date.getMinutes()).padStart(2, "0")}`,
    };
  }
  return cachedStartTime.value;
}

function getServerStartTimeSnapshot(): null {
  return null;
}

/**
 * Activity file creator: enter activity details, draw a route on the map, then
 * download a GPX, FIT, TCX, or calendar file. Works fully in the browser.
 */
export function ActivityFileCreator() {
  const today = useTodayKey();
  const unitSystem = useUnitSystem();
  const distanceUnit = distanceUnitLabel(unitSystem);

  const defaultTime = useSyncExternalStore(
    subscribeToClock,
    getStartTimeSnapshot,
    getServerStartTimeSnapshot,
  );

  const [title, setTitle] = useState("");
  const [sport, setSport] = useState<CreatorSportId>("Run");
  // Null until the user picks a date or time, so the defaults never need an
  // effect and cannot differ between the server and browser render.
  const [dateInput, setDateInput] = useState<string | null>(null);
  const [timeInput, setTimeInput] = useState<string | null>(null);
  const dateKey = dateInput ?? today ?? "";
  const timeText = timeInput ?? defaultTime ?? "";
  const [durationText, setDurationText] = useState("45:00");
  const [distanceText, setDistanceText] = useState("");
  const [averageHeartRateText, setAverageHeartRateText] = useState("");
  const [maxHeartRateText, setMaxHeartRateText] = useState("");
  const [caloriesText, setCaloriesText] = useState("");
  const [notesText, setNotesText] = useState("");
  const [route, setRoute] = useState<CreatorRoutePoint[]>([]);
  const [format, setFormat] = useState<DownloadFormat>("fit");
  const [attempted, setAttempted] = useState(false);
  const [downloadError, setDownloadError] = useState<string | null>(null);
  const [downloaded, setDownloaded] = useState<{
    fileName: string;
    format: DownloadFormat;
  } | null>(null);

  const [coordinateLat, setCoordinateLat] = useState("");
  const [coordinateLon, setCoordinateLon] = useState("");
  const [coordinateError, setCoordinateError] = useState<string | null>(null);

  const values: CreatorFormValues = {
    title,
    sport,
    dateKey,
    timeText,
    durationText,
    distanceText,
    averageHeartRateText,
    maxHeartRateText,
    caloriesText,
    notesText,
  };

  const validation = useMemo(
    () => buildCreatorActivityFromForm(values, { unitSystem, route }),
    // Every form value is listed so the result refreshes on each change.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [
      title,
      sport,
      dateKey,
      timeText,
      durationText,
      distanceText,
      averageHeartRateText,
      maxHeartRateText,
      caloriesText,
      notesText,
      unitSystem,
      route,
    ],
  );

  const routeLength = useMemo(() => routeDistanceMeters(route), [route]);
  const hasRoute = route.length >= 2 && routeLength > 0;

  const filePreview = useMemo(() => {
    const day = /^\d{4}-\d{2}-\d{2}$/.test(dateKey)
      ? dateKey
      : (today ?? "");
    return `${activityFileBaseName(title.trim() || "activity", day)}.${EXPORT_FORMAT_META[format].extension}`;
  }, [title, dateKey, today, format]);

  const invalidField = (field: string): boolean =>
    attempted && !validation.ok && validation.field === field;

  const addRoutePoint = useCallback((point: CreatorRoutePoint) => {
    setRoute((current) =>
      current.length >= MAX_CREATOR_ROUTE_POINTS ? current : [...current, point],
    );
    setDownloaded(null);
  }, []);

  const moveRoutePoint = useCallback(
    (index: number, point: CreatorRoutePoint) => {
      setRoute((current) =>
        current.map((item, itemIndex) => (itemIndex === index ? point : item)),
      );
      setDownloaded(null);
    },
    [],
  );

  function undoRoute() {
    setRoute((current) => current.slice(0, -1));
    setDownloaded(null);
  }

  function clearRoute() {
    setRoute([]);
    setCoordinateError(null);
    setDownloaded(null);
  }

  function handleAddCoordinate(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const lat = parseDecimalInput(coordinateLat);
    const lon = parseDecimalInput(coordinateLon);
    if (
      lat === null ||
      lon === null ||
      lat < -90 ||
      lat > 90 ||
      lon < -180 ||
      lon > 180
    ) {
      setCoordinateError(
        "Enter a latitude from -90 to 90 and a longitude from -180 to 180.",
      );
      return;
    }
    if (route.length >= MAX_CREATOR_ROUTE_POINTS) {
      setCoordinateError(
        `A route can have up to ${MAX_CREATOR_ROUTE_POINTS} points.`,
      );
      return;
    }
    setCoordinateError(null);
    addRoutePoint({
      lat: roundRouteCoordinate(lat),
      lon: roundRouteCoordinate(lon),
    });
    setCoordinateLat("");
    setCoordinateLon("");
  }

  function handleDownload() {
    setAttempted(true);
    setDownloaded(null);
    const result = buildCreatorActivityFromForm(values, {
      unitSystem,
      route,
    });
    if (!result.ok) {
      setDownloadError(result.message);
      document.getElementById(`creator-${result.field}`)?.focus();
      return;
    }
    if (format === "gpx" && !hasGpsTrack(result.activity)) {
      setDownloadError(
        "Add at least two points on the map to make a GPX file. FIT and TCX work without a route.",
      );
      return;
    }
    try {
      const file = writeActivityFile(result.activity, format, {
        dateKey: result.dateKey,
      });
      downloadFile(file.bytes, file.fileName, file.mimeType);
      setDownloadError(null);
      setDownloaded({ fileName: file.fileName, format });
    } catch (error) {
      setDownloadError(
        error instanceof ActivityExportError
          ? error.message
          : "Could not make the file. Check the details and try again.",
      );
    }
  }

  return (
    <ToolCard
      icon={FilePlus2}
      headingId="activity-file-heading"
      title="Activity file creator"
      description="Add the details of an activity and draw its route. Download GPX, FIT, TCX, or a calendar file. Files stay in your browser."
    >
      <div className="grid gap-x-6 gap-y-6 xl:grid-cols-[minmax(0,1.05fr)_minmax(0,0.95fr)]">
        <form
          aria-label="Activity details"
          noValidate
          onSubmit={(event) => {
            event.preventDefault();
            handleDownload();
          }}
          className="min-w-0"
        >
          <h3 className="text-sm font-semibold text-on-surface">Details</h3>
          <div className="mt-3 grid grid-cols-2 gap-4 sm:grid-cols-6">
            <div className="col-span-2 sm:col-span-6">
              <label
                htmlFor="creator-title"
                className="block text-sm font-medium text-on-surface"
              >
                Title
              </label>
              <input
                id="creator-title"
                type="text"
                autoComplete="off"
                placeholder="Morning run"
                maxLength={MAX_CREATOR_TITLE_LENGTH}
                value={title}
                onChange={(event) => {
                  setTitle(event.target.value);
                  setDownloaded(null);
                }}
                aria-invalid={invalidField("title") ? true : undefined}
                className={inputClassName(invalidField("title"), "mt-1.5")}
              />
            </div>

            <div className="col-span-1 sm:col-span-2">
              <label
                htmlFor="creator-sport"
                className="block text-sm font-medium text-on-surface"
              >
                Sport
              </label>
              <select
                id="creator-sport"
                value={sport}
                onChange={(event) => {
                  setSport(event.target.value as CreatorSportId);
                  setDownloaded(null);
                }}
                aria-invalid={invalidField("sport") ? true : undefined}
                className={cn(inputClassName(invalidField("sport")), "mt-1.5")}
              >
                {CREATOR_SPORTS.map((item) => (
                  <option key={item.id} value={item.id}>
                    {item.label}
                  </option>
                ))}
              </select>
            </div>

            <div className="col-span-1 sm:col-span-2 xl:col-span-4">
              <label
                htmlFor="creator-date"
                className="block text-sm font-medium text-on-surface"
              >
                Date
              </label>
              <input
                id="creator-date"
                type="date"
                value={dateKey}
                onChange={(event) => {
                  setDateInput(event.target.value);
                  setDownloaded(null);
                }}
                aria-invalid={invalidField("date") ? true : undefined}
                className={inputClassName(invalidField("date"), "mt-1.5 tnum")}
              />
            </div>

            <div className="col-span-1 sm:col-span-2">
              <label
                htmlFor="creator-time"
                className="block text-sm font-medium text-on-surface"
              >
                Start time
              </label>
              <input
                id="creator-time"
                type="time"
                value={timeText}
                onChange={(event) => {
                  setTimeInput(event.target.value);
                  setDownloaded(null);
                }}
                aria-invalid={invalidField("time") ? true : undefined}
                className={inputClassName(invalidField("time"), "mt-1.5 tnum")}
              />
            </div>

            <div className="col-span-1 sm:col-span-3 xl:col-span-2">
              <label
                htmlFor="creator-duration"
                className="block text-sm font-medium text-on-surface"
              >
                Duration
              </label>
              <input
                id="creator-duration"
                type="text"
                inputMode="decimal"
                autoComplete="off"
                spellCheck={false}
                placeholder="45:00"
                value={durationText}
                onChange={(event) => {
                  setDurationText(event.target.value);
                  setDownloaded(null);
                }}
                aria-invalid={invalidField("duration") ? true : undefined}
                aria-describedby="creator-duration-help"
                className={inputClassName(
                  invalidField("duration"),
                  "mt-1.5 tnum",
                )}
              />
              <p
                id="creator-duration-help"
                className="mt-1 text-xs text-muted"
              >
                Use h:mm:ss or minutes.
              </p>
            </div>

            <div className="col-span-2 sm:col-span-3 xl:col-span-2">
              <label
                htmlFor="creator-distance"
                className="block text-sm font-medium text-on-surface"
              >
                Distance ({distanceUnit})
              </label>
              <input
                id="creator-distance"
                type="text"
                inputMode="decimal"
                autoComplete="off"
                spellCheck={false}
                placeholder={
                  hasRoute
                    ? formatDistanceShort(routeLength, unitSystem)
                    : "Optional"
                }
                value={distanceText}
                onChange={(event) => {
                  setDistanceText(event.target.value);
                  setDownloaded(null);
                }}
                aria-invalid={invalidField("distance") ? true : undefined}
                aria-describedby="creator-distance-help"
                className={inputClassName(
                  invalidField("distance"),
                  "mt-1.5 tnum",
                )}
              />
              <p
                id="creator-distance-help"
                className="mt-1 text-xs text-muted"
              >
                {hasRoute
                  ? "Leave empty to use the route length."
                  : "Add a route on the map to fill this from the route."}
              </p>
            </div>

            <div className="col-span-2 border-t border-outline pt-4 sm:col-span-6">
              <h3 className="text-sm font-semibold text-on-surface">
                More details{" "}
                <span className="font-normal text-muted">(optional)</span>
              </h3>
              <div className="mt-3 grid gap-4 sm:grid-cols-3">
                <div>
                  <label
                    htmlFor="creator-averageHeartRate"
                    className="block text-sm font-medium text-on-surface"
                  >
                    Average heart rate
                  </label>
                  <input
                    id="creator-averageHeartRate"
                    type="text"
                    inputMode="numeric"
                    autoComplete="off"
                    placeholder="145"
                    value={averageHeartRateText}
                    onChange={(event) => {
                      setAverageHeartRateText(event.target.value);
                      setDownloaded(null);
                    }}
                    aria-invalid={
                      invalidField("averageHeartRate") ? true : undefined
                    }
                    className={inputClassName(
                      invalidField("averageHeartRate"),
                      "mt-1.5 tnum",
                    )}
                  />
                </div>
                <div>
                  <label
                    htmlFor="creator-maxHeartRate"
                    className="block text-sm font-medium text-on-surface"
                  >
                    Max heart rate
                  </label>
                  <input
                    id="creator-maxHeartRate"
                    type="text"
                    inputMode="numeric"
                    autoComplete="off"
                    placeholder="165"
                    value={maxHeartRateText}
                    onChange={(event) => {
                      setMaxHeartRateText(event.target.value);
                      setDownloaded(null);
                    }}
                    aria-invalid={invalidField("maxHeartRate") ? true : undefined}
                    className={inputClassName(
                      invalidField("maxHeartRate"),
                      "mt-1.5 tnum",
                    )}
                  />
                </div>
                <div>
                  <label
                    htmlFor="creator-calories"
                    className="block text-sm font-medium text-on-surface"
                  >
                    Calories
                  </label>
                  <input
                    id="creator-calories"
                    type="text"
                    inputMode="numeric"
                    autoComplete="off"
                    placeholder="Optional"
                    value={caloriesText}
                    onChange={(event) => {
                      setCaloriesText(event.target.value);
                      setDownloaded(null);
                    }}
                    aria-invalid={invalidField("calories") ? true : undefined}
                    className={inputClassName(
                      invalidField("calories"),
                      "mt-1.5 tnum",
                    )}
                  />
                </div>
              </div>
              <div className="mt-4">
                <label
                  htmlFor="creator-notes"
                  className="block text-sm font-medium text-on-surface"
                >
                  Notes
                </label>
                <textarea
                  id="creator-notes"
                  rows={3}
                  maxLength={MAX_CREATOR_NOTES_LENGTH}
                  placeholder="How did it feel?"
                  value={notesText}
                  onChange={(event) => {
                    setNotesText(event.target.value);
                    setDownloaded(null);
                  }}
                  aria-invalid={invalidField("notes") ? true : undefined}
                  className={inputClassName(
                    invalidField("notes"),
                    "mt-1.5 h-auto min-h-[84px] resize-y py-2.5 leading-relaxed",
                  )}
                />
              </div>
              <p className="mt-2 text-xs text-muted">
                BPM for heart rate. Notes go in the calendar file. All times use
                your device time zone.
              </p>
            </div>
          </div>
        </form>

        <div className="min-w-0 space-y-4">
          <div>
            <div className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1">
              <h3 className="text-sm font-semibold text-on-surface">Route</h3>
              <p className="tnum text-xs text-muted">
                {route.length === 0
                  ? "No route points"
                  : `${route.length} ${route.length === 1 ? "point" : "points"} · ${hasRoute ? formatDistanceShort(routeLength, unitSystem) : "No length yet"}`}
              </p>
            </div>
            <p className="mt-0.5 text-xs leading-relaxed text-muted">
              Click the map to add route points. Drag a point to move it.
            </p>
            <div className="mt-3">
              <ActivityRouteMap
                points={route}
                onAdd={addRoutePoint}
                onMove={moveRoutePoint}
              />
            </div>
            <div className="mt-2 flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={undoRoute}
                disabled={route.length === 0}
                className={buttonClassName({ variant: "outline", size: "sm" })}
              >
                <Undo2 aria-hidden="true" className="size-3.5" />
                Undo point
              </button>
              <button
                type="button"
                onClick={clearRoute}
                disabled={route.length === 0}
                className={buttonClassName({ variant: "ghost", size: "sm" })}
              >
                <Trash2 aria-hidden="true" className="size-3.5" />
                Clear route
              </button>
            </div>
            <details className="mt-1">
              <summary className="inline-flex cursor-pointer items-center gap-1.5 rounded-md py-1.5 text-xs font-medium text-on-surface focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring">
                <MapPin aria-hidden="true" className="size-3.5 text-muted" />
                Add a point by coordinates
              </summary>
              <form
                onSubmit={handleAddCoordinate}
                noValidate
                className="mt-2 flex flex-wrap items-end gap-2"
              >
                <div className="min-w-[7.5rem] flex-1">
                  <label
                    htmlFor="creator-coordinate-lat"
                    className="block text-xs font-medium text-muted"
                  >
                    Latitude
                  </label>
                  <input
                    id="creator-coordinate-lat"
                    type="text"
                    inputMode="decimal"
                    autoComplete="off"
                    spellCheck={false}
                    placeholder="40.0150"
                    value={coordinateLat}
                    onChange={(event) => setCoordinateLat(event.target.value)}
                    className={inputClassName(false, "mt-1 h-10 tnum")}
                  />
                </div>
                <div className="min-w-[7.5rem] flex-1">
                  <label
                    htmlFor="creator-coordinate-lon"
                    className="block text-xs font-medium text-muted"
                  >
                    Longitude
                  </label>
                  <input
                    id="creator-coordinate-lon"
                    type="text"
                    inputMode="decimal"
                    autoComplete="off"
                    spellCheck={false}
                    placeholder="-105.2705"
                    value={coordinateLon}
                    onChange={(event) => setCoordinateLon(event.target.value)}
                    className={inputClassName(false, "mt-1 h-10 tnum")}
                  />
                </div>
                <Button type="submit" variant="outline" size="sm">
                  Add point
                </Button>
              </form>
              {coordinateError ? (
                <p role="alert" className="mt-2 text-xs text-error">
                  {coordinateError}
                </p>
              ) : null}
            </details>
          </div>

          <div className="border-t border-outline pt-4">
            <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1">
              <h3 className="text-sm font-semibold text-on-surface">Download</h3>
              <p className="tnum inline-flex min-w-0 items-center gap-1.5 text-xs text-muted">
                <FileText
                  aria-hidden="true"
                  className="size-3.5 shrink-0"
                  strokeWidth={1.8}
                />
                <span className="truncate">{filePreview}</span>
              </p>
            </div>
            <div className="mt-2">
              <span id="creator-format-label" className="sr-only">
                File format
              </span>
              <SegmentedControl
                name="creator-format"
                value={format}
                options={FORMAT_OPTIONS}
                onChange={(next) => {
                  setFormat(next);
                  setDownloaded(null);
                  setDownloadError(null);
                }}
                labelledBy="creator-format-label"
              />
            </div>
            <div className="mt-3 space-y-2">
              {downloadError ? (
                <InlineAlert tone="error">{downloadError}</InlineAlert>
              ) : null}
              {downloaded ? (
                <InlineAlert tone="success">
                  {downloaded.format === "ics"
                    ? `Downloaded ${downloaded.fileName}. Open it to add this session to your calendar.`
                    : `Downloaded ${downloaded.fileName}. Upload it to Strava, intervals.icu, or your device.`}
                </InlineAlert>
              ) : null}
            </div>
            <Button className="mt-3 w-full sm:w-auto" onClick={handleDownload}>
              {format === "ics" ? (
                <CalendarPlus aria-hidden="true" className="size-4" />
              ) : (
                <Download aria-hidden="true" className="size-4" />
              )}
              {EXPORT_FORMAT_META[format].actionLabel}
            </Button>
            <p className="mt-2 text-xs leading-relaxed text-muted">
              FIT works with Strava, watches, and most training apps. GPX needs
              at least two route points. The calendar file adds this session to
              Google Calendar, Apple Calendar, or Outlook. Nothing is uploaded.
            </p>
          </div>
        </div>
      </div>
    </ToolCard>
  );
}

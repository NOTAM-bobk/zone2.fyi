"use client";

import {
  useId,
  useMemo,
  useRef,
  useState,
  type ChangeEvent,
  type DragEvent,
} from "react";
import Link from "next/link";
import {
  Check,
  Download,
  FileArchive,
  FileUp,
  LoaderCircle,
  Search,
  ShieldCheck,
  Trash2,
  Upload,
  X,
} from "lucide-react";
import { ActivityFilesTabs } from "@/components/activities/activity-files-tabs";
import { Button } from "@/components/ui/button";
import { InlineAlert } from "@/components/ui/inline-alert";
import { MascotBadge } from "@/components/ui/mascot";
import { inputClassName } from "@/components/ui/secret-input";
import { SportTile } from "@/components/ui/sport-mark";
import { useStravaArchive } from "@/hooks/use-strava-archive";
import { useTodayKey } from "@/hooks/use-today-key";
import { useUnitSystem } from "@/hooks/use-unit-system";
import {
  ACTIVITY_VISIBILITY_OPTIONS,
  activityVisibilityLabel,
  type ActivityVisibility,
} from "@/lib/activity-visibility";
import {
  formatActivityDate,
  getLocalTimeLabel,
} from "@/lib/calendar-format";
import { downloadFile } from "@/lib/download";
import {
  SPORT_GROUPS,
  getSportGroup,
  getSportLabel,
  orderSportGroups,
  type SportGroupId,
} from "@/lib/sports";
import {
  archiveExportFilename,
  buildArchiveCsv,
  buildArchiveJson,
  filterArchiveActivities,
  isUploadableArchiveFileName,
  type StravaArchiveActivity,
} from "@/lib/strava-archive";
import { ACTIVITY_FILE_LIBRARY_MAX_BYTES } from "@/lib/activity-files/upload-rules";
import {
  formatDistance,
  formatDuration,
  type UnitSystem,
} from "@/lib/units";
import { cn } from "@/lib/utils";

function activityDayKey(activity: StravaArchiveActivity): string | null {
  const local = activity.startDateLocal?.slice(0, 10) ?? null;
  if (local && /^\d{4}-\d{2}-\d{2}$/.test(local)) return local;
  if (activity.startedAt) {
    const date = new Date(activity.startedAt);
    if (!Number.isNaN(date.getTime())) {
      const pad = (value: number) => String(value).padStart(2, "0");
      return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
    }
  }
  return null;
}

function activityTimeLabel(activity: StravaArchiveActivity): string | null {
  const localTime = getLocalTimeLabel(activity.startDateLocal);
  if (localTime) return localTime;
  if (!activity.startedAt) return null;
  const date = new Date(activity.startedAt);
  if (Number.isNaN(date.getTime())) return null;
  return date.toLocaleTimeString(undefined, {
    hour: "numeric",
    minute: "2-digit",
  });
}

function ActivityRow({
  activity,
  unitSystem,
  todayKey,
  readOnly,
  onVisibility,
  onRemove,
}: {
  activity: StravaArchiveActivity;
  unitSystem: UnitSystem;
  todayKey: string | null;
  readOnly: boolean;
  onVisibility: (visibility: ActivityVisibility) => void;
  onRemove: () => void;
}) {
  const [confirmRemove, setConfirmRemove] = useState(false);
  const visibilityId = useId();
  const group = getSportGroup(activity.sport);
  const dayKey = activityDayKey(activity);
  const timeLabel = activityTimeLabel(activity);
  const dateLabel = dayKey
    ? formatActivityDate(dayKey, todayKey ?? dayKey)
    : "Date not listed";
  const meta = [
    dateLabel,
    timeLabel,
    activity.activityType ?? getSportLabel(activity.sport),
  ]
    .filter(Boolean)
    .join(" · ");
  const stats: { label: string; value: string }[] = [];
  if (activity.distanceMeters !== null) {
    stats.push({
      label: "Distance",
      value: formatDistance(activity.distanceMeters, unitSystem),
    });
  }
  if (activity.movingTimeSeconds !== null) {
    stats.push({
      label: "Time",
      value: formatDuration(activity.movingTimeSeconds),
    });
  }
  if (activity.averageHeartRate !== null) {
    stats.push({ label: "Avg HR", value: `${activity.averageHeartRate} bpm` });
  }
  if (activity.relativeEffort !== null) {
    stats.push({ label: "Relative effort", value: String(activity.relativeEffort) });
  }

  return (
    <li className="px-4 py-4 sm:px-5">
      <div className="flex items-start gap-3 sm:gap-4">
        <SportTile group={group} size="md" className="mt-0.5" />
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-start justify-between gap-x-3 gap-y-2">
            <div className="min-w-0 flex-1 basis-52">
              <div className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1">
                <p className="min-w-0 break-words text-sm font-semibold leading-snug text-on-surface">
                  {activity.name}
                </p>
                {activity.commute ? (
                  <span className="inline-flex shrink-0 items-center rounded-full bg-surface-container px-2 py-0.5 text-[0.65rem] font-medium text-muted">
                    Commute
                  </span>
                ) : null}
              </div>
              <p className="tnum mt-0.5 text-xs text-muted">{meta}</p>
            </div>

            {!readOnly ? (
              <div className="flex shrink-0 flex-wrap items-center gap-1.5">
                <label htmlFor={visibilityId} className="sr-only">
                  Visibility for {activity.name}
                </label>
                <select
                  id={visibilityId}
                  value={activity.visibility}
                  onChange={(event) =>
                    onVisibility(event.target.value as ActivityVisibility)
                  }
                  className={inputClassName(
                    false,
                    "h-8 w-auto max-w-44 py-0 text-xs",
                  )}
                >
                  {ACTIVITY_VISIBILITY_OPTIONS.map((option) => (
                    <option key={option.value} value={option.value}>
                      {option.label}
                    </option>
                  ))}
                </select>
                {confirmRemove ? (
                  <span className="inline-flex items-center gap-1">
                    <Button
                      type="button"
                      variant="danger"
                      size="sm"
                      onClick={onRemove}
                    >
                      Remove
                    </Button>
                    <Button
                      type="button"
                      variant="ghost"
                      size="sm"
                      onClick={() => setConfirmRemove(false)}
                    >
                      Cancel
                    </Button>
                  </span>
                ) : (
                  <Button
                    type="button"
                    variant="ghost"
                    size="icon"
                    aria-label={`Remove ${activity.name} from the archive`}
                    title="Remove from archive"
                    onClick={() => setConfirmRemove(true)}
                  >
                    <Trash2 aria-hidden="true" className="size-4" strokeWidth={1.8} />
                  </Button>
                )}
              </div>
            ) : (
              <span className="inline-flex items-center rounded-full border border-outline px-2.5 py-1 text-[0.68rem] font-medium text-muted">
                {activityVisibilityLabel(activity.visibility)}
              </span>
            )}
          </div>

          {stats.length > 0 ? (
            <dl className="tnum mt-2.5 flex flex-wrap gap-x-6 gap-y-1.5 text-xs">
              {stats.map((stat) => (
                <div key={stat.label} className="flex items-baseline gap-1.5">
                  <dt className="text-muted">{stat.label}</dt>
                  <dd className="font-medium text-on-surface">{stat.value}</dd>
                </div>
              ))}
            </dl>
          ) : null}
        </div>
      </div>
    </li>
  );
}

/**
 * Strava archive import: read the Strava export ZIP or activities.csv in the
 * browser, keep rows on this device, let the athlete choose each activity's
 * visibility, and optionally upload matched FIT, GPX, or TCX files to the
 * Activity files library.
 */
export function StravaArchiveView({ readOnly = false }: { readOnly?: boolean }) {
  const unitSystem = useUnitSystem(false);
  const todayKey = useTodayKey();
  const fileInputId = useId();
  const fileInputRef = useRef<HTMLInputElement>(null);
  const [dragActive, setDragActive] = useState(false);
  const [search, setSearch] = useState("");
  const [sportGroup, setSportGroup] = useState<SportGroupId | "all">("all");
  const [confirmClear, setConfirmClear] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);

  const {
    state,
    parsed,
    importState,
    uploadState,
    actionError,
    importFile,
    setVisibility,
    removeActivities,
    clearArchive,
    uploadFiles,
    cancelUpload,
  } = useStravaArchive();

  const activities = state.activities;
  const groupsPresent = useMemo(
    () => orderSportGroups(new Set(activities.map((activity) => getSportGroup(activity.sport)))),
    [activities],
  );
  const filtered = useMemo(
    () =>
      filterArchiveActivities(activities, {
        search,
        sportGroup: sportGroup === "all" ? undefined : sportGroup,
      }),
    [activities, search, sportGroup],
  );

  const uploadableFiles = useMemo(
    () =>
      (parsed?.files ?? []).filter(
        (candidate) =>
          isUploadableArchiveFileName(candidate.name) &&
          candidate.size > 0 &&
          candidate.size <= ACTIVITY_FILE_LIBRARY_MAX_BYTES,
      ),
    [parsed],
  );

  const busy = importState.status === "reading";
  const importingUpload = uploadState.status === "uploading";
  const controlsDisabled = readOnly || busy;

  function handleChosenFile(file: File | null) {
    setNotice(null);
    setConfirmClear(false);
    if (!file) return;
    if (controlsDisabled) return;
    void importFile(file);
  }

  function handleInputChange(event: ChangeEvent<HTMLInputElement>) {
    const file = event.target.files?.[0] ?? null;
    handleChosenFile(file);
    event.target.value = "";
  }

  function handleDrop(event: DragEvent<HTMLDivElement>) {
    event.preventDefault();
    setDragActive(false);
    if (controlsDisabled) return;
    const file = event.dataTransfer.files?.[0] ?? null;
    handleChosenFile(file);
  }

  function exportCsv() {
    if (filtered.length === 0) return;
    downloadFile(
      `\uFEFF${buildArchiveCsv(filtered)}`,
      archiveExportFilename("csv"),
      "text/csv;charset=utf-8",
    );
    setNotice(`Downloaded ${filtered.length} archive ${filtered.length === 1 ? "activity" : "activities"} as CSV.`);
  }

  function exportJson() {
    if (filtered.length === 0) return;
    downloadFile(
      buildArchiveJson(filtered),
      archiveExportFilename("json"),
      "application/json;charset=utf-8",
    );
    setNotice(`Downloaded ${filtered.length} archive ${filtered.length === 1 ? "activity" : "activities"} as JSON.`);
  }

  const hasFilters = search.trim().length > 0 || sportGroup !== "all";
  const importSummary =
    importState.status === "done" ? importState.summary : null;

  return (
    <div className="space-y-5 sm:space-y-6">
      <ActivityFilesTabs />

      <section
        aria-labelledby="strava-archive-heading"
        className="rounded-2xl surface-3d p-5 shadow-panel sm:p-7"
      >
        <div className="flex items-start justify-between gap-3">
          <div className="min-w-0">
            <h1
              id="strava-archive-heading"
              className="display-title text-[1.5rem] leading-tight text-on-surface sm:text-[1.7rem]"
            >
              Strava archive
            </h1>
            <p className="mt-1.5 max-w-2xl text-sm leading-relaxed text-muted">
              Import your Strava data export. The archive is your own data, not
              a Strava API connection, so you decide who sees each activity.
              Rows are saved in this browser only.
            </p>
          </div>
          <MascotBadge
            pose="plan"
            size={44}
            className="hidden shrink-0 sm:inline-grid"
          />
        </div>

        {readOnly ? (
          <InlineAlert tone="info" className="mt-4">
            Demo mode is read-only. Sign in to import and manage a Strava
            archive.
          </InlineAlert>
        ) : null}

        <div
          onDragEnter={(event) => {
            event.preventDefault();
            if (!controlsDisabled) setDragActive(true);
          }}
          onDragOver={(event) => {
            event.preventDefault();
            if (!controlsDisabled) setDragActive(true);
          }}
          onDragLeave={(event) => {
            if (event.currentTarget.contains(event.relatedTarget as Node | null)) {
              return;
            }
            setDragActive(false);
          }}
          onDrop={handleDrop}
          className={cn(
            "mt-4 rounded-2xl border border-dashed p-4 transition-colors duration-150 sm:p-5",
            dragActive
              ? "border-primary bg-primary-container/25"
              : "border-outline-strong bg-surface-muted/40",
          )}
        >
          <div className="flex flex-wrap items-center gap-3">
            <span
              aria-hidden="true"
              className="grid size-10 shrink-0 place-items-center rounded-xl bg-surface-container text-muted"
            >
              <FileArchive className="size-5" strokeWidth={1.75} />
            </span>
            <div className="min-w-0 flex-1 basis-56">
              <p className="text-sm font-semibold text-on-surface">
                Choose your Strava export
              </p>
              <p className="mt-0.5 text-xs leading-relaxed text-muted">
                Use the ZIP from Strava (Settings → Download or delete your
                data) or its activities.csv. ZIP files up to 150 MB and CSV
                files up to 25 MB work here.
              </p>
            </div>
            <input
              ref={fileInputRef}
              id={fileInputId}
              type="file"
              accept=".zip,.csv,application/zip,text/csv"
              className="sr-only"
              disabled={controlsDisabled}
              onChange={handleInputChange}
            />
            <Button
              type="button"
              variant="outline"
              disabled={controlsDisabled}
              onClick={() => fileInputRef.current?.click()}
            >
              {busy ? (
                <LoaderCircle
                  aria-hidden="true"
                  className="size-4 animate-spin"
                  strokeWidth={1.8}
                />
              ) : (
                <Upload aria-hidden="true" className="size-4" strokeWidth={1.8} />
              )}
              {busy ? "Reading archive…" : "Choose archive file"}
            </Button>
          </div>
          <p className="mt-2.5 text-[0.7rem] leading-relaxed text-muted">
            FIT, GPX, and TCX files inside the ZIP can be uploaded to Activity
            files next. Parsing runs in this browser.
          </p>
        </div>

        <div className="mt-4 space-y-3" aria-live="polite">
          {busy ? (
            <p
              role="status"
              className="inline-flex items-center gap-2 text-sm text-muted"
            >
              <LoaderCircle
                aria-hidden="true"
                className="size-4 animate-spin"
                strokeWidth={1.8}
              />
              Reading {importState.fileName}…
            </p>
          ) : null}

          {importState.status === "error" ? (
            <InlineAlert tone="error">{importState.message}</InlineAlert>
          ) : null}

          {importSummary ? (
            <InlineAlert
              tone={importSummary.parsedCount > 0 ? "success" : "info"}
            >
              <p>
                {importSummary.parsedCount > 0
                  ? `Read ${importSummary.parsedCount} ${
                      importSummary.parsedCount === 1 ? "activity" : "activities"
                    } from ${importSummary.fileName}. Added ${importSummary.added} new and updated ${importSummary.updated}.`
                  : `No activities were found in ${importSummary.fileName}.`}
              </p>
              {importSummary.fileCount > 0 ? (
                <p className="mt-1 text-xs text-muted">
                  {importSummary.fileCount} activity{" "}
                  {importSummary.fileCount === 1 ? "file" : "files"} found in
                  the ZIP, {importSummary.matchedFileCount} matched to archive
                  rows.
                </p>
              ) : null}
              {importSummary.warnings.length > 0 ? (
                <details className="mt-2">
                  <summary className="cursor-pointer text-xs font-medium text-on-surface">
                    {importSummary.warnings.length}{" "}
                    {importSummary.warnings.length === 1 ? "note" : "notes"}{" "}
                    from the import
                  </summary>
                  <ul className="mt-1.5 list-disc space-y-1 pl-4 text-xs text-muted">
                    {importSummary.warnings.slice(0, 8).map((warning, index) => (
                      <li key={`${index}-${warning}`}>{warning}</li>
                    ))}
                    {importSummary.warnings.length > 8 ? (
                      <li>
                        And {importSummary.warnings.length - 8} more notes.
                      </li>
                    ) : null}
                  </ul>
                </details>
              ) : null}
            </InlineAlert>
          ) : null}

          {actionError ? <InlineAlert tone="error">{actionError}</InlineAlert> : null}
          {notice ? <InlineAlert tone="info">{notice}</InlineAlert> : null}
        </div>

        <div className="mt-4 rounded-xl border border-outline bg-surface-muted/40 px-3.5 py-3 text-xs leading-relaxed text-muted">
          <span className="inline-flex items-center gap-1.5 font-medium text-on-surface">
            <ShieldCheck aria-hidden="true" className="size-3.5" strokeWidth={1.8} />
            Your archive, your choice
          </span>{" "}
          Strava API display rules do not apply to this export. Each row keeps
          its own visibility choice:{" "}
          {ACTIVITY_VISIBILITY_OPTIONS.map((option, index) => (
            <span key={option.value}>
              {index > 0 ? (index === 2 ? ", or " : ", ") : ""}
              <span className="font-medium text-on-surface">{option.label}</span>
            </span>
          ))}
          . The choice is saved with the row and included in CSV and JSON
          downloads. It does not change your connected Strava activities, and
          share links or coach views do not use it yet.
        </div>
      </section>

      {parsed && parsed.files.length > 0 ? (
        <section
          aria-labelledby="archive-upload-heading"
          className="rounded-2xl surface-3d p-5 shadow-panel sm:p-6"
        >
          <div className="flex items-start gap-3">
            <span
              aria-hidden="true"
              className="grid size-10 shrink-0 place-items-center rounded-xl bg-primary-container text-on-primary-container"
            >
              <FileUp className="size-5" strokeWidth={1.75} />
            </span>
            <div className="min-w-0">
              <h2
                id="archive-upload-heading"
                className="text-sm font-semibold text-on-surface"
              >
                Upload activity files to your library
              </h2>
              <p className="mt-1 max-w-2xl text-xs leading-relaxed text-muted">
                Send the FIT, GPX, and TCX files from this ZIP to Activity
                files. You can then open second-by-second charts and keep the
                originals in your account storage. Files must be FIT, GPX, or
                TCX, up to 15 MB each. Uploads need a zone2 account with
                Activity file storage set up.
              </p>
            </div>
          </div>

          <div className="mt-4 flex flex-wrap items-center gap-3">
            <p className="tnum text-xs text-muted">
              {uploadableFiles.length} of {parsed.files.length}{" "}
              {parsed.files.length === 1 ? "file" : "files"} ready to upload
              {parsed.files.length > uploadableFiles.length
                ? " (others are too large or not a supported format)"
                : ""}
              .
            </p>
            {importingUpload ? (
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={cancelUpload}
              >
                Stop after this file
              </Button>
            ) : (
              <Button
                type="button"
                size="sm"
                disabled={readOnly || uploadableFiles.length === 0}
                onClick={() => void uploadFiles(parsed.files)}
              >
                <Upload aria-hidden="true" className="size-3.5" strokeWidth={1.8} />
                Upload {uploadableFiles.length}{" "}
                {uploadableFiles.length === 1 ? "file" : "files"}
              </Button>
            )}
            {uploadState.status === "done" ? (
              <Link
                href="/activities/files"
                className="text-xs font-medium text-secondary underline-offset-4 hover:underline"
              >
                Open Activity files
              </Link>
            ) : null}
          </div>

          {uploadState.status === "uploading" ? (
            <div className="mt-3 space-y-1.5" aria-live="polite">
              <div
                role="progressbar"
                aria-label="Uploading activity files"
                aria-valuemin={0}
                aria-valuemax={uploadState.total}
                aria-valuenow={uploadState.done}
                className="h-1.5 w-full overflow-hidden rounded-full bg-surface-container"
              >
                <div
                  className="h-full rounded-full bg-primary transition-[width] duration-200"
                  style={{
                    width: `${Math.round(
                      (uploadState.done / Math.max(1, uploadState.total)) * 100,
                    )}%`,
                  }}
                />
              </div>
              <p className="tnum text-xs text-muted">
                Uploading {Math.min(uploadState.done + 1, uploadState.total)} of{" "}
                {uploadState.total}
                {uploadState.currentName ? `: ${uploadState.currentName}` : ""}.
                The server accepts up to 30 file actions a minute, so extra
                files wait and continue automatically.
              </p>
            </div>
          ) : null}

          {uploadState.status === "done" ? (
            <InlineAlert tone="success" className="mt-3">
              <span className="inline-flex items-start gap-1.5">
                <Check aria-hidden="true" className="mt-0.5 size-4 shrink-0" strokeWidth={2} />
                {uploadState.message}
              </span>
            </InlineAlert>
          ) : null}
          {uploadState.status === "error" ? (
            <InlineAlert tone="error" className="mt-3">
              {uploadState.message}
            </InlineAlert>
          ) : null}
        </section>
      ) : null}

      {activities.length === 0 ? (
        <section
          aria-label="No archive activities"
          className="flex flex-col items-center rounded-2xl surface-3d px-5 py-10 text-center shadow-panel sm:px-8 sm:py-12"
        >
          <MascotBadge pose="search" size={64} className="mb-4" />
          <h2 className="display-title text-[1.45rem] text-on-surface">
            No archive activities yet
          </h2>
          <p className="mt-2 max-w-md text-sm leading-relaxed text-muted">
            Import your Strava export ZIP or activities.csv to keep a copy of
            your history on this device and label each activity&apos;s visibility.
          </p>
          {!readOnly ? (
            <Button
              type="button"
              className="mt-5"
              disabled={controlsDisabled}
              onClick={() => fileInputRef.current?.click()}
            >
              <Upload aria-hidden="true" className="size-4" strokeWidth={1.8} />
              Choose archive file
            </Button>
          ) : null}
        </section>
      ) : (
        <section aria-label="Imported archive activities" className="space-y-3">
          <div className="rounded-2xl surface-3d p-3 shadow-panel sm:p-4">
            <div className="grid gap-2 sm:grid-cols-[minmax(0,1fr)_12rem_auto]">
              <div className="relative min-w-0">
                <Search
                  aria-hidden="true"
                  className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-muted"
                />
                <input
                  type="search"
                  value={search}
                  onChange={(event) => setSearch(event.target.value)}
                  placeholder="Search archive by name or sport"
                  aria-label="Search archive activities"
                  autoComplete="off"
                  className="h-10 w-full rounded-lg border border-outline-strong bg-surface pl-9 pr-10 text-sm text-on-surface placeholder:text-muted transition-colors hover:border-muted focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring sm:h-9"
                />
                {search ? (
                  <button
                    type="button"
                    onClick={() => setSearch("")}
                    aria-label="Clear archive search"
                    className="absolute right-1 top-1/2 grid size-8 -translate-y-1/2 place-items-center rounded-md text-muted transition-colors hover:bg-surface-muted hover:text-on-surface"
                  >
                    <X aria-hidden="true" className="size-4" />
                  </button>
                ) : null}
              </div>
              <label className="min-w-0">
                <span className="sr-only">Filter archive by sport</span>
                <select
                  value={sportGroup}
                  onChange={(event) =>
                    setSportGroup(event.target.value as SportGroupId | "all")
                  }
                  className="h-10 w-full rounded-lg border border-outline-strong bg-surface px-3 text-sm text-on-surface focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring sm:h-9"
                >
                  <option value="all">All sports</option>
                  {groupsPresent.map((group) => (
                    <option key={group} value={group}>
                      {SPORT_GROUPS[group].label}
                    </option>
                  ))}
                </select>
              </label>
              <div className="flex flex-wrap items-center gap-2">
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  onClick={exportCsv}
                  disabled={filtered.length === 0}
                >
                  <Download aria-hidden="true" className="size-3.5" strokeWidth={1.8} />
                  CSV
                </Button>
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  onClick={exportJson}
                  disabled={filtered.length === 0}
                >
                  <Download aria-hidden="true" className="size-3.5" strokeWidth={1.8} />
                  JSON
                </Button>
              </div>
            </div>
            <div className="mt-3 flex flex-wrap items-center justify-between gap-x-4 gap-y-2">
              <p role="status" aria-live="polite" className="text-xs text-muted">
                Showing{" "}
                <span className="tnum font-semibold text-on-surface">
                  {filtered.length}
                </span>{" "}
                of{" "}
                <span className="tnum font-semibold text-on-surface">
                  {activities.length}
                </span>{" "}
                archived {activities.length === 1 ? "activity" : "activities"}
                {hasFilters ? (
                  <button
                    type="button"
                    onClick={() => {
                      setSearch("");
                      setSportGroup("all");
                    }}
                    className="ml-3 rounded-md font-medium text-secondary underline-offset-4 hover:underline"
                  >
                    Clear filters
                  </button>
                ) : null}
              </p>
              {!readOnly ? (
                confirmClear ? (
                  <span className="flex flex-wrap items-center gap-2 text-xs text-muted">
                    Remove all {activities.length} imported rows from this
                    device?
                    <Button
                      type="button"
                      variant="danger"
                      size="sm"
                      onClick={() => {
                        clearArchive();
                        setConfirmClear(false);
                        setSearch("");
                        setSportGroup("all");
                        setNotice(null);
                      }}
                    >
                      Clear archive
                    </Button>
                    <Button
                      type="button"
                      variant="ghost"
                      size="sm"
                      onClick={() => setConfirmClear(false)}
                    >
                      Cancel
                    </Button>
                  </span>
                ) : (
                  <Button
                    type="button"
                    variant="ghost"
                    size="sm"
                    onClick={() => setConfirmClear(true)}
                  >
                    <Trash2 aria-hidden="true" className="size-3.5" strokeWidth={1.8} />
                    Clear archive
                  </Button>
                )
              ) : null}
            </div>
          </div>

          {filtered.length === 0 ? (
            <div className="rounded-2xl surface-3d px-5 py-8 text-center shadow-panel">
              <p className="text-sm font-medium text-on-surface">
                No archive activities match these filters
              </p>
              <p className="mt-1 text-xs text-muted">
                Try a different search or sport.
              </p>
              <Button
                type="button"
                variant="outline"
                size="sm"
                className="mt-4"
                onClick={() => {
                  setSearch("");
                  setSportGroup("all");
                }}
              >
                Reset filters
              </Button>
            </div>
          ) : (
            <ul
              aria-label="Archive activities"
              className="divide-y divide-outline overflow-hidden rounded-2xl surface-3d shadow-panel"
            >
              {filtered.map((activity) => (
                <ActivityRow
                  key={activity.id}
                  activity={activity}
                  unitSystem={unitSystem}
                  todayKey={todayKey}
                  readOnly={readOnly}
                  onVisibility={(visibility) =>
                    setVisibility(activity.id, visibility)
                  }
                  onRemove={() => removeActivities([activity.id])}
                />
              ))}
            </ul>
          )}

          {!readOnly ? (
            <p className="text-[0.7rem] leading-relaxed text-muted">
              Imported rows stay in this browser&apos;s storage and are not
              copied to your zone2 account or any provider. Download CSV or
              JSON to keep a backup or move them to another device.{" "}
              <Link
                href="/privacy"
                className="font-medium text-on-surface underline decoration-outline-strong underline-offset-4 hover:decoration-primary"
              >
                Privacy note
              </Link>
            </p>
          ) : null}
        </section>
      )}
    </div>
  );
}

"use client";

import { useId, useRef, useState, type ChangeEvent, type DragEvent } from "react";
import { FileText, RotateCcw, Upload } from "lucide-react";
import { Button } from "@/components/ui/button";
import { InlineAlert } from "@/components/ui/inline-alert";
import { useStreamOverrides } from "@/hooks/use-stream-overrides";
import type { ActivityStreams } from "@/lib/intervals/types";
import {
  MAX_CSV_TEXT_LENGTH,
  STREAM_CSV_FIELDS,
  applyCsvToStreams,
  describeStreamOverride,
  formatFieldList,
  formatSampleCount,
  parseStreamCsv,
  summarizeStreams,
  type CsvStreamKey,
  type CsvStreamMode,
  type ParsedStreamCsv,
} from "@/lib/stream-csv";
import { cn } from "@/lib/utils";

const FIELD_UNITS: Record<CsvStreamKey, string> = Object.fromEntries(
  STREAM_CSV_FIELDS.map((field) => [field.key, field.unit]),
) as Record<CsvStreamKey, string>;

const PREVIEW_ROWS = 5;

function previewValue(key: CsvStreamKey, value: number | null | undefined) {
  if (typeof value !== "number" || !Number.isFinite(value)) return "—";
  if (key === "latitude" || key === "longitude") {
    return value.toFixed(5);
  }
  if (Number.isInteger(value)) return value.toLocaleString("en-US");
  return (Math.round(value * 100) / 100).toLocaleString("en-US", {
    maximumFractionDigits: 2,
  });
}

function formatEditedAt(value: string): string | null {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return null;
  return date.toLocaleString(undefined, {
    day: "numeric",
    month: "short",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  });
}

/**
 * Upload a CSV of stream data (time, power, heart rate, cadence, speed,
 * altitude, temperature, distance, coordinates) to add to or edit this
 * activity's stream data. Changes stay on this device.
 */
export function ActivityStreamCsvPanel({
  activityId,
  streams,
  readOnly = false,
}: {
  activityId: string;
  streams: ActivityStreams | null;
  readOnly?: boolean;
}) {
  const uid = useId();
  const fileInputRef = useRef<HTMLInputElement>(null);
  const { override, effectiveStreams, saveOverride, clearOverride } =
    useStreamOverrides(activityId);

  const [fileName, setFileName] = useState<string | null>(null);
  const [parsed, setParsed] = useState<ParsedStreamCsv | null>(null);
  const [fileError, setFileError] = useState<string | null>(null);
  const [parseWarnings, setParseWarnings] = useState<string[]>([]);
  const [mode, setMode] = useState<CsvStreamMode>("merge");
  const [applyError, setApplyError] = useState<string | null>(null);
  const [applyWarnings, setApplyWarnings] = useState<string[]>([]);
  const [notice, setNotice] = useState<string | null>(null);
  const [confirmRestore, setConfirmRestore] = useState(false);
  const [dragging, setDragging] = useState(false);

  const currentStreams = effectiveStreams(streams);
  const currentSummary = summarizeStreams(currentStreams);
  const currentFields = currentSummary.fields.filter(
    (field) => field.count > 0,
  );
  const hasCurrentStreams = currentStreams !== null;
  const effectiveMode: CsvStreamMode = hasCurrentStreams ? mode : "replace";
  const editedAt = override ? formatEditedAt(override.updatedAt) : null;

  function resetFileState() {
    setFileName(null);
    setParsed(null);
    setFileError(null);
    setParseWarnings([]);
    setApplyError(null);
    setApplyWarnings([]);
  }

  async function loadFile(file: File) {
    if (readOnly) return;
    resetFileState();
    setNotice(null);
    if (file.size > MAX_CSV_TEXT_LENGTH * 2) {
      setFileError("The CSV file is too large. Keep it under 2 MB.");
      return;
    }
    let text: string;
    try {
      text = await file.text();
    } catch {
      setFileError("Could not read that file. Choose a CSV file and try again.");
      return;
    }
    const result = parseStreamCsv(text);
    if (!result.ok) {
      setFileError(result.error);
      setParseWarnings(result.warnings);
      return;
    }
    setFileName(file.name);
    setParsed(result.data);
    setParseWarnings(result.data.warnings);
    setMode(hasCurrentStreams ? "merge" : "replace");
  }

  function handleFileChange(event: ChangeEvent<HTMLInputElement>) {
    const file = event.target.files?.[0];
    event.target.value = "";
    if (file) void loadFile(file);
  }

  function handleDrop(event: DragEvent<HTMLDivElement>) {
    event.preventDefault();
    setDragging(false);
    if (readOnly) return;
    const file = event.dataTransfer.files?.[0];
    if (file) void loadFile(file);
  }

  function handleApply() {
    if (!parsed || readOnly) return;
    setApplyError(null);
    setApplyWarnings([]);
    setNotice(null);
    // Merge onto the data on screen, so a second upload builds on the first.
    const result = applyCsvToStreams(currentStreams, parsed, {
      mode: effectiveMode,
    });
    if (effectiveMode === "merge" && result.matchedSamples === 0) {
      setApplyError(
        result.warnings[0] ??
          "No CSV rows matched this activity. Check the time column, or choose Replace streams.",
      );
      setApplyWarnings(result.warnings.slice(1));
      return;
    }
    if (result.updatedFields.length === 0) {
      setApplyError("The CSV had no values to apply to this activity.");
      setApplyWarnings(result.warnings);
      return;
    }
    const saved = saveOverride(result.streams, result.updatedFields);
    if (!saved) {
      setApplyError(
        "This browser could not save the stream data. Check that site storage is allowed, then try again.",
      );
      return;
    }
    setNotice(
      `Saved ${formatSampleCount(result.matchedSamples)} ${result.matchedSamples === 1 ? "sample" : "samples"} of ${formatFieldList(result.updatedFields)} on this device.`,
    );
    setApplyWarnings(result.warnings);
    setParsed(null);
    setFileName(null);
    setParseWarnings([]);
    setConfirmRestore(false);
  }

  function handleRestore() {
    if (readOnly) return;
    const cleared = clearOverride();
    setConfirmRestore(false);
    setParsed(null);
    setFileName(null);
    setParseWarnings([]);
    setApplyError(null);
    setApplyWarnings([]);
    if (!cleared) {
      setNotice(null);
      setApplyError(
        "This browser could not restore the original data. Check that site storage is allowed, then try again.",
      );
      return;
    }
    setNotice("Restored the original stream data for this activity.");
  }

  const previewColumns = parsed?.columns ?? [];

  return (
    <section
      aria-labelledby="activity-stream-csv-heading"
      className="rounded-2xl surface-3d p-6 shadow-panel sm:p-8"
    >
      <div className="flex flex-wrap items-start justify-between gap-x-4 gap-y-2">
        <div className="min-w-0">
          <h2
            id="activity-stream-csv-heading"
            className="display-title text-2xl leading-tight text-on-surface"
          >
            Stream data CSV
          </h2>
          <p className="mt-1 max-w-2xl text-xs leading-relaxed text-muted">
            Add or edit stream data with a CSV file. Changes stay on this device
            and override the provider data for this activity.
          </p>
        </div>
      </div>

      {readOnly ? (
        <InlineAlert tone="info" className="mt-4">
          Stream data edits are off in the demo. Sign in to add or edit data
          for your own activities.
        </InlineAlert>
      ) : null}

      {/* Current data status */}
      <div className="mt-5 rounded-xl border border-outline bg-surface-muted/30 p-4">
        {override ? (
          <div className="flex flex-wrap items-start justify-between gap-x-4 gap-y-3">
            <div className="min-w-0">
              <p className="text-sm font-semibold text-on-surface">
                Edited on this device
              </p>
              <p className="tnum mt-1 text-xs leading-relaxed text-muted">
                {describeStreamOverride(override)}
                {editedAt ? ` · edited ${editedAt}` : ""}
              </p>
              <p className="mt-1 text-xs leading-relaxed text-muted">
                Charts, splits, and panels for this activity use these values.
                The provider data is unchanged.
              </p>
            </div>
            {!readOnly ? (
              confirmRestore ? (
                <div className="flex shrink-0 flex-wrap items-center gap-2">
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    onClick={handleRestore}
                  >
                    <RotateCcw aria-hidden="true" className="size-3.5" />
                    Restore original
                  </Button>
                  <Button
                    type="button"
                    variant="ghost"
                    size="sm"
                    onClick={() => setConfirmRestore(false)}
                  >
                    Cancel
                  </Button>
                </div>
              ) : (
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  onClick={() => setConfirmRestore(true)}
                >
                  <RotateCcw aria-hidden="true" className="size-3.5" />
                  Restore original data
                </Button>
              )
            ) : null}
          </div>
        ) : (
          <div className="min-w-0">
            <p className="text-sm font-semibold text-on-surface">
              Original activity data
            </p>
            {currentFields.length > 0 ? (
              <p className="tnum mt-1 text-xs leading-relaxed text-muted">
                {formatSampleCount(currentSummary.samples)}{" "}
                {currentSummary.samples === 1 ? "sample" : "samples"} ·{" "}
                {currentFields
                  .map((field) => `${field.label} (${formatSampleCount(field.count)})`)
                  .join(", ")}
              </p>
            ) : (
              <p className="mt-1 text-xs leading-relaxed text-muted">
                This activity has no stream data yet. Upload a CSV to add time,
                power, heart rate, or other streams.
              </p>
            )}
          </div>
        )}
      </div>

      {notice ? (
        <p
          role="status"
          aria-live="polite"
          className="mt-4 rounded-xl border border-outline bg-surface-container/60 px-3.5 py-2.5 text-xs leading-relaxed text-on-surface"
        >
          {notice}
        </p>
      ) : null}
      {applyError ? (
        <InlineAlert tone="error" className="mt-4">
          {applyError}
        </InlineAlert>
      ) : null}
      {applyWarnings.length > 0 ? (
        <InlineAlert tone="info" className="mt-4">
          <ul className="space-y-1">
            {applyWarnings.map((warning) => (
              <li key={warning}>{warning}</li>
            ))}
          </ul>
        </InlineAlert>
      ) : null}

      {!readOnly ? (
        <>
          <div
            onDragOver={(event) => {
              event.preventDefault();
              setDragging(true);
            }}
            onDragLeave={() => setDragging(false)}
            onDrop={handleDrop}
            className={cn(
              "mt-5 rounded-xl border border-dashed p-4 transition-colors duration-150",
              dragging
                ? "border-primary bg-primary-container/25"
                : "border-outline-strong bg-surface",
            )}
          >
            <div className="flex flex-wrap items-center gap-3">
              <span
                aria-hidden="true"
                className="grid size-9 shrink-0 place-items-center rounded-lg bg-surface-container text-muted"
              >
                <Upload className="size-4" strokeWidth={1.8} />
              </span>
              <div className="min-w-0 flex-1 basis-52">
                <label
                  htmlFor={`${uid}-file`}
                  className="block text-sm font-medium text-on-surface"
                >
                  Choose a CSV file
                </label>
                <p className="mt-0.5 text-xs leading-relaxed text-muted">
                  First row headers: time, watts, heartrate, cadence, speed,
                  altitude, temp, distance, latitude, or longitude. Up to 2 MB
                  and 50,000 rows, or drop a file here.
                </p>
              </div>
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={() => fileInputRef.current?.click()}
              >
                <FileText aria-hidden="true" className="size-3.5" />
                Browse
              </Button>
              <input
                ref={fileInputRef}
                id={`${uid}-file`}
                type="file"
                accept=".csv,text/csv"
                onChange={handleFileChange}
                className="sr-only"
              />
            </div>
            {fileError ? (
              <InlineAlert tone="error" className="mt-3">
                {fileError}
              </InlineAlert>
            ) : null}
            {parseWarnings.length > 0 ? (
              <InlineAlert tone="info" className="mt-3">
                <ul className="space-y-1">
                  {parseWarnings.map((warning) => (
                    <li key={warning}>{warning}</li>
                  ))}
                </ul>
              </InlineAlert>
            ) : null}
          </div>

          {parsed ? (
            <div className="mt-5 space-y-4 rounded-xl border border-outline p-4">
              <div className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1">
                <p className="min-w-0 break-words text-sm font-semibold text-on-surface">
                  {fileName ?? "CSV preview"}
                </p>
                <p className="tnum text-xs text-muted">
                  {formatSampleCount(parsed.rowCount)}{" "}
                  {parsed.rowCount === 1 ? "row" : "rows"} ·{" "}
                  {previewColumns.length}{" "}
                  {previewColumns.length === 1 ? "column" : "columns"}
                </p>
              </div>

              <div className="overflow-x-auto rounded-lg border border-outline">
                <table className="w-full min-w-max border-collapse text-left text-xs">
                  <caption className="sr-only">
                    First {Math.min(PREVIEW_ROWS, parsed.rowCount)} rows of the
                    CSV file
                  </caption>
                  <thead>
                    <tr className="bg-surface-container/50">
                      {previewColumns.map((key) => (
                        <th
                          key={key}
                          scope="col"
                          className="whitespace-nowrap px-3 py-2 font-medium text-muted"
                        >
                          {parsed.headers[key] ?? key}
                          <span className="ml-1 text-[0.65rem] font-normal">
                            {FIELD_UNITS[key] ? `(${FIELD_UNITS[key]})` : ""}
                          </span>
                        </th>
                      ))}
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-outline">
                    {parsed.rows.slice(0, PREVIEW_ROWS).map((row, rowIndex) => (
                      <tr key={rowIndex}>
                        {previewColumns.map((key) => (
                          <td
                            key={key}
                            className="tnum whitespace-nowrap px-3 py-1.5 text-on-surface"
                          >
                            {previewValue(key, row[key])}
                          </td>
                        ))}
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              {parsed.rowCount > PREVIEW_ROWS ? (
                <p className="text-xs text-muted">
                  Showing the first {PREVIEW_ROWS} of{" "}
                  {formatSampleCount(parsed.rowCount)} rows.
                </p>
              ) : null}

              {hasCurrentStreams ? (
                <fieldset>
                  <legend className="text-xs font-semibold text-on-surface">
                    How to apply this file
                  </legend>
                  <div className="mt-2 grid gap-2 sm:grid-cols-2">
                    {(
                      [
                        {
                          value: "merge" as const,
                          label: "Merge into existing data",
                          hint: "Update matching samples and keep the rest of the activity data.",
                        },
                        {
                          value: "replace" as const,
                          label: "Replace streams",
                          hint: "Use only this CSV for the activity's streams.",
                        },
                      ] as const
                    ).map((option) => {
                      const selected = effectiveMode === option.value;
                      return (
                        <label
                          key={option.value}
                          className={cn(
                            "flex cursor-pointer items-start gap-2.5 rounded-xl border p-3 transition-colors duration-150",
                            selected
                              ? "border-primary bg-primary-container/20"
                              : "border-outline bg-surface hover:border-outline-strong",
                          )}
                        >
                          <input
                            type="radio"
                            name={`${uid}-mode`}
                            value={option.value}
                            checked={selected}
                            onChange={() => setMode(option.value)}
                            className="mt-0.5 size-4 accent-[var(--primary)]"
                          />
                          <span className="min-w-0">
                            <span className="block text-sm font-medium text-on-surface">
                              {option.label}
                            </span>
                            <span className="mt-0.5 block text-xs leading-relaxed text-muted">
                              {option.hint}
                            </span>
                          </span>
                        </label>
                      );
                    })}
                  </div>
                </fieldset>
              ) : (
                <p className="text-xs leading-relaxed text-muted">
                  This activity has no stream data, so the CSV becomes the new
                  streams.
                </p>
              )}

              <div className="flex flex-wrap items-center justify-end gap-2 border-t border-outline pt-4">
                <Button
                  type="button"
                  variant="ghost"
                  size="sm"
                  onClick={resetFileState}
                >
                  Cancel
                </Button>
                <Button type="button" size="sm" onClick={handleApply}>
                  Apply to activity
                </Button>
              </div>
            </div>
          ) : null}
        </>
      ) : null}
    </section>
  );
}

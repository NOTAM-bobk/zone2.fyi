"use client";

import { useCallback, useRef, useState, type DragEvent } from "react";
import {
  ArrowRight,
  Download,
  FileCog,
  FileText,
  LoaderCircle,
  Upload,
} from "lucide-react";
import { ToolCard } from "@/components/tools/tool-card";
import { Button } from "@/components/ui/button";
import { InlineAlert } from "@/components/ui/inline-alert";
import { SegmentedControl } from "@/components/ui/segmented-control";
import { useUnitSystem } from "@/hooks/use-unit-system";
import {
  convertActivityFile,
  type ConvertedActivityFile,
} from "@/lib/activity-files/convert";
import {
  ActivityExportError,
  EXPORT_FORMAT_META,
  EXPORT_FORMATS,
  formatFileSize,
} from "@/lib/activity-files/export";
import { ActivityFileParseError } from "@/lib/activity-files/normalize";
import type { ActivityFileFormat } from "@/lib/activity-files/types";
import {
  ACTIVITY_FILE_LIBRARY_ACCEPT,
  ACTIVITY_FILE_LIBRARY_MAX_LABEL,
  validateActivityFileLibraryFile,
} from "@/lib/activity-files/upload-rules";
import { downloadFile } from "@/lib/download";
import { formatDistance, formatDuration } from "@/lib/units";
import { cn } from "@/lib/utils";

type ConvertStatus = "idle" | "working" | "done" | "error";

const numberFormat = new Intl.NumberFormat("en-US");

function conversionErrorMessage(error: unknown): string {
  if (
    error instanceof ActivityFileParseError ||
    error instanceof ActivityExportError
  ) {
    return error.message;
  }
  return "This file could not be converted. Check that it is a complete FIT, GPX, or TCX file.";
}

function formatFileStart(localStart: string): string {
  return localStart.slice(0, 16).replace("T", " ");
}

function Fact({ label, value }: { label: string; value: string }) {
  return (
    <div className="min-w-0">
      <dt className="text-xs font-medium text-muted">{label}</dt>
      <dd className="tnum mt-0.5 truncate text-sm text-on-surface" title={value}>
        {value}
      </dd>
    </div>
  );
}

/**
 * Convert GPX, FIT, and TCX activity files in the browser. The file is read
 * locally, rewritten in the chosen format, and offered as a download.
 */
export function FileConverter() {
  const unitSystem = useUnitSystem();
  const runId = useRef(0);

  const [file, setFile] = useState<File | null>(null);
  const [target, setTarget] = useState<ActivityFileFormat | null>(null);
  const [sourceFormat, setSourceFormat] = useState<ActivityFileFormat | null>(
    null,
  );
  const [result, setResult] = useState<ConvertedActivityFile | null>(null);
  const [status, setStatus] = useState<ConvertStatus>("idle");
  const [error, setError] = useState<string | null>(null);
  const [dragging, setDragging] = useState(false);

  const runConversion = useCallback(
    async (nextFile: File, nextTarget: ActivityFileFormat | null) => {
      const run = ++runId.current;
      setStatus("working");
      setError(null);
      setResult(null);
      try {
        const bytes = new Uint8Array(await nextFile.arrayBuffer());
        const converted = await convertActivityFile({
          bytes,
          fileName: nextFile.name,
          target: nextTarget,
        });
        if (run !== runId.current) return;
        setSourceFormat(converted.sourceFormat);
        setTarget(converted.targetFormat);
        setResult(converted);
        setStatus("done");
      } catch (caught) {
        if (run !== runId.current) return;
        setError(conversionErrorMessage(caught));
        setStatus("error");
      }
    },
    [],
  );

  function handleFile(next: File | null) {
    if (!next || status === "working") return;
    const problem = validateActivityFileLibraryFile({
      name: next.name,
      size: next.size,
    });
    if (problem) {
      runId.current += 1;
      setFile(null);
      setSourceFormat(null);
      setTarget(null);
      setResult(null);
      setError(problem);
      setStatus("error");
      return;
    }
    setFile(next);
    setSourceFormat(null);
    setTarget(null);
    void runConversion(next, null);
  }

  function handleTarget(next: ActivityFileFormat) {
    if (!file || status === "working" || next === target) return;
    setTarget(next);
    void runConversion(file, next);
  }

  function handleDrop(event: DragEvent<HTMLLabelElement>) {
    event.preventDefault();
    setDragging(false);
    handleFile(event.dataTransfer.files?.[0] ?? null);
  }

  const targetOptions: { value: ActivityFileFormat; label: string }[] =
    EXPORT_FORMATS.filter((format) => format !== sourceFormat).map(
      (format) => ({ value: format, label: EXPORT_FORMAT_META[format].label }),
    );
  const activeTarget: ActivityFileFormat =
    target ?? targetOptions[0]?.value ?? "fit";
  const targetLabel = EXPORT_FORMAT_META[activeTarget].label;
  const sourceLabel = sourceFormat
    ? EXPORT_FORMAT_META[sourceFormat].label
    : null;

  return (
    <ToolCard
      icon={FileCog}
      headingId="file-convert-heading"
      title="Activity file converter"
      description="Convert GPX, FIT, and TCX activity files. Files stay in your browser."
    >
      <div className="space-y-4">
        {!file ? (
          <label
            onDragOver={(event) => {
              event.preventDefault();
              setDragging(true);
            }}
            onDragLeave={() => setDragging(false)}
            onDrop={handleDrop}
            className={cn(
              "flex cursor-pointer flex-col items-center justify-center rounded-2xl border border-dashed border-outline-strong bg-surface-muted/50 px-5 py-8 text-center transition-colors duration-150 hover:bg-surface-muted has-[:focus-visible]:ring-2 has-[:focus-visible]:ring-ring/50",
              dragging && "border-ring bg-surface-muted",
            )}
          >
            <span
              aria-hidden="true"
              className="grid size-10 place-items-center rounded-xl bg-primary-container text-on-primary-container"
            >
              <Upload className="size-5" strokeWidth={1.75} />
            </span>
            <span className="mt-3 text-sm font-medium text-on-surface">
              Choose an activity file
            </span>
            <span className="mt-1 max-w-sm text-xs leading-relaxed text-muted">
              Drop a file here, or click to pick one. FIT, GPX, or TCX, up to{" "}
              {ACTIVITY_FILE_LIBRARY_MAX_LABEL}. Plain or .gz.
            </span>
            <input
              type="file"
              accept={ACTIVITY_FILE_LIBRARY_ACCEPT}
              className="sr-only"
              onChange={(event) => {
                const next = event.target.files?.[0] ?? null;
                event.target.value = "";
                handleFile(next);
              }}
            />
          </label>
        ) : (
          <div className="flex items-center gap-3 rounded-xl border border-outline bg-surface-muted/40 px-3.5 py-3">
            <FileText
              aria-hidden="true"
              className="size-4 shrink-0 text-muted"
              strokeWidth={1.8}
            />
            <div className="min-w-0 flex-1">
              <p className="truncate text-sm font-medium text-on-surface">
                {file.name}
              </p>
              <p className="tnum mt-0.5 text-xs text-muted">
                {formatFileSize(file.size)}
              </p>
            </div>
            <label
              className={cn(
                "shrink-0 cursor-pointer rounded-full border border-input bg-background px-3 py-1.5 text-xs font-medium text-on-surface transition-colors duration-150 hover:bg-surface-container has-[:focus-visible]:ring-2 has-[:focus-visible]:ring-ring/50",
                status === "working" && "pointer-events-none opacity-50",
              )}
            >
              Change file
              <input
                type="file"
                accept={ACTIVITY_FILE_LIBRARY_ACCEPT}
                className="sr-only"
                disabled={status === "working"}
                onChange={(event) => {
                  const next = event.target.files?.[0] ?? null;
                  event.target.value = "";
                  handleFile(next);
                }}
              />
            </label>
          </div>
        )}

        {sourceFormat && targetOptions.length > 0 ? (
          <div>
            <span
              id="file-convert-target-label"
              className="block text-sm font-medium text-on-surface"
            >
              Convert to
            </span>
            <div className="mt-1.5">
              <SegmentedControl
                name="file-convert-target"
                value={activeTarget}
                options={targetOptions}
                onChange={handleTarget}
                labelledBy="file-convert-target-label"
                disabled={status === "working"}
              />
            </div>
          </div>
        ) : null}

        {status === "working" ? (
          <p
            role="status"
            className="flex items-center gap-2 text-sm text-muted"
          >
            <LoaderCircle
              aria-hidden="true"
              className="size-4 animate-spin"
              strokeWidth={1.8}
            />
            Reading the file...
          </p>
        ) : null}

        {error ? <InlineAlert tone="error">{error}</InlineAlert> : null}

        {result && status === "done" ? (
          <>
            <div className="rounded-xl border border-outline bg-surface-muted/40 p-4">
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div className="min-w-0">
                  <p className="text-xs font-medium text-muted">Source</p>
                  <p className="mt-0.5 truncate text-sm font-medium text-on-surface">
                    {result.title}
                  </p>
                  <p className="mt-0.5 text-xs text-muted">
                    {result.sport} · {formatFileStart(result.startedAtLocal)}
                  </p>
                </div>
                {sourceLabel ? (
                  <span className="tnum inline-flex shrink-0 items-center gap-1.5 rounded-full border border-outline bg-surface px-2.5 py-1 text-xs font-medium leading-none text-on-surface">
                    {sourceLabel}
                    <ArrowRight
                      aria-hidden="true"
                      className="size-3.5 text-muted"
                      strokeWidth={1.8}
                    />
                    {targetLabel}
                  </span>
                ) : null}
              </div>
              <dl className="mt-3 grid grid-cols-2 gap-x-4 gap-y-3 border-t border-outline pt-3 sm:grid-cols-4">
                <Fact
                  label="Duration"
                  value={formatDuration(result.durationSeconds)}
                />
                <Fact
                  label="Distance"
                  value={formatDistance(result.distanceMeters, unitSystem)}
                />
                <Fact
                  label="Points"
                  value={numberFormat.format(result.pointCount)}
                />
                <Fact
                  label="GPS points"
                  value={numberFormat.format(result.gpsPointCount)}
                />
              </dl>
            </div>

            <div className="flex flex-wrap items-center justify-between gap-3 border-t border-outline pt-4">
              <div className="min-w-0">
                <p className="text-xs font-medium text-muted">Output file</p>
                <p className="tnum mt-0.5 truncate text-sm font-medium text-on-surface">
                  {result.fileName}
                </p>
                <p className="tnum mt-0.5 text-xs text-muted">
                  {targetLabel} · {formatFileSize(result.fileSizeBytes)}
                </p>
              </div>
              <Button
                onClick={() => {
                  downloadFile(
                    result.bytes,
                    result.fileName,
                    result.mimeType,
                  );
                }}
              >
                <Download aria-hidden="true" className="size-4" />
                {EXPORT_FORMAT_META[result.targetFormat].actionLabel}
              </Button>
            </div>
          </>
        ) : null}

        <p className="text-xs leading-relaxed text-muted">
          GPX needs a route with at least two GPS points. GPX, FIT, and TCX
          convert to each other; the date, distance, heart rate, and route carry
          over. Nothing is uploaded.
        </p>
      </div>
    </ToolCard>
  );
}

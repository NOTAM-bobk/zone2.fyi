"use client";

import { useState } from "react";
import Link from "next/link";
import {
  Download,
  FileJson,
  FileSpreadsheet,
  Link2,
  LoaderCircle,
  RefreshCw,
} from "lucide-react";
import { Button, buttonClassName } from "@/components/ui/button";
import { InlineAlert } from "@/components/ui/inline-alert";
import { SegmentedControl } from "@/components/ui/segmented-control";
import { useStravaHistoryDownload } from "@/hooks/use-strava-history";
import { downloadFile } from "@/lib/download";
import {
  buildStravaHistoryCsv,
  buildStravaHistoryJson,
  historyEpochSpan,
  stravaHistoryFilename,
  type StravaHistoryRange,
} from "@/lib/strava/history";

const RANGE_OPTIONS: readonly {
  value: StravaHistoryRange;
  label: string;
}[] = [
  { value: "3m", label: "Last 3 months" },
  { value: "all", label: "Full history (Plus)" },
];

function formatEpochDate(epoch: number): string {
  const date = new Date(epoch * 1_000);
  if (Number.isNaN(date.getTime())) return "";
  return date.toLocaleDateString("en-US", {
    month: "short",
    day: "numeric",
    year: "numeric",
  });
}

function StravaConnectLink({ configured }: { configured: boolean }) {
  if (!configured) {
    return (
      <button
        type="button"
        disabled
        title="Strava is not set up on this server yet"
        className={buttonClassName({
          variant: "outline",
          size: "md",
          className: "cursor-not-allowed opacity-60",
        })}
      >
        <Link2 aria-hidden="true" className="size-4" strokeWidth={1.9} />
        Connect with Strava
        <span className="rounded-full bg-surface-muted px-1.5 py-0.5 text-[0.65rem] font-medium text-muted">
          Setup needed
        </span>
      </button>
    );
  }
  return (
    <>
      {/* OAuth start is a server redirect, so it needs a full page load. */}
      {/* eslint-disable-next-line @next/next/no-html-link-for-pages */}
      <a
        href="/api/strava/oauth/start?returnTo=/automation"
        className={buttonClassName({ variant: "outline", size: "md" })}
      >
        <Link2 aria-hidden="true" className="size-4" strokeWidth={1.9} />
        Connect with Strava
      </a>
    </>
  );
}

/**
 * Settings-free download panel for the athlete's Strava history. Free
 * accounts can download the last 3 months; full history needs Plus. The
 * server checks the plan on every page request, so the limit cannot be
 * bypassed in the browser.
 */
export function StravaHistoryPanel({
  stravaConnected,
  stravaConfigured,
}: {
  stravaConnected: boolean;
  stravaConfigured: boolean;
}) {
  const { state, start, reset } = useStravaHistoryDownload();
  const [range, setRange] = useState<StravaHistoryRange>("3m");
  const downloading = state.status === "downloading";

  function download(kind: "csv" | "json") {
    if (state.status !== "done") return;
    const dateKey = new Date().toISOString().slice(0, 10);
    const fileName = stravaHistoryFilename(state.range, kind, dateKey);
    if (kind === "csv") {
      downloadFile(
        `\uFEFF${buildStravaHistoryCsv(state.activities)}`,
        fileName,
        "text/csv;charset=utf-8",
      );
      return;
    }
    downloadFile(
      buildStravaHistoryJson(state.activities, {
        range: state.meta.range,
        plan: state.meta.plan,
        limited: state.meta.limited,
        limitDays: state.meta.limitDays,
        exportedAt: new Date().toISOString(),
      }),
      fileName,
      "application/json;charset=utf-8",
    );
  }

  const span = state.status === "done" ? historyEpochSpan(state.activities) : null;

  return (
    <section
      aria-labelledby="strava-history-heading"
      className="rounded-2xl surface-3d p-5 shadow-panel sm:p-6"
    >
      <div className="flex flex-wrap items-start gap-3">
        <span
          aria-hidden="true"
          className="hidden size-10 shrink-0 place-items-center rounded-xl bg-primary-container text-on-primary-container sm:grid"
        >
          <Download className="size-5" strokeWidth={1.8} />
        </span>
        <div className="min-w-0 flex-1 basis-64">
          <h2
            id="strava-history-heading"
            className="display-title text-[1.25rem] text-on-surface"
          >
            Download Strava history
          </h2>
          <p className="mt-1 max-w-2xl text-sm leading-relaxed text-muted">
            Save your Strava activities as a CSV or JSON file. Free accounts
            can download the last 3 months. Full history is included with Plus.
          </p>
        </div>
      </div>

      <div className="mt-4 space-y-4">
        {!stravaConnected ? (
          <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
            <p className="min-w-0 flex-1 basis-56 text-sm text-muted">
              Connect Strava to download your history.
            </p>
            <StravaConnectLink configured={stravaConfigured} />
          </div>
        ) : (
          <>
            <div className="flex flex-wrap items-end gap-x-4 gap-y-3">
              <div className="min-w-0">
                <span
                  id="strava-history-range-label"
                  className="block text-xs font-medium text-muted"
                >
                  History range
                </span>
                <div className="mt-1.5">
                  <SegmentedControl
                    name="strava-history-range"
                    labelledBy="strava-history-range-label"
                    value={range}
                    options={RANGE_OPTIONS}
                    onChange={setRange}
                    disabled={downloading}
                  />
                </div>
              </div>
              <Button
                onClick={() => void start(range)}
                disabled={downloading}
              >
                {downloading ? (
                  <LoaderCircle
                    aria-hidden="true"
                    className="size-4 animate-spin"
                  />
                ) : (
                  <RefreshCw aria-hidden="true" className="size-4" />
                )}
                {downloading ? "Downloading…" : "Download history"}
              </Button>
            </div>

            <p className="text-xs leading-relaxed text-muted">
              {range === "all"
                ? "Full history requests one page of 100 activities at a time until Strava has no older activities."
                : "The last 90 days of activities. Strava may take a few seconds for long histories."}
            </p>

            {state.status === "downloading" ? (
              <p
                role="status"
                aria-live="polite"
                className="flex items-center gap-2 rounded-xl border border-outline bg-surface-muted/60 px-3.5 py-3 text-sm text-on-surface"
              >
                <LoaderCircle
                  aria-hidden="true"
                  className="size-4 shrink-0 animate-spin text-muted"
                />
                <span className="tnum">
                  Page {Math.max(1, state.pages)} · {state.fetched}{" "}
                  {state.fetched === 1 ? "activity" : "activities"} so far
                </span>
              </p>
            ) : null}

            {state.status === "error" ? (
              <InlineAlert tone="error">
                <p>{state.message}</p>
                <div className="mt-2 flex flex-wrap items-center gap-x-4 gap-y-2">
                  {state.code === "plus_required" ? (
                    <>
                      <button
                        type="button"
                        onClick={() => setRange("3m")}
                        className="rounded-md text-xs font-semibold text-on-surface underline decoration-outline-strong underline-offset-4 hover:decoration-primary focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
                      >
                        Choose last 3 months
                      </button>
                      <Link
                        href="/settings#billing"
                        className="rounded-md text-xs font-semibold text-on-surface underline decoration-outline-strong underline-offset-4 hover:decoration-primary focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
                      >
                        Open Plan &amp; billing
                      </Link>
                    </>
                  ) : state.code === "strava_reauth_required" ? (
                    // OAuth start is a server redirect, so it needs a full page load.
                    // eslint-disable-next-line @next/next/no-html-link-for-pages
                    <a
                      href="/api/strava/oauth/start?returnTo=/automation"
                      className="rounded-md text-xs font-semibold text-on-surface underline decoration-outline-strong underline-offset-4 hover:decoration-primary focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
                    >
                      Reconnect Strava
                    </a>
                  ) : null}
                </div>
              </InlineAlert>
            ) : null}

            {state.status === "done" ? (
              <div className="rounded-xl border border-outline bg-surface-muted/40 p-4">
                <div className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1">
                  <p className="text-sm font-medium text-on-surface">
                    <span className="tnum">{state.activities.length}</span>{" "}
                    {state.activities.length === 1 ? "activity" : "activities"}{" "}
                    ready
                  </p>
                  {span ? (
                    <p className="tnum text-xs text-muted">
                      {formatEpochDate(span.oldestEpoch)} to{" "}
                      {formatEpochDate(span.newestEpoch)}
                    </p>
                  ) : null}
                </div>
                {state.meta.limited ? (
                  <p className="mt-1.5 text-xs leading-relaxed text-muted">
                    This download covers the last{" "}
                    {state.meta.limitDays ?? 90} days on the free plan.{" "}
                    <Link
                      href="/settings#billing"
                      className="font-medium text-on-surface underline decoration-outline-strong underline-offset-4 hover:decoration-primary focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
                    >
                      Plus
                    </Link>{" "}
                    unlocks your full history.
                  </p>
                ) : null}
                {state.truncated ? (
                  <InlineAlert tone="info" className="mt-3">
                    Stopped after {state.pages} pages. The oldest part of the
                    history was not downloaded.
                  </InlineAlert>
                ) : null}
                <div className="mt-3 flex flex-wrap items-center gap-2">
                  <Button
                    variant="primary"
                    size="sm"
                    onClick={() => download("csv")}
                    disabled={state.activities.length === 0}
                  >
                    <FileSpreadsheet
                      aria-hidden="true"
                      className="size-4"
                      strokeWidth={1.9}
                    />
                    Download CSV
                  </Button>
                  <Button
                    variant="outline"
                    size="sm"
                    onClick={() => download("json")}
                    disabled={state.activities.length === 0}
                  >
                    <FileJson
                      aria-hidden="true"
                      className="size-4"
                      strokeWidth={1.9}
                    />
                    Download JSON
                  </Button>
                  <button
                    type="button"
                    onClick={reset}
                    className="rounded-md px-2 py-1 text-xs font-medium text-muted underline-offset-4 transition-colors duration-150 hover:text-on-surface hover:underline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
                  >
                    Clear
                  </button>
                </div>
                {state.activities.length === 0 ? (
                  <p className="mt-2 text-xs text-muted">
                    Strava returned no activities for this range.
                  </p>
                ) : null}
              </div>
            ) : null}

            <p className="text-xs leading-relaxed text-muted">
              Files are built in your browser. Strava tokens stay on the
              server and are never included in a download.
            </p>
          </>
        )}
      </div>
    </section>
  );
}

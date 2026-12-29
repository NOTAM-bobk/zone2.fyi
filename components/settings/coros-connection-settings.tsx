"use client";

import { useState } from "react";
import Link from "next/link";
import { Link2, LoaderCircle, RefreshCw } from "lucide-react";
import { RemoveConnectionButton } from "@/components/settings/connection-forms";
import { buttonClassName } from "@/components/ui/button";
import { InlineAlert } from "@/components/ui/inline-alert";
import { ApiClientError, apiJson } from "@/lib/api-client";

type Notice = { tone: "success" | "error"; message: string };

/**
 * Connected COROS panel: test the COROS MCP link, reconnect, open Fitness &
 * wellness, and remove the connection.
 */
export function CorosConnectionSettings({
  intervalsConnected = false,
  garminConnected = false,
  fitbitConnected = false,
  accountName = null,
}: {
  intervalsConnected?: boolean;
  garminConnected?: boolean;
  fitbitConnected?: boolean;
  accountName?: string | null;
}) {
  const [testing, setTesting] = useState(false);
  const [testMessage, setTestMessage] = useState<Notice | null>(null);
  const primarySource = intervalsConnected
    ? "intervals.icu"
    : garminConnected
      ? "Garmin Connect"
      : fitbitConnected
        ? "Fitbit"
        : null;

  async function handleTest() {
    if (testing) return;
    setTesting(true);
    setTestMessage(null);
    try {
      const data = await apiJson<{ ok: true; message: string }>(
        "/api/coros/connection-check",
        { method: "POST", body: "{}" },
      );
      setTestMessage({ tone: "success", message: data.message });
    } catch (error) {
      setTestMessage({
        tone: "error",
        message:
          error instanceof ApiClientError
            ? error.message
            : "Could not check COROS. Try again in a moment.",
      });
    } finally {
      setTesting(false);
    }
  }

  return (
    <div>
      <p className="max-w-xl text-sm leading-relaxed text-muted">
        {accountName ? `${accountName} is connected to COROS. ` : "COROS is connected. "}
        Activities, sleep, and daily health show in Calendar, Activities, and
        Fitness &amp; wellness. Workouts you create in the workout builder can
        be saved to your COROS workout library or scheduled on your COROS
        calendar, then sync to your watch with the COROS app.
      </p>
      {primarySource ? (
        <InlineAlert tone="info" className="mt-3">
          <span>
            {primarySource} is connected. zone2.fyi reads training data from{" "}
            {primarySource} first, so COROS data shows when intervals.icu,
            Garmin, and Fitbit are not connected. COROS workouts can still be
            sent from the workout builder.
          </span>
        </InlineAlert>
      ) : null}
      <div className="mt-3 flex flex-wrap items-center gap-2">
        <button
          type="button"
          onClick={() => void handleTest()}
          disabled={testing}
          aria-busy={testing}
          className={buttonClassName({ variant: "outline", size: "sm" })}
        >
          {testing ? (
            <LoaderCircle aria-hidden="true" className="size-4 animate-spin" />
          ) : (
            <RefreshCw aria-hidden="true" className="size-4" />
          )}
          {testing ? "Checking..." : "Test connection"}
        </button>
        {/* OAuth start is a server redirect, so it needs a full page load. */}
        {/* eslint-disable-next-line @next/next/no-html-link-for-pages */}
        <a
          href="/api/coros/oauth/start?returnTo=/settings"
          className={buttonClassName({ variant: "outline", size: "sm" })}
        >
          <Link2 aria-hidden="true" className="size-4" />
          Reconnect
        </a>
        <Link
          href="/fitness"
          className={buttonClassName({ variant: "outline", size: "sm" })}
        >
          Open Fitness &amp; wellness
        </Link>
        <RemoveConnectionButton provider="coros" />
      </div>
      {testMessage ? (
        <InlineAlert tone={testMessage.tone} className="mt-3">
          <span>{testMessage.message}</span>
        </InlineAlert>
      ) : null}
      <p className="mt-3 text-xs leading-relaxed text-muted">
        COROS can&apos;t remove or move a scheduled workout through its API.
        To change one, open the COROS app. After a workout is saved, open the
        COROS app to sync it to your watch.
      </p>
    </div>
  );
}

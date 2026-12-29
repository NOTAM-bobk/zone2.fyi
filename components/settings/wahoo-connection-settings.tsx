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
 * Connected Wahoo panel: test the Wahoo Cloud API link, reconnect, open
 * Activities, and remove the connection.
 */
export function WahooConnectionSettings({
  intervalsConnected = false,
  garminConnected = false,
  fitbitConnected = false,
  corosConnected = false,
  accountName = null,
}: {
  intervalsConnected?: boolean;
  garminConnected?: boolean;
  fitbitConnected?: boolean;
  corosConnected?: boolean;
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
        : corosConnected
          ? "COROS"
          : null;

  async function handleTest() {
    if (testing) return;
    setTesting(true);
    setTestMessage(null);
    try {
      const data = await apiJson<{ ok: true; message: string }>(
        "/api/wahoo/connection-check",
        { method: "POST", body: "{}" },
      );
      setTestMessage({ tone: "success", message: data.message });
    } catch (error) {
      setTestMessage({
        tone: "error",
        message:
          error instanceof ApiClientError
            ? error.message
            : "Could not check Wahoo. Try again in a moment.",
      });
    } finally {
      setTesting(false);
    }
  }

  return (
    <div>
      <p className="max-w-xl text-sm leading-relaxed text-muted">
        {accountName ? `${accountName} is connected to Wahoo. ` : "Wahoo is connected. "}
        Workout summaries Wahoo sends to zone2.fyi show in Activities. Workouts
        you send from the workout builder or calendar upload as Wahoo plans and
        are scheduled on their date, then appear in the Wahoo app and on your
        ELEMNT or KICKR.
      </p>
      {primarySource ? (
        <InlineAlert tone="info" className="mt-3">
          <span>
            {primarySource} is connected. zone2.fyi reads training data from{" "}
            {primarySource} first, so imported Wahoo workouts show in Activities
            when intervals.icu, Garmin, Fitbit, and COROS are not connected.
            Wahoo workouts can still be sent from the builder and calendar.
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
          href="/api/wahoo/oauth/start?returnTo=/settings"
          className={buttonClassName({ variant: "outline", size: "sm" })}
        >
          <Link2 aria-hidden="true" className="size-4" />
          Reconnect
        </a>
        <Link
          href="/activities"
          className={buttonClassName({ variant: "outline", size: "sm" })}
        >
          Open Activities
        </Link>
        <RemoveConnectionButton provider="wahoo" />
      </div>
      {testMessage ? (
        <InlineAlert tone={testMessage.tone} className="mt-3">
          <span>{testMessage.message}</span>
        </InlineAlert>
      ) : null}
      <p className="mt-3 text-xs leading-relaxed text-muted">
        Wahoo sends scheduled workouts to ELEMNT computers and KICKR trainers
        within 6 days of the workout date. To change or remove a scheduled
        workout, use the Wahoo app.
      </p>
    </div>
  );
}

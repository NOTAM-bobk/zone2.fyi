"use client";

import { useState } from "react";
import Link from "next/link";
import { ExternalLink, Link2, LoaderCircle, RefreshCw } from "lucide-react";
import { RemoveConnectionButton } from "@/components/settings/connection-forms";
import { buttonClassName } from "@/components/ui/button";
import { InlineAlert } from "@/components/ui/inline-alert";
import { ApiClientError, apiJson } from "@/lib/api-client";

const GOOGLE_HEALTH_LINK = "https://fitbit.google.com/auth/signup";
const MIGRATE_HELP_LINK = "https://support.google.com/fitbit/answer/14237024";

type Notice = { tone: "success" | "error"; message: string; help?: boolean };

/**
 * Connected Fitbit panel: test the Google Health link, reconnect, open
 * Fitness & wellness, and remove the connection.
 */
export function FitbitConnectionSettings({
  intervalsConnected = false,
  garminConnected = false,
  accountName = null,
}: {
  intervalsConnected?: boolean;
  garminConnected?: boolean;
  accountName?: string | null;
}) {
  const [testing, setTesting] = useState(false);
  const [testMessage, setTestMessage] = useState<Notice | null>(null);
  const primarySource = intervalsConnected
    ? "intervals.icu"
    : garminConnected
      ? "Garmin Connect"
      : null;

  async function handleTest() {
    if (testing) return;
    setTesting(true);
    setTestMessage(null);
    try {
      const data = await apiJson<{ ok: true; message: string }>(
        "/api/fitbit/connection-check",
        { method: "POST", body: "{}" },
      );
      setTestMessage({ tone: "success", message: data.message });
    } catch (error) {
      setTestMessage({
        tone: "error",
        message:
          error instanceof ApiClientError
            ? error.message
            : "Could not check Fitbit. Try again in a moment.",
        help:
          error instanceof ApiClientError &&
          (error.code === "account_not_linked" ||
            /not linked to google health/i.test(error.message)),
      });
    } finally {
      setTesting(false);
    }
  }

  return (
    <div>
      <p className="max-w-xl text-sm leading-relaxed text-muted">
        {accountName ? `${accountName} is connected through Google Health. ` : "Fitbit is connected through Google Health. "}
        Workouts, heart rate, sleep, steps, and weight show in Calendar,
        Activities, and Fitness &amp; wellness.
      </p>
      {primarySource ? (
        <InlineAlert tone="info" className="mt-3">
          <span>
            {primarySource} is connected. zone2.fyi reads training data from{" "}
            {primarySource} first, so Fitbit data shows when intervals.icu and
            Garmin are not connected.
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
          href="/api/fitbit/oauth/start?returnTo=/settings"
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
        <RemoveConnectionButton provider="fitbit" />
      </div>
      {testMessage ? (
        <InlineAlert tone={testMessage.tone} className="mt-3">
          <span>{testMessage.message}</span>
          {testMessage.tone === "error" && testMessage.help ? (
            <span className="mt-2 block">
              <a
                href={GOOGLE_HEALTH_LINK}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex items-center gap-1 font-medium text-on-surface underline decoration-outline-strong underline-offset-4 hover:decoration-primary"
              >
                Open Google Health
                <ExternalLink aria-hidden="true" className="size-3.5" />
              </a>
            </span>
          ) : null}
        </InlineAlert>
      ) : null}
      <p className="mt-3 text-xs leading-relaxed text-muted">
        Fitbit now uses Google Health. If you still have a Fitbit account with
        your history,{" "}
        <a
          href={MIGRATE_HELP_LINK}
          target="_blank"
          rel="noopener noreferrer"
          className="font-medium underline decoration-outline-strong underline-offset-2 hover:decoration-primary"
        >
          move it to your Google Account
        </a>{" "}
        first, then connect again.
      </p>
    </div>
  );
}

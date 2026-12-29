"use client";

import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { Link2, LoaderCircle, RefreshCw } from "lucide-react";
import { RemoveConnectionButton } from "@/components/settings/connection-forms";
import { buttonClassName } from "@/components/ui/button";
import { InlineAlert } from "@/components/ui/inline-alert";
import { ApiClientError, apiJson } from "@/lib/api-client";
import {
  WEARABLE_META,
  type WearableProviderId,
} from "@/lib/wearables/catalog";

type Notice = { tone: "success" | "error"; message: string };

type SyncStatus = {
  ok: true;
  connected: boolean;
  storageReady: boolean;
  lastSyncedAt: string | null;
  lastAttemptAt: string | null;
  lastStatus: string | null;
  lastError: string | null;
  activitiesSynced: number;
  wellnessSynced: number;
  skippedDuplicates: number;
};

type SyncResponse = {
  ok: true;
  activitiesPulled: number;
  activitiesStored: number;
  duplicatesSkipped: number;
  wellnessDays: number;
  lastSyncedAt: string;
};

function formatSyncTime(iso: string | null): string | null {
  if (!iso) return null;
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return null;
  return date.toLocaleString(undefined, {
    month: "short",
    day: "numeric",
    hour: "numeric",
    minute: "2-digit",
  });
}

function countLabel(count: number, one: string, many: string): string {
  return `${count} ${count === 1 ? one : many}`;
}

/**
 * Connection card body for Polar, Suunto, Withings, Oura, and WHOOP:
 * connect, last sync, sync now, test connection, and disconnect. The card
 * degrades to a short note when the provider is not switched on.
 */
export function WearableConnectionSettings({
  provider,
  connected,
  configured,
  hasAccount,
  accountName = null,
  notice = null,
  otherSources = [],
}: {
  provider: WearableProviderId;
  connected: boolean;
  configured: boolean;
  hasAccount: boolean;
  accountName?: string | null;
  notice?: Notice | null;
  otherSources?: readonly string[];
}) {
  const meta = WEARABLE_META[provider];
  const [status, setStatus] = useState<SyncStatus | null>(null);
  const [statusError, setStatusError] = useState<string | null>(null);
  const [syncing, setSyncing] = useState(false);
  const [testing, setTesting] = useState(false);
  const [actionMessage, setActionMessage] = useState<Notice | null>(null);
  const [syncMessage, setSyncMessage] = useState<Notice | null>(null);

  const loadStatus = useCallback(async () => {
    try {
      const data = await apiJson<SyncStatus>(`/api/wearables/${provider}/sync`);
      setStatus(data);
      setStatusError(null);
    } catch (error) {
      setStatusError(
        error instanceof ApiClientError
          ? error.message
          : `Could not read ${meta.name} sync status.`,
      );
    }
  }, [meta.name, provider]);

  useEffect(() => {
    if (!connected) return;
    let active = true;
    void (async () => {
      try {
        const data = await apiJson<SyncStatus>(
          `/api/wearables/${provider}/sync`,
        );
        if (active) {
          setStatus(data);
          setStatusError(null);
        }
      } catch (error) {
        if (active) {
          setStatusError(
            error instanceof ApiClientError
              ? error.message
              : `Could not read ${meta.name} sync status.`,
          );
        }
      }
    })();
    return () => {
      active = false;
    };
  }, [connected, meta.name, provider]);

  async function handleSync() {
    if (syncing) return;
    setSyncing(true);
    setSyncMessage(null);
    setActionMessage(null);
    try {
      const data = await apiJson<SyncResponse>(
        `/api/wearables/${provider}/sync`,
        { method: "POST", body: "{}" },
      );
      const parts = [
        countLabel(data.activitiesStored, "workout", "workouts"),
        countLabel(data.wellnessDays, "wellness day", "wellness days"),
      ];
      const skipped =
        data.duplicatesSkipped > 0
          ? ` Skipped ${countLabel(data.duplicatesSkipped, "duplicate", "duplicates")}.`
          : "";
      setSyncMessage({
        tone: "success",
        message: `${meta.name} sync finished: ${parts.join(" and ")}.${skipped}`,
      });
      void loadStatus();
    } catch (error) {
      setSyncMessage({
        tone: "error",
        message:
          error instanceof ApiClientError
            ? error.message
            : `Could not sync ${meta.name}. Try again in a moment.`,
      });
    } finally {
      setSyncing(false);
    }
  }

  async function handleTest() {
    if (testing) return;
    setTesting(true);
    setActionMessage(null);
    try {
      const data = await apiJson<{ ok: true; message: string }>(
        `/api/wearables/${provider}/connection-check`,
        { method: "POST", body: "{}" },
      );
      setActionMessage({ tone: "success", message: data.message });
    } catch (error) {
      setActionMessage({
        tone: "error",
        message:
          error instanceof ApiClientError
            ? error.message
            : `Could not check ${meta.name}. Try again in a moment.`,
      });
    } finally {
      setTesting(false);
    }
  }

  const connectHref = `/api/wearables/${provider}/oauth/start?returnTo=/settings`;

  if (!configured && !connected) {
    return (
      <div>
        <p className="max-w-xl text-sm leading-relaxed text-muted">
          {meta.description}
        </p>
        <InlineAlert tone="info" className="mt-3">
          <span>
            {meta.approvalNote ??
              `${meta.name} is coming soon. Connections are not switched on yet.`}
          </span>
        </InlineAlert>
      </div>
    );
  }

  if (!connected) {
    return (
      <div>
        <p className="max-w-xl text-sm leading-relaxed text-muted">
          {meta.description}
        </p>
        {meta.approvalNote ? (
          <InlineAlert tone="info" className="mt-3">
            <span>{meta.approvalNote}</span>
          </InlineAlert>
        ) : null}
        {!hasAccount ? (
          <InlineAlert tone="info" className="mt-3">
            <p>Sign in to a zone2 account to add connections.</p>
            <Link
              href="/"
              className="mt-2 inline-flex font-medium text-on-surface underline decoration-outline-strong underline-offset-4 hover:decoration-primary"
            >
              Create an account or sign in
            </Link>
          </InlineAlert>
        ) : (
          <>
            {/* OAuth start is a server redirect, so it needs a full page load. */}
            <a href={connectHref} className={buttonClassName({ className: "mt-4" })}>
              <Link2 aria-hidden="true" className="size-4" strokeWidth={1.9} />
              Connect {meta.name}
            </a>
            <p className="mt-3 text-xs leading-relaxed text-muted">
              You sign in on {meta.name}. zone2.fyi never sees your{" "}
              {meta.name} password. {meta.readNote}
            </p>
          </>
        )}
        {notice ? (
          <InlineAlert tone={notice.tone} className="mt-3">
            <span>{notice.message}</span>
          </InlineAlert>
        ) : null}
      </div>
    );
  }

  const lastSync = formatSyncTime(status?.lastSyncedAt ?? null);
  const lastAttempt = formatSyncTime(status?.lastAttemptAt ?? null);

  return (
    <div>
      <p className="max-w-xl text-sm leading-relaxed text-muted">
        {accountName
          ? `${accountName} is connected to ${meta.name}. `
          : `${meta.name} is connected. `}
        {meta.readNote}
      </p>
      {meta.approvalNote ? (
        <InlineAlert tone="info" className="mt-3">
          <span>{meta.approvalNote}</span>
        </InlineAlert>
      ) : null}
      {otherSources.length > 0 ? (
        <InlineAlert tone="info" className="mt-3">
          <span>
            {otherSources.join(", ")} is connected. zone2.fyi reads training
            data from the first connected source, so {meta.name} data shows when
            those are not connected.
          </span>
        </InlineAlert>
      ) : null}
      <div className="mt-3 space-y-1 text-xs leading-relaxed text-muted">
        {statusError ? (
          <p>{statusError}</p>
        ) : status && !status.storageReady ? (
          <p>Sync status is not available yet. Try again in a moment.</p>
        ) : lastSync ? (
          <p>
            Last sync {lastSync}
            {status
              ? `: ${countLabel(status.activitiesSynced, "workout", "workouts")}, ${countLabel(status.wellnessSynced, "wellness day", "wellness days")}${
                  status.skippedDuplicates > 0
                    ? `, ${countLabel(status.skippedDuplicates, "duplicate skipped", "duplicates skipped")}`
                    : ""
                }.`
              : null}
          </p>
        ) : lastAttempt && status?.lastStatus === "error" ? (
          <p>Last sync attempt {lastAttempt} did not finish.</p>
        ) : (
          <p>Not synced yet. Tap Sync now to pull recent data.</p>
        )}
        {status?.lastStatus === "error" && status.lastError ? (
          <p className="text-error">{status.lastError}</p>
        ) : null}
      </div>
      <div className="mt-3 flex flex-wrap items-center gap-2">
        <button
          type="button"
          onClick={() => void handleSync()}
          disabled={syncing}
          aria-busy={syncing}
          className={buttonClassName({ variant: "outline", size: "sm" })}
        >
          {syncing ? (
            <LoaderCircle aria-hidden="true" className="size-4 animate-spin" />
          ) : (
            <RefreshCw aria-hidden="true" className="size-4" />
          )}
          {syncing ? "Syncing..." : "Sync now"}
        </button>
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
        <a
          href={connectHref}
          className={buttonClassName({ variant: "outline", size: "sm" })}
        >
          <Link2 aria-hidden="true" className="size-4" />
          Reconnect
        </a>
        <Link
          href="/fitness?tab=wellness"
          className={buttonClassName({ variant: "outline", size: "sm" })}
        >
          Open Fitness &amp; wellness
        </Link>
        <RemoveConnectionButton provider={provider} />
      </div>
      {syncMessage ? (
        <InlineAlert tone={syncMessage.tone} className="mt-3">
          <span>{syncMessage.message}</span>
        </InlineAlert>
      ) : null}
      {actionMessage ? (
        <InlineAlert tone={actionMessage.tone} className="mt-3">
          <span>{actionMessage.message}</span>
        </InlineAlert>
      ) : null}
      {notice ? (
        <InlineAlert tone={notice.tone} className="mt-3">
          <span>{notice.message}</span>
        </InlineAlert>
      ) : null}
    </div>
  );
}

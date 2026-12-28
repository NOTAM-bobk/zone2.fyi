"use client";

import Link from "next/link";
import { useEffect, useRef, useState, type FormEvent } from "react";
import { useQuery } from "@tanstack/react-query";
import {
  ArrowRight,
  Check,
  Copy,
  KeyRound,
  LoaderCircle,
  Plug,
  Plus,
  RefreshCw,
} from "lucide-react";
import { SettingsGroup } from "@/components/settings/collapsible-section";
import { Button } from "@/components/ui/button";
import { InlineAlert } from "@/components/ui/inline-alert";
import type { AccountInfo } from "@/lib/account/rules";
import { ApiClientError, apiJson } from "@/lib/api-client";
import {
  API_DOCS_PATH,
  API_SCOPES,
  API_SCOPE_META,
  DEFAULT_API_SCOPES,
  type ApiKeySummary,
  type ApiScope,
  type OAuthConnectionSummary,
} from "@/lib/public-api/scopes";
import { cn } from "@/lib/utils";

type AccessResponse = {
  ok: true;
  keys: ApiKeySummary[];
  apps: OAuthConnectionSummary[];
};

const API_BASE_URL = "https://zone2.fyi/api/v1";
const ACCESS_QUERY_KEY = ["settings", "api-access"] as const;

function formatDate(iso: string | null): string {
  if (!iso) return "";
  const date = new Date(iso);
  if (!Number.isFinite(date.getTime())) return "";
  return new Intl.DateTimeFormat(undefined, { dateStyle: "medium" }).format(date);
}

function formatLastUsed(iso: string | null): string {
  const date = formatDate(iso);
  return date ? `Last used ${date}` : "Not used yet";
}

function scopeBadges(scopes: readonly ApiScope[]) {
  return (
    <span className="mt-1.5 flex flex-wrap gap-1.5">
      {scopes.map((scope) => (
        <span
          key={scope}
          className="rounded-md bg-surface-muted px-1.5 py-0.5 font-mono text-[0.68rem] text-muted"
        >
          {scope}
        </span>
      ))}
    </span>
  );
}

function CopyButton({
  value,
  label,
  onCopied,
}: {
  value: string;
  label: string;
  onCopied?: () => void;
}) {
  const [copied, setCopied] = useState(false);
  const [failed, setFailed] = useState(false);
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(
    () => () => {
      if (timerRef.current) clearTimeout(timerRef.current);
    },
    [],
  );

  async function handleCopy() {
    try {
      if (navigator.clipboard?.writeText) {
        await navigator.clipboard.writeText(value);
      } else {
        const input = document.createElement("textarea");
        input.value = value;
        input.setAttribute("readonly", "");
        input.style.position = "fixed";
        input.style.opacity = "0";
        document.body.appendChild(input);
        input.select();
        const ok = document.execCommand("copy");
        document.body.removeChild(input);
        if (!ok) throw new Error("Copy failed");
      }
      setFailed(false);
      setCopied(true);
      onCopied?.();
      if (timerRef.current) clearTimeout(timerRef.current);
      timerRef.current = setTimeout(() => setCopied(false), 1800);
    } catch {
      setFailed(true);
      setCopied(false);
    }
  }

  return (
    <button
      type="button"
      onClick={() => void handleCopy()}
      title={failed ? "Could not copy. Select the key and copy it." : label}
      className="inline-flex h-8 shrink-0 items-center gap-1.5 rounded-lg border border-outline-strong bg-surface px-2.5 text-xs font-medium text-on-surface transition-colors hover:bg-surface-muted focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
    >
      {copied ? (
        <Check aria-hidden="true" className="size-3.5 text-secondary" strokeWidth={2.2} />
      ) : (
        <Copy aria-hidden="true" className="size-3.5" strokeWidth={1.8} />
      )}
      <span>{copied ? "Copied" : label}</span>
      <span role="status" aria-live="polite" className="sr-only">
        {copied ? "Copied to clipboard" : failed ? "Could not copy" : ""}
      </span>
    </button>
  );
}

/**
 * Settings → API & developers. Create and revoke personal API keys, and see
 * or remove third-party OAuth apps that can read this account.
 */
export function ApiSettings({
  account,
  readOnly = false,
}: {
  account: AccountInfo | null;
  readOnly?: boolean;
}) {
  const signedIn = Boolean(account) && !readOnly;
  const query = useQuery<AccessResponse, Error>({
    queryKey: [...ACCESS_QUERY_KEY, account?.id ?? "guest"],
    queryFn: () => apiJson<AccessResponse>("/api/account/api-keys"),
    enabled: signedIn,
    retry: false,
  });

  const [name, setName] = useState("");
  const [scopes, setScopes] = useState<ApiScope[]>([...DEFAULT_API_SCOPES]);
  const [creating, setCreating] = useState(false);
  const [createError, setCreateError] = useState<string | null>(null);
  const [created, setCreated] = useState<{ name: string; secret: string } | null>(
    null,
  );
  const [confirmingId, setConfirmingId] = useState<string | null>(null);
  const [revokingId, setRevokingId] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);

  function toggleScope(scope: ApiScope) {
    setScopes((current) =>
      current.includes(scope)
        ? current.filter((item) => item !== scope)
        : API_SCOPES.filter((item) => item === scope || current.includes(item)),
    );
    setCreateError(null);
  }

  async function handleCreate(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (creating) return;
    const trimmed = name.trim();
    if (!trimmed) {
      setCreateError("Give the key a name.");
      return;
    }
    if (scopes.length === 0) {
      setCreateError("Choose at least one scope.");
      return;
    }
    setCreating(true);
    setCreateError(null);
    setActionError(null);
    try {
      const response = await apiJson<{ ok: true; secret: string }>(
        "/api/account/api-keys",
        {
          method: "POST",
          body: JSON.stringify({ name: trimmed, scopes }),
        },
      );
      setCreated({ name: trimmed, secret: response.secret });
      setName("");
      setScopes([...DEFAULT_API_SCOPES]);
      await query.refetch();
    } catch (error) {
      setCreateError(
        error instanceof ApiClientError
          ? error.message
          : "Could not create the key. Try again.",
      );
    } finally {
      setCreating(false);
    }
  }

  async function handleRevoke(path: string, id: string) {
    if (revokingId) return;
    setRevokingId(id);
    setActionError(null);
    try {
      await apiJson<{ ok: true }>(path, { method: "DELETE" });
      setConfirmingId(null);
      await query.refetch();
    } catch (error) {
      setActionError(
        error instanceof ApiClientError
          ? error.message
          : "Could not revoke access. Try again.",
      );
    } finally {
      setRevokingId(null);
    }
  }

  const keys = query.data?.keys ?? [];
  const apps = query.data?.apps ?? [];

  return (
    <>
      <SettingsGroup
        title="Developer API"
        headingId="api-heading"
        description="Read your training data from your own scripts and apps."
      >
        <div className="px-5 py-4 sm:px-6">
          <p className="max-w-2xl text-sm leading-relaxed text-muted">
            Use a personal API key for your own tools, or let a third-party app
            connect with OAuth. Requests go to{" "}
            <code className="rounded bg-surface-muted px-1.5 py-0.5 font-mono text-[0.8em] text-on-surface">
              {API_BASE_URL}
            </code>{" "}
            with an <code className="font-mono text-[0.8em]">Authorization: Bearer</code>{" "}
            header.
          </p>
          <div className="mt-3 flex flex-wrap items-center gap-2">
            <Link
              href={API_DOCS_PATH}
              className="inline-flex h-8 items-center gap-1.5 rounded-full border border-outline-strong bg-surface px-3 text-[0.8125rem] font-medium text-on-surface transition-colors hover:bg-surface-muted focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
            >
              Read the API docs
              <ArrowRight aria-hidden="true" className="size-3.5" strokeWidth={1.9} />
            </Link>
            <a
              href="/openapi.json"
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex h-8 items-center rounded-full px-3 text-[0.8125rem] font-medium text-muted transition-colors hover:bg-surface-muted hover:text-on-surface focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
            >
              OpenAPI spec
            </a>
          </div>
        </div>
      </SettingsGroup>

      <SettingsGroup
        title="Personal API keys"
        description="Treat keys like passwords. A new key is shown once."
      >
        {!signedIn ? (
          <div className="px-5 py-4 sm:px-6">
            <InlineAlert tone="info">
              {readOnly
                ? "Demo mode is read-only. Sign in with a zone2 account to create API keys."
                : "Sign in with a zone2 account to create personal API keys."}
            </InlineAlert>
          </div>
        ) : (
          <div className="divide-y divide-outline">
            <form onSubmit={handleCreate} className="px-5 py-4 sm:px-6 sm:py-5">
              <label
                htmlFor="api-key-name"
                className="block text-sm font-medium text-on-surface"
              >
                Key name
              </label>
              <div className="mt-1.5 flex flex-col gap-2 sm:flex-row sm:items-center">
                <input
                  id="api-key-name"
                  name="name"
                  type="text"
                  autoComplete="off"
                  maxLength={60}
                  value={name}
                  onChange={(event) => {
                    setName(event.target.value);
                    setCreateError(null);
                  }}
                  placeholder="Garmin watch face"
                  disabled={creating}
                  className="h-10 w-full rounded-xl border border-outline bg-surface px-3 text-sm text-on-surface placeholder:text-muted focus-visible:outline-2 focus-visible:outline-offset-[-2px] focus-visible:outline-ring sm:max-w-sm"
                />
                <Button type="submit" disabled={creating} size="md">
                  {creating ? (
                    <LoaderCircle aria-hidden="true" className="size-4 animate-spin" />
                  ) : (
                    <Plus aria-hidden="true" className="size-4" strokeWidth={1.9} />
                  )}
                  {creating ? "Creating…" : "Create key"}
                </Button>
              </div>

              <fieldset className="mt-4">
                <legend className="text-sm font-medium text-on-surface">
                  Scopes
                </legend>
                <div className="mt-2 grid gap-2 sm:grid-cols-3">
                  {API_SCOPES.map((scope) => {
                    const meta = API_SCOPE_META[scope];
                    const checked = scopes.includes(scope);
                    return (
                      <label
                        key={scope}
                        className={cn(
                          "flex cursor-pointer items-start gap-2.5 rounded-xl border px-3 py-2.5 transition-colors",
                          checked
                            ? "border-outline-strong bg-surface-muted/60"
                            : "border-outline bg-surface hover:bg-surface-muted/40",
                        )}
                      >
                        <input
                          type="checkbox"
                          checked={checked}
                          onChange={() => toggleScope(scope)}
                          disabled={creating}
                          className="mt-0.5 size-4 shrink-0 accent-primary"
                        />
                        <span className="min-w-0">
                          <span className="block text-sm font-medium text-on-surface">
                            {meta.label}
                          </span>
                          <span className="mt-0.5 block font-mono text-[0.68rem] text-muted">
                            {scope}
                          </span>
                        </span>
                      </label>
                    );
                  })}
                </div>
              </fieldset>

              {createError ? (
                <InlineAlert tone="error" className="mt-3">
                  {createError}
                </InlineAlert>
              ) : null}
            </form>

            {created ? (
              <div className="px-5 py-4 sm:px-6 sm:py-5">
                <InlineAlert tone="success">
                  <div className="min-w-0">
                    <p className="font-medium text-on-surface">
                      Copy your new key now. It will not be shown again.
                    </p>
                    <p className="mt-0.5 break-words text-xs text-muted">
                      Key name: {created.name}
                    </p>
                    <div className="mt-2.5 flex flex-col gap-2 sm:flex-row sm:items-center">
                      <code className="block min-w-0 flex-1 select-all break-all rounded-lg border border-outline bg-surface px-2.5 py-2 font-mono text-xs text-on-surface">
                        {created.secret}
                      </code>
                      <div className="flex items-center gap-2">
                        <CopyButton value={created.secret} label="Copy key" />
                        <Button
                          variant="ghost"
                          size="sm"
                          onClick={() => setCreated(null)}
                        >
                          Done
                        </Button>
                      </div>
                    </div>
                  </div>
                </InlineAlert>
              </div>
            ) : null}

            {actionError ? (
              <div className="px-5 py-4 sm:px-6">
                <InlineAlert tone="error">{actionError}</InlineAlert>
              </div>
            ) : null}

            <div className="px-5 py-4 sm:px-6 sm:py-5">
              {query.isPending ? (
                <div
                  role="status"
                  className="flex items-center gap-2 text-sm text-muted"
                >
                  <LoaderCircle aria-hidden="true" className="size-4 animate-spin" />
                  Loading keys…
                </div>
              ) : query.isError ? (
                <InlineAlert tone="error">
                  <div>
                    <p>
                      {query.error instanceof Error
                        ? query.error.message
                        : "Could not load your API keys."}
                    </p>
                    <button
                      type="button"
                      onClick={() => void query.refetch()}
                      className="mt-2 inline-flex items-center gap-1 text-xs font-medium text-on-surface underline decoration-outline-strong underline-offset-4 hover:decoration-primary"
                    >
                      <RefreshCw aria-hidden="true" className="size-3" />
                      Try again
                    </button>
                  </div>
                </InlineAlert>
              ) : keys.length === 0 ? (
                <p className="text-sm text-muted">
                  No API keys yet. Create one above to read your data from a
                  script or app.
                </p>
              ) : (
                <ul className="divide-y divide-outline">
                  {keys.map((key) => {
                    const confirming = confirmingId === `key:${key.id}`;
                    const busy = revokingId === key.id;
                    return (
                      <li
                        key={key.id}
                        className="flex flex-col gap-3 py-3 first:pt-0 last:pb-0 sm:flex-row sm:items-start sm:justify-between"
                      >
                        <div className="min-w-0">
                          <p className="flex items-center gap-2 text-sm font-medium text-on-surface">
                            <KeyRound
                              aria-hidden="true"
                              className="size-3.5 shrink-0 text-muted"
                              strokeWidth={1.85}
                            />
                            <span className="min-w-0 break-words">{key.name}</span>
                          </p>
                          <p className="mt-1 text-xs text-muted">
                            <code className="font-mono text-on-surface">
                              {key.keyPrefix}…
                            </code>
                            {" · "}
                            Created {formatDate(key.createdAt)}
                            {" · "}
                            {formatLastUsed(key.lastUsedAt)}
                          </p>
                          {scopeBadges(key.scopes)}
                        </div>
                        <div className="flex shrink-0 items-center gap-2">
                          {confirming ? (
                            <>
                              <Button
                                variant="danger"
                                size="sm"
                                disabled={busy}
                                onClick={() =>
                                  void handleRevoke(
                                    `/api/account/api-keys/${key.id}`,
                                    key.id,
                                  )
                                }
                              >
                                {busy ? "Revoking…" : "Confirm revoke"}
                              </Button>
                              <Button
                                variant="ghost"
                                size="sm"
                                disabled={busy}
                                onClick={() => setConfirmingId(null)}
                              >
                                Keep
                              </Button>
                            </>
                          ) : (
                            <Button
                              variant="outline"
                              size="sm"
                              onClick={() => setConfirmingId(`key:${key.id}`)}
                            >
                              Revoke
                            </Button>
                          )}
                        </div>
                      </li>
                    );
                  })}
                </ul>
              )}
            </div>
          </div>
        )}
      </SettingsGroup>

      <SettingsGroup
        title="Connected apps"
        description="Apps you allowed to access your account."
      >
        <div className="px-5 py-4 sm:px-6 sm:py-5">
          {!signedIn ? (
            <p className="text-sm text-muted">
              Sign in with a zone2 account to see connected apps.
            </p>
          ) : query.isPending ? (
            <div role="status" className="flex items-center gap-2 text-sm text-muted">
              <LoaderCircle aria-hidden="true" className="size-4 animate-spin" />
              Loading apps…
            </div>
          ) : query.isError ? (
            <p className="text-sm text-muted">
              Could not load connected apps right now.
            </p>
          ) : apps.length === 0 ? (
            <p className="text-sm text-muted">
              No apps are connected to this account.
            </p>
          ) : (
            <ul className="divide-y divide-outline">
              {apps.map((app) => {
                const confirming = confirmingId === `app:${app.id}`;
                const busy = revokingId === app.id;
                return (
                  <li
                    key={app.id}
                    className="flex flex-col gap-3 py-3 first:pt-0 last:pb-0 sm:flex-row sm:items-start sm:justify-between"
                  >
                    <div className="min-w-0">
                      <p className="break-words text-sm font-medium text-on-surface">
                        {app.clientName}
                      </p>
                      <p className="mt-1 text-xs text-muted">
                        Connected {formatDate(app.createdAt)}
                      </p>
                      {scopeBadges(app.scopes)}
                    </div>
                    <div className="flex shrink-0 items-center gap-2">
                      {confirming ? (
                        <>
                          <Button
                            variant="danger"
                            size="sm"
                            disabled={busy}
                            onClick={() =>
                              void handleRevoke(
                                `/api/account/oauth-connections/${app.id}`,
                                app.id,
                              )
                            }
                          >
                            {busy ? "Revoking…" : "Confirm revoke"}
                          </Button>
                          <Button
                            variant="ghost"
                            size="sm"
                            disabled={busy}
                            onClick={() => setConfirmingId(null)}
                          >
                            Keep
                          </Button>
                        </>
                      ) : (
                        <Button
                          variant="outline"
                          size="sm"
                          onClick={() => setConfirmingId(`app:${app.id}`)}
                        >
                          Revoke access
                        </Button>
                      )}
                    </div>
                  </li>
                );
              })}
            </ul>
          )}
        </div>
      </SettingsGroup>

      <SettingsGroup
        title="Coming soon"
        description="New ways to connect your account."
      >
        <div className="px-5 py-4 sm:px-6">
          <ul role="list" className="list-none">
            <li className="flex min-w-0 items-start gap-2.5">
              <span
                aria-hidden="true"
                className="mt-px grid size-7 shrink-0 place-items-center rounded-md border border-outline bg-surface-muted text-muted"
              >
                <Plug className="size-3.5" strokeWidth={1.75} />
              </span>
              <span className="min-w-0">
                <span className="block text-[0.8125rem] font-medium leading-tight text-on-surface">
                  MCP
                </span>
                <span className="mt-0.5 block text-xs leading-snug text-muted">
                  Connect this MCP to any agent to access your data and ask
                  about your training.
                </span>
              </span>
            </li>
          </ul>
        </div>
      </SettingsGroup>
    </>
  );
}

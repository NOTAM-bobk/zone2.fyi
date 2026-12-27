"use client";

import { useEffect, useId, useRef, useState, type FormEvent } from "react";
import { Check, LoaderCircle, Search, UserPlus } from "lucide-react";
import { AthleteAvatar } from "@/components/app/athlete-avatar";
import { buttonClassName } from "@/components/ui/button";
import { InlineAlert } from "@/components/ui/inline-alert";
import { useCoachRequestAthlete } from "@/hooks/use-coach";
import { ApiClientError, apiJson } from "@/lib/api-client";
import type { CoachAthleteStatus } from "@/lib/coach/types";
import { cn } from "@/lib/utils";

export type FirstAthleteRequest = {
  publicId: string;
  name: string;
  status: CoachAthleteStatus;
};

type Person = {
  id: string;
  name: string;
  detail: string | null;
};

/**
 * Coach onboarding step: search public Zone2 accounts and send a coach request
 * to the first athlete, or type an exact public ID. Skipping is handled by the
 * onboarding footer so the rest of the flow stays the same.
 */
export function CoachFirstAthleteStep({
  requested,
  onRequested,
}: {
  requested: FirstAthleteRequest | null;
  onRequested: (athlete: FirstAthleteRequest | null) => void;
}) {
  const requestAthlete = useCoachRequestAthlete();
  const inputId = useId();
  const inputErrorId = useId();
  const inputRef = useRef<HTMLInputElement>(null);
  const [query, setQuery] = useState("");
  const [results, setResults] = useState<Person[]>([]);
  const [searching, setSearching] = useState(false);
  const [searchError, setSearchError] = useState<string | null>(null);
  const [fieldError, setFieldError] = useState<string | null>(null);
  const [formError, setFormError] = useState<string | null>(null);
  const [pendingId, setPendingId] = useState<string | null>(null);
  const [pendingSubmit, setPendingSubmit] = useState(false);
  const trimmed = query.trim();
  const busy = pendingSubmit || pendingId !== null;

  // Live search for public accounts. Errors stay quiet and point to the
  // exact public ID fallback that the request endpoint also accepts.
  useEffect(() => {
    if (requested || trimmed.length < 2) return;
    const controller = new AbortController();
    let active = true;
    const timer = window.setTimeout(() => {
      setSearching(true);
      setSearchError(null);
      void apiJson<{ people: Person[] }>(
        `/api/messages/mytempo/people?q=${encodeURIComponent(trimmed)}`,
        { signal: controller.signal },
      )
        .then((data) => {
          if (!active) return;
          setResults(data.people);
          setSearching(false);
        })
        .catch(() => {
          if (!active) return;
          setResults([]);
          setSearching(false);
          setSearchError("Search is unavailable. Enter the exact public ID instead.");
        });
    }, 280);
    return () => {
      active = false;
      controller.abort();
      window.clearTimeout(timer);
    };
  }, [requested, trimmed]);

  async function sendRequest(
    value: string,
    resultId: string | null,
    label?: string,
  ) {
    if (requestAthlete.isPending) return;
    setFieldError(null);
    setFormError(null);
    if (resultId) setPendingId(resultId);
    else setPendingSubmit(true);
    try {
      const result = await requestAthlete.mutateAsync(value);
      onRequested({
        publicId: result.athlete.publicId,
        name: label ?? result.athlete.name,
        status: result.status,
      });
    } catch (caught) {
      if (caught instanceof ApiClientError && caught.field === "athlete") {
        setFieldError(caught.message);
      } else {
        setFormError(
          caught instanceof Error
            ? caught.message
            : "Could not send the request. Try again.",
        );
      }
    } finally {
      setPendingId(null);
      setPendingSubmit(false);
    }
  }

  function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy) return;
    const value = query.trim();
    if (!value) {
      setFieldError("Enter a public name or public ID.");
      inputRef.current?.focus();
      return;
    }
    if (value.length > 80) {
      setFieldError("Keep the search to 80 characters or fewer.");
      return;
    }
    void sendRequest(value, null);
  }

  async function handleAddPerson(person: Person) {
    if (busy) return;
    await sendRequest(person.id, person.id, person.name);
  }

  if (requested) {
    return (
      <div
        role="status"
        className="mx-auto mt-6 w-full max-w-md rounded-2xl border border-[color-mix(in_oklab,var(--data)_30%,transparent)] bg-data-soft px-4 py-4 sm:px-5"
      >
        <div className="flex items-start gap-3">
          <span className="grid size-8 shrink-0 place-items-center rounded-full bg-secondary text-on-secondary">
            <Check aria-hidden="true" className="size-4" strokeWidth={2.4} />
          </span>
          <div className="min-w-0">
            <p className="text-[0.95rem] font-semibold text-on-surface">
              {requested.status === "accepted"
                ? `${requested.name} is in your athletes.`
                : `Request sent to ${requested.name}.`}
            </p>
            <p className="mt-1 text-xs leading-relaxed text-muted">
              {requested.status === "accepted"
                ? "You can plan activities for them from Athletes."
                : "They show up in Athletes when they accept."}
            </p>
            <button
              type="button"
              className={buttonClassName({
                variant: "outline",
                size: "sm",
                className: "mt-3",
              })}
              onClick={() => {
                onRequested(null);
                setQuery("");
                setResults([]);
                setSearching(false);
                setSearchError(null);
                setFieldError(null);
                setFormError(null);
                window.requestAnimationFrame(() => inputRef.current?.focus());
              }}
            >
              Add another athlete
            </button>
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="mx-auto mt-6 w-full max-w-md">
      <form onSubmit={handleSubmit} noValidate>
        <label htmlFor={inputId} className="sr-only">
          Athlete name or public ID
        </label>
        <div className="relative">
          <Search
            aria-hidden="true"
            className="pointer-events-none absolute left-4 top-1/2 size-[1.1rem] -translate-y-1/2 text-muted"
            strokeWidth={1.75}
          />
          <input
            ref={inputRef}
            id={inputId}
            name="athleteSearch"
            type="search"
            value={query}
            onChange={(event) => {
              const next = event.target.value;
              setQuery(next);
              setResults([]);
              setSearching(next.trim().length >= 2);
              setSearchError(null);
              setFieldError(null);
              setFormError(null);
            }}
            maxLength={80}
            autoComplete="off"
            autoCapitalize="none"
            spellCheck={false}
            placeholder="Search name or public ID"
            disabled={busy}
            aria-invalid={fieldError ? true : undefined}
            aria-describedby={fieldError ? inputErrorId : undefined}
            className={cn(
              "h-14 w-full rounded-2xl border bg-surface pl-11 pr-4 text-base text-on-surface placeholder:text-faint transition-[border-color,box-shadow] duration-150 focus:outline-none focus:ring-2 disabled:opacity-60",
              fieldError
                ? "border-error focus:border-error focus:ring-error/20"
                : "border-outline-strong focus:border-ring focus:ring-ring/50",
            )}
          />
        </div>
        {fieldError ? (
          <p
            id={inputErrorId}
            role="alert"
            className="mt-2 text-sm text-error"
          >
            {fieldError}
          </p>
        ) : null}
        <button
          type="submit"
          disabled={busy}
          className={buttonClassName({
            variant: "outline",
            size: "lg",
            className: "mt-2.5 h-12 w-full text-sm",
          })}
        >
          {pendingSubmit ? (
            <LoaderCircle
              aria-hidden="true"
              className="size-4 animate-spin motion-reduce:animate-none"
            />
          ) : (
            <UserPlus aria-hidden="true" className="size-4" strokeWidth={1.8} />
          )}
          {pendingSubmit ? "Sending..." : "Send request"}
        </button>
      </form>

      {formError ? (
        <InlineAlert tone="error" className="mt-3">
          {formError}
        </InlineAlert>
      ) : null}

      <div className="mt-3" aria-live="polite">
        {trimmed.length < 2 ? null : searching && results.length === 0 ? (
          <div
            aria-busy="true"
            aria-label="Searching athletes"
            className="space-y-2"
          >
            {[0, 1].map((item) => (
              <span
                key={item}
                className="skeleton block h-16 w-full rounded-2xl"
              />
            ))}
          </div>
        ) : results.length > 0 ? (
          <ul className="space-y-2" aria-label="Search results">
            {results.map((person) => {
              const adding = pendingId === person.id;
              return (
                <li key={person.id}>
                  <button
                    type="button"
                    onClick={() => void handleAddPerson(person)}
                    disabled={busy}
                    className="flex w-full items-center gap-3 rounded-2xl border border-outline bg-surface px-3.5 py-3 text-left transition-colors duration-150 hover:bg-surface-muted focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring disabled:opacity-60"
                  >
                    <AthleteAvatar
                      name={person.name}
                      seed={person.id}
                      size="sm"
                    />
                    <span className="min-w-0 flex-1">
                      <span className="block truncate text-[0.95rem] font-semibold text-on-surface">
                        {person.name}
                      </span>
                      <code className="mt-0.5 block truncate font-mono text-[0.7rem] tracking-wide text-muted">
                        {person.id}
                      </code>
                    </span>
                    <span className="inline-flex shrink-0 items-center gap-1.5 text-xs font-medium text-secondary">
                      {adding ? (
                        <LoaderCircle
                          aria-hidden="true"
                          className="size-3.5 animate-spin motion-reduce:animate-none"
                        />
                      ) : (
                        <UserPlus
                          aria-hidden="true"
                          className="size-3.5"
                          strokeWidth={1.9}
                        />
                      )}
                      {adding ? "Sending..." : "Add"}
                    </span>
                  </button>
                </li>
              );
            })}
          </ul>
        ) : searchError ? (
          <p className="rounded-2xl border border-outline bg-surface-muted/40 px-4 py-3 text-center text-xs leading-relaxed text-muted">
            {searchError}
          </p>
        ) : (
          <p className="px-2 text-center text-xs leading-relaxed text-muted">
            No match for &ldquo;{trimmed}&rdquo;. Check the spelling or use the
            public ID.
          </p>
        )}
      </div>
    </div>
  );
}

"use client";

import { useState, type FormEvent } from "react";
import { Flag, PencilLine } from "lucide-react";
import { Button } from "@/components/ui/button";
import { InlineAlert } from "@/components/ui/inline-alert";
import { inputClassName } from "@/components/ui/secret-input";
import { ToggleSwitch } from "@/components/ui/toggle-switch";
import { looksLikeCommuteRoute, type RouteEffort } from "@/lib/route-compare";
import {
  ROUTE_RULES_MAX_ACTIVITIES,
  ROUTE_RULES_NAME_MAX,
  type RouteRulesApplyResponse,
} from "@/lib/route-rules";

type RuleOutcome = {
  tone: "success" | "error" | "info";
  text: string;
};

function failureSuffix(failedCount: number, firstMessage?: string): string {
  if (failedCount === 0) return "";
  const base = ` ${failedCount} could not be changed.`;
  return firstMessage ? `${base} ${firstMessage}` : base;
}

/**
 * Route rules: mark a repeat route as a commute and rename its efforts on the
 * connected provider. Strava activities are reported back as failures because
 * Strava does not let apps change names or commute flags.
 */
export function RouteRulesPanel({
  routeId,
  routeName,
  efforts,
  commuteRoute,
  onSetCommuteRoute,
  onRenamed,
}: {
  routeId: string;
  routeName: string;
  efforts: readonly RouteEffort[];
  commuteRoute: boolean;
  onSetCommuteRoute: (routeId: string, commute: boolean) => void;
  onRenamed: (activityIds: readonly string[], name: string) => void;
}) {
  const [nameDraft, setNameDraft] = useState(routeName);
  const [busy, setBusy] = useState<"commute" | "rename" | null>(null);
  const [outcome, setOutcome] = useState<RuleOutcome | null>(null);
  const [offset, setOffset] = useState(0);

  const effortIds = efforts.map((effort) => effort.activityId);
  const totalEfforts = effortIds.length;
  // A shorter route resets paging to the newest efforts.
  const pageOffset = offset < totalEfforts ? offset : 0;
  const sentIds = effortIds.slice(
    pageOffset,
    pageOffset + ROUTE_RULES_MAX_ACTIVITIES,
  );
  const truncated = totalEfforts > ROUTE_RULES_MAX_ACTIVITIES;
  const hasOlder = pageOffset + ROUTE_RULES_MAX_ACTIVITIES < totalEfforts;
  const suggested = looksLikeCommuteRoute(efforts) && !commuteRoute;

  async function sendRules(body: {
    activityIds: string[];
    name?: string;
    commute?: boolean;
  }): Promise<RouteRulesApplyResponse | null> {
    try {
      const response = await fetch("/api/activities/route-rules", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
      });
      const payload = (await response.json().catch(() => null)) as
        | RouteRulesApplyResponse
        | { error?: { message?: string } }
        | null;
      if (!response.ok || !payload || !("ok" in payload)) {
        const message =
          payload && "error" in payload && payload.error?.message
            ? payload.error.message
            : "Could not apply the change. Try again.";
        setOutcome({ tone: "error", text: message });
        return null;
      }
      return payload;
    } catch {
      setOutcome({
        tone: "error",
        text: "Could not reach the server. Check your connection and try again.",
      });
      return null;
    }
  }

  async function handleCommuteToggle(next: boolean) {
    if (!next) {
      onSetCommuteRoute(routeId, false);
      setOutcome({
        tone: "info",
        text: "Commute route turned off. Commute flags already saved to activities stay as they are.",
      });
      return;
    }
    if (sentIds.length === 0) {
      onSetCommuteRoute(routeId, true);
      return;
    }
    setBusy("commute");
    setOutcome(null);
    const result = await sendRules({ activityIds: sentIds, commute: true });
    setBusy(null);
    if (!result) return;
    if (result.updated.length === 0) {
      // Keep the route unmarked when no activity could be flagged.
      setOutcome({
        tone: "error",
        text: `No efforts were flagged, so the route was not marked.${failureSuffix(
          result.failed.length,
          result.failed[0]?.message,
        )}`,
      });
      return;
    }
    onSetCommuteRoute(routeId, true);
    setOutcome({
      tone: result.failed.length > 0 ? "info" : "success",
      text: `Flagged ${result.updated.length} of ${sentIds.length} efforts as commutes.${failureSuffix(
        result.failed.length,
        result.failed[0]?.message,
      )}`,
    });
  }

  async function handleRename(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const name = nameDraft.trim();
    if (!name || sentIds.length === 0) return;
    setBusy("rename");
    setOutcome(null);
    const result = await sendRules({ activityIds: sentIds, name });
    setBusy(null);
    if (!result) return;
    if (result.updated.length > 0) onRenamed(result.updated, name);
    if (result.updated.length === 0) {
      setOutcome({
        tone: "error",
        text: `No efforts were renamed.${failureSuffix(
          result.failed.length,
          result.failed[0]?.message,
        )}`,
      });
      return;
    }
    setOutcome({
      tone: result.failed.length > 0 ? "info" : "success",
      text: `Renamed ${result.updated.length} of ${sentIds.length} efforts to “${name}”.${failureSuffix(
        result.failed.length,
        result.failed[0]?.message,
      )}`,
    });
  }

  return (
    <section
      aria-labelledby="route-rules-heading"
      className="rounded-2xl surface-3d p-5 shadow-panel sm:p-6"
    >
      <div className="flex items-start gap-3">
        <span className="grid size-10 shrink-0 place-items-center rounded-lg bg-surface-container text-muted">
          <Flag aria-hidden="true" className="size-5" strokeWidth={1.8} />
        </span>
        <div className="min-w-0">
          <h2
            id="route-rules-heading"
            className="text-sm font-semibold text-on-surface"
          >
            Route rules
          </h2>
          <p className="mt-0.5 text-xs leading-relaxed text-muted">
            Flag commutes and rename the activities on this route. Changes go
            to intervals.icu or your Garmin/Fitbit activity names. Strava does
            not let apps change activity names or commute flags.
          </p>
        </div>
      </div>

      <div className="mt-4 flex flex-wrap items-center justify-between gap-3 rounded-xl border border-outline px-4 py-3">
        <div className="min-w-0 flex-1 basis-56">
          <p
            id="route-rules-commute-label"
            className="text-sm font-medium text-on-surface"
          >
            Commute route
          </p>
          <p className="mt-0.5 text-xs leading-relaxed text-muted">
            {suggested
              ? "Most efforts start on a weekday in commute hours. "
              : ""}
            When on, efforts on this route are flagged as commutes.
          </p>
        </div>
        <ToggleSwitch
          labelledBy="route-rules-commute-label"
          checked={commuteRoute}
          disabled={busy !== null}
          onChange={(next) => void handleCommuteToggle(next)}
        />
      </div>

      <form
        onSubmit={handleRename}
        className="mt-4 flex flex-wrap items-end gap-2"
      >
        <label className="min-w-0 flex-1 basis-52">
          <span className="mb-1 block text-xs font-medium text-muted">
            Activity name for efforts
          </span>
          <input
            type="text"
            value={nameDraft}
            onChange={(event) => setNameDraft(event.target.value)}
            maxLength={ROUTE_RULES_NAME_MAX}
            placeholder="e.g. Morning commute"
            autoComplete="off"
            className={inputClassName(false, "h-9 text-sm")}
          />
        </label>
        <Button
          type="submit"
          size="sm"
          disabled={busy !== null || nameDraft.trim() === "" || sentIds.length === 0}
        >
          <PencilLine aria-hidden="true" className="size-3.5" />
          {busy === "rename" ? "Renaming…" : "Rename efforts"}
        </Button>
      </form>

      {truncated ? (
        <div className="mt-2 flex flex-wrap items-center justify-between gap-2">
          <p className="text-xs leading-relaxed text-muted">
            Efforts {pageOffset + 1}–{pageOffset + sentIds.length} of{" "}
            {totalEfforts}. Up to {ROUTE_RULES_MAX_ACTIVITIES} efforts are sent
            at a time.
          </p>
          <div className="flex shrink-0 items-center gap-1">
            {pageOffset > 0 ? (
              <Button
                type="button"
                variant="ghost"
                size="sm"
                disabled={busy !== null}
                onClick={() => setOffset(0)}
              >
                Newest efforts
              </Button>
            ) : null}
            {hasOlder ? (
              <Button
                type="button"
                variant="outline"
                size="sm"
                disabled={busy !== null}
                onClick={() =>
                  setOffset(pageOffset + ROUTE_RULES_MAX_ACTIVITIES)
                }
              >
                Next older efforts
              </Button>
            ) : null}
          </div>
        </div>
      ) : null}

      {outcome ? (
        <InlineAlert
          tone={
            outcome.tone === "error"
              ? "error"
              : outcome.tone === "success"
                ? "success"
                : "info"
          }
          className="mt-3"
        >
          {outcome.text}
        </InlineAlert>
      ) : null}
    </section>
  );
}

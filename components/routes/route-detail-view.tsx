"use client";

import { useMemo, useState, type FormEvent } from "react";
import Link from "next/link";
import {
  ArrowLeft,
  ChevronRight,
  Pencil,
  RefreshCw,
  Repeat2,
  X,
} from "lucide-react";
import { DataError } from "@/components/app/data-error";
import { RouteMonthChart } from "@/components/routes/route-month-chart";
import { RouteRulesPanel } from "@/components/routes/route-rules-panel";
import { Button } from "@/components/ui/button";
import { InlineAlert } from "@/components/ui/inline-alert";
import { LabGate } from "@/components/ui/lab-gate";
import { MascotBadge } from "@/components/ui/mascot";
import { inputClassName } from "@/components/ui/secret-input";
import { useRouteCompare } from "@/hooks/use-route-compare";
import { useTodayKey } from "@/hooks/use-today-key";
import { useUnitSystem } from "@/hooks/use-unit-system";
import { formatActivityDate } from "@/lib/calendar-format";
import {
  buildRouteEfforts,
  describeHeartRateDelta,
  describePaceDelta,
  summarizeRoute,
} from "@/lib/route-compare";
import { displayActivityName } from "@/lib/route-overrides";
import { formatDistance, formatPace } from "@/lib/units";
import { cn } from "@/lib/utils";

function StatCard({
  label,
  value,
  detail,
  subdetail,
}: {
  label: string;
  value: string;
  detail?: string;
  subdetail?: string;
}) {
  return (
    <div className="min-w-0 rounded-2xl surface-3d px-4 py-3.5 shadow-panel">
      <p className="text-xs font-medium text-muted">{label}</p>
      <p className="display-number tnum mt-1 break-words text-lg text-on-surface">
        {value}
      </p>
      {detail ? (
        <p className="tnum mt-0.5 break-words text-xs text-muted">{detail}</p>
      ) : null}
      {subdetail ? (
        <p className="mt-0.5 break-words text-xs text-muted">{subdetail}</p>
      ) : null}
    </div>
  );
}

/**
 * One repeat route: monthly pace and heart rate chart, best, latest, and
 * month-over-month change, plus every effort newest first.
 */
export function RouteDetailView({ routeId }: { routeId: string }) {
  const {
    routes,
    activities,
    isLoading,
    isError,
    error,
    isFetching,
    refetch,
    renameRoute,
    mergeRoutes,
    removeActivity,
    setRouteCommute,
    renameActivities,
    overrides,
  } = useRouteCompare();
  const unitSystem = useUnitSystem();
  const todayKey = useTodayKey();

  const [renaming, setRenaming] = useState(false);
  const [nameDraft, setNameDraft] = useState("");
  const [removingId, setRemovingId] = useState<string | null>(null);

  const route = routes.find((entry) => entry.id === routeId) ?? null;
  const commuteRoute = route
    ? overrides.commuteRoutes.includes(route.id)
    : false;
  const efforts = useMemo(
    () => (route ? buildRouteEfforts(activities, route.effortIds) : []),
    [route, activities],
  );
  const summary = useMemo(() => summarizeRoute(efforts), [efforts]);
  const otherRoutes = routes.filter(
    (entry) => entry.id !== routeId && entry.effortIds.length >= 2,
  );

  function startRename() {
    if (!route) return;
    setNameDraft(route.displayName);
    setRenaming(true);
  }

  function submitRename(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!route) return;
    renameRoute(route.id, nameDraft);
    setRenaming(false);
  }

  return (
    <div className="space-y-5 sm:space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <Link
          href="/routes"
          className="inline-flex items-center gap-1.5 rounded-md text-sm font-medium text-muted transition-colors hover:text-on-surface focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
        >
          <ArrowLeft aria-hidden="true" className="size-4" strokeWidth={1.8} />
          Repeat routes
        </Link>
        <Button
          variant="outline"
          size="sm"
          onClick={refetch}
          disabled={isFetching}
        >
          <RefreshCw
            aria-hidden="true"
            className={cn("size-3.5", isFetching && "animate-spin")}
            strokeWidth={1.8}
          />
          Refresh
        </Button>
      </div>

      {isLoading ? (
        <p
          role="status"
          className="rounded-2xl surface-3d px-4 py-6 text-sm text-muted shadow-panel"
        >
          Matching routes from your GPS tracks…
        </p>
      ) : isError ? (
        <DataError
          title="Could not load this route"
          error={error ?? new Error("Routes could not load.")}
          onRetry={refetch}
          isRetrying={isFetching}
        />
      ) : !route ? (
        <section
          aria-label="Route not found"
          className="flex flex-col items-center rounded-2xl surface-3d px-5 py-10 text-center shadow-panel sm:px-8"
        >
          <MascotBadge pose="oops" size={64} className="mb-4" />
          <h1 className="display-title text-[1.35rem] text-on-surface">
            Route not found
          </h1>
          <p className="mt-2 max-w-md text-sm leading-relaxed text-muted">
            This route has no efforts in the last year, or an effort was removed
            from it.
          </p>
          <div className="mt-5">
            <Link
              href="/routes"
              className="inline-flex h-9 items-center rounded-full border border-input bg-background px-4 text-[0.8125rem] font-medium text-on-surface shadow-xs transition-colors hover:bg-surface-container focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
            >
              All routes
            </Link>
          </div>
        </section>
      ) : (
        <>
          <section
            aria-labelledby="route-title"
            className="rounded-2xl surface-3d p-5 shadow-panel sm:p-6"
          >
            <div className="flex flex-wrap items-start justify-between gap-3">
              <div className="flex min-w-0 flex-1 basis-60 items-start gap-3">
                <span className="grid size-10 shrink-0 place-items-center rounded-lg bg-surface-container text-muted">
                  <Repeat2
                    aria-hidden="true"
                    className="size-5"
                    strokeWidth={1.8}
                  />
                </span>
                <div className="min-w-0">
                  <h1
                    id="route-title"
                    className="display-title break-words text-[1.5rem] text-on-surface sm:text-[1.7rem]"
                  >
                    {route.displayName}
                  </h1>
                  <p className="tnum mt-1 text-sm text-muted">
                    {formatDistance(route.distanceMeters, unitSystem)} ·{" "}
                    {efforts.length}{" "}
                    {efforts.length === 1 ? "effort" : "efforts"}
                  </p>
                </div>
              </div>
              {!renaming ? (
                <Button variant="outline" size="sm" onClick={startRename}>
                  <Pencil
                    aria-hidden="true"
                    className="size-3.5"
                    strokeWidth={1.8}
                  />
                  Rename
                </Button>
              ) : null}
            </div>

            {renaming ? (
              <form
                onSubmit={submitRename}
                className="mt-4 flex flex-wrap items-center gap-2"
              >
                <label htmlFor="route-detail-name" className="sr-only">
                  Route name
                </label>
                <input
                  id="route-detail-name"
                  type="text"
                  value={nameDraft}
                  onChange={(event) => setNameDraft(event.target.value)}
                  maxLength={80}
                  autoFocus
                  className={inputClassName(
                    false,
                    "h-9 min-w-0 flex-1 basis-48 text-sm",
                  )}
                />
                <Button
                  type="submit"
                  size="sm"
                  disabled={nameDraft.trim() === ""}
                >
                  Save name
                </Button>
                <Button
                  type="button"
                  variant="ghost"
                  size="sm"
                  onClick={() => setRenaming(false)}
                >
                  Cancel
                </Button>
              </form>
            ) : null}

            {otherRoutes.length > 0 ? (
              <div className="mt-4 flex flex-wrap items-center gap-2 border-t border-outline pt-4">
                <label
                  htmlFor="route-detail-merge"
                  className="text-xs font-medium text-muted"
                >
                  Merge this route into
                </label>
                <select
                  id="route-detail-merge"
                  value=""
                  onChange={(event) => {
                    const value = event.target.value;
                    if (value) mergeRoutes(route.id, value);
                  }}
                  className={inputClassName(
                    false,
                    "h-8 w-auto min-w-36 max-w-full py-0 text-xs",
                  )}
                >
                  <option value="">Choose a route…</option>
                  {otherRoutes.map((other) => (
                    <option key={other.id} value={other.id}>
                      {other.displayName}
                    </option>
                  ))}
                </select>
              </div>
            ) : null}
          </section>

          <LabGate feature="Route rules">
            <RouteRulesPanel
              routeId={route.id}
              routeName={route.displayName}
              efforts={efforts}
              commuteRoute={commuteRoute}
              onSetCommuteRoute={setRouteCommute}
              onRenamed={renameActivities}
            />
          </LabGate>

          {efforts.length < 2 ? (
            <InlineAlert tone="info">
              One effort so far on this route. More efforts on the same route
              are needed to compare month over month.
            </InlineAlert>
          ) : null}

          <section
            aria-label="Route summary"
            className="grid gap-3 sm:grid-cols-3"
          >
            <StatCard
              label="Best effort"
              value={
                summary.best
                  ? formatPace(summary.best.paceSecondsPerKm, unitSystem)
                  : "—"
              }
              detail={
                summary.best
                  ? formatActivityDate(
                      summary.best.date,
                      todayKey ?? summary.best.date,
                    )
                  : undefined
              }
            />
            <StatCard
              label="Latest effort"
              value={
                summary.latest
                  ? formatPace(summary.latest.paceSecondsPerKm, unitSystem)
                  : "—"
              }
              detail={
                summary.latest
                  ? [
                      formatActivityDate(
                        summary.latest.date,
                        todayKey ?? summary.latest.date,
                      ),
                      summary.latest.averageHeartRate !== null
                        ? `${Math.round(summary.latest.averageHeartRate)} bpm`
                        : null,
                    ]
                      .filter(Boolean)
                      .join(" · ")
                  : undefined
              }
            />
            <StatCard
              label="Change vs last month"
              value={
                summary.comparison
                  ? describePaceDelta(
                      summary.comparison.paceDeltaSecondsPerKm,
                      unitSystem,
                    )
                  : efforts.length < 2
                    ? "Needs more efforts"
                    : "No effort last month"
              }
              detail={
                summary.comparison
                  ? `${summary.comparison.previousMonth.label} → ${summary.comparison.latestMonth.label}`
                  : undefined
              }
              subdetail={
                summary.comparison
                  ? describeHeartRateDelta(summary.comparison.heartRateDelta)
                  : undefined
              }
            />
          </section>

          {efforts.length >= 2 ? (
            <section
              aria-labelledby="route-chart-heading"
              className="rounded-2xl surface-3d p-5 shadow-panel sm:p-6"
            >
              <h2
                id="route-chart-heading"
                className="text-sm font-semibold text-on-surface"
              >
                Pace and heart rate by month
              </h2>
              <p className="mt-0.5 text-xs text-muted">
                Monthly averages across this route.
              </p>
              <div className="mt-4">
                <RouteMonthChart
                  months={summary.months}
                  unitSystem={unitSystem}
                />
              </div>
            </section>
          ) : null}

          <section aria-labelledby="route-efforts-heading" className="space-y-2.5">
            <h2
              id="route-efforts-heading"
              className="text-sm font-semibold text-on-surface"
            >
              Efforts
            </h2>
            <ul className="divide-y divide-outline overflow-hidden rounded-2xl surface-3d shadow-panel">
              {efforts.map((effort) => {
                const confirming = removingId === effort.activityId;
                return (
                  <li
                    key={effort.activityId}
                    className="flex min-w-0 flex-wrap items-center gap-x-4 gap-y-2 px-4 py-3"
                  >
                    <div className="min-w-0 flex-1 basis-44">
                      <div className="flex flex-wrap items-center gap-2">
                        <Link
                          href={`/activities/${encodeURIComponent(effort.activityId)}`}
                          className="block break-words text-sm font-medium text-on-surface transition-colors hover:text-primary focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
                        >
                          {formatActivityDate(
                            effort.date,
                            todayKey ?? effort.date,
                          )}
                        </Link>
                        {commuteRoute ? (
                          <span className="rounded-full bg-data-soft px-2 py-0.5 text-[0.6875rem] font-medium text-on-surface">
                            Commute
                          </span>
                        ) : null}
                      </div>
                      <p className="tnum mt-0.5 text-xs text-muted">
                        {formatDistance(effort.distanceMeters, unitSystem)} ·{" "}
                        {displayActivityName(
                          overrides,
                          effort.activityId,
                          effort.name,
                        )}
                      </p>
                    </div>
                    <dl className="tnum flex shrink-0 items-center gap-4 text-xs">
                      <div className="min-w-0 text-right">
                        <dt className="text-muted">Pace</dt>
                        <dd className="mt-0.5 font-semibold text-on-surface">
                          {formatPace(effort.paceSecondsPerKm, unitSystem)}
                        </dd>
                      </div>
                      <div className="min-w-0 text-right">
                        <dt className="text-muted">Avg HR</dt>
                        <dd className="mt-0.5 font-semibold text-on-surface">
                          {effort.averageHeartRate !== null
                            ? `${Math.round(effort.averageHeartRate)} bpm`
                            : "—"}
                        </dd>
                      </div>
                    </dl>
                    {confirming ? (
                      <div className="ml-auto flex shrink-0 flex-wrap items-center gap-1.5">
                        <Button
                          variant="danger"
                          size="sm"
                          onClick={() => {
                            removeActivity(effort.activityId);
                            setRemovingId(null);
                          }}
                        >
                          Remove effort
                        </Button>
                        <Button
                          variant="ghost"
                          size="sm"
                          onClick={() => setRemovingId(null)}
                        >
                          Keep
                        </Button>
                      </div>
                    ) : (
                      <button
                        type="button"
                        onClick={() => setRemovingId(effort.activityId)}
                        aria-label={`Remove ${formatActivityDate(
                          effort.date,
                          todayKey ?? effort.date,
                        )} from this route`}
                        title="Remove this activity from the route"
                        className="ml-auto grid size-9 shrink-0 place-items-center rounded-lg text-muted transition-colors hover:bg-surface-muted hover:text-on-surface focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
                      >
                        <X aria-hidden="true" className="size-4" strokeWidth={1.9} />
                      </button>
                    )}
                  </li>
                );
              })}
            </ul>
            <p className="text-xs leading-relaxed text-muted">
              Wrong match? Remove the activity from this route. It stays out of
              route matching in this browser.
            </p>
            <div className="flex flex-wrap items-center gap-2">
              <Link
                href="/gear"
                className="inline-flex items-center gap-1 rounded-md text-xs font-medium text-secondary underline-offset-4 hover:underline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
              >
                Gear mileage
                <ChevronRight aria-hidden="true" className="size-3.5" />
              </Link>
            </div>
          </section>
        </>
      )}
    </div>
  );
}

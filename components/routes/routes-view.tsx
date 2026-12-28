"use client";

import { useMemo, useState, type FormEvent } from "react";
import Link from "next/link";
import { ChevronRight, Pencil, RefreshCw, Repeat2 } from "lucide-react";
import { DataError } from "@/components/app/data-error";
import { Button } from "@/components/ui/button";
import { InlineAlert } from "@/components/ui/inline-alert";
import { MascotBadge } from "@/components/ui/mascot";
import { inputClassName } from "@/components/ui/secret-input";
import { useRouteCompare } from "@/hooks/use-route-compare";
import { useTodayKey } from "@/hooks/use-today-key";
import { useUnitSystem } from "@/hooks/use-unit-system";
import { formatActivityDate } from "@/lib/calendar-format";
import {
  buildRouteEfforts,
  summarizeRoute,
  type RouteGroup,
} from "@/lib/route-compare";
import { formatDistance, formatPace } from "@/lib/units";
import { cn } from "@/lib/utils";

const SINGLE_EFFORT_LIMIT = 12;

function RouteRow({
  route,
  meta,
  renaming,
  onStartRename,
  onCancelRename,
  onRename,
  mergeOptions,
  onMerge,
}: {
  route: RouteGroup;
  meta: string;
  renaming: boolean;
  onStartRename: () => void;
  onCancelRename: () => void;
  onRename: (name: string) => void;
  mergeOptions: readonly RouteGroup[];
  onMerge: (intoId: string) => void;
}) {
  const [draft, setDraft] = useState(route.displayName);

  function startRename() {
    setDraft(route.displayName);
    onStartRename();
  }

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    onRename(draft);
  }

  const href = `/routes/${encodeURIComponent(route.id)}`;

  return (
    <li className="min-w-0 px-4 py-3.5">
      <div className="flex flex-wrap items-start gap-x-3 gap-y-2">
        <Link
          href={href}
          className="min-w-0 flex-1 basis-52 rounded-md focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
        >
          <span className="flex min-w-0 items-center gap-2">
            <span className="grid size-8 shrink-0 place-items-center rounded-lg bg-surface-container text-muted">
              <Repeat2 aria-hidden="true" className="size-4" strokeWidth={1.8} />
            </span>
            <span className="min-w-0">
              <span className="block break-words text-sm font-semibold text-on-surface">
                {route.displayName}
              </span>
              <span className="tnum mt-0.5 block text-xs text-muted">
                {meta}
              </span>
            </span>
          </span>
        </Link>

        {!renaming ? (
          <div className="flex shrink-0 flex-wrap items-center gap-1.5">
            <Button variant="ghost" size="sm" onClick={startRename}>
              <Pencil aria-hidden="true" className="size-3.5" strokeWidth={1.8} />
              Rename
            </Button>
            {mergeOptions.length > 0 ? (
              <>
                <label
                  htmlFor={`route-merge-${route.id}`}
                  className="sr-only"
                >
                  Merge {route.displayName} into another route
                </label>
                <select
                  id={`route-merge-${route.id}`}
                  value=""
                  onChange={(event) => {
                    const value = event.target.value;
                    if (value) onMerge(value);
                  }}
                  className={inputClassName(
                    false,
                    "h-8 w-auto min-w-32 max-w-full py-0 text-xs",
                  )}
                >
                  <option value="">Merge into…</option>
                  {mergeOptions.map((other) => (
                    <option key={other.id} value={other.id}>
                      {other.displayName}
                    </option>
                  ))}
                </select>
              </>
            ) : null}
          </div>
        ) : null}
      </div>

      {renaming ? (
        <form
          onSubmit={submit}
          className="mt-2.5 flex flex-wrap items-center gap-2"
        >
          <label htmlFor={`route-rename-${route.id}`} className="sr-only">
            Route name
          </label>
          <input
            id={`route-rename-${route.id}`}
            type="text"
            value={draft}
            onChange={(event) => setDraft(event.target.value)}
            maxLength={80}
            autoFocus
            className={inputClassName(false, "h-9 min-w-0 flex-1 basis-48 text-sm")}
          />
          <Button type="submit" size="sm" disabled={draft.trim() === ""}>
            Save name
          </Button>
          <Button type="button" variant="ghost" size="sm" onClick={onCancelRename}>
            Cancel
          </Button>
        </form>
      ) : null}
    </li>
  );
}

/**
 * Repeat route comparison overview: suggested routes grouped from GPS tracks,
 * with rename and merge, plus single-effort routes shown separately.
 */
export function RoutesView() {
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
  } = useRouteCompare();
  const unitSystem = useUnitSystem();
  const todayKey = useTodayKey();
  const [renamingId, setRenamingId] = useState<string | null>(null);

  const details = useMemo(() => {
    const map = new Map<
      string,
      { meta: string; effortCount: number }
    >();
    for (const route of routes) {
      const efforts = buildRouteEfforts(activities, route.effortIds);
      const summary = summarizeRoute(efforts);
      const parts = [
        formatDistance(route.distanceMeters, unitSystem),
        `${efforts.length} ${efforts.length === 1 ? "effort" : "efforts"}`,
      ];
      if (summary.latest) {
        parts.push(
          `last ${formatActivityDate(
            summary.latest.date,
            todayKey ?? summary.latest.date,
          )}`,
        );
      }
      if (summary.latest) {
        parts.push(formatPace(summary.latest.paceSecondsPerKm, unitSystem));
      }
      map.set(route.id, {
        meta: parts.join(" · "),
        effortCount: efforts.length,
      });
    }
    return map;
  }, [routes, activities, unitSystem, todayKey]);

  const multi = routes.filter((route) => (details.get(route.id)?.effortCount ?? 0) >= 2);
  const singles = routes.filter(
    (route) => (details.get(route.id)?.effortCount ?? 0) === 1,
  );

  return (
    <div className="space-y-5 sm:space-y-6">
      <section aria-labelledby="routes-heading" className="space-y-3">
        <div className="flex flex-wrap items-end justify-between gap-3">
          <div className="min-w-0">
            <h1
              id="routes-heading"
              className="display-title text-[1.5rem] text-on-surface sm:text-[1.7rem]"
            >
              Repeat routes
            </h1>
            <p className="mt-1 max-w-2xl text-sm leading-relaxed text-muted">
              Compare your efforts on the same loop, out-and-back, or hill
              repeat over time. Routes are matched from GPS tracks by start and
              end point, distance, and path. Treadmill and GPS-less activities
              are left out.
            </p>
          </div>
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
      </section>

      {isLoading ? (
        <p
          role="status"
          className="rounded-2xl surface-3d px-4 py-6 text-sm text-muted shadow-panel"
        >
          Matching routes from your GPS tracks…
        </p>
      ) : isError ? (
        <DataError
          title="Could not load routes"
          error={error ?? new Error("Routes could not load.")}
          onRetry={refetch}
          isRetrying={isFetching}
        />
      ) : routes.length === 0 ? (
        <section
          aria-label="No repeat routes yet"
          className="flex flex-col items-center rounded-2xl surface-3d px-5 py-10 text-center shadow-panel sm:px-8"
        >
          <MascotBadge pose="search" size={64} className="mb-4" />
          <h2 className="display-title text-[1.3rem] text-on-surface">
            No repeat routes yet
          </h2>
          <p className="mt-2 max-w-md text-sm leading-relaxed text-muted">
            Routes appear when two or more outdoor runs or rides with GPS follow
            the same path in the last year.
          </p>
        </section>
      ) : (
        <>
          {multi.length > 0 ? (
            <section
              aria-labelledby="suggested-routes-heading"
              className="space-y-2.5"
            >
              <div>
                <h2
                  id="suggested-routes-heading"
                  className="text-sm font-semibold text-on-surface"
                >
                  Suggested routes
                </h2>
                <p className="mt-0.5 text-xs text-muted">
                  Rename a route, or merge two routes that are the same loop
                  with a different name.
                </p>
              </div>
              <ul className="divide-y divide-outline overflow-hidden rounded-2xl surface-3d shadow-panel">
                {multi.map((route) => (
                  <RouteRow
                    key={route.id}
                    route={route}
                    meta={details.get(route.id)?.meta ?? ""}
                    renaming={renamingId === route.id}
                    onStartRename={() => setRenamingId(route.id)}
                    onCancelRename={() => setRenamingId(null)}
                    onRename={(name) => {
                      renameRoute(route.id, name);
                      setRenamingId(null);
                    }}
                    mergeOptions={multi.filter((other) => other.id !== route.id)}
                    onMerge={(intoId) => mergeRoutes(route.id, intoId)}
                  />
                ))}
              </ul>
            </section>
          ) : (
            <InlineAlert tone="info">
              No route has two efforts yet. Open a single effort below, or come
              back after you repeat a route.
            </InlineAlert>
          )}

          {singles.length > 0 ? (
            <section
              aria-labelledby="single-routes-heading"
              className="space-y-2.5"
            >
              <div>
                <h2
                  id="single-routes-heading"
                  className="text-sm font-semibold text-on-surface"
                >
                  Single efforts
                </h2>
                <p className="mt-0.5 text-xs text-muted">
                  One effort so far on these routes. More efforts are needed to
                  compare.
                </p>
              </div>
              <ul className="divide-y divide-outline overflow-hidden rounded-2xl surface-3d shadow-panel">
                {singles.slice(0, SINGLE_EFFORT_LIMIT).map((route) => (
                  <li key={route.id}>
                    <Link
                      href={`/routes/${encodeURIComponent(route.id)}`}
                      className="flex min-w-0 items-center gap-3 px-4 py-3 transition-colors duration-150 hover:bg-surface-muted/40 focus-visible:outline-2 focus-visible:outline-offset-[-2px] focus-visible:outline-ring"
                    >
                      <span className="min-w-0 flex-1">
                        <span className="block break-words text-sm font-medium text-on-surface">
                          {route.name}
                        </span>
                        <span className="tnum mt-0.5 block text-xs text-muted">
                          {details.get(route.id)?.meta ?? ""}
                        </span>
                      </span>
                      <ChevronRight
                        aria-hidden="true"
                        className="size-4 shrink-0 text-muted"
                        strokeWidth={1.8}
                      />
                    </Link>
                  </li>
                ))}
              </ul>
              {singles.length > SINGLE_EFFORT_LIMIT ? (
                <p className="text-xs text-muted">
                  Showing {SINGLE_EFFORT_LIMIT} of {singles.length} single
                  efforts.
                </p>
              ) : null}
            </section>
          ) : null}
        </>
      )}
    </div>
  );
}

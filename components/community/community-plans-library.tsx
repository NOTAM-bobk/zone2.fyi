"use client";

import { useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { Search, SlidersHorizontal } from "lucide-react";
import { CommunityPlanCard } from "@/components/community/community-plan-card";
import { Button, buttonClassName } from "@/components/ui/button";
import { InlineAlert } from "@/components/ui/inline-alert";
import { Mascot } from "@/components/ui/mascot";
import { Skeleton } from "@/components/ui/skeleton";
import { ApiClientError, apiJson } from "@/lib/api-client";
import {
  COMMUNITY_GOAL_OPTIONS,
  COMMUNITY_LEVEL_OPTIONS,
  COMMUNITY_SORT_OPTIONS,
  COMMUNITY_SPORT_OPTIONS,
  COMMUNITY_WEEK_FILTER_OPTIONS,
  EMPTY_COMMUNITY_PLAN_QUERY,
  type CommunityPlanQuery,
  type CommunityPlansListResponse,
  type CommunitySort,
  type CommunityWeekFilter,
} from "@/lib/community-plans";
import { cn } from "@/lib/utils";

const inputBase =
  "h-10 w-full min-w-0 rounded-lg border border-input bg-surface px-3 text-sm text-on-surface outline-none transition-colors duration-150 focus-visible:ring-[3px] focus-visible:ring-ring/50";

function queryString(query: CommunityPlanQuery): string {
  const params = new URLSearchParams();
  if (query.q.trim()) params.set("q", query.q.trim());
  if (query.sport !== "all") params.set("sport", query.sport);
  if (query.goal !== "all") params.set("goal", query.goal);
  if (query.weeks !== "all") params.set("weeks", query.weeks);
  if (query.level !== "all") params.set("level", query.level);
  if (query.sort !== "newest") params.set("sort", query.sort);
  const text = params.toString();
  return text ? `?${text}` : "";
}

function hasActiveFilters(query: CommunityPlanQuery): boolean {
  return (
    query.q.trim().length > 0 ||
    query.sport !== "all" ||
    query.goal !== "all" ||
    query.weeks !== "all" ||
    query.level !== "all"
  );
}

/**
 * Public community plan library: search by title, filter by sport, goal,
 * weeks, and level, and sort by newest, most copied, or recently updated.
 * Works without an account. Shown inside Planning and at /community/plans.
 */
export function CommunityPlansLibrary({
  onOpenMyPlans,
}: {
  /** When set, the sharing card switches to the My plans tab instead of navigating. */
  onOpenMyPlans?: () => void;
} = {}) {
  const [query, setQuery] = useState<CommunityPlanQuery>(
    EMPTY_COMMUNITY_PLAN_QUERY,
  );
  const [debouncedQ, setDebouncedQ] = useState("");
  const [plans, setPlans] = useState<CommunityPlansListResponse["plans"]>([]);
  const [loading, setLoading] = useState(true);
  const [demo, setDemo] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [reloadKey, setReloadKey] = useState(0);

  useEffect(() => {
    const timer = window.setTimeout(() => setDebouncedQ(query.q), 250);
    return () => window.clearTimeout(timer);
  }, [query.q]);

  const requestQuery = useMemo<CommunityPlanQuery>(
    () => ({ ...query, q: debouncedQ }),
    [query, debouncedQ],
  );

  useEffect(() => {
    const controller = new AbortController();
    let active = true;
    async function load() {
      setLoading(true);
      setError(null);
      try {
        const data = await apiJson<CommunityPlansListResponse>(
          `/api/community/plans${queryString(requestQuery)}`,
          { signal: controller.signal },
        );
        if (!active) return;
        setPlans(data.plans);
        setDemo(data.demo);
        setMessage(data.message ?? null);
      } catch (caught) {
        if (!active) return;
        if (caught instanceof DOMException && caught.name === "AbortError") {
          return;
        }
        setError(
          caught instanceof ApiClientError
            ? caught.message
            : "Could not load community plans. Try again.",
        );
      } finally {
        if (active) setLoading(false);
      }
    }
    void load();
    return () => {
      active = false;
      controller.abort();
    };
  }, [requestQuery, reloadKey]);

  function update<K extends keyof CommunityPlanQuery>(
    key: K,
    value: CommunityPlanQuery[K],
  ) {
    setQuery((current) => ({ ...current, [key]: value }));
  }

  function clearFilters() {
    setQuery({ ...EMPTY_COMMUNITY_PLAN_QUERY, sort: query.sort });
    setDebouncedQ("");
  }

  const filtersActive = hasActiveFilters(query);

  return (
    <div className="space-y-6">
      <header className="max-w-2xl">
        <h1 className="display-title text-balance text-2xl leading-tight text-on-surface sm:text-3xl">
          Community plans
        </h1>
        <p className="mt-2 text-sm leading-relaxed text-muted">
          Training plans shared by athletes. Copy any plan into your own
          Planning and edit it freely.
        </p>
      </header>

      <section
        aria-label="Find a plan"
        className="rounded-2xl surface-3d p-4 shadow-panel sm:p-5"
      >
        <div className="flex flex-col gap-3">
          <div className="relative">
            <label htmlFor="community-plan-search" className="sr-only">
              Search plan titles
            </label>
            <Search
              aria-hidden="true"
              className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-muted"
              strokeWidth={1.8}
            />
            <input
              id="community-plan-search"
              type="search"
              value={query.q}
              onChange={(event) => update("q", event.target.value)}
              placeholder="Search by title"
              autoComplete="off"
              maxLength={80}
              className={cn(inputBase, "pl-9")}
            />
          </div>
          <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-3 lg:grid-cols-5">
            <label className="min-w-0">
              <span className="mb-1 block text-[0.7rem] font-medium text-muted">
                Sport
              </span>
              <select
                value={query.sport}
                onChange={(event) =>
                  update(
                    "sport",
                    event.target.value as CommunityPlanQuery["sport"],
                  )
                }
                className={inputBase}
              >
                <option value="all">All sports</option>
                {COMMUNITY_SPORT_OPTIONS.map((option) => (
                  <option key={option.value} value={option.value}>
                    {option.label}
                  </option>
                ))}
              </select>
            </label>
            <label className="min-w-0">
              <span className="mb-1 block text-[0.7rem] font-medium text-muted">
                Goal distance or event
              </span>
              <select
                value={query.goal}
                onChange={(event) =>
                  update("goal", event.target.value as CommunityPlanQuery["goal"])
                }
                className={inputBase}
              >
                <option value="all">Any goal</option>
                {COMMUNITY_GOAL_OPTIONS.map((option) => (
                  <option key={option.value} value={option.value}>
                    {option.label}
                  </option>
                ))}
              </select>
            </label>
            <label className="min-w-0">
              <span className="mb-1 block text-[0.7rem] font-medium text-muted">
                Length
              </span>
              <select
                value={query.weeks}
                onChange={(event) =>
                  update("weeks", event.target.value as CommunityWeekFilter)
                }
                className={inputBase}
              >
                {COMMUNITY_WEEK_FILTER_OPTIONS.map((option) => (
                  <option key={option.value} value={option.value}>
                    {option.label}
                  </option>
                ))}
              </select>
            </label>
            <label className="min-w-0">
              <span className="mb-1 block text-[0.7rem] font-medium text-muted">
                Level
              </span>
              <select
                value={query.level}
                onChange={(event) =>
                  update(
                    "level",
                    event.target.value as CommunityPlanQuery["level"],
                  )
                }
                className={inputBase}
              >
                <option value="all">Any level</option>
                {COMMUNITY_LEVEL_OPTIONS.map((option) => (
                  <option key={option.value} value={option.value}>
                    {option.label}
                  </option>
                ))}
              </select>
            </label>
            <label className="min-w-0">
              <span className="mb-1 flex items-center gap-1 text-[0.7rem] font-medium text-muted">
                <SlidersHorizontal
                  aria-hidden="true"
                  className="size-3.5"
                  strokeWidth={1.8}
                />
                Sort
              </span>
              <select
                value={query.sort}
                onChange={(event) =>
                  update("sort", event.target.value as CommunitySort)
                }
                className={inputBase}
              >
                {COMMUNITY_SORT_OPTIONS.map((option) => (
                  <option key={option.value} value={option.value}>
                    {option.label}
                  </option>
                ))}
              </select>
            </label>
          </div>
          <div className="flex flex-wrap items-center justify-between gap-2">
            <p className="tnum text-xs text-muted" role="status">
              {loading
                ? "Loading plans..."
                : demo
                  ? `${plans.length} sample ${plans.length === 1 ? "plan" : "plans"}`
                  : `${plans.length} ${plans.length === 1 ? "plan" : "plans"}`}
            </p>
            {filtersActive ? (
              <Button variant="ghost" size="sm" onClick={clearFilters}>
                Clear filters
              </Button>
            ) : null}
          </div>
        </div>
      </section>

      {error ? (
        <InlineAlert tone="error">
          <p>{error}</p>
          <button
            type="button"
            onClick={() => setReloadKey((value) => value + 1)}
            className="mt-1 font-medium underline underline-offset-4"
          >
            Try again
          </button>
        </InlineAlert>
      ) : null}

      {message ? <InlineAlert tone="info">{message}</InlineAlert> : null}

      {loading && plans.length === 0 ? (
        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
          {[0, 1, 2].map((item) => (
            <div
              key={item}
              className="rounded-2xl surface-3d p-5 shadow-panel"
              aria-hidden="true"
            >
              <Skeleton className="h-10 w-full" rounded="lg" />
              <Skeleton className="mt-4 h-4 w-3/4" rounded="md" />
              <Skeleton className="mt-2 h-4 w-1/2" rounded="md" />
              <Skeleton className="mt-5 h-16 w-full" rounded="lg" />
            </div>
          ))}
        </div>
      ) : plans.length > 0 ? (
        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
          {plans.map((plan) => (
            <CommunityPlanCard key={plan.id} plan={plan} />
          ))}
        </div>
      ) : !loading && !error ? (
        <div className="rounded-2xl surface-3d px-5 py-10 text-center shadow-panel">
          <Mascot bare pose="search" size={72} className="mx-auto" />
          <h2 className="mt-3 text-base font-semibold text-on-surface">
            No plans match these filters
          </h2>
          <p className="mx-auto mt-1 max-w-sm text-sm leading-relaxed text-muted">
            Try a different sport or goal, or clear the filters to see every
            published plan.
          </p>
          {filtersActive ? (
            <Button
              variant="outline"
              size="sm"
              className="mt-4"
              onClick={clearFilters}
            >
              Clear filters
            </Button>
          ) : null}
        </div>
      ) : null}

      <div className="rounded-2xl surface-3d p-5 shadow-panel sm:flex sm:items-center sm:justify-between sm:gap-4">
        <div className="min-w-0">
          <h2 className="text-sm font-semibold text-on-surface">
            Share a plan of your own
          </h2>
          <p className="mt-1 text-sm leading-relaxed text-muted">
            {onOpenMyPlans
              ? "Publish from My plans to share your weeks with other athletes. You choose what to share and can unpublish at any time."
              : "Publish from Planning to share your weeks with other athletes. You choose what to share and can unpublish at any time."}
          </p>
        </div>
        {onOpenMyPlans ? (
          <button
            type="button"
            onClick={onOpenMyPlans}
            className={cn(
              buttonClassName({ variant: "outline", size: "md" }),
              "mt-3 sm:mt-0",
            )}
          >
            Open My plans
          </button>
        ) : (
          <Link
            href="/planning?tab=plans"
            className={cn(buttonClassName({ variant: "outline", size: "md" }), "mt-3 sm:mt-0")}
          >
            Open Planning
          </Link>
        )}
      </div>
    </div>
  );
}

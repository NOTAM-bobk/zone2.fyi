"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useEffect, useState } from "react";
import { ScrollEdgeMask } from "@/components/ui/scroll-edge-mask";
import {
  slidingIndicatorClassName,
  useSlidingIndicator,
} from "@/components/ui/pill-tabs";
import { useHideOnScrollDown } from "@/hooks/use-hide-on-scroll";
import { useScrollEdges } from "@/hooks/use-scroll-edges";
import { cn } from "@/lib/utils";

const TABS = [
  {
    href: "/activities",
    label: "All activities",
    isActive: (path: string) =>
      path === "/activities" ||
      (path.startsWith("/activities/") &&
        !path.startsWith("/activities/files") &&
        !path.startsWith("/activities/saved") &&
        !path.startsWith("/activities/archive") &&
        !path.startsWith("/activities/overlay") &&
        !path.startsWith("/activities/metrics")),
  },
  {
    href: "/activities/saved",
    label: "Saved activities",
    isActive: (path: string) =>
      path === "/activities/saved" || path.startsWith("/activities/saved/"),
  },
  {
    href: "/activities/files",
    label: "Activity files",
    isActive: (path: string) =>
      path === "/activities/files" || path.startsWith("/activities/files/"),
  },
  {
    href: "/activities/archive",
    label: "Strava archive",
    isActive: (path: string) =>
      path === "/activities/archive" ||
      path.startsWith("/activities/archive/"),
  },
  {
    href: "/activities/overlay",
    label: "Compare",
    isActive: (path: string) =>
      path === "/activities/overlay" || path.startsWith("/activities/overlay/"),
  },
  {
    href: "/activities/metrics",
    label: "Custom metrics",
    isActive: (path: string) =>
      path === "/activities/metrics" || path.startsWith("/activities/metrics/"),
  },
] as const;

const TAB_IDS = TABS.map((tab) => tab.href);

/**
 * Switch between provider activities, saved activities, the file library,
 * Strava archive, Compare, and custom metrics. The shell renders it above the
 * activity pages so it stays mounted while the content below loads. It sticks
 * to the top of the viewport and slides away while scrolling down.
 */
export function ActivityFilesTabs() {
  const pathname = usePathname();
  const path =
    pathname.length > 1 && pathname.endsWith("/")
      ? pathname.slice(0, -1)
      : pathname;
  // Start the pill moving toward the clicked tab before the route updates.
  const [pendingNav, setPendingNav] = useState<{
    path: string;
    href: string;
  } | null>(null);
  const routedHref =
    TABS.find((tab) => tab.isActive(path))?.href ?? "/activities";
  // Clear optimistic state as soon as the route commits. Resetting during
  // render keeps browser Back from reviving an old pending highlight.
  if (pendingNav && pendingNav.path !== path) {
    setPendingNav(null);
  }
  useEffect(() => {
    if (!pendingNav) return;
    // A failed or cancelled navigation must not leave the highlight stuck.
    const timer = window.setTimeout(() => setPendingNav(null), 5000);
    return () => window.clearTimeout(timer);
  }, [pendingNav]);
  const pendingHref =
    pendingNav && pendingNav.path === path ? pendingNav.href : null;
  const activeHref = pendingHref ?? routedHref;

  const hidden = useHideOnScrollDown();
  const {
    ref: scrollerRef,
    edges,
    onScroll,
    revealActive,
  } = useScrollEdges<HTMLDivElement>(activeHref);
  useEffect(() => {
    revealActive('[aria-current="page"]');
  }, [activeHref, revealActive]);
  const { trackRef, indicatorRef, itemRefs } = useSlidingIndicator(
    activeHref,
    TAB_IDS,
  );

  return (
    <div
      aria-hidden={hidden || undefined}
      inert={hidden || undefined}
      className={cn(
        // `mb-0` keeps the page column's space-y margin off this wrapper, and
        // the bottom padding sets the gap to the page content below.
        "sticky top-0 z-30 -mx-4 -mt-3 mb-0 bg-background px-4 pb-5 pt-3 transition-[transform,opacity] duration-200 ease-out motion-reduce:transition-none sm:-mx-6 sm:-mt-4 sm:px-6 sm:pb-6 sm:pt-4 md:-mx-8 md:px-8",
        hidden && "pointer-events-none -translate-y-full opacity-0",
      )}
    >
      <nav aria-label="Activity views">
        <div className="relative min-w-0 max-w-full">
          <div
            ref={scrollerRef}
            onScroll={onScroll}
            className="scrollbar-none inline-flex max-w-full items-center overflow-x-auto rounded-2xl surface-3d p-1 shadow-panel"
          >
            <div ref={trackRef} className="relative flex items-center gap-1">
              <span
                ref={indicatorRef}
                aria-hidden="true"
                className={cn(
                  "top-0 rounded-lg bg-on-surface shadow-panel",
                  slidingIndicatorClassName,
                )}
              />
              {TABS.map((tab) => {
                const active = tab.href === activeHref;
                return (
                  <Link
                    key={tab.href}
                    ref={(node) => {
                      itemRefs.current[tab.href] = node;
                    }}
                    href={tab.href}
                    aria-current={active ? "page" : undefined}
                    onClick={(event) => {
                      if (
                        event.defaultPrevented ||
                        event.button !== 0 ||
                        event.metaKey ||
                        event.ctrlKey ||
                        event.shiftKey ||
                        event.altKey
                      ) {
                        return;
                      }
                      if (tab.href !== routedHref) {
                        setPendingNav({ path, href: tab.href });
                      }
                    }}
                    className={cn(
                      "relative z-10 inline-flex h-9 shrink-0 items-center rounded-lg px-3 text-[0.8125rem] font-medium transition-colors duration-150 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring sm:h-8",
                      active
                        ? "font-semibold text-surface"
                        : "text-muted hover:bg-surface-muted hover:text-on-surface",
                    )}
                  >
                    {tab.label}
                  </Link>
                );
              })}
            </div>
          </div>
          <ScrollEdgeMask edges={edges} tone="surface" radius="2xl" />
        </div>
      </nav>
    </div>
  );
}

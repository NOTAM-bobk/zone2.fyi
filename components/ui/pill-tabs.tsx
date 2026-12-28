"use client";

import { useEffect, useLayoutEffect, useRef, type KeyboardEvent } from "react";
import type { LucideIcon } from "lucide-react";
import { ScrollEdgeMask } from "@/components/ui/scroll-edge-mask";
import { useScrollEdges } from "@/hooks/use-scroll-edges";
import { cn } from "@/lib/utils";

const useIsomorphicLayoutEffect =
  typeof window === "undefined" ? useEffect : useLayoutEffect;

/** Shared motion classes for a sliding tab indicator. */
export const slidingIndicatorClassName =
  "pointer-events-none absolute left-0 z-0 opacity-0 data-[ready=true]:transition-[transform,width,height,opacity] data-[ready=true]:duration-300 data-[ready=true]:ease-[cubic-bezier(0.22,1,0.36,1)] motion-reduce:transition-none";

/**
 * Keep an absolutely positioned indicator under the active item. The first
 * placement is instant; later changes animate with a transform transition so
 * the indicator moves left or right toward the clicked tab.
 *
 * `initialFromId` is for bars that remount on selection (for example, two
 * inboxes with separate headers). On mount, the indicator starts under that
 * item, then slides to the active one in the click direction.
 */
export function useSlidingIndicator(
  activeId: string | null,
  itemIds: readonly string[],
  options: {
    matchHeight?: boolean;
    initialFromId?: string | null;
  } = {},
) {
  const { matchHeight = true, initialFromId = null } = options;
  const trackRef = useRef<HTMLDivElement>(null);
  const indicatorRef = useRef<HTMLSpanElement>(null);
  const itemRefs = useRef<Record<string, HTMLElement | null>>({});
  const previousIndexRef = useRef<number | null>(null);
  const initialFromRef = useRef(initialFromId);
  const activeIndex = activeId ? itemIds.indexOf(activeId) : -1;
  const idsKey = itemIds.join("\u0000");

  useIsomorphicLayoutEffect(() => {
    const track = trackRef.current;
    const indicator = indicatorRef.current;
    if (!track || !indicator) return;
    const ids = idsKey ? idsKey.split("\u0000") : [];
    const active = activeId ? itemRefs.current[activeId] : null;
    if (!active) {
      indicator.style.opacity = "0";
      return;
    }

    let frame = 0;
    let slideFrame = 0;
    const fromId = initialFromRef.current;
    const initialFromIndex = fromId ? ids.indexOf(fromId) : -1;
    let pendingFromIndex =
      indicator.dataset.ready !== "true" &&
      initialFromIndex >= 0 &&
      initialFromIndex !== activeIndex &&
      itemRefs.current[fromId ?? ""]
        ? initialFromIndex
        : null;

    const setGeometry = (item: HTMLElement): boolean => {
      const trackRect = track.getBoundingClientRect();
      const itemRect = item.getBoundingClientRect();
      // A hidden tab bar has no width. Wait until it is visible.
      if (itemRect.width <= 0) return false;
      // Absolute children sit inside the track's border, not on it.
      const left = itemRect.left - trackRect.left - track.clientLeft;
      const top = itemRect.top - trackRect.top - track.clientTop;
      indicator.style.width = `${itemRect.width}px`;
      if (matchHeight) indicator.style.height = `${itemRect.height}px`;
      indicator.style.transform = `translate3d(${left}px, ${
        matchHeight ? top : 0
      }px, 0)`;
      indicator.style.opacity = "1";
      return true;
    };

    const place = () => {
      const activeItem = activeId ? itemRefs.current[activeId] : null;
      if (!activeItem || activeItem.getBoundingClientRect().width <= 0) {
        return;
      }
      const previousIndex = previousIndexRef.current;
      if (previousIndex !== null && previousIndex !== activeIndex) {
        indicator.dataset.direction =
          activeIndex > previousIndex ? "right" : "left";
      }
      if (!setGeometry(activeItem)) return;
      previousIndexRef.current = activeIndex;
    };

    if (indicator.dataset.ready !== "true") {
      const fromItem =
        pendingFromIndex !== null
          ? itemRefs.current[ids[pendingFromIndex] ?? ""]
          : null;
      if (pendingFromIndex !== null && fromItem && setGeometry(fromItem)) {
        // Stage under the previous tab, turn the transition on, then move to
        // the active tab so the pill slides in the click direction.
        indicator.dataset.direction =
          activeIndex > pendingFromIndex ? "right" : "left";
        previousIndexRef.current = pendingFromIndex;
        frame = window.requestAnimationFrame(() => {
          indicator.dataset.ready = "true";
          pendingFromIndex = null;
          slideFrame = window.requestAnimationFrame(place);
        });
      } else {
        place();
        // Turn on the transition after the first placement so the indicator
        // does not fly in from the start of the bar on mount.
        frame = window.requestAnimationFrame(() => {
          indicator.dataset.ready = "true";
        });
      }
    } else {
      place();
    }

    const observer =
      typeof ResizeObserver === "undefined"
        ? null
        : new ResizeObserver(() => {
            if (
              indicator.dataset.ready !== "true" &&
              pendingFromIndex !== null
            ) {
              const fromItem = itemRefs.current[ids[pendingFromIndex] ?? ""];
              if (fromItem && setGeometry(fromItem)) return;
            }
            place();
          });
    if (observer) {
      observer.observe(track);
      for (const id of ids) {
        const item = itemRefs.current[id];
        if (item) observer.observe(item);
      }
    }
    return () => {
      if (frame) window.cancelAnimationFrame(frame);
      if (slideFrame) window.cancelAnimationFrame(slideFrame);
      observer?.disconnect();
    };
  }, [activeId, activeIndex, idsKey, matchHeight]);

  return { trackRef, indicatorRef, itemRefs };
}

export type PillTabItem<T extends string = string> = {
  id: T;
  label: string;
  icon?: LucideIcon;
};

/**
 * Pill tab row used at the top of Planning, Fitness, Automation, and the
 * Coach workout library. The active pill slides between tabs in the click
 * direction. On phones the row scrolls sideways and frosts the cut-off edges;
 * from sm up it wraps.
 */
export function PillTabBar<T extends string>({
  items,
  value,
  onChange,
  ariaLabel,
  idPrefix,
  panelIdPrefix,
  className,
}: {
  items: readonly PillTabItem<T>[];
  value: T;
  onChange: (value: T) => void;
  ariaLabel: string;
  idPrefix: string;
  panelIdPrefix: string;
  className?: string;
}) {
  const tabRefs = useRef<Record<string, HTMLButtonElement | null>>({});
  const {
    ref: scrollerRef,
    edges,
    onScroll,
    revealActive,
  } = useScrollEdges<HTMLDivElement>(value);
  useEffect(() => {
    revealActive('[role="tab"][aria-selected="true"]');
  }, [revealActive, value]);
  const { trackRef, indicatorRef, itemRefs } = useSlidingIndicator(
    value,
    items.map((item) => item.id),
  );

  function handleKeyDown(event: KeyboardEvent<HTMLButtonElement>) {
    const order = items.map((item) => item.id);
    const current = order.indexOf(value);
    let next = current;
    if (event.key === "ArrowRight") next = (current + 1) % order.length;
    else if (event.key === "ArrowLeft")
      next = (current - 1 + order.length) % order.length;
    else if (event.key === "Home") next = 0;
    else if (event.key === "End") next = order.length - 1;
    else return;
    event.preventDefault();
    const nextValue = order[next];
    if (!nextValue) return;
    onChange(nextValue);
    tabRefs.current[nextValue]?.focus();
  }

  return (
    <div className={cn("relative min-w-0 max-w-full", className)}>
      <div
        ref={scrollerRef}
        role="tablist"
        aria-label={ariaLabel}
        onScroll={onScroll}
        className="scrollbar-none inline-flex max-w-full items-center overflow-x-auto rounded-2xl surface-3d p-1 shadow-panel sm:overflow-visible"
      >
        <div
          ref={trackRef}
          className="relative flex items-center gap-1 sm:min-w-0 sm:max-w-full sm:flex-wrap"
        >
          <span
            ref={indicatorRef}
            aria-hidden="true"
            className={cn(
              "top-0 rounded-lg bg-on-surface shadow-panel",
              slidingIndicatorClassName,
            )}
          />
          {items.map((item) => {
            const active = item.id === value;
            const Icon = item.icon;
            return (
              <button
                key={item.id}
                ref={(node) => {
                  tabRefs.current[item.id] = node;
                  itemRefs.current[item.id] = node;
                }}
                id={`${idPrefix}-${item.id}`}
                type="button"
                role="tab"
                aria-selected={active}
                aria-controls={`${panelIdPrefix}-${item.id}`}
                tabIndex={active ? 0 : -1}
                onClick={() => onChange(item.id)}
                onKeyDown={handleKeyDown}
                className={cn(
                  "relative z-10 inline-flex h-9 shrink-0 items-center gap-1.5 rounded-lg px-3 text-[0.8125rem] font-medium transition-colors duration-150 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring sm:h-8",
                  active
                    ? "font-semibold text-surface"
                    : "text-muted hover:bg-surface-muted hover:text-on-surface",
                )}
              >
                {Icon ? (
                  <Icon
                    aria-hidden="true"
                    className="size-3.5 shrink-0"
                    strokeWidth={1.9}
                  />
                ) : null}
                {item.label}
              </button>
            );
          })}
        </div>
      </div>
      <ScrollEdgeMask
        edges={edges}
        tone="surface"
        radius="2xl"
        className="sm:hidden"
      />
    </div>
  );
}

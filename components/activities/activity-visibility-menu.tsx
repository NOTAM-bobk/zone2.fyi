"use client";

import {
  useCallback,
  useEffect,
  useId,
  useRef,
  useState,
  type KeyboardEvent as ReactKeyboardEvent,
} from "react";
import {
  Check,
  ChevronDown,
  Copy,
  Globe,
  LoaderCircle,
  Lock,
  Users,
} from "lucide-react";
import { usePreferences } from "@/components/providers/preferences-provider";
import { useUnitSystem } from "@/hooks/use-unit-system";
import { buttonClassName } from "@/components/ui/button";
import {
  activityVisibilityLabel,
  ACTIVITY_VISIBILITY_OPTIONS,
  type ActivityShareSummary,
  type ActivityVisibility,
} from "@/lib/activity-visibility";
import type { ActivityDetail } from "@/lib/intervals/types";
import { cn } from "@/lib/utils";
import {
  useActivityVisibility,
  useSaveActivityVisibility,
} from "@/hooks/use-activity-visibility";

const MENU_WIDTH = 288;
const VIEWPORT_GAP = 8;

function bounded(value: number | null | undefined, max: number): number | null {
  if (typeof value !== "number" || !Number.isFinite(value)) return null;
  return Math.min(Math.max(0, value), max);
}

function VisibilityIcon({
  visibility,
  className,
}: {
  visibility: ActivityVisibility;
  className?: string;
}) {
  if (visibility === "self") {
    return <Lock aria-hidden="true" className={className} />;
  }
  if (visibility === "link") {
    return <Globe aria-hidden="true" className={className} />;
  }
  return <Users aria-hidden="true" className={className} />;
}

async function copyText(text: string): Promise<boolean> {
  try {
    if (!navigator.clipboard?.writeText) return false;
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    return false;
  }
}

/**
 * Visibility control at the top of an activity page. It shows who can see the
 * activity and opens a menu with "Just me", "Me and coach", and "Anyone with
 * link". Until the athlete picks a choice, the activity follows the Settings
 * default. "Anyone with link" also offers a public summary link to copy.
 */
export function ActivityVisibilityMenu({
  activityId,
  detail,
  activityName,
  activityDate,
  readOnly = false,
}: {
  activityId: string;
  detail: ActivityDetail | null;
  activityName: string;
  activityDate: string;
  readOnly?: boolean;
}) {
  const { preferences } = usePreferences();
  const units = useUnitSystem();
  const defaultVisibility = preferences.defaultActivityVisibility;
  const visibilityQuery = useActivityVisibility(activityId, !readOnly);
  const saveVisibility = useSaveActivityVisibility(activityId);

  const [open, setOpen] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);
  const [position, setPosition] = useState<{ top: number; left: number } | null>(
    null,
  );
  const rootRef = useRef<HTMLDivElement>(null);
  const buttonRef = useRef<HTMLButtonElement>(null);
  const menuRef = useRef<HTMLDivElement>(null);
  const menuId = useId();

  const saved = visibilityQuery.data?.visibility ?? null;
  const current: ActivityVisibility = saved ?? defaultVisibility;
  const available = visibilityQuery.data?.available !== false;
  const unavailableMessage =
    visibilityQuery.data?.message ??
    (visibilityQuery.isError
      ? "Could not load who can see this activity. Try again in a moment."
      : "Visibility needs a zone2 account. Sign in to choose who can see this activity.");
  const sharePath =
    current === "link" ? (visibilityQuery.data?.sharePath ?? null) : null;
  const busy = saveVisibility.isPending;
  const loading = !readOnly && visibilityQuery.isPending;

  const closeMenu = useCallback((returnFocus: boolean) => {
    setOpen(false);
    setPosition(null);
    if (returnFocus) buttonRef.current?.focus();
  }, []);

  // The menu uses fixed positioning so it stays inside the viewport on small
  // screens, where the header controls wrap to the left edge.
  const openMenu = useCallback(() => {
    const button = buttonRef.current;
    if (!button) return;
    const rect = button.getBoundingClientRect();
    const width = Math.min(MENU_WIDTH, window.innerWidth - VIEWPORT_GAP * 2);
    const left = Math.min(
      Math.max(VIEWPORT_GAP, rect.right - width),
      window.innerWidth - width - VIEWPORT_GAP,
    );
    setError(null);
    setCopied(false);
    setPosition({ top: rect.bottom + 6, left });
    setOpen(true);
  }, []);

  useEffect(() => {
    if (!open) return;
    function onPointerDown(event: PointerEvent) {
      const target = event.target as Node;
      if (
        rootRef.current?.contains(target) ||
        menuRef.current?.contains(target)
      ) {
        return;
      }
      closeMenu(false);
    }
    function onKeyDown(event: KeyboardEvent) {
      if (event.key === "Escape") closeMenu(true);
    }
    function onViewportChange() {
      closeMenu(false);
    }
    document.addEventListener("pointerdown", onPointerDown);
    document.addEventListener("keydown", onKeyDown);
    window.addEventListener("resize", onViewportChange);
    window.addEventListener("scroll", onViewportChange, true);
    return () => {
      document.removeEventListener("pointerdown", onPointerDown);
      document.removeEventListener("keydown", onKeyDown);
      window.removeEventListener("resize", onViewportChange);
      window.removeEventListener("scroll", onViewportChange, true);
    };
  }, [open, closeMenu]);

  // Focus the current choice when the menu opens.
  useEffect(() => {
    if (!open) return;
    const menu = menuRef.current;
    if (!menu) return;
    const target =
      menu.querySelector<HTMLButtonElement>('[aria-checked="true"]') ??
      menu.querySelector<HTMLButtonElement>('[role^="menuitem"]');
    target?.focus();
  }, [open]);

  function buildSummary(): ActivityShareSummary {
    const startDateLocal =
      (detail?.startDateLocal ?? detail?.startDate ?? activityDate)
        .trim()
        .slice(0, 40) || activityDate.trim().slice(0, 40);
    return {
      type: detail?.type?.trim().slice(0, 80) || null,
      startDateLocal,
      distanceMeters: bounded(detail?.distanceMeters, 1_000_000),
      movingTimeSeconds: bounded(detail?.movingTimeSeconds, 1_000_000),
      elevationGainMeters: bounded(detail?.elevationGainMeters, 20_000),
      averageHeartRate: bounded(detail?.averageHeartRate, 400),
      averageWatts: bounded(detail?.averageWatts, 5_000),
      trainingLoad: bounded(detail?.trainingLoad, 10_000),
    };
  }

  async function handleSelect(next: ActivityVisibility) {
    if (busy || !available || readOnly) return;
    setError(null);
    if (next === current) {
      if (next !== "link") closeMenu(true);
      return;
    }
    setCopied(false);
    try {
      const result = await saveVisibility.mutateAsync({
        visibility: next,
        activityName: activityName.trim().slice(0, 160) || "Activity",
        activityDate: activityDate.trim().slice(0, 40),
        summary: buildSummary(),
        units,
      });
      if (next === "link" && result.sharePath) {
        const ok = await copyText(`${window.location.origin}${result.sharePath}`);
        setCopied(ok);
        if (!ok) {
          setError("Activity shared. Use Copy link to copy the public link.");
        }
        // Keep the menu open so the Copy link row is visible.
        return;
      }
      closeMenu(true);
    } catch (caught) {
      setError(
        caught instanceof Error
          ? caught.message
          : "Could not save visibility. Try again.",
      );
    }
  }

  async function handleCopyShareLink() {
    if (!sharePath) return;
    const ok = await copyText(`${window.location.origin}${sharePath}`);
    setCopied(ok);
    setError(ok ? null : "Could not copy the link. Copy it from the address bar.");
  }

  function handleMenuKeyDown(event: ReactKeyboardEvent<HTMLDivElement>) {
    if (event.key !== "ArrowDown" && event.key !== "ArrowUp") return;
    const menu = menuRef.current;
    if (!menu) return;
    const items = Array.from(
      menu.querySelectorAll<HTMLButtonElement>('[role^="menuitem"]:not([disabled])'),
    );
    if (items.length === 0) return;
    event.preventDefault();
    const index = items.indexOf(document.activeElement as HTMLButtonElement);
    const nextIndex =
      event.key === "ArrowDown"
        ? (index + 1) % items.length
        : (index - 1 + items.length) % items.length;
    items[nextIndex]?.focus();
  }

  return (
    <div ref={rootRef} className="relative">
      <button
        ref={buttonRef}
        type="button"
        onClick={() => (open ? closeMenu(false) : openMenu())}
        disabled={loading}
        aria-haspopup="menu"
        aria-expanded={open}
        aria-controls={open ? menuId : undefined}
        aria-busy={loading || busy || undefined}
        className={buttonClassName({ variant: "outline", size: "sm" })}
      >
        {busy || loading ? (
          <LoaderCircle
            aria-hidden="true"
            className="size-4 animate-spin text-muted motion-reduce:animate-none"
          />
        ) : (
          <VisibilityIcon visibility={current} className="size-4" />
        )}
        <span>{activityVisibilityLabel(current)}</span>
        <ChevronDown
          aria-hidden="true"
          className={cn(
            "size-3.5 text-muted transition-transform duration-150",
            open && "rotate-180",
          )}
        />
      </button>

      <span role="status" aria-live="polite" className="sr-only">
        {copied
          ? "Share link copied to clipboard."
          : saveVisibility.isSuccess
            ? `Visibility set to ${activityVisibilityLabel(current)}.`
            : ""}
      </span>

      {open && position ? (
        <div
          ref={menuRef}
          id={menuId}
          role="menu"
          aria-label="Who can see this activity"
          onKeyDown={handleMenuKeyDown}
          style={{ top: position.top, left: position.left, width: MENU_WIDTH }}
          className="fixed z-50 max-w-[calc(100vw-1rem)] rounded-2xl border border-outline bg-surface p-1.5 shadow-lift"
        >
          {available ? (
            <>
              <p className="px-2.5 pb-1.5 pt-1 text-xs text-muted">
                {saved === null
                  ? `Using your Settings default (${activityVisibilityLabel(defaultVisibility)})`
                  : "Who can see this activity"}
              </p>
              {readOnly ? (
                <p className="mx-1.5 mb-1.5 rounded-xl bg-surface-container px-2.5 py-2 text-xs leading-relaxed text-muted">
                  Demo mode is read-only. Change visibility on your own
                  activities.
                </p>
              ) : null}
              {ACTIVITY_VISIBILITY_OPTIONS.map((option) => {
                const checked = option.value === current;
                return (
                  <button
                    key={option.value}
                    type="button"
                    role="menuitemradio"
                    aria-checked={checked}
                    disabled={busy || readOnly}
                    onClick={() => void handleSelect(option.value)}
                    className={cn(
                      "flex w-full items-start gap-2.5 rounded-xl px-2.5 py-2 text-left outline-none transition-colors hover:bg-surface-container focus-visible:bg-surface-container focus-visible:ring-[3px] focus-visible:ring-ring/50 disabled:opacity-60",
                      checked && "bg-surface-container",
                    )}
                  >
                    <VisibilityIcon
                      visibility={option.value}
                      className="mt-0.5 size-4 shrink-0 text-muted"
                    />
                    <span className="min-w-0 flex-1">
                      <span className="block text-sm font-medium text-on-surface">
                        {option.label}
                      </span>
                      <span className="mt-0.5 block text-xs leading-relaxed text-muted">
                        {option.description}
                      </span>
                    </span>
                    {checked ? (
                      <Check
                        aria-hidden="true"
                        className="mt-0.5 size-4 shrink-0 text-primary"
                      />
                    ) : null}
                  </button>
                );
              })}

              {sharePath ? (
                <div className="mt-1.5 border-t border-outline pt-1.5">
                  <button
                    type="button"
                    role="menuitem"
                    onClick={() => void handleCopyShareLink()}
                    className="flex w-full items-center gap-2.5 rounded-xl px-2.5 py-2 text-left text-sm font-medium text-on-surface outline-none transition-colors hover:bg-surface-container focus-visible:bg-surface-container focus-visible:ring-[3px] focus-visible:ring-ring/50"
                  >
                    {copied ? (
                      <Check aria-hidden="true" className="size-4 text-primary" />
                    ) : (
                      <Copy aria-hidden="true" className="size-4 text-muted" />
                    )}
                    <span className="flex-1">
                      {copied ? "Link copied" : "Copy link"}
                    </span>
                  </button>
                  <p className="px-2.5 pb-1.5 text-xs leading-relaxed text-muted">
                    Anyone with this link can see the activity summary.
                  </p>
                </div>
              ) : null}

              {error ? (
                <p
                  role="alert"
                  className="mx-1 mt-1.5 rounded-xl bg-error/10 px-2.5 py-2 text-xs leading-relaxed text-error"
                >
                  {error}
                </p>
              ) : null}
            </>
          ) : (
            <div className="px-2.5 py-2">
              <p className="text-sm font-medium text-on-surface">
                Visibility is not available
              </p>
              <p className="mt-1 text-xs leading-relaxed text-muted">
                {unavailableMessage}
              </p>
            </div>
          )}
        </div>
      ) : null}
    </div>
  );
}

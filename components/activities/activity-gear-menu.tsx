"use client";

import { useCallback, useEffect, useId, useRef, useState } from "react";
import Link from "next/link";
import { Check, ChevronDown, Package, Plus } from "lucide-react";
import { buttonClassName } from "@/components/ui/button";
import { GearKindIcon } from "@/components/ui/gear-mark";
import { useGear } from "@/hooks/use-gear";
import { resolveGearForActivity, type GearActivity } from "@/lib/gear";
import { cn } from "@/lib/utils";

const MENU_WIDTH = 272;
const VIEWPORT_GAP = 8;

/**
 * Gear dropdown at the top of an activity page. It lists the athlete's gear
 * with a check box each; checking an item adds this activity to that gear.
 * "Add gear" opens Settings → Gear to add a new item.
 */
export function ActivityGearMenu({
  activity,
  readOnly = false,
}: {
  activity: GearActivity & { id: string };
  readOnly?: boolean;
}) {
  const { state, setActivityGear } = useGear(readOnly);
  const { gear, assignments, defaults } = state;
  const resolvedIds = resolveGearForActivity(
    gear,
    assignments,
    activity,
    defaults,
  ).map((item) => item.id);
  // Retired gear only shows when it is already on this activity.
  const listed = gear.filter(
    (item) => !item.retired || resolvedIds.includes(item.id),
  );
  const selected = gear.filter((item) => resolvedIds.includes(item.id));

  const [open, setOpen] = useState(false);
  const [position, setPosition] = useState<{ top: number; left: number } | null>(
    null,
  );
  const rootRef = useRef<HTMLDivElement>(null);
  const buttonRef = useRef<HTMLButtonElement>(null);
  const menuRef = useRef<HTMLDivElement>(null);
  const menuId = useId();

  const closeMenu = useCallback((returnFocus: boolean) => {
    setOpen(false);
    setPosition(null);
    if (returnFocus) buttonRef.current?.focus();
  }, []);

  const openMenu = useCallback(() => {
    const button = buttonRef.current;
    if (!button) return;
    const rect = button.getBoundingClientRect();
    const width = Math.min(MENU_WIDTH, window.innerWidth - VIEWPORT_GAP * 2);
    const left = Math.min(
      Math.max(VIEWPORT_GAP, rect.right - width),
      window.innerWidth - width - VIEWPORT_GAP,
    );
    setPosition({ top: rect.bottom + 8, left });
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

  function toggle(gearId: string) {
    if (readOnly) return;
    const next = resolvedIds.includes(gearId)
      ? resolvedIds.filter((id) => id !== gearId)
      : [...resolvedIds, gearId];
    setActivityGear(activity.id, next);
  }

  const label =
    selected.length === 0
      ? "Gear"
      : selected.length === 1
        ? selected[0]!.name
        : `${selected.length} gear`;

  return (
    <div ref={rootRef} className="relative">
      <button
        ref={buttonRef}
        type="button"
        onClick={() => (open ? closeMenu(false) : openMenu())}
        aria-haspopup="true"
        aria-expanded={open}
        aria-controls={open ? menuId : undefined}
        className={buttonClassName({ variant: "outline", size: "sm" })}
      >
        {selected.length === 1 ? (
          <GearKindIcon kind={selected[0]!.kind} className="size-4" />
        ) : (
          <Package aria-hidden="true" className="size-4" />
        )}
        <span className="max-w-[10rem] truncate">{label}</span>
        <ChevronDown
          aria-hidden="true"
          className={cn(
            "size-4 text-muted transition-transform duration-150",
            open && "rotate-180",
          )}
        />
      </button>
      {open && position ? (
        <div
          ref={menuRef}
          id={menuId}
          role="group"
          aria-label="Gear for this activity"
          style={{ top: position.top, left: position.left, width: MENU_WIDTH }}
          className="fixed z-50 max-w-[calc(100vw-1rem)] rounded-2xl border border-outline bg-surface p-2 shadow-lift"
        >
          {listed.length === 0 ? (
            <p className="px-2 py-2 text-xs text-muted">No gear yet.</p>
          ) : (
            <ul className="max-h-72 overflow-y-auto">
              {listed.map((item) => {
                const checked = resolvedIds.includes(item.id);
                return (
                  <li key={item.id}>
                    <label
                      className={cn(
                        "flex w-full cursor-pointer items-center gap-2 rounded-xl px-2 py-2 text-left transition-colors hover:bg-surface-container",
                        readOnly && "cursor-default opacity-60",
                      )}
                    >
                      <span
                        aria-hidden="true"
                        className={cn(
                          "grid size-4 shrink-0 place-items-center rounded border",
                          checked
                            ? "border-primary bg-primary text-on-primary"
                            : "border-outline-strong",
                        )}
                      >
                        {checked ? (
                          <Check className="size-3" strokeWidth={3} />
                        ) : null}
                      </span>
                      <input
                        type="checkbox"
                        checked={checked}
                        disabled={readOnly}
                        onChange={() => toggle(item.id)}
                        className="sr-only"
                      />
                      <GearKindIcon
                        kind={item.kind}
                        className="size-4 shrink-0 text-muted"
                      />
                      <span className="min-w-0 flex-1 truncate text-sm text-on-surface">
                        {item.name}
                      </span>
                    </label>
                  </li>
                );
              })}
            </ul>
          )}
          {!readOnly ? (
            <div className="mt-1 border-t border-outline pt-1">
              <Link
                href="/settings#gear"
                onClick={() => closeMenu(false)}
                className="flex w-full items-center gap-2 rounded-xl px-2 py-2 text-xs font-medium text-primary transition-colors hover:bg-surface-container"
              >
                <Plus aria-hidden="true" className="size-4" />
                Add gear
              </Link>
            </div>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}

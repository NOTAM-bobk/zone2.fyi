import type { NavItemId, Preferences } from "@/lib/prefs";
import type { ProviderStatus } from "@/lib/providers";

export type NavItemMeta = {
  id: NavItemId;
  label: string;
  description: string;
  href: string;
};

/**
 * Every item that can appear in the sidebar, phone More sheet, or bottom bar.
 * Settings uses this list to show the sidebar visibility switches.
 */
export const NAV_ITEM_META: readonly NavItemMeta[] = [
  {
    id: "calendar",
    label: "Calendar",
    description: "Training calendar, planned events, and daily notes.",
    href: "/calendar",
  },
  {
    id: "activities",
    label: "Activities",
    description: "Completed activities and activity details.",
    href: "/activities",
  },
  {
    id: "dashboard",
    label: "Dashboard",
    description:
      "Custom charts for training load, zones, profiles, recovery, and races.",
    href: "/dashboard",
  },
  {
    id: "planning",
    label: "Planning",
    description: "Training plans and race planning.",
    href: "/planning",
  },
  {
    id: "fitness",
    label: "Fitness & wellness",
    description: "Fitness trends, wellness, recovery, and training load.",
    href: "/fitness",
  },
  {
    id: "progress",
    label: "Progress",
    description: "XP, PRs, badges, quests, and achievements.",
    href: "/progress",
  },
  {
    id: "messages",
    label: "Messages",
    description: "Zone2 Group and intervals.icu chats.",
    href: "/messages",
  },
  {
    id: "ai",
    label: "AI Coach",
    description: "AI coach for training, recovery, and plans.",
    href: "/ai",
  },
  {
    id: "automation",
    label: "Automation",
    description: "Automation rules and scheduled workflows.",
    href: "/automation",
  },
  {
    id: "tools",
    label: "Tools",
    description: "Calculators, curves, Athlete Brain, and fatigue tests.",
    href: "/tools",
  },
];

/** Default top-to-bottom sidebar order for athlete mode. */
export const DEFAULT_NAV_ORDER: readonly NavItemId[] = NAV_ITEM_META.map(
  (item) => item.id,
);

/**
 * Full sidebar order: saved items first in their saved order, then any items
 * missing from the saved list in the default order. Legacy ids with no
 * sidebar item are dropped.
 */
export function resolveNavOrder(saved: readonly NavItemId[]): NavItemId[] {
  const seen = new Set<NavItemId>();
  const order: NavItemId[] = [];
  for (const id of [...saved, ...DEFAULT_NAV_ORDER]) {
    if (!DEFAULT_NAV_ORDER.includes(id) || seen.has(id)) continue;
    seen.add(id);
    order.push(id);
  }
  return order;
}

/** Move one sidebar item up (-1) or down (1). Returns the full order. */
export function moveNavItem(
  saved: readonly NavItemId[],
  id: NavItemId,
  direction: -1 | 1,
): NavItemId[] {
  const order = resolveNavOrder(saved);
  const index = order.indexOf(id);
  const target = index + direction;
  if (index < 0 || target < 0 || target >= order.length) return order;
  [order[index], order[target]] = [order[target]!, order[index]!];
  return order;
}

export function isNavItemHidden(
  preferences: Pick<Preferences, "hiddenNavItems">,
  id: NavItemId,
): boolean {
  return preferences.hiddenNavItems.includes(id);
}

/**
 * Why a navigation item is not available right now, or null when it can be
 * shown. Hidden preferences for unavailable items are kept for later.
 */
export function getNavUnavailableReason(
  id: NavItemId,
  providers: ProviderStatus,
  preferences: Pick<Preferences, "progressEnabled">,
  hasAccount = false,
): string | null {
  switch (id) {
    case "calendar":
    case "activities":
    case "dashboard":
      return providers.intervals ||
        providers.garmin ||
        providers.fitbit ||
        providers.coros ||
        providers.wahoo ||
        providers.polar ||
        providers.suunto ||
        providers.withings ||
        providers.oura ||
        providers.whoop ||
        providers.concept2
        ? null
        : "Unavailable until intervals.icu, Garmin, Fitbit, COROS, Wahoo, Polar, Suunto, Withings, Oura, WHOOP, or Concept2 is connected.";
    case "fitness":
    case "fatigue":
      // Accounts without a wearable can use Fitness & wellness from their
      // uploaded activity files.
      return providers.intervals ||
        providers.garmin ||
        providers.fitbit ||
        providers.coros ||
        providers.wahoo ||
        providers.polar ||
        providers.suunto ||
        providers.withings ||
        providers.oura ||
        providers.whoop ||
        providers.concept2 ||
        hasAccount
        ? null
        : "Unavailable until intervals.icu, Garmin, Fitbit, COROS, Wahoo, Polar, Suunto, Withings, Oura, WHOOP, or Concept2 is connected.";
    case "weather":
    case "tools":
      // Calculators and curves from uploaded activity files work with no
      // data connection.
      return null;
    case "recovery":
      // Legacy id with no sidebar item; Recovery is part of Fitness & wellness.
      return null;
    case "brain":
    case "community":
      // Legacy sidebar ids with no sidebar item. Athlete Brain lives in Tools,
      // and Community lives in Planning.
      return null;
    case "progress":
      if (!preferences.progressEnabled) {
        return "Unavailable while Progress & Achievements is off.";
      }
      return providers.intervals || providers.garmin
        ? null
        : "Unavailable until intervals.icu or Garmin is connected.";
    case "messages":
      return providers.intervals || hasAccount
        ? null
        : "Unavailable until intervals.icu is connected.";
    case "ai":
    case "automation":
    case "planning":
      return null;
  }
}

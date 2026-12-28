"use client";

import {
  Activity,
  BarChart3,
  HeartPulse,
  TrendingUp,
  type LucideIcon,
} from "lucide-react";
import { PillTabBar } from "@/components/ui/pill-tabs";

export type FitnessTabId = "fitness" | "volume" | "wellness" | "health";

export const FITNESS_TABS: readonly {
  id: FitnessTabId;
  label: string;
  icon: LucideIcon;
}[] = [
  { id: "fitness", label: "Fitness", icon: TrendingUp },
  { id: "volume", label: "Volume", icon: BarChart3 },
  { id: "wellness", label: "Wellness", icon: HeartPulse },
  { id: "health", label: "Health", icon: Activity },
];

/**
 * Top toggles for the Fitness & wellness page. Matches the pill tab rows on
 * Planning and Automation. On phones the row scrolls sideways and frosts the
 * cut-off edges; from sm up it wraps.
 */
export function FitnessTabs({
  tab,
  onTabChange,
}: {
  tab: FitnessTabId;
  onTabChange: (tab: FitnessTabId) => void;
}) {
  return (
    <PillTabBar
      items={FITNESS_TABS}
      value={tab}
      onChange={onTabChange}
      ariaLabel="Fitness areas"
      idPrefix="fitness-tab"
      panelIdPrefix="fitness-panel"
    />
  );
}

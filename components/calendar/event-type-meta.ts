import {
  CalendarRange,
  Dumbbell,
  Flag,
  HeartPulse,
  Medal,
  Palmtree,
  StickyNote,
  Target,
  Thermometer,
  Trophy,
  type LucideIcon,
} from "lucide-react";
import type { PlannedEventCategory } from "@/lib/planning";

export type EventTypeMeta = {
  /** One line for the type picker. */
  description: string;
  /** Short tag shown on the race cards and in the editor header. */
  short: string;
  icon: LucideIcon;
  /** CSS colour for the icon tile and accents. */
  tone: string;
};

export const EVENT_TYPE_META: Record<PlannedEventCategory, EventTypeMeta> = {
  WORKOUT: {
    description: "A planned session with time, distance or load.",
    short: "Session",
    icon: Dumbbell,
    tone: "var(--sport-run)",
  },
  RACE_A: {
    description: "Your main race. The plan builds toward it.",
    short: "Main goal",
    icon: Trophy,
    tone: "var(--zone-4)",
  },
  RACE_B: {
    description: "A tune-up race before your main goal.",
    short: "Tune-up",
    icon: Medal,
    tone: "var(--zone-3)",
  },
  RACE_C: {
    description: "A practice race or a fun event.",
    short: "Practice",
    icon: Flag,
    tone: "var(--sport-other)",
  },
  TARGET: {
    description: "A time, distance or fitness goal.",
    short: "Goal",
    icon: Target,
    tone: "var(--secondary)",
  },
  PLAN: {
    description: "A block such as base, build or taper.",
    short: "Phase",
    icon: CalendarRange,
    tone: "var(--chart-hr)",
  },
  HOLIDAY: {
    description: "Time off. Training pauses.",
    short: "Time off",
    icon: Palmtree,
    tone: "var(--data)",
  },
  SICK: {
    description: "Illness. Rest days.",
    short: "Illness",
    icon: Thermometer,
    tone: "var(--chart-pace)",
  },
  INJURED: {
    description: "What hurts and for how long.",
    short: "Injury",
    icon: HeartPulse,
    tone: "var(--error)",
  },
  NOTE: {
    description: "A reminder for the day.",
    short: "Note",
    icon: StickyNote,
    tone: "var(--sport-other)",
  },
};

/** How the type picker groups the event types. */
export const EVENT_TYPE_GROUPS: readonly {
  id: "training" | "races" | "life";
  label: string;
  categories: readonly PlannedEventCategory[];
}[] = [
  { id: "training", label: "Training", categories: ["WORKOUT", "TARGET", "PLAN"] },
  { id: "races", label: "Races", categories: ["RACE_A", "RACE_B", "RACE_C"] },
  { id: "life", label: "Life & health", categories: ["HOLIDAY", "SICK", "INJURED", "NOTE"] },
];

/** Tinted tile background for a type tone. */
export function toneTile(percent = 14): string {
  return `color-mix(in oklab, var(--type-tone) ${percent}%, var(--surface))`;
}

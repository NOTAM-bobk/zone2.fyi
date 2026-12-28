import type { ActivitySummary } from "@/lib/intervals/types";
import { getSportGroup } from "@/lib/sports";
import {
  formatDistanceShort,
  formatDurationShort,
  formatElevation,
  formatPace,
  formatSpeed,
  formatSwimPace,
  type UnitSystem,
} from "@/lib/units";

export type ActivityCardStat = { label: string; value: string };

function usable(value: number | null | undefined): number | null {
  return typeof value === "number" && Number.isFinite(value) && value > 0
    ? value
    : null;
}

/**
 * Stats for the large calendar activity card, in reading order. Only values
 * the activity actually has are returned, so cards never show made-up or
 * empty numbers.
 */
export function getActivityCardStats(
  activity: ActivitySummary,
  unitSystem: UnitSystem,
): ActivityCardStat[] {
  if (activity.limited) return [];
  const stats: ActivityCardStat[] = [];
  const group = getSportGroup(activity.type);
  const time = usable(activity.movingTimeSeconds);
  const distance = usable(activity.distanceMeters);
  const speed = usable(activity.averageSpeedMps);

  if (time !== null) {
    stats.push({ label: "Time", value: formatDurationShort(time) });
  }
  if (distance !== null) {
    stats.push({
      label: "Distance",
      value: formatDistanceShort(distance, unitSystem),
    });
  }
  if (speed !== null && (group === "run" || group === "walk")) {
    stats.push({ label: "Pace", value: formatPace(1000 / speed, unitSystem) });
  } else if (speed !== null && group === "swim") {
    stats.push({
      label: "Pace",
      value: formatSwimPace(100 / speed, unitSystem),
    });
  } else if (speed !== null && group === "ride") {
    stats.push({ label: "Speed", value: formatSpeed(speed, unitSystem) });
  }
  const heartRate = usable(activity.averageHeartRate);
  if (heartRate !== null) {
    stats.push({ label: "Avg HR", value: `${Math.round(heartRate)} bpm` });
  }
  const watts = usable(activity.averageWatts);
  if (watts !== null) {
    stats.push({ label: "Power", value: `${Math.round(watts)} W` });
  }
  const elevation = usable(activity.elevationGainMeters);
  if (elevation !== null) {
    stats.push({
      label: "Climb",
      value: formatElevation(elevation, unitSystem),
    });
  }
  const load = usable(activity.trainingLoad);
  if (load !== null) {
    stats.push({ label: "Load", value: String(Math.round(load)) });
  }
  const calories = usable(activity.calories);
  if (calories !== null) {
    stats.push({ label: "Calories", value: String(Math.round(calories)) });
  }
  return stats;
}

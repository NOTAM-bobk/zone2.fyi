import { dateKeyFromDateTime, type DateKey } from "@/lib/date-keys";
import type { ActivityStreams } from "@/lib/intervals/types";
import { getSportGroup } from "@/lib/sports";
import { METERS_PER_KM, METERS_PER_MILE, type UnitSystem } from "@/lib/units";

/**
 * Repeat route comparison: find activities that follow the same GPS route and
 * compare pace and heart rate over time. Matching is deliberately strict:
 * activities must share start and end points, a similar distance, and paths
 * that overlap closely. Routes that only share a general area stay apart.
 */

export type GeoPoint = { lat: number; lng: number };

export type RouteActivityInput = {
  id: string;
  name: string;
  type: string | null;
  distanceMeters: number | null;
  movingTimeSeconds: number | null;
  averageHeartRate: number | null;
  startDateLocal: string | null;
  startDate?: string | null;
};

export type RouteSport = "run" | "ride";

export type RouteSignature = {
  activityId: string;
  activityName: string;
  sport: RouteSport;
  /** Resampled points from start to end, evenly spaced along the path. */
  points: GeoPoint[];
  start: GeoPoint;
  end: GeoPoint;
  distanceMeters: number;
};

/** Shortest activity distance that can form a route. */
export const ROUTE_MIN_DISTANCE_METERS = 1_000;
/** Distances must agree within 6% of the longer one. */
export const ROUTE_DISTANCE_TOLERANCE = 0.06;
/** Start and end points must be within 250 m. */
export const ROUTE_ENDPOINT_TOLERANCE_METERS = 250;
/** Average distance from each path point to the other path must be at most 85 m. */
export const ROUTE_PATH_TOLERANCE_METERS = 85;
/** Number of evenly spaced points kept for each route. */
export const ROUTE_SAMPLE_POINTS = 32;

const EARTH_RADIUS_METERS = 6_371_008.8;
const NON_GPS_PATTERN = /(treadmill|virtual|indoor|trainer|ergometer)/i;

function toRadians(degrees: number): number {
  return (degrees * Math.PI) / 180;
}

/** Great-circle distance in metres between two points. */
export function distanceMeters(a: GeoPoint, b: GeoPoint): number {
  const dLat = toRadians(b.lat - a.lat);
  const dLng = toRadians(b.lng - a.lng);
  const lat1 = toRadians(a.lat);
  const lat2 = toRadians(b.lat);
  const h =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(lat1) * Math.cos(lat2) * Math.sin(dLng / 2) ** 2;
  return 2 * EARTH_RADIUS_METERS * Math.asin(Math.min(1, Math.sqrt(h)));
}

function validCoordinate(latitude: unknown, longitude: unknown): boolean {
  return (
    typeof latitude === "number" &&
    Number.isFinite(latitude) &&
    Math.abs(latitude) <= 90 &&
    typeof longitude === "number" &&
    Number.isFinite(longitude) &&
    Math.abs(longitude) <= 180
  );
}

function routeSport(type: string | null): RouteSport | null {
  const group = getSportGroup(type);
  if (group === "run") return "run";
  if (group === "ride") return "ride";
  return null;
}

/**
 * True when an activity can take part in route matching: a run or ride with a
 * usable distance and moving time, and not a treadmill, virtual, or indoor
 * session.
 */
export function isRouteCandidate(activity: RouteActivityInput): boolean {
  if (routeSport(activity.type) === null) return false;
  const label = `${activity.type ?? ""} ${activity.name}`;
  if (NON_GPS_PATTERN.test(label)) return false;
  const distance = activity.distanceMeters;
  if (distance === null || !(distance >= ROUTE_MIN_DISTANCE_METERS)) {
    return false;
  }
  const time = activity.movingTimeSeconds;
  if (time === null || !(time > 0)) return false;
  return true;
}

function resample(points: readonly GeoPoint[], count: number): GeoPoint[] {
  if (points.length <= count) {
    if (points.length === 0) return [];
    const result: GeoPoint[] = [];
    for (let index = 0; index < count; index += 1) {
      const source =
        points[
          Math.min(
            points.length - 1,
            Math.round((index / (count - 1)) * (points.length - 1)),
          )
        ]!;
      result.push({ ...source });
    }
    return result;
  }
  const cumulative: number[] = [0];
  for (let index = 1; index < points.length; index += 1) {
    cumulative.push(
      cumulative[index - 1]! + distanceMeters(points[index - 1]!, points[index]!),
    );
  }
  const total = cumulative[cumulative.length - 1]!;
  if (!(total > 0)) return [];
  const result: GeoPoint[] = [];
  let cursor = 1;
  for (let index = 0; index < count; index += 1) {
    const target = (index / (count - 1)) * total;
    while (
      cursor < cumulative.length - 1 &&
      cumulative[cursor]! < target
    ) {
      cursor += 1;
    }
    const before = cumulative[cursor - 1]!;
    const after = cumulative[cursor]!;
    const span = after - before;
    const ratio = span > 0 ? (target - before) / span : 0;
    const from = points[cursor - 1]!;
    const to = points[cursor]!;
    result.push({
      lat: from.lat + (to.lat - from.lat) * ratio,
      lng: from.lng + (to.lng - from.lng) * ratio,
    });
  }
  return result;
}

/**
 * Build a comparable route signature from activity streams. Returns null when
 * the activity has no GPS track (treadmill, indoor, GPS-less) or is too short.
 */
export function extractRouteSignature(
  activity: RouteActivityInput,
  streams: Pick<ActivityStreams, "latitude" | "longitude"> | null | undefined,
): RouteSignature | null {
  if (!isRouteCandidate(activity)) return null;
  const sport = routeSport(activity.type);
  if (sport === null || !streams) return null;
  const length = Math.min(streams.latitude.length, streams.longitude.length);
  const valid: GeoPoint[] = [];
  for (let index = 0; index < length; index += 1) {
    const latitude = streams.latitude[index];
    const longitude = streams.longitude[index];
    if (!validCoordinate(latitude, longitude)) continue;
    const point = { lat: latitude as number, lng: longitude as number };
    const previous = valid[valid.length - 1];
    if (
      previous &&
      Math.abs(previous.lat - point.lat) < 1e-7 &&
      Math.abs(previous.lng - point.lng) < 1e-7
    ) {
      continue;
    }
    valid.push(point);
  }
  if (valid.length < 8) return null;
  const points = resample(valid, ROUTE_SAMPLE_POINTS);
  const start = valid[0]!;
  const end = valid[valid.length - 1]!;
  if (points.length < ROUTE_SAMPLE_POINTS) return null;
  // Guard against a trace that is only a few metres of GPS noise.
  const extent = Math.max(
    ...valid.map((point) => distanceMeters(start, point)),
  );
  if (!(extent >= 100)) return null;
  return {
    activityId: activity.id,
    activityName: activity.name,
    sport,
    points,
    start,
    end,
    distanceMeters: activity.distanceMeters!,
  };
}

function meanNearestDistance(
  from: readonly GeoPoint[],
  to: readonly GeoPoint[],
): number {
  if (from.length === 0 || to.length === 0) return Infinity;
  let total = 0;
  for (const point of from) {
    let nearest = Infinity;
    for (const other of to) {
      const distance = distanceMeters(point, other);
      if (distance < nearest) nearest = distance;
    }
    total += nearest;
  }
  return total / from.length;
}

function endpointsClose(a: GeoPoint, b: GeoPoint): boolean {
  return distanceMeters(a, b) <= ROUTE_ENDPOINT_TOLERANCE_METERS;
}

/** Orient b to match a's direction (as-is, or reversed for out-and-back). */
function alignedPoints(
  a: RouteSignature,
  b: RouteSignature,
): GeoPoint[] | null {
  if (
    endpointsClose(a.start, b.start) &&
    endpointsClose(a.end, b.end)
  ) {
    return [...b.points];
  }
  if (
    endpointsClose(a.start, b.end) &&
    endpointsClose(a.end, b.start)
  ) {
    return [...b.points].reverse();
  }
  return null;
}

/** True when two signatures follow the same route. */
export function routesMatch(a: RouteSignature, b: RouteSignature): boolean {
  if (a.sport !== b.sport) return false;
  if (!(a.distanceMeters > 0) || !(b.distanceMeters > 0)) return false;
  const longer = Math.max(a.distanceMeters, b.distanceMeters);
  if (Math.abs(a.distanceMeters - b.distanceMeters) / longer > ROUTE_DISTANCE_TOLERANCE) {
    return false;
  }
  const oriented = alignedPoints(a, b);
  if (!oriented) return false;
  const forward = meanNearestDistance(a.points, oriented);
  if (forward > ROUTE_PATH_TOLERANCE_METERS) return false;
  const backward = meanNearestDistance(oriented, a.points);
  return backward <= ROUTE_PATH_TOLERANCE_METERS;
}

/* -------------------------------------------------------------------------- */
/* Grouping                                                                   */
/* -------------------------------------------------------------------------- */

export type RawRouteGroup = {
  /** Stable route id: the earliest activity id in the group. */
  id: string;
  name: string;
  sport: RouteSport;
  effortIds: string[];
  distanceMeters: number;
};

export type RouteGroup = RawRouteGroup & {
  /** Name chosen by the athlete, when renamed or merged. */
  customName?: string;
  /** Name to show: the athlete's name or the suggested one. */
  displayName: string;
};

function median(values: readonly number[]): number {
  if (values.length === 0) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  const middle = Math.floor(sorted.length / 2);
  if (sorted.length % 2 === 1) return sorted[middle]!;
  return (sorted[middle - 1]! + sorted[middle]!) / 2;
}

function isRetracedRoute(signature: RouteSignature): boolean {
  if (distanceMeters(signature.start, signature.end) > 300) return false;
  const points = signature.points;
  const half = Math.floor(points.length / 2);
  const first = points.slice(0, half);
  const second = points.slice(half);
  return meanNearestDistance(second, first) <= 70;
}

function shapeLabel(signature: RouteSignature): string {
  if (distanceMeters(signature.start, signature.end) <= 300) {
    return isRetracedRoute(signature) ? "Out-and-back" : "Loop";
  }
  return "Point-to-point route";
}

function suggestedRouteName(members: readonly RouteSignature[]): string {
  const first = members[0]!;
  const names = members.map((member) => member.activityName.trim());
  const shared = names[0] ?? "";
  if (
    shared.length > 0 &&
    names.every((name) => name.toLowerCase() === shared.toLowerCase())
  ) {
    return shared.charAt(0).toUpperCase() + shared.slice(1);
  }
  return shapeLabel(first);
}

/**
 * Group signatures into routes. Each signature joins the first matching
 * cluster; the cluster keeps the smallest activity id as its stable id.
 * Single-effort clusters are kept so the UI can show them gracefully.
 */
export function groupRoutes(
  signatures: readonly RouteSignature[],
): RawRouteGroup[] {
  const sorted = [...signatures].sort((a, b) =>
    a.activityId.localeCompare(b.activityId),
  );
  const clusters: { representative: RouteSignature; members: RouteSignature[] }[] =
    [];
  for (const signature of sorted) {
    const cluster = clusters.find((entry) =>
      routesMatch(entry.representative, signature),
    );
    if (cluster) {
      cluster.members.push(signature);
    } else {
      clusters.push({ representative: signature, members: [signature] });
    }
  }
  return clusters.map(({ members }) => {
    const ids = members.map((member) => member.activityId).sort();
    return {
      id: ids[0]!,
      name: suggestedRouteName(members),
      sport: members[0]!.sport,
      effortIds: ids,
      distanceMeters: Math.round(
        median(members.map((member) => member.distanceMeters)),
      ),
    };
  });
}

/* -------------------------------------------------------------------------- */
/* Efforts and month-over-month comparison                                    */
/* -------------------------------------------------------------------------- */

export type RouteEffort = {
  activityId: string;
  name: string;
  date: DateKey;
  startDateLocal: string | null;
  distanceMeters: number;
  movingTimeSeconds: number;
  /** Seconds per kilometre. */
  paceSecondsPerKm: number;
  averageHeartRate: number | null;
  type: string | null;
};

/**
 * True when one effort looks like a weekday commute: it starts on a weekday
 * in a usual commute window and is short enough for a daily trip.
 */
export function isCommuteLikeEffort(
  effort: Pick<RouteEffort, "startDateLocal" | "distanceMeters" | "type">,
): boolean {
  const raw = effort.startDateLocal;
  if (!raw) return false;
  const match = /^(\d{4})-(\d{2})-(\d{2})[T ](\d{2}):(\d{2})/.exec(raw);
  if (!match) return false;
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  const hour = Number(match[4]);
  const minute = Number(match[5]);
  if (!Number.isFinite(year + month + day + hour + minute)) return false;
  const weekday = new Date(Date.UTC(year, month - 1, day)).getUTCDay();
  if (weekday === 0 || weekday === 6) return false;
  const minutes = hour * 60 + minute;
  const morning = minutes >= 5 * 60 && minutes <= 9 * 60 + 30;
  const evening = minutes >= 15 * 60 + 30 && minutes <= 19 * 60 + 30;
  if (!morning && !evening) return false;
  const sport = (effort.type ?? "").toLowerCase();
  const maxMeters =
    sport.includes("run") || sport.includes("walk") || sport.includes("hike")
      ? 20_000
      : 40_000;
  return effort.distanceMeters > 0 && effort.distanceMeters <= maxMeters;
}

/**
 * True when most efforts on a route look like weekday commutes, so the app
 * can suggest marking the route as a commute.
 */
export function looksLikeCommuteRoute(
  efforts: readonly RouteEffort[],
): boolean {
  if (efforts.length < 2) return false;
  const commuteLike = efforts.filter(isCommuteLikeEffort).length;
  return commuteLike >= Math.max(2, Math.ceil(efforts.length * 0.6));
}

export function activityDateKey(activity: RouteActivityInput): DateKey | null {
  return (
    dateKeyFromDateTime(activity.startDateLocal) ??
    dateKeyFromDateTime(activity.startDate)
  );
}

/** Build the effort rows for the given route ids, newest first. */
export function buildRouteEfforts(
  activities: readonly RouteActivityInput[],
  effortIds: readonly string[],
): RouteEffort[] {
  const wanted = new Set(effortIds);
  const efforts: RouteEffort[] = [];
  for (const activity of activities) {
    if (!wanted.has(activity.id)) continue;
    const date = activityDateKey(activity);
    if (!date) continue;
    const distance = activity.distanceMeters;
    const time = activity.movingTimeSeconds;
    if (distance === null || !(distance > 0)) continue;
    if (time === null || !(time > 0)) continue;
    efforts.push({
      activityId: activity.id,
      name: activity.name,
      date,
      startDateLocal: activity.startDateLocal,
      distanceMeters: distance,
      movingTimeSeconds: time,
      paceSecondsPerKm: time / (distance / METERS_PER_KM),
      averageHeartRate: activity.averageHeartRate,
      type: activity.type,
    });
  }
  return efforts.sort((a, b) => {
    const byDate = b.date.localeCompare(a.date);
    if (byDate !== 0) return byDate;
    return (b.startDateLocal ?? "").localeCompare(a.startDateLocal ?? "");
  });
}

export type RouteMonthSummary = {
  month: string;
  label: string;
  shortLabel: string;
  effortCount: number;
  /** Seconds per kilometre, averaged across the month's efforts. */
  averagePaceSecondsPerKm: number | null;
  bestPaceSecondsPerKm: number | null;
  averageHeartRate: number | null;
};

function monthLabel(month: string): { label: string; shortLabel: string } {
  const [year, monthNumber] = month.split("-").map(Number);
  if (!year || !monthNumber) return { label: month, shortLabel: month };
  const date = new Date(Date.UTC(year, monthNumber - 1, 1));
  const shortLabel = date.toLocaleString("en-US", {
    month: "short",
    timeZone: "UTC",
  });
  return { label: `${shortLabel} ${year}`, shortLabel };
}

function average(values: readonly number[]): number | null {
  if (values.length === 0) return null;
  return values.reduce((sum, value) => sum + value, 0) / values.length;
}

/** Monthly averages for a route, oldest month first. */
export function summarizeRouteMonths(
  efforts: readonly RouteEffort[],
): RouteMonthSummary[] {
  const byMonth = new Map<string, RouteEffort[]>();
  for (const effort of efforts) {
    const key = effort.date.slice(0, 7);
    const list = byMonth.get(key);
    if (list) list.push(effort);
    else byMonth.set(key, [effort]);
  }
  return [...byMonth.entries()]
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([month, list]) => {
      const paces = list.map((effort) => effort.paceSecondsPerKm);
      const heartRates = list
        .map((effort) => effort.averageHeartRate)
        .filter((value): value is number => value !== null && value > 0);
      const { label, shortLabel } = monthLabel(month);
      return {
        month,
        label,
        shortLabel,
        effortCount: list.length,
        averagePaceSecondsPerKm: average(paces),
        bestPaceSecondsPerKm: paces.length > 0 ? Math.min(...paces) : null,
        averageHeartRate: average(heartRates),
      };
    });
}

export function previousMonthKey(month: string): string {
  const [year, monthNumber] = month.split("-").map(Number);
  if (!year || !monthNumber) return month;
  if (monthNumber === 1) return `${year - 1}-12`;
  return `${year}-${String(monthNumber - 1).padStart(2, "0")}`;
}

export type RouteComparison = {
  latestMonth: RouteMonthSummary;
  previousMonth: RouteMonthSummary;
  /** Latest month average pace minus previous month average pace. Negative is faster. */
  paceDeltaSecondsPerKm: number | null;
  /** Latest month average heart rate minus previous month average heart rate. */
  heartRateDelta: number | null;
};

export type RouteSummary = {
  best: RouteEffort | null;
  latest: RouteEffort | null;
  months: RouteMonthSummary[];
  /** Latest effort's month compared with the calendar month before it. */
  comparison: RouteComparison | null;
};

/** Best effort, latest effort, monthly averages, and month-over-month change. */
export function summarizeRoute(
  efforts: readonly RouteEffort[],
): RouteSummary {
  if (efforts.length === 0) {
    return { best: null, latest: null, months: [], comparison: null };
  }
  let best = efforts[0]!;
  let latest = efforts[0]!;
  for (const effort of efforts) {
    if (effort.paceSecondsPerKm < best.paceSecondsPerKm) best = effort;
    if (
      effort.date > latest.date ||
      (effort.date === latest.date &&
        (effort.startDateLocal ?? "") > (latest.startDateLocal ?? ""))
    ) {
      latest = effort;
    }
  }
  const months = summarizeRouteMonths(efforts);
  const latestMonth = months.find(
    (entry) => entry.month === latest.date.slice(0, 7),
  );
  const previousMonth = months.find(
    (entry) => entry.month === previousMonthKey(latest.date.slice(0, 7)),
  );
  const comparison: RouteComparison | null =
    latestMonth && previousMonth
      ? {
          latestMonth,
          previousMonth,
          paceDeltaSecondsPerKm:
            latestMonth.averagePaceSecondsPerKm !== null &&
            previousMonth.averagePaceSecondsPerKm !== null
              ? latestMonth.averagePaceSecondsPerKm -
                previousMonth.averagePaceSecondsPerKm
              : null,
          heartRateDelta:
            latestMonth.averageHeartRate !== null &&
            previousMonth.averageHeartRate !== null
              ? latestMonth.averageHeartRate -
                previousMonth.averageHeartRate
              : null,
        }
      : null;
  return { best, latest, months, comparison };
}

/** Plain words for a pace change, for example "8 s/km faster". */
export function describePaceDelta(
  deltaSecondsPerKm: number | null,
  units: UnitSystem,
): string {
  if (deltaSecondsPerKm === null || !Number.isFinite(deltaSecondsPerKm)) {
    return "No pace data";
  }
  const converted =
    units === "imperial"
      ? deltaSecondsPerKm * (METERS_PER_MILE / METERS_PER_KM)
      : deltaSecondsPerKm;
  const rounded = Math.round(Math.abs(converted));
  if (rounded < 1) return "Same pace";
  const unit = units === "imperial" ? "mi" : "km";
  return `${rounded} s/${unit} ${converted < 0 ? "faster" : "slower"}`;
}

/** Plain words for a heart rate change, for example "3 bpm lower". */
export function describeHeartRateDelta(delta: number | null): string {
  if (delta === null || !Number.isFinite(delta)) return "No heart rate data";
  const rounded = Math.round(delta);
  if (rounded === 0) return "Same average heart rate";
  return `${Math.abs(rounded)} bpm ${rounded < 0 ? "lower" : "higher"}`;
}

/**
 * Climb detection, FIETS index, and Climb Score for one activity.
 *
 * Follows the RUNALYZE calculations (FIETS index by pjammcycling.com,
 * categories from the Runalyze help article, climb score formula from the
 * Runalyze open-source `ClimbScore` class):
 * - Climb: ascending leg of a Ramer–Douglas–Peucker reduced elevation profile.
 * - FIETS: gain² / (distanceKm × 10000) + altitude bonus, capped at 1.5×.
 * - Categories: HC ≥ 6.5, 1 ≥ 5.0, 2 ≥ 3.5, 3 ≥ 2.0, 4 ≥ 0.5, 5 ≥ 0.25.
 * - Climb Score = 2·log2(0.5 + (1 + S)(1 − p²)), S = Σ FIETS of climbs
 *   (gradient ≥ 2%, distance > 100 m) / max(1, √(km / 20)), p = flat share.
 */
import type { ActivityStreams } from "@/lib/intervals/types";

export const CLIMB_MIN_GRADIENT = 0.02;
export const CLIMB_MIN_DISTANCE_METERS = 100;
export const FIETS_PROFILE_SEGMENT_METERS = 200;
export const RDP_EPSILON = 1.1;
/** Horizontal scale in RDP units: 1 km = 100 units, so ε is in metres of elevation. */
const RDP_HORIZONTAL_SCALE = 100;

export const FIETS_CATEGORY_LIMITS = [
  { category: "HC", min: 6.5 },
  { category: "1", min: 5.0 },
  { category: "2", min: 3.5 },
  { category: "3", min: 2.0 },
  { category: "4", min: 0.5 },
  { category: "5", min: 0.25 },
] as const;

export type ClimbCategoryId = (typeof FIETS_CATEGORY_LIMITS)[number]["category"];

export type Climb = {
  /** Stream index where the climb starts and ends. */
  startIndex: number;
  endIndex: number;
  startTimeSeconds: number | null;
  endTimeSeconds: number | null;
  durationSeconds: number | null;
  startDistanceMeters: number;
  endDistanceMeters: number;
  distanceMeters: number;
  elevationGainMeters: number;
  altitudeTopMeters: number;
  averageGradientPercent: number;
  maxGradientPercent: number;
  fiets: number;
  category: ClimbCategoryId | null;
  /** True when the climb is steep and long enough to count for the score. */
  countsForScore: boolean;
};

export type ClimbAnalysis = {
  score: number;
  /** 0–100. Share of the route that is not in a scored climb. */
  flatPercent: number;
  hillyPercent: number;
  climbs: Climb[];
  categorized: Climb[];
  maxCategory: ClimbCategoryId | null;
  totalDistanceMeters: number;
  totalElevationGainMeters: number;
  climbDistanceMeters: number;
  climbElevationGainMeters: number;
  sumFiets: number;
};

export function climbCategoryForFiets(fiets: number): ClimbCategoryId | null {
  if (!Number.isFinite(fiets)) return null;
  for (const limit of FIETS_CATEGORY_LIMITS) {
    if (fiets >= limit.min) return limit.category;
  }
  return null;
}

/** Display label for a climb category, for example "Cat 2" or "HC". */
export function climbCategoryLabel(category: ClimbCategoryId | null): string | null {
  if (category === null) return null;
  return category === "HC" ? "HC" : `Cat ${category}`;
}

const CATEGORY_ORDER: Record<ClimbCategoryId, number> = {
  HC: 0,
  "1": 1,
  "2": 2,
  "3": 3,
  "4": 4,
  "5": 5,
};

/** Lowest (hardest) category of the given climbs, or null when none qualify. */
export function hardestClimbCategory(
  climbs: readonly Pick<Climb, "category">[],
): ClimbCategoryId | null {
  let best: ClimbCategoryId | null = null;
  for (const climb of climbs) {
    if (climb.category === null) continue;
    if (best === null || CATEGORY_ORDER[climb.category] < CATEGORY_ORDER[best]) {
      best = climb.category;
    }
  }
  return best;
}

/**
 * FIETS index for a climb profile. Each segment contributes
 * elevation² / (distanceMeters × 100)? In additive form: 100·g²·km per
 * segment, which equals elevation² / (distanceKm × 10000) for constant grade.
 */
export function fietsFromProfile(
  segments: readonly { distanceMeters: number; elevationGainMeters: number }[],
  altitudeTopMeters: number,
): number {
  let base = 0;
  for (const segment of segments) {
    if (segment.distanceMeters <= 0 || segment.elevationGainMeters <= 0) continue;
    const gradient = segment.elevationGainMeters / segment.distanceMeters;
    base += 100 * gradient * gradient * (segment.distanceMeters / 1_000);
  }
  if (!(base > 0)) return 0;
  const bonus = Math.max(0, (altitudeTopMeters - 1_000) / 1_000);
  return Math.min(base + bonus, 1.5 * base);
}

/** Climb Score 0–10 from the FIETS sum and the flat share (0–1). */
export function climbScoreFromFiets(
  sumFiets: number,
  totalDistanceKm: number,
  flatShare: number,
): number {
  if (!Number.isFinite(sumFiets) || sumFiets < 0) return 0;
  const scaled =
    sumFiets / Math.max(1, Math.sqrt(Math.max(0, totalDistanceKm) / 20));
  const flat = Math.min(1, Math.max(0, flatShare));
  const inner = 0.5 + (1 + scaled) * (1 - flat * flat);
  if (!(inner > 0)) return 0;
  const score = 2 * (Math.log(inner) / Math.LN2);
  return Math.min(10, Math.max(0, score));
}

export type ClimbScoreBand = {
  id: string;
  label: string;
  min: number;
};

export const CLIMB_SCORE_BANDS: readonly ClimbScoreBand[] = [
  { id: "flat", label: "Flat", min: 0 },
  { id: "mostly-flat", label: "Mostly flat", min: 0.15 },
  { id: "rolling", label: "Rolling", min: 0.75 },
  { id: "hilly", label: "Hilly", min: 1.75 },
  { id: "mountainous", label: "Mountainous", min: 3.25 },
  { id: "mountain-stage", label: "Mountain stage", min: 5.25 },
  { id: "extreme", label: "Extreme mountain stage", min: 7.5 },
];

export function climbScoreBand(score: number): ClimbScoreBand {
  let band = CLIMB_SCORE_BANDS[0]!;
  for (const item of CLIMB_SCORE_BANDS) {
    if (score >= item.min) band = item;
  }
  return band;
}

type AltitudePoint = {
  index: number;
  timeSeconds: number | null;
  distanceMeters: number;
  altitudeMeters: number;
};

/** Ramer–Douglas–Peucker on (distance km × 100, elevation m). Returns kept positions. */
function reduceProfile(points: readonly AltitudePoint[], epsilon: number): number[] {
  const count = points.length;
  if (count <= 2) return points.map((_, index) => index);
  const keep = new Uint8Array(count);
  keep[0] = 1;
  keep[count - 1] = 1;
  const stack: [number, number][] = [[0, count - 1]];
  const xs = (point: AltitudePoint) =>
    (point.distanceMeters / 1_000) * RDP_HORIZONTAL_SCALE;
  while (stack.length > 0) {
    const [first, last] = stack.pop()!;
    const a = points[first]!;
    const b = points[last]!;
    const ax = xs(a);
    const ay = a.altitudeMeters;
    const bx = xs(b);
    const by = b.altitudeMeters;
    const dx = bx - ax;
    const dy = by - ay;
    const length = Math.hypot(dx, dy);
    let maxDistance = -1;
    let maxIndex = -1;
    for (let index = first + 1; index < last; index += 1) {
      const point = points[index]!;
      const px = xs(point);
      const py = point.altitudeMeters;
      const distance =
        length > 0
          ? Math.abs(dy * px - dx * py + bx * ay - by * ax) / length
          : Math.hypot(px - ax, py - ay);
      if (distance > maxDistance) {
        maxDistance = distance;
        maxIndex = index;
      }
    }
    if (maxIndex > 0 && maxDistance > epsilon) {
      keep[maxIndex] = 1;
      stack.push([first, maxIndex], [maxIndex, last]);
    }
  }
  const indices: number[] = [];
  for (let index = 0; index < count; index += 1) {
    if (keep[index]) indices.push(index);
  }
  return indices;
}

/**
 * Moving average of the residuals around a least-squares line, added back to
 * that line. Smoothing the residuals (not the altitude) keeps steady gradients
 * exact, so the profile reduction does not invent climbs at the edges.
 */
function smoothAltitudes(
  points: readonly AltitudePoint[],
  radius: number,
): number[] {
  const n = points.length;
  let sumX = 0;
  let sumY = 0;
  let sumXY = 0;
  let sumXX = 0;
  for (const point of points) {
    sumX += point.distanceMeters;
    sumY += point.altitudeMeters;
    sumXY += point.distanceMeters * point.altitudeMeters;
    sumXX += point.distanceMeters * point.distanceMeters;
  }
  const denominator = n * sumXX - sumX * sumX;
  const slope = denominator > 0 ? (n * sumXY - sumX * sumY) / denominator : 0;
  const intercept = (sumY - slope * sumX) / n;

  const residuals = new Array<number>(n);
  const prefix = new Array<number>(n + 1).fill(0);
  for (let index = 0; index < n; index += 1) {
    const point = points[index]!;
    const residual = point.altitudeMeters - (intercept + slope * point.distanceMeters);
    residuals[index] = residual;
    prefix[index + 1] = prefix[index]! + residual;
  }

  const smoothed = new Array<number>(n);
  for (let index = 0; index < n; index += 1) {
    const from = Math.max(0, index - radius);
    const to = Math.min(n - 1, index + radius);
    const windowCount = to - from + 1;
    const residual = (prefix[to + 1]! - prefix[from]!) / windowCount;
    const trend = intercept + slope * points[index]!.distanceMeters;
    smoothed[index] = trend + residual;
  }
  return smoothed;
}

/**
 * Find and score climbs from activity streams. Returns null when the stream
 * has no usable altitude data (missing, constant, or too few samples).
 */
export function analyzeClimbs(
  streams: ActivityStreams | null | undefined,
): ClimbAnalysis | null {
  if (!streams) return null;
  const count = Math.min(
    streams.time.length,
    streams.distance.length,
    streams.altitude.length,
  );
  if (count < 4) return null;

  const points: AltitudePoint[] = [];
  let maxDistance = 0;
  let minAltitude = Infinity;
  let maxAltitude = -Infinity;
  for (let index = 0; index < count; index += 1) {
    const rawDistance = streams.distance[index];
    const altitude = streams.altitude[index];
    const time = streams.time[index];
    if (
      typeof rawDistance !== "number" ||
      !Number.isFinite(rawDistance) ||
      rawDistance < 0 ||
      typeof altitude !== "number" ||
      !Number.isFinite(altitude) ||
      altitude < -600 ||
      altitude > 9_000
    ) {
      continue;
    }
    const distance = Math.max(maxDistance, rawDistance);
    const previous = points[points.length - 1];
    // Keep only movement; duplicate distances would divide by zero later.
    if (previous && distance <= previous.distanceMeters) continue;
    maxDistance = distance;
    points.push({
      index,
      timeSeconds:
        typeof time === "number" && Number.isFinite(time) ? time : null,
      distanceMeters: distance,
      altitudeMeters: altitude,
    });
    if (altitude < minAltitude) minAltitude = altitude;
    if (altitude > maxAltitude) maxAltitude = altitude;
  }

  if (points.length < 4) return null;
  const totalDistanceMeters = points[points.length - 1]!.distanceMeters;
  if (totalDistanceMeters < 200) return null;
  if (!(maxAltitude - minAltitude >= 3)) return null;

  const spacing = totalDistanceMeters / (points.length - 1);
  const smoothRadius = Math.min(8, Math.max(1, Math.round(60 / Math.max(spacing, 1))));
  const smoothed = smoothAltitudes(points, smoothRadius);

  // Build a work list with smoothed altitudes for the reduction, keeping the
  // original stream index and raw altitude for reporting.
  const work: AltitudePoint[] = points.map((point, index) => ({
    ...point,
    altitudeMeters: smoothed[index] ?? point.altitudeMeters,
  }));
  const kept = reduceProfile(work, RDP_EPSILON);

  let totalElevationGainMeters = 0;
  for (let index = 1; index < points.length; index += 1) {
    const gain = points[index]!.altitudeMeters - points[index - 1]!.altitudeMeters;
    if (gain > 0) totalElevationGainMeters += gain;
  }

  const climbs: Climb[] = [];
  for (let position = 0; position < kept.length - 1; position += 1) {
    const startPos = kept[position]!;
    const endPos = kept[position + 1]!;
    const start = points[startPos]!;
    const end = points[endPos]!;
    const gain = end.altitudeMeters - start.altitudeMeters;
    const distance = end.distanceMeters - start.distanceMeters;
    if (!(gain > 0) || !(distance > 0)) continue;

    // FIETS profile in ~200 m segments.
    const segments: { distanceMeters: number; elevationGainMeters: number }[] = [];
    let segmentStart = startPos;
    for (let cursor = startPos + 1; cursor <= endPos; cursor += 1) {
      const cursorPoint = points[cursor]!;
      const segmentDistance =
        cursorPoint.distanceMeters - points[segmentStart]!.distanceMeters;
      const isEnd = cursor === endPos;
      if (
        segmentDistance >= FIETS_PROFILE_SEGMENT_METERS ||
        (isEnd && cursor > segmentStart)
      ) {
        segments.push({
          distanceMeters: segmentDistance,
          elevationGainMeters:
            cursorPoint.altitudeMeters - points[segmentStart]!.altitudeMeters,
        });
        segmentStart = cursor;
      }
    }
    let maxGradientPercent =
      (gain / distance) * 100;
    for (const segment of segments) {
      if (segment.distanceMeters <= 0) continue;
      const gradient =
        (segment.elevationGainMeters / segment.distanceMeters) * 100;
      if (gradient > maxGradientPercent) maxGradientPercent = gradient;
    }

    const fiets = fietsFromProfile(segments, end.altitudeMeters);
    const category = climbCategoryForFiets(fiets);
    const averageGradient = gain / distance;
    const startTime = start.timeSeconds;
    const endTime = end.timeSeconds;
    climbs.push({
      startIndex: start.index,
      endIndex: end.index,
      startTimeSeconds: startTime,
      endTimeSeconds: endTime,
      durationSeconds:
        startTime !== null && endTime !== null && endTime >= startTime
          ? endTime - startTime
          : null,
      startDistanceMeters: start.distanceMeters,
      endDistanceMeters: end.distanceMeters,
      distanceMeters: distance,
      elevationGainMeters: gain,
      altitudeTopMeters: end.altitudeMeters,
      averageGradientPercent: averageGradient * 100,
      maxGradientPercent,
      fiets,
      category,
      countsForScore:
        averageGradient >= CLIMB_MIN_GRADIENT &&
        distance > CLIMB_MIN_DISTANCE_METERS,
    });
  }

  let sumFiets = 0;
  let climbDistanceMeters = 0;
  let climbElevationGainMeters = 0;
  for (const climb of climbs) {
    if (!climb.countsForScore) continue;
    sumFiets += climb.fiets;
    climbDistanceMeters += climb.distanceMeters;
    climbElevationGainMeters += climb.elevationGainMeters;
  }
  const flatShare = Math.min(
    1,
    Math.max(0, 1 - climbDistanceMeters / totalDistanceMeters),
  );
  const score = climbScoreFromFiets(
    sumFiets,
    totalDistanceMeters / 1_000,
    flatShare,
  );
  const categorized = climbs
    .filter((climb) => climb.category !== null)
    .sort(
      (a, b) =>
        CATEGORY_ORDER[a.category!] - CATEGORY_ORDER[b.category!] ||
        b.fiets - a.fiets,
    );

  return {
    score,
    flatPercent: flatShare * 100,
    hillyPercent: (1 - flatShare) * 100,
    climbs,
    categorized,
    maxCategory: hardestClimbCategory(climbs),
    totalDistanceMeters,
    totalElevationGainMeters,
    climbDistanceMeters,
    climbElevationGainMeters,
    sumFiets,
  };
}

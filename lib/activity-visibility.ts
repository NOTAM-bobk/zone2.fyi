import { z } from "zod";

/**
 * Shared, client-safe rules for who can see one activity. The activity page
 * uses these values in its visibility menu, Settings picks the default, and
 * the API routes validate every body and response with the same schemas.
 */

export const ACTIVITY_VISIBILITIES = ["self", "coach", "link"] as const;

export type ActivityVisibility = (typeof ACTIVITY_VISIBILITIES)[number];

/** New activities start shared with the athlete's accepted coaches. */
export const DEFAULT_ACTIVITY_VISIBILITY: ActivityVisibility = "coach";

export const ACTIVITY_VISIBILITY_OPTIONS: readonly {
  value: ActivityVisibility;
  label: string;
  description: string;
}[] = [
  {
    value: "self",
    label: "Just me",
    description: "Only you can see this activity. Your coach does not see it.",
  },
  {
    value: "coach",
    label: "Me and coach",
    description: "You and your accepted coaches can see this activity.",
  },
  {
    value: "link",
    label: "Anyone with link",
    description:
      "Anyone with the share link can see a summary of this activity.",
  },
];

export function parseActivityVisibility(value: unknown): ActivityVisibility {
  return value === "self" || value === "coach" || value === "link"
    ? value
    : DEFAULT_ACTIVITY_VISIBILITY;
}

export function getActivityVisibilityOption(value: ActivityVisibility) {
  return (
    ACTIVITY_VISIBILITY_OPTIONS.find((option) => option.value === value) ??
    ACTIVITY_VISIBILITY_OPTIONS[1]!
  );
}

export function activityVisibilityLabel(value: ActivityVisibility): string {
  return getActivityVisibilityOption(value).label;
}

/** Path prefix of a public share link. */
export const SHARED_ACTIVITY_PATH_PREFIX = "/shared/activity/";

/** Share tokens are 32 lowercase hex characters from a random 16-byte value. */
export const SHARE_TOKEN_PATTERN = /^[a-f0-9]{32}$/;

export function sharedActivityPath(token: string): string {
  return `${SHARED_ACTIVITY_PATH_PREFIX}${token}`;
}

/** Display units saved with the share snapshot. */
export const ACTIVITY_UNIT_SYSTEMS = ["metric", "imperial"] as const;
export type ActivityUnits = (typeof ACTIVITY_UNIT_SYSTEMS)[number];

const optionalMetric = (max: number) =>
  z.number().finite().nonnegative().max(max).nullable().optional();

/**
 * Public summary shown on a share link. It holds only headline numbers: no
 * streams, notes, provider keys, or account IDs.
 */
export const activityShareSummarySchema = z
  .object({
    type: z.string().trim().max(80).nullable().optional(),
    startDateLocal: z.string().trim().max(40),
    distanceMeters: optionalMetric(1_000_000),
    movingTimeSeconds: optionalMetric(1_000_000),
    elevationGainMeters: optionalMetric(20_000),
    averageHeartRate: optionalMetric(400),
    averageWatts: optionalMetric(5_000),
    trainingLoad: optionalMetric(10_000),
  })
  .strict();

export type ActivityShareSummary = z.infer<typeof activityShareSummarySchema>;

/** Fields stored for one shared activity, as the public page sees them. */
export type PublicSharedActivity = {
  name: string;
  type: string | null;
  startDateLocal: string;
  distanceMeters: number | null;
  movingTimeSeconds: number | null;
  elevationGainMeters: number | null;
  averageHeartRate: number | null;
  averageWatts: number | null;
  trainingLoad: number | null;
  /** Athlete's display units when the snapshot was saved. */
  units: ActivityUnits;
  athleteName: string;
};

export const activityVisibilityPutSchema = z
  .object({
    visibility: z.enum(ACTIVITY_VISIBILITIES),
    activityName: z.string().trim().min(1).max(160),
    activityDate: z.string().trim().max(40),
    summary: activityShareSummarySchema.nullable().optional(),
    units: z.enum(ACTIVITY_UNIT_SYSTEMS).optional(),
  })
  .strict();

export type ActivityVisibilityPutInput = z.infer<
  typeof activityVisibilityPutSchema
>;

export type ActivityVisibilityListResponse = {
  ok: true;
  available: boolean;
  /** Saved choice per activity ID. Missing IDs follow the Settings default. */
  visibilities: Record<string, ActivityVisibility>;
};

export type ActivityVisibilityResponse = {
  ok: true;
  available: boolean;
  /** Saved choice, or null when this activity still follows the Settings default. */
  visibility: ActivityVisibility | null;
  /** Public share path while the activity is set to "Anyone with link". */
  sharePath: string | null;
  message?: string;
};

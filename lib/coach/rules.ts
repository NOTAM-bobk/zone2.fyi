import { z } from "zod";
import { normalizePublicId, PUBLIC_ID_PATTERN } from "@/lib/account/rules";
import { isValidDateKey } from "@/lib/date-keys";
import { eventWriteSchema } from "@/lib/planning";
import { workoutFormSchema } from "@/lib/workout-library";

export const COACH_ID_MAX_CHARS = 80;

const UUID_PATTERN =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

export const coachLinkIdSchema = z
  .string()
  .regex(UUID_PATTERN, "Choose a coach or athlete from the list.");

export const coachPublicIdSchema = z
  .string()
  .transform(normalizePublicId)
  .pipe(z.string().regex(PUBLIC_ID_PATTERN, "Choose an athlete from the list."));

/** Public ID or public display name typed in the Add athlete dialog. */
export const coachAthleteRefSchema = z
  .string()
  .transform((value) =>
    value
      .replace(/[\u0000-\u001f\u007f]/g, " ")
      .replace(/\s+/g, " ")
      .trim(),
  )
  .pipe(
    z
      .string()
      .min(1, "Enter a public ID or public name.")
      .max(
        COACH_ID_MAX_CHARS,
        "Keep the public ID or name to 80 characters or fewer.",
      ),
  );

export const coachRequestActionSchema = z
  .object({
    action: z.literal("request"),
    athlete: coachAthleteRefSchema,
  })
  .strict();

export const coachRespondActionSchema = z
  .object({
    action: z.enum(["accept", "decline"]),
    id: coachLinkIdSchema,
  })
  .strict();

export const coachRemoveActionSchema = z
  .object({
    action: z.literal("remove_athlete"),
    id: coachLinkIdSchema,
  })
  .strict();

/** Athlete removes an accepted coach (or an old pending link). */
export const coachRemoveCoachActionSchema = z
  .object({
    action: z.literal("remove_coach"),
    id: coachLinkIdSchema,
  })
  .strict();

export const coachActionSchema = z.discriminatedUnion("action", [
  coachRequestActionSchema,
  coachRespondActionSchema,
  coachRemoveActionSchema,
  coachRemoveCoachActionSchema,
]);

export const COACH_EVENT_ATHLETE_LIMIT = 50;

/** One planned activity for one athlete, or a list of athletes at once. */
export const coachEventCreateSchema = z
  .object({
    athlete: coachPublicIdSchema.optional(),
    athletes: z
      .array(coachPublicIdSchema)
      .min(1, "Choose at least one athlete.")
      .max(
        COACH_EVENT_ATHLETE_LIMIT,
        `Choose up to ${COACH_EVENT_ATHLETE_LIMIT} athletes.`,
      )
      .optional(),
    event: eventWriteSchema,
  })
  .strict()
  .superRefine((value, ctx) => {
    if (!value.athlete && !value.athletes) {
      ctx.addIssue({
        code: "custom",
        path: ["athlete"],
        message: "Choose at least one athlete.",
      });
    }
    if (value.athlete && value.athletes) {
      ctx.addIssue({
        code: "custom",
        path: ["athletes"],
        message: "Choose one athlete or a list, not both.",
      });
    }
  });

export const coachEventUpdateSchema = z
  .object({
    event: eventWriteSchema,
  })
  .strict();

export const coachWorkoutSaveSchema = z
  .object({
    id: coachLinkIdSchema.optional(),
    form: workoutFormSchema,
  })
  .strict();

/** A coach's note on one activity an athlete shared with them. */
export const coachActivityNoteSchema = z
  .object({
    athlete: coachPublicIdSchema,
    activityId: z
      .string()
      .trim()
      .regex(/^[A-Za-z0-9][A-Za-z0-9_-]{0,63}$/, "Choose an activity first."),
    note: z
      .string()
      .trim()
      .min(1, "Write a note first.")
      .max(4000, "Keep the note to 4,000 characters or fewer."),
    activityName: z.string().max(160).optional(),
    activityDate: z.string().max(40).optional(),
  })
  .strict();

export type CoachActivityNoteInput = z.infer<typeof coachActivityNoteSchema>;

/** Max activity summaries one athlete shares with their coach in one request. */
export const COACH_ACTIVITY_SHARE_LIMIT = 120;

const optionalNumber = (max: number) =>
  z.number().finite().nonnegative().max(max).nullable().optional();

/** One activity summary an athlete shares with their accepted coaches. */
export const coachActivityShareItemSchema = z
  .object({
    activityId: z.string().trim().min(1).max(120),
    name: z.string().trim().max(200),
    type: z.string().trim().max(80).nullable().optional(),
    startDateLocal: z
      .string()
      .trim()
      .min(10)
      .max(40)
      .refine(
        (value) => isValidDateKey(value.slice(0, 10)),
        "Send a valid activity date.",
      ),
    distanceMeters: optionalNumber(1_000_000),
    movingTimeSeconds: optionalNumber(1_000_000),
    averageHeartRate: optionalNumber(400),
    trainingLoad: optionalNumber(10_000),
  })
  .strict();

export type CoachActivityShareItem = z.infer<
  typeof coachActivityShareItemSchema
>;

/** Body of POST /api/coach/activities: the athlete's activity summaries. */
export const coachActivityShareSchema = z
  .object({
    activities: z
      .array(coachActivityShareItemSchema)
      .max(COACH_ACTIVITY_SHARE_LIMIT),
  })
  .strict();

/* -------------------------------------------------------------------------- */
/* Groups and bulk athlete settings                                           */
/* -------------------------------------------------------------------------- */

export const COACH_GROUP_NAME_MAX = 80;
export const COACH_BULK_ATHLETE_LIMIT = 50;
export const COACH_CUSTOM_FIELD_LIMIT = 20;

export const coachGroupIdSchema = coachLinkIdSchema;

export const coachGroupNameSchema = z
  .string()
  .transform((value) =>
    value
      .replace(/[\u0000-\u001f\u007f]/g, " ")
      .replace(/\s+/g, " ")
      .trim(),
  )
  .pipe(
    z
      .string()
      .min(1, "Enter a group name.")
      .max(
        COACH_GROUP_NAME_MAX,
        `Keep the group name to ${COACH_GROUP_NAME_MAX} characters or fewer.`,
      ),
  );

export const coachGroupSettingsSchema = z
  .object({
    autoAssignCoach: z.boolean().default(false),
    shareActivities: z.boolean().default(true),
    allowDirectMessages: z.boolean().default(true),
    requireAthleteApproval: z.boolean().default(true),
  })
  .strict();

export type CoachGroupSettings = z.infer<typeof coachGroupSettingsSchema>;

/** Fill missing group settings with the safe defaults. */
export function normalizeCoachGroupSettings(raw: unknown): CoachGroupSettings {
  const parsed = coachGroupSettingsSchema.safeParse(
    raw !== null && typeof raw === "object" && !Array.isArray(raw) ? raw : {},
  );
  if (parsed.success) return parsed.data;
  const loose = z
    .object({
      autoAssignCoach: z.boolean().catch(false),
      shareActivities: z.boolean().catch(true),
      allowDirectMessages: z.boolean().catch(true),
      requireAthleteApproval: z.boolean().catch(true),
    })
    .parse(raw !== null && typeof raw === "object" && !Array.isArray(raw) ? raw : {});
  return loose;
}

const coachGroupSettingsPatchSchema = z
  .object({
    autoAssignCoach: z.boolean().optional(),
    shareActivities: z.boolean().optional(),
    allowDirectMessages: z.boolean().optional(),
    requireAthleteApproval: z.boolean().optional(),
  })
  .strict();

export const coachGroupCreateSchema = z
  .object({
    name: coachGroupNameSchema,
    defaultCoach: coachPublicIdSchema.nullable().optional(),
    settings: coachGroupSettingsPatchSchema.optional(),
  })
  .strict();

export const coachGroupUpdateSchema = z
  .object({
    name: coachGroupNameSchema.optional(),
    defaultCoach: coachPublicIdSchema.nullable().optional(),
    settings: coachGroupSettingsPatchSchema.optional(),
  })
  .strict()
  .refine(
    (value) =>
      value.name !== undefined ||
      value.defaultCoach !== undefined ||
      value.settings !== undefined,
    { message: "Nothing to update." },
  );

export const coachGroupMemberAddSchema = z
  .object({
    athlete: coachAthleteRefSchema,
  })
  .strict();

export const coachCustomFieldSchema = z
  .object({
    key: z.string().trim().min(1, "Enter a field name.").max(40, "Keep field names to 40 characters or fewer."),
    value: z.string().trim().max(200, "Keep field values to 200 characters or fewer."),
  })
  .strict();

export const coachCustomFieldsSchema = z
  .array(coachCustomFieldSchema)
  .max(
    COACH_CUSTOM_FIELD_LIMIT,
    `Use up to ${COACH_CUSTOM_FIELD_LIMIT} custom fields.`,
  )
  .superRefine((fields, ctx) => {
    const seen = new Set<string>();
    fields.forEach((field, index) => {
      const key = field.key.toLowerCase();
      if (seen.has(key)) {
        ctx.addIssue({
          code: "custom",
          path: [index, "key"],
          message: "Field names must be unique.",
        });
      }
      seen.add(key);
    });
  });

function optionalNumberInRange(min: number, max: number, label: string) {
  return z
    .number()
    .finite()
    .min(min, `${label} must be at least ${min}.`)
    .max(max, `${label} must be ${max} or less.`)
    .nullable()
    .optional();
}

export const coachAthleteZonesSchema = z
  .object({
    ftpWatts: optionalNumberInRange(50, 2_000, "FTP"),
    maxHeartRate: optionalNumberInRange(100, 250, "Max heart rate"),
    restingHeartRate: optionalNumberInRange(30, 100, "Resting heart rate"),
    lthr: optionalNumberInRange(100, 250, "Threshold heart rate"),
    thresholdPaceMps: optionalNumberInRange(1, 10, "Threshold pace"),
  })
  .strict();

export const COACH_ATHLETE_FEATURE_KEYS = [
  "directMessages",
  "activityNotes",
  "calendarPlanning",
  "planSharing",
  "groupChat",
] as const;

export type CoachAthleteFeatureKey = (typeof COACH_ATHLETE_FEATURE_KEYS)[number];

export const coachAthleteFeaturesSchema = z
  .object({
    directMessages: z.boolean().optional(),
    activityNotes: z.boolean().optional(),
    calendarPlanning: z.boolean().optional(),
    planSharing: z.boolean().optional(),
    groupChat: z.boolean().optional(),
  })
  .strict();

export const coachAthleteSettingsPatchSchema = z
  .object({
    customFields: coachCustomFieldsSchema.optional(),
    zones: coachAthleteZonesSchema.optional(),
    features: coachAthleteFeaturesSchema.optional(),
  })
  .strict()
  .refine(
    (value) =>
      value.customFields !== undefined ||
      value.zones !== undefined ||
      value.features !== undefined,
    { message: "Choose at least one setting to apply." },
  );

export const coachAthleteBulkSettingsSchema = z
  .object({
    athletes: z
      .array(coachPublicIdSchema)
      .min(1, "Select at least one athlete.")
      .max(
        COACH_BULK_ATHLETE_LIMIT,
        `Select up to ${COACH_BULK_ATHLETE_LIMIT} athletes at once.`,
      )
      .transform((ids) => [...new Set(ids)]),
    settings: coachAthleteSettingsPatchSchema,
  })
  .strict();

export type CoachAthleteZones = z.infer<typeof coachAthleteZonesSchema>;
export type CoachAthleteFeatures = z.infer<typeof coachAthleteFeaturesSchema>;
export type CoachAthleteSettingsPatch = z.infer<
  typeof coachAthleteSettingsPatchSchema
>;
export type CoachAthleteBulkSettingsInput = z.infer<
  typeof coachAthleteBulkSettingsSchema
>;

/** Merge only the provided blocks into an athlete's saved settings. */
export function mergeCoachAthleteSettings(
  existing: {
    customFields: { key: string; value: string }[];
    zones: CoachAthleteZones;
    features: CoachAthleteFeatures;
  },
  patch: CoachAthleteSettingsPatch,
): {
  customFields: { key: string; value: string }[];
  zones: CoachAthleteZones;
  features: CoachAthleteFeatures;
} {
  const zones: CoachAthleteZones = { ...existing.zones };
  if (patch.zones) {
    for (const [key, value] of Object.entries(patch.zones)) {
      if (value !== undefined) {
        (zones as Record<string, number | null | undefined>)[key] = value;
      }
    }
  }
  const features: CoachAthleteFeatures = { ...existing.features };
  if (patch.features) {
    for (const [key, value] of Object.entries(patch.features)) {
      if (value !== undefined) {
        (features as Record<string, boolean | undefined>)[key] = value;
      }
    }
  }
  return {
    customFields: patch.customFields ? patch.customFields : existing.customFields,
    zones,
    features,
  };
}

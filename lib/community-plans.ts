import { z } from "zod";
import { weekdayOfKey } from "@/lib/date-keys";
import {
  PLAN_LEVELS,
  getPlanTemplate,
  type PlanLevel,
  type PlanTemplateId,
  type PlanTemplateFamily,
  type TrainingPlan,
} from "@/lib/plan-templates";

/**
 * Shared, client-safe rules for community training plans.
 *
 * A community plan is a small, self-contained training structure: a few
 * details plus weeks of sessions. Only these fields are ever made public.
 * Private athlete plans live in their own table, so unpublishing a community
 * plan never changes the owner's private copy.
 */

export const COMMUNITY_SPORTS = ["run", "ride", "swim", "tri"] as const;
export type CommunitySport = (typeof COMMUNITY_SPORTS)[number];

export const COMMUNITY_SPORT_OPTIONS: readonly {
  value: CommunitySport;
  label: string;
}[] = [
  { value: "run", label: "Running" },
  { value: "ride", label: "Cycling" },
  { value: "swim", label: "Swimming" },
  { value: "tri", label: "Triathlon" },
];

/** Sport group used for icons and colour marks in the UI. */
export function communitySportGroup(
  sport: CommunitySport,
): "run" | "ride" | "swim" | "other" {
  return sport === "tri" ? "other" : sport;
}

export function communitySportLabel(sport: CommunitySport): string {
  return (
    COMMUNITY_SPORT_OPTIONS.find((option) => option.value === sport)?.label ??
    "Training"
  );
}

export const COMMUNITY_GOALS = [
  "5k",
  "10k",
  "half-marathon",
  "marathon",
  "ultra",
  "cycling",
  "triathlon",
  "general",
] as const;
export type CommunityGoal = (typeof COMMUNITY_GOALS)[number];

export const COMMUNITY_GOAL_OPTIONS: readonly {
  value: CommunityGoal;
  label: string;
}[] = [
  { value: "5k", label: "5K" },
  { value: "10k", label: "10K" },
  { value: "half-marathon", label: "Half marathon" },
  { value: "marathon", label: "Marathon" },
  { value: "ultra", label: "Ultra" },
  { value: "cycling", label: "Cycling" },
  { value: "triathlon", label: "Triathlon" },
  { value: "general", label: "General fitness" },
];

export function communityGoalLabel(goal: CommunityGoal): string {
  return (
    COMMUNITY_GOAL_OPTIONS.find((option) => option.value === goal)?.label ??
    "General fitness"
  );
}

export const COMMUNITY_LEVEL_OPTIONS: readonly {
  value: PlanLevel;
  label: string;
}[] = [
  { value: "beginner", label: "Beginner" },
  { value: "intermediate", label: "Intermediate" },
  { value: "advanced", label: "Advanced" },
];

export function communityLevelLabel(level: PlanLevel): string {
  return (
    COMMUNITY_LEVEL_OPTIONS.find((option) => option.value === level)?.label ??
    "Intermediate"
  );
}

export const COMMUNITY_SESSION_TYPES = [
  "easy",
  "long",
  "tempo",
  "intervals",
  "cross",
  "rest",
  "strength",
  "race",
  "brick",
] as const;
export type CommunitySessionType = (typeof COMMUNITY_SESSION_TYPES)[number];

export const COMMUNITY_SESSION_TYPE_OPTIONS: readonly {
  value: CommunitySessionType;
  label: string;
}[] = [
  { value: "easy", label: "Easy" },
  { value: "long", label: "Long" },
  { value: "tempo", label: "Tempo" },
  { value: "intervals", label: "Intervals" },
  { value: "cross", label: "Cross training" },
  { value: "rest", label: "Rest" },
  { value: "strength", label: "Strength" },
  { value: "race", label: "Race" },
  { value: "brick", label: "Brick" },
];

export function communitySessionTypeLabel(
  type: CommunitySessionType,
): string {
  return (
    COMMUNITY_SESSION_TYPE_OPTIONS.find((option) => option.value === type)
      ?.label ?? "Session"
  );
}

export const COMMUNITY_DAYS: readonly {
  value: number;
  label: string;
  short: string;
}[] = [
  { value: 1, label: "Monday", short: "Mon" },
  { value: 2, label: "Tuesday", short: "Tue" },
  { value: 3, label: "Wednesday", short: "Wed" },
  { value: 4, label: "Thursday", short: "Thu" },
  { value: 5, label: "Friday", short: "Fri" },
  { value: 6, label: "Saturday", short: "Sat" },
  { value: 0, label: "Sunday", short: "Sun" },
];

export function communityDayLabel(day: number): string {
  return COMMUNITY_DAYS.find((option) => option.value === day)?.label ?? "Monday";
}

export function communityDayShort(day: number): string {
  return COMMUNITY_DAYS.find((option) => option.value === day)?.short ?? "Mon";
}

/** Caps that keep plan content small and safe to show in the library. */
export const COMMUNITY_PLAN_LIMITS = {
  titleMin: 3,
  titleMax: 80,
  descriptionMax: 1_200,
  sessionNameMax: 80,
  sessionDescriptionMax: 400,
  sessionDurationMaxMinutes: 600,
  authorMax: 40,
  tagMax: 24,
  tagsMax: 5,
  weeksMin: 1,
  weeksMax: 52,
  sessionsPerWeekMin: 1,
  sessionsPerWeekMax: 14,
  sessionsPerWeekMaxPerWeek: 21,
  focusMax: 160,
  reportDetailsMax: 500,
  planListLimit: 60,
} as const;

export const COMMUNITY_WEEK_FILTERS = ["all", "1-4", "5-8", "9-12", "13+"] as const;
export type CommunityWeekFilter = (typeof COMMUNITY_WEEK_FILTERS)[number];

export const COMMUNITY_WEEK_FILTER_OPTIONS: readonly {
  value: CommunityWeekFilter;
  label: string;
}[] = [
  { value: "all", label: "Any length" },
  { value: "1-4", label: "1–4 weeks" },
  { value: "5-8", label: "5–8 weeks" },
  { value: "9-12", label: "9–12 weeks" },
  { value: "13+", label: "13+ weeks" },
];

export const COMMUNITY_SORTS = ["newest", "copied", "updated"] as const;
export type CommunitySort = (typeof COMMUNITY_SORTS)[number];

export const COMMUNITY_SORT_OPTIONS: readonly {
  value: CommunitySort;
  label: string;
}[] = [
  { value: "newest", label: "Newest" },
  { value: "copied", label: "Most copied" },
  { value: "updated", label: "Recently updated" },
];

export const COMMUNITY_REPORT_REASONS = ["spam", "inappropriate", "other"] as const;
export type CommunityReportReason = (typeof COMMUNITY_REPORT_REASONS)[number];

export const COMMUNITY_REPORT_REASON_OPTIONS: readonly {
  value: CommunityReportReason;
  label: string;
}[] = [
  { value: "spam", label: "Spam" },
  { value: "inappropriate", label: "Inappropriate content" },
  { value: "other", label: "Other" },
];

export const COMMUNITY_PLANS_PATH = "/community/plans";
const DEMO_PLAN_ID_PATTERN = /^demo-[a-z0-9-]{1,48}$/;

export function communityPlanPath(id: string): string {
  return `${COMMUNITY_PLANS_PATH}/${encodeURIComponent(id)}`;
}

export function isDemoCommunityPlanId(id: string): boolean {
  return DEMO_PLAN_ID_PATTERN.test(id);
}

/* -------------------------------------------------------------------------- */
/* Schemas                                                                    */
/* -------------------------------------------------------------------------- */

export const communityPlanSessionSchema = z
  .object({
    day: z.number().int().min(0).max(6),
    type: z.enum(COMMUNITY_SESSION_TYPES),
    name: z
      .string()
      .trim()
      .min(1, "Add a name for each session.")
      .max(
        COMMUNITY_PLAN_LIMITS.sessionNameMax,
        `Keep session names to ${COMMUNITY_PLAN_LIMITS.sessionNameMax} characters or fewer.`,
      ),
    description: z
      .string()
      .trim()
      .max(
        COMMUNITY_PLAN_LIMITS.sessionDescriptionMax,
        `Keep session notes to ${COMMUNITY_PLAN_LIMITS.sessionDescriptionMax} characters or fewer.`,
      )
      .default(""),
    durationMinutes: z
      .number()
      .int()
      .min(0)
      .max(COMMUNITY_PLAN_LIMITS.sessionDurationMaxMinutes)
      .nullable()
      .default(null),
  })
  .strict();

export const communityPlanWeekSchema = z
  .object({
    weekNumber: z.number().int().min(1).max(COMMUNITY_PLAN_LIMITS.weeksMax),
    focus: z
      .string()
      .trim()
      .max(COMMUNITY_PLAN_LIMITS.focusMax)
      .default(""),
    sessions: z
      .array(communityPlanSessionSchema)
      .max(COMMUNITY_PLAN_LIMITS.sessionsPerWeekMaxPerWeek)
      .default([]),
  })
  .strict();

export const communityPlanStructureSchema = z
  .object({
    weeks: z
      .array(communityPlanWeekSchema)
      .min(1, "Add at least one week.")
      .max(COMMUNITY_PLAN_LIMITS.weeksMax),
  })
  .strict();

export type CommunityPlanSession = z.infer<typeof communityPlanSessionSchema>;
export type CommunityPlanWeek = z.infer<typeof communityPlanWeekSchema>;
export type CommunityPlanStructure = z.infer<typeof communityPlanStructureSchema>;

const tagSchema = z
  .string()
  .trim()
  .min(1, "Remove empty tags.")
  .max(
    COMMUNITY_PLAN_LIMITS.tagMax,
    `Keep each tag to ${COMMUNITY_PLAN_LIMITS.tagMax} characters or fewer.`,
  );

export function normalizeCommunityTags(tags: readonly string[]): string[] {
  const seen = new Set<string>();
  const cleaned: string[] = [];
  for (const raw of tags) {
    const tag = raw.trim().slice(0, COMMUNITY_PLAN_LIMITS.tagMax);
    if (!tag) continue;
    const key = tag.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    cleaned.push(tag);
    if (cleaned.length >= COMMUNITY_PLAN_LIMITS.tagsMax) break;
  }
  return cleaned;
}

/** Split a comma-separated tag input into clean, unique tags. */
export function parseCommunityTagsInput(value: string): string[] {
  return normalizeCommunityTags(value.split(","));
}

export function formatCommunityTagsInput(tags: readonly string[]): string {
  return tags.join(", ");
}

const planContentShape = {
  title: z
    .string()
    .trim()
    .min(
      COMMUNITY_PLAN_LIMITS.titleMin,
      "Add a title of at least 3 characters.",
    )
    .max(
      COMMUNITY_PLAN_LIMITS.titleMax,
      `Keep the title to ${COMMUNITY_PLAN_LIMITS.titleMax} characters or fewer.`,
    ),
  description: z
    .string()
    .trim()
    .max(
      COMMUNITY_PLAN_LIMITS.descriptionMax,
      `Keep the description to ${COMMUNITY_PLAN_LIMITS.descriptionMax} characters or fewer.`,
    )
    .default(""),
  sport: z.enum(COMMUNITY_SPORTS),
  goalType: z.enum(COMMUNITY_GOALS),
  weeks: z
    .number()
    .int()
    .min(COMMUNITY_PLAN_LIMITS.weeksMin)
    .max(COMMUNITY_PLAN_LIMITS.weeksMax),
  sessionsPerWeek: z
    .number()
    .int()
    .min(COMMUNITY_PLAN_LIMITS.sessionsPerWeekMin)
    .max(COMMUNITY_PLAN_LIMITS.sessionsPerWeekMax),
  level: z.enum(PLAN_LEVELS),
  tags: z
    .array(tagSchema)
    .max(
      COMMUNITY_PLAN_LIMITS.tagsMax,
      `Use up to ${COMMUNITY_PLAN_LIMITS.tagsMax} tags.`,
    )
    .default([])
    .transform((tags) => normalizeCommunityTags(tags)),
  structure: communityPlanStructureSchema,
};

type StructureCheckInput = {
  weeks: number;
  structure: CommunityPlanStructure;
};

function addStructureIssues(
  value: StructureCheckInput,
  ctx: z.RefinementCtx,
): void {
  if (value.structure.weeks.length !== value.weeks) {
    ctx.addIssue({
      code: "custom",
      path: ["structure", "weeks"],
      message: "Add one week of sessions for each week in the plan.",
    });
    return;
  }
  for (let index = 0; index < value.structure.weeks.length; index += 1) {
    if (value.structure.weeks[index]?.weekNumber !== index + 1) {
      ctx.addIssue({
        code: "custom",
        path: ["structure", "weeks"],
        message: "Week numbers must run in order from 1.",
      });
      return;
    }
  }
}

export const communityPlanContentSchema = z
  .object(planContentShape)
  .strict()
  .superRefine(addStructureIssues);

export type CommunityPlanContent = z.infer<typeof communityPlanContentSchema>;

const authorNameSchema = z
  .string()
  .trim()
  .max(
    COMMUNITY_PLAN_LIMITS.authorMax,
    `Keep the display name to ${COMMUNITY_PLAN_LIMITS.authorMax} characters or fewer.`,
  );

export const communityPlanPublishSchema = z
  .object({
    planId: z.string().uuid("Choose a plan to publish."),
    authorName: authorNameSchema.optional(),
  })
  .strict();

export type CommunityPlanPublishInput = z.infer<
  typeof communityPlanPublishSchema
>;

export const communityPlanUpdateSchema = z
  .object({
    title: planContentShape.title.optional(),
    description: planContentShape.description.optional(),
    sport: planContentShape.sport.optional(),
    goalType: planContentShape.goalType.optional(),
    weeks: planContentShape.weeks.optional(),
    sessionsPerWeek: planContentShape.sessionsPerWeek.optional(),
    level: planContentShape.level.optional(),
    tags: z
      .array(tagSchema)
      .max(COMMUNITY_PLAN_LIMITS.tagsMax)
      .transform((tags) => normalizeCommunityTags(tags))
      .optional(),
    structure: communityPlanStructureSchema.optional(),
    authorName: authorNameSchema.optional(),
    published: z.boolean().optional(),
  })
  .strict()
  .superRefine((value, ctx) => {
    if (value.weeks !== undefined && value.structure !== undefined) {
      addStructureIssues(
        { weeks: value.weeks, structure: value.structure },
        ctx,
      );
    }
  });

export type CommunityPlanUpdateInput = z.infer<
  typeof communityPlanUpdateSchema
>;

export const communityPlanQuerySchema = z.object({
  q: z.string().trim().max(80).optional().default(""),
  sport: z.union([z.enum(COMMUNITY_SPORTS), z.literal("all")]).optional().default("all"),
  goal: z.union([z.enum(COMMUNITY_GOALS), z.literal("all")]).optional().default("all"),
  weeks: z.enum(COMMUNITY_WEEK_FILTERS).optional().default("all"),
  level: z.union([z.enum(PLAN_LEVELS), z.literal("all")]).optional().default("all"),
  sort: z.enum(COMMUNITY_SORTS).optional().default("newest"),
});

export type CommunityPlanQuery = z.infer<typeof communityPlanQuerySchema>;

export const EMPTY_COMMUNITY_PLAN_QUERY: CommunityPlanQuery = {
  q: "",
  sport: "all",
  goal: "all",
  weeks: "all",
  level: "all",
  sort: "newest",
};

export const communityPlanReportSchema = z
  .object({
    reason: z.enum(COMMUNITY_REPORT_REASONS),
    details: z
      .string()
      .trim()
      .max(
        COMMUNITY_PLAN_LIMITS.reportDetailsMax,
        `Keep details to ${COMMUNITY_PLAN_LIMITS.reportDetailsMax} characters or fewer.`,
      )
      .optional(),
  })
  .strict();

export type CommunityPlanReportInput = z.infer<
  typeof communityPlanReportSchema
>;

/** Clean a public author display name. Never an email or an account id. */
export function cleanCommunityAuthorName(value: string | null | undefined): string {
  const cleaned = (value ?? "")
    .replace(/[\u0000-\u001f\u007f]/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, COMMUNITY_PLAN_LIMITS.authorMax);
  return cleaned.length > 0 ? cleaned : "Zone2 athlete";
}

/** Private plan create body. `publish` publishes it in the same request. */
export const myPlanCreateSchema = z
  .object({
    ...planContentShape,
    publish: z.boolean().optional().default(false),
    authorName: authorNameSchema.optional(),
  })
  .strict()
  .superRefine(addStructureIssues);

export type MyPlanCreateInput = z.infer<typeof myPlanCreateSchema>;

/** Private plan edit body. Every field is optional; merged before validation. */
export const myPlanPatchSchema = z
  .object({
    title: planContentShape.title.optional(),
    description: planContentShape.description.optional(),
    sport: planContentShape.sport.optional(),
    goalType: planContentShape.goalType.optional(),
    weeks: planContentShape.weeks.optional(),
    sessionsPerWeek: planContentShape.sessionsPerWeek.optional(),
    level: planContentShape.level.optional(),
    tags: z
      .array(tagSchema)
      .max(COMMUNITY_PLAN_LIMITS.tagsMax)
      .transform((tags) => normalizeCommunityTags(tags))
      .optional(),
    structure: communityPlanStructureSchema.optional(),
  })
  .strict();

export type MyPlanPatchInput = z.infer<typeof myPlanPatchSchema>;

/* -------------------------------------------------------------------------- */
/* Public and private shapes                                                  */
/* -------------------------------------------------------------------------- */

export type CommunityPlanSummary = {
  id: string;
  title: string;
  description: string;
  sport: CommunitySport;
  goalType: CommunityGoal;
  weeks: number;
  sessionsPerWeek: number;
  level: PlanLevel;
  tags: string[];
  authorName: string;
  copyCount: number;
  publishedAt: string;
  updatedAt: string;
  /** True for the built-in sample plans shown in demo mode. */
  demo?: boolean;
};

export type CommunityPlanDetail = CommunityPlanSummary & {
  structure: CommunityPlanStructure;
};

export type MyPlanSource = {
  planId: string;
  title: string;
  authorName: string;
};

export type MyPlanPublication = {
  id: string;
  status: "published" | "unpublished";
  copyCount: number;
  publishedAt: string | null;
};

export type MyPlan = {
  id: string;
  title: string;
  description: string;
  sport: CommunitySport;
  goalType: CommunityGoal;
  weeks: number;
  sessionsPerWeek: number;
  level: PlanLevel;
  tags: string[];
  structure: CommunityPlanStructure;
  source: MyPlanSource | null;
  publication: MyPlanPublication | null;
  createdAt: string;
  updatedAt: string;
};

export type CommunityPlansListResponse = {
  ok: true;
  /** False when shared storage is missing or its migration has not run. */
  configured: boolean;
  /** True when the plans are sample plans rather than stored ones. */
  demo: boolean;
  plans: CommunityPlanSummary[];
  message?: string;
};

export type CommunityPlanDetailResponse = {
  ok: true;
  plan: CommunityPlanDetail;
};

export type MyPlansListResponse = {
  ok: true;
  configured: boolean;
  demo: boolean;
  plans: MyPlan[];
  message?: string;
};

/* -------------------------------------------------------------------------- */
/* Filter, search, and sort helpers                                           */
/* -------------------------------------------------------------------------- */

export function matchesWeekFilter(weeks: number, filter: CommunityWeekFilter): boolean {
  switch (filter) {
    case "all":
      return true;
    case "1-4":
      return weeks >= 1 && weeks <= 4;
    case "5-8":
      return weeks >= 5 && weeks <= 8;
    case "9-12":
      return weeks >= 9 && weeks <= 12;
    case "13+":
      return weeks >= 13;
  }
}

/** Filter and sort plan summaries by search text, filters, and sort order. */
export function filterAndSortCommunityPlans<
  T extends CommunityPlanSummary,
>(plans: readonly T[], rawQuery: Partial<CommunityPlanQuery>): T[] {
  const query = { ...EMPTY_COMMUNITY_PLAN_QUERY, ...rawQuery };
  const needle = query.q.trim().toLowerCase();
  const filtered = plans.filter((plan) => {
    if (needle && !plan.title.toLowerCase().includes(needle)) return false;
    if (query.sport !== "all" && plan.sport !== query.sport) return false;
    if (query.goal !== "all" && plan.goalType !== query.goal) return false;
    if (query.level !== "all" && plan.level !== query.level) return false;
    if (!matchesWeekFilter(plan.weeks, query.weeks)) return false;
    return true;
  });

  return filtered.sort((a, b) => {
    if (query.sort === "copied") {
      if (b.copyCount !== a.copyCount) return b.copyCount - a.copyCount;
      return b.publishedAt.localeCompare(a.publishedAt);
    }
    if (query.sort === "updated") {
      return b.updatedAt.localeCompare(a.updatedAt);
    }
    return b.publishedAt.localeCompare(a.publishedAt);
  });
}

export function countCommunityPlanSessions(structure: CommunityPlanStructure): number {
  return structure.weeks.reduce(
    (sum, week) =>
      sum + week.sessions.filter((session) => session.type !== "rest").length,
    0,
  );
}

/** Drop everything except the public fields of a community plan. */
export function toCommunityPlanSummary(plan: CommunityPlanDetail): CommunityPlanSummary {
  const summary: CommunityPlanSummary = {
    id: plan.id,
    title: plan.title,
    description: plan.description,
    sport: plan.sport,
    goalType: plan.goalType,
    weeks: plan.weeks,
    sessionsPerWeek: plan.sessionsPerWeek,
    level: plan.level,
    tags: plan.tags,
    authorName: plan.authorName,
    copyCount: plan.copyCount,
    publishedAt: plan.publishedAt,
    updatedAt: plan.updatedAt,
  };
  if (plan.demo) summary.demo = true;
  return summary;
}

/* -------------------------------------------------------------------------- */
/* Starter structure and race plan conversion                                 */
/* -------------------------------------------------------------------------- */

const STARTER_DAYS = [1, 3, 5, 6, 2, 4, 0] as const;

const SPORT_NOUN: Record<CommunitySport, { easy: string; long: string }> = {
  run: { easy: "easy run", long: "long run" },
  ride: { easy: "easy spin", long: "long ride" },
  swim: { easy: "easy swim", long: "long swim" },
  tri: { easy: "easy aerobic session", long: "long endurance session" },
};

function starterSession(
  sport: CommunitySport,
  level: PlanLevel,
  role: "easy" | "quality" | "tempo" | "long" | "strength",
  weekNumber: number,
  totalWeeks: number,
): Omit<CommunityPlanSession, "day"> {
  const noun = SPORT_NOUN[sport];
  const taper = totalWeeks >= 4 && weekNumber === totalWeeks;
  const easyMinutes =
    (level === "beginner" ? 30 : level === "advanced" ? 45 : 40) +
    (taper ? -10 : 0);
  if (role === "long") {
    const minutes = taper
      ? easyMinutes + 25
      : easyMinutes + 20 + Math.min(60, weekNumber * 5);
    return {
      type: "long",
      name: `Long ${sport === "run" ? "run" : sport === "ride" ? "ride" : sport === "swim" ? "swim" : "session"}`,
      description: `Steady ${noun.long} at conversational effort. Keep the pace relaxed and finish with energy left.`,
      durationMinutes: minutes,
    };
  }
  if (role === "quality") {
    return {
      type: "intervals",
      name: sport === "swim" ? "Swim intervals" : sport === "ride" ? "Interval ride" : "Interval session",
      description:
        sport === "swim"
          ? "Warm up easy, then 6 × 100 m at a hard but controlled effort with 20 s rest. Cool down easy."
          : "Warm up 12 min easy. Main set: 5 × 2 min hard with 2 min easy recovery. Cool down 10 min easy.",
      durationMinutes: easyMinutes + 10,
    };
  }
  if (role === "tempo") {
    return {
      type: "tempo",
      name: sport === "swim" ? "Swim tempo" : sport === "ride" ? "Tempo ride" : "Tempo session",
      description:
        "Warm up easy, then 20 min at a comfortably hard tempo effort you can hold with control. Cool down easy.",
      durationMinutes: easyMinutes + 5,
    };
  }
  if (role === "strength") {
    return {
      type: "strength",
      name: "Strength & mobility",
      description:
        "30 min general strength: squats, hip hinges, single-leg work, core, and mobility. Stop 2–3 reps before failure.",
      durationMinutes: 30,
    };
  }
  return {
    type: "easy",
    name: `Easy ${sport === "run" ? "run" : sport === "ride" ? "ride" : sport === "swim" ? "swim" : "session"}`,
    description: `Relaxed ${noun.easy} at conversational effort. Keep it easy so the next quality day feels fresh.`,
    durationMinutes: easyMinutes,
  };
}

/**
 * Build a simple, sensible week-by-week starter structure for a new plan or
 * for newly added weeks. Athletes edit the sessions freely afterward.
 */
export function buildStarterStructure(input: {
  sport: CommunitySport;
  level: PlanLevel;
  weeks: number;
  sessionsPerWeek: number;
}): CommunityPlanStructure {
  const totalWeeks = Math.min(
    COMMUNITY_PLAN_LIMITS.weeksMax,
    Math.max(COMMUNITY_PLAN_LIMITS.weeksMin, Math.round(input.weeks)),
  );
  const perWeek = Math.min(
    COMMUNITY_PLAN_LIMITS.sessionsPerWeekMax,
    Math.max(COMMUNITY_PLAN_LIMITS.sessionsPerWeekMin, Math.round(input.sessionsPerWeek)),
  );
  const weeks: CommunityPlanWeek[] = [];
  for (let weekIndex = 0; weekIndex < totalWeeks; weekIndex += 1) {
    const weekNumber = weekIndex + 1;
    const phaseFocus =
      totalWeeks >= 4 && weekNumber === totalWeeks
        ? "Taper week. Keep the sessions light and arrive fresh."
        : weekNumber <= Math.max(1, Math.round(totalWeeks / 3))
          ? "Build a steady aerobic base with relaxed sessions."
          : "Add a little quality while the long session grows.";
    const sessions: CommunityPlanSession[] = [];
    for (let index = 0; index < perWeek; index += 1) {
      const day = STARTER_DAYS[index % STARTER_DAYS.length]!;
      let role: "easy" | "quality" | "tempo" | "long" | "strength" = "easy";
      if (index === perWeek - 1) role = "long";
      else if (index === 1 && perWeek >= 3) {
        role = weekNumber % 2 === 0 ? "tempo" : "quality";
      } else if (index === 2 && perWeek >= 5) role = "strength";
      else if (index === 1 && perWeek === 2 && weekNumber % 2 === 0) role = "quality";
      sessions.push({
        day,
        ...starterSession(input.sport, input.level, role, weekNumber, totalWeeks),
      });
    }
    sessions.sort((a, b) => daySortOrder(a.day) - daySortOrder(b.day));
    weeks.push({
      weekNumber,
      focus: phaseFocus,
      sessions,
    });
  }
  return { weeks };
}

function daySortOrder(day: number): number {
  // Monday first, Sunday last.
  return day === 0 ? 7 : day;
}

export function sortStructureSessions(structure: CommunityPlanStructure): CommunityPlanStructure {
  return {
    weeks: structure.weeks.map((week) => ({
      ...week,
      sessions: [...week.sessions].sort(
        (a, b) => daySortOrder(a.day) - daySortOrder(b.day),
      ),
    })),
  };
}

const TEMPLATE_GOAL: Record<PlanTemplateId, CommunityGoal> = {
  mile: "general",
  "5k": "5k",
  "10k": "10k",
  "15k": "general",
  "10mile": "general",
  half: "half-marathon",
  marathon: "marathon",
  "50k": "ultra",
  cycling: "cycling",
  century: "cycling",
  swimming: "general",
  "5k-swim": "general",
  triathlon: "triathlon",
  olympic: "triathlon",
  "half-iron": "triathlon",
  year: "general",
};

const FAMILY_SPORT: Record<PlanTemplateFamily, CommunitySport> = {
  run: "run",
  ride: "ride",
  swim: "swim",
  tri: "tri",
};

/** Convert a generated race plan into community plan content ready to publish. */
export function trainingPlanToCommunityContent(
  plan: TrainingPlan,
): CommunityPlanContent {
  const template = getPlanTemplate(plan.templateId);
  const level: PlanLevel = "intermediate";
  const weeks = plan.weeks.map((week, index) => ({
    weekNumber: index + 1,
    focus: week.focus.slice(0, COMMUNITY_PLAN_LIMITS.focusMax),
    sessions: week.sessions.map((session) => ({
      day: weekdayOfKey(session.date),
      type: session.type,
      name: session.name.slice(0, COMMUNITY_PLAN_LIMITS.sessionNameMax),
      description: session.description.slice(
        0,
        COMMUNITY_PLAN_LIMITS.sessionDescriptionMax,
      ),
      durationMinutes:
        session.durationMinutes === null
          ? null
          : Math.max(
              0,
              Math.min(
                COMMUNITY_PLAN_LIMITS.sessionDurationMaxMinutes,
                Math.round(session.durationMinutes),
              ),
            ),
    })),
  }));
  const title = plan.title.trim().slice(0, COMMUNITY_PLAN_LIMITS.titleMax);
  const description = plan.notes
    .slice(0, 3)
    .join(" ")
    .slice(0, COMMUNITY_PLAN_LIMITS.descriptionMax);
  const tag = template.name.slice(0, COMMUNITY_PLAN_LIMITS.tagMax);
  return {
    title: title.length >= COMMUNITY_PLAN_LIMITS.titleMin ? title : `${template.name} plan`,
    description,
    sport: FAMILY_SPORT[template.family],
    goalType: TEMPLATE_GOAL[plan.templateId] ?? "general",
    weeks: weeks.length,
    sessionsPerWeek: Math.min(
      COMMUNITY_PLAN_LIMITS.sessionsPerWeekMax,
      Math.max(
        COMMUNITY_PLAN_LIMITS.sessionsPerWeekMin,
        Math.round(plan.summary.sessionsPerWeek),
      ),
    ),
    level,
    tags: tag ? [tag] : [],
    structure: { weeks },
  };
}

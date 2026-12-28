import { BUILT_IN_COMMUNITY_PLANS } from "@/lib/demo/community-plans";
import {
  cleanCommunityAuthorName,
  communityPlanContentSchema,
  communityPlanStructureSchema,
  filterAndSortCommunityPlans,
  isDemoCommunityPlanId,
  toCommunityPlanSummary,
  type CommunityGoal,
  type CommunityPlanContent,
  type CommunityPlanDetail,
  type CommunityPlanQuery,
  type CommunityPlanStructure,
  type CommunityPlanSummary,
  type CommunityPlanUpdateInput,
  type CommunityReportReason,
  type CommunitySport,
  type MyPlan,
  type MyPlanPatchInput,
} from "@/lib/community-plans";
import { PLAN_LEVELS, type PlanLevel } from "@/lib/plan-templates";

/**
 * Server-only storage adapter for community plans and private athlete plans.
 *
 * Tables have RLS enabled with no public policies; only the service role key
 * reaches them. Owner account ids never leave this module. Reads for the
 * public library always filter to status 'published'.
 */

const REQUEST_TIMEOUT_MS = 10_000;
const UUID_PATTERN =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

export const COMMUNITY_PLAN_NOT_CONFIGURED_MESSAGE =
  "Community plans need shared storage on this deployment. Add SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY, then run the community plans database migration.";
export const COMMUNITY_PLAN_NOT_READY_MESSAGE =
  "Community plans storage is not ready. Run supabase/migrations/20270105000000_community_plans.sql, then try again.";

export class CommunityPlanStoreError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    message: string,
    readonly field?: string,
  ) {
    super(message);
    this.name = "CommunityPlanStoreError";
  }
}

type StoreConfig = { url: string; key: string };

function storeConfig(): StoreConfig | null {
  const rawUrl = process.env.SUPABASE_URL?.trim();
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY?.trim();
  if (!rawUrl || !key) return null;
  let url: URL;
  try {
    url = new URL(rawUrl);
  } catch {
    return null;
  }
  if (url.protocol !== "https:" && url.protocol !== "http:") return null;
  return { url: rawUrl.replace(/\/+$/, ""), key };
}

export function isCommunityPlanStoreConfigured(): boolean {
  return storeConfig() !== null;
}

type RestOptions = {
  method?: "GET" | "POST" | "PATCH" | "DELETE";
  query?: Record<string, string | undefined>;
  body?: unknown;
  prefer?: string;
};

async function rest<T>(path: string, options: RestOptions = {}): Promise<T> {
  const config = storeConfig();
  if (!config) {
    throw new CommunityPlanStoreError(
      503,
      "community_plans_not_configured",
      COMMUNITY_PLAN_NOT_CONFIGURED_MESSAGE,
    );
  }
  const params = new URLSearchParams();
  for (const [key, value] of Object.entries(options.query ?? {})) {
    if (value !== undefined) params.set(key, value);
  }
  const query = params.toString();
  const url = `${config.url}/rest/v1/${path}${query ? `?${query}` : ""}`;
  const headers: Record<string, string> = {
    apikey: config.key,
    Authorization: `Bearer ${config.key}`,
    Accept: "application/json",
  };
  if (options.body !== undefined) headers["Content-Type"] = "application/json";
  if (options.prefer) headers.Prefer = options.prefer;

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS);
  let response: Response;
  try {
    response = await fetch(url, {
      method: options.method ?? "GET",
      headers,
      body:
        options.body === undefined ? undefined : JSON.stringify(options.body),
      cache: "no-store",
      signal: controller.signal,
    });
  } catch {
    throw new CommunityPlanStoreError(
      502,
      "community_plans_store_unreachable",
      "Community plans storage could not be reached. Try again.",
    );
  } finally {
    clearTimeout(timer);
  }

  const text = await response.text().catch(() => "");
  if (!response.ok) {
    if (
      response.status === 404 ||
      /PGRST205|42P01|does not exist/i.test(text)
    ) {
      throw new CommunityPlanStoreError(
        503,
        "community_plans_not_ready",
        COMMUNITY_PLAN_NOT_READY_MESSAGE,
      );
    }
    if (response.status === 401 || response.status === 403) {
      throw new CommunityPlanStoreError(
        503,
        "community_plans_not_ready",
        "Community plans storage rejected the server key. Check the database settings.",
      );
    }
    if (response.status === 409) {
      throw new CommunityPlanStoreError(
        409,
        "conflict",
        "That change conflicted with another update. Try again.",
      );
    }
    throw new CommunityPlanStoreError(
      502,
      "community_plans_store_error",
      "Community plans storage returned an error. Try again.",
    );
  }
  if (!text) return null as T;
  try {
    return JSON.parse(text) as T;
  } catch {
    throw new CommunityPlanStoreError(
      502,
      "community_plans_store_error",
      "Community plans storage returned an unreadable answer. Try again.",
    );
  }
}

function asString(value: unknown, maxLength: number): string {
  return typeof value === "string" ? value.trim().slice(0, maxLength) : "";
}

function asTimestamp(value: unknown): string {
  const text = asString(value, 40);
  return text.length > 0 ? text : "";
}

function isUuid(value: string): boolean {
  return UUID_PATTERN.test(value);
}

function isSport(value: unknown): value is CommunitySport {
  return (
    value === "run" || value === "ride" || value === "swim" || value === "tri"
  );
}

function isGoal(value: unknown): value is CommunityGoal {
  return (
    typeof value === "string" &&
    [
      "5k",
      "10k",
      "half-marathon",
      "marathon",
      "ultra",
      "cycling",
      "triathlon",
      "general",
    ].includes(value)
  );
}

function isLevel(value: unknown): value is PlanLevel {
  return (PLAN_LEVELS as readonly string[]).includes(value as string);
}

function asInteger(
  value: unknown,
  min: number,
  max: number,
): number | null {
  return typeof value === "number" &&
    Number.isInteger(value) &&
    value >= min &&
    value <= max
    ? value
    : null;
}

function asTags(value: unknown): string[] {
  if (!Array.isArray(value)) return [];
  return value
    .filter((item): item is string => typeof item === "string")
    .map((item) => item.trim().slice(0, 24))
    .filter(Boolean)
    .slice(0, 5);
}

function parseStructure(value: unknown): CommunityPlanStructure | null {
  const parsed = communityPlanStructureSchema.safeParse(value);
  return parsed.success ? parsed.data : null;
}

function likeQuery(value: string): string {
  // PostgREST ilike uses * as its wildcard. Drop characters with special
  // meaning in the filter grammar instead of trying to escape them.
  return value
    .replace(/[*%_\\,()]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

/* -------------------------------------------------------------------------- */
/* Row mapping                                                                */
/* -------------------------------------------------------------------------- */

type PlanRow = {
  id?: unknown;
  owner_account_id?: unknown;
  source_private_plan_id?: unknown;
  status?: unknown;
  title?: unknown;
  description?: unknown;
  sport?: unknown;
  goal_type?: unknown;
  weeks?: unknown;
  sessions_per_week?: unknown;
  level?: unknown;
  tags?: unknown;
  structure?: unknown;
  author_name?: unknown;
  copy_count?: unknown;
  published_at?: unknown;
  created_at?: unknown;
  updated_at?: unknown;
  source_plan_id?: unknown;
  source_title?: unknown;
  source_author?: unknown;
};

const COMMUNITY_COLUMNS =
  "id,title,description,sport,goal_type,weeks,sessions_per_week,level,tags,structure,author_name,copy_count,published_at,created_at,updated_at";
const OWNED_COMMUNITY_COLUMNS = `owner_account_id,status,source_private_plan_id,${COMMUNITY_COLUMNS}`;
const MY_PLAN_COLUMNS =
  "id,title,description,sport,goal_type,weeks,sessions_per_week,level,tags,structure,source_plan_id,source_title,source_author,created_at,updated_at";

function toCommunityDetail(
  row: PlanRow | null | undefined,
): CommunityPlanDetail | null {
  if (!row) return null;
  const id = asString(row.id, 40);
  const title = asString(row.title, 80);
  const sport = row.sport;
  const goalType = row.goal_type;
  const level = row.level;
  const weeks = asInteger(row.weeks, 1, 52);
  const sessionsPerWeek = asInteger(row.sessions_per_week, 1, 14);
  const structure = parseStructure(row.structure);
  if (
    !isUuid(id) ||
    !title ||
    !isSport(sport) ||
    !isGoal(goalType) ||
    !isLevel(level) ||
    weeks === null ||
    sessionsPerWeek === null ||
    !structure
  ) {
    return null;
  }
  const publishedAt = asTimestamp(row.published_at);
  const updatedAt = asTimestamp(row.updated_at);
  return {
    id,
    title,
    description: asString(row.description, 1_200),
    sport,
    goalType,
    weeks,
    sessionsPerWeek,
    level,
    tags: asTags(row.tags),
    authorName: cleanCommunityAuthorName(asString(row.author_name, 80)),
    copyCount: asInteger(row.copy_count, 0, 1_000_000) ?? 0,
    publishedAt,
    updatedAt,
    structure,
  };
}

function toMyPlan(
  row: PlanRow | null | undefined,
  publication: MyPlan["publication"] = null,
): MyPlan | null {
  if (!row) return null;
  const id = asString(row.id, 40);
  const title = asString(row.title, 80);
  const sport = row.sport;
  const goalType = row.goal_type;
  const level = row.level;
  const weeks = asInteger(row.weeks, 1, 52);
  const sessionsPerWeek = asInteger(row.sessions_per_week, 1, 14);
  const structure = parseStructure(row.structure);
  if (
    !isUuid(id) ||
    !title ||
    !isSport(sport) ||
    !isGoal(goalType) ||
    !isLevel(level) ||
    weeks === null ||
    sessionsPerWeek === null ||
    !structure
  ) {
    return null;
  }
  const sourcePlanId = asString(row.source_plan_id, 80);
  const sourceTitle = asString(row.source_title, 160);
  const sourceAuthor = asString(row.source_author, 80);
  const source =
    sourcePlanId && sourceTitle
      ? {
          planId: sourcePlanId,
          title: sourceTitle,
          authorName: cleanCommunityAuthorName(sourceAuthor),
        }
      : null;
  return {
    id,
    title,
    description: asString(row.description, 1_200),
    sport,
    goalType,
    weeks,
    sessionsPerWeek,
    level,
    tags: asTags(row.tags),
    structure,
    source,
    publication,
    createdAt: asTimestamp(row.created_at),
    updatedAt: asTimestamp(row.updated_at),
  };
}

function contentColumns(
  content: CommunityPlanContent,
): Record<string, unknown> {
  return {
    title: content.title,
    description: content.description,
    sport: content.sport,
    goal_type: content.goalType,
    weeks: content.weeks,
    sessions_per_week: content.sessionsPerWeek,
    level: content.level,
    tags: content.tags,
    structure: content.structure,
  };
}

function asValidationError(error: {
  issues: readonly { message: string; path: readonly PropertyKey[] }[];
}): CommunityPlanStoreError {
  const issue = error.issues[0];
  const field =
    typeof issue?.path[0] === "string" ? issue.path[0] : undefined;
  return new CommunityPlanStoreError(
    400,
    "validation_error",
    issue?.message ?? "Check the plan details and try again.",
    field,
  );
}

/* -------------------------------------------------------------------------- */
/* Private plans                                                              */
/* -------------------------------------------------------------------------- */

export async function listMyPlans(accountId: string): Promise<MyPlan[]> {
  const [rows, publications] = await Promise.all([
    rest<PlanRow[]>("mytempo_training_plans", {
      query: {
        select: MY_PLAN_COLUMNS,
        account_id: `eq.${accountId}`,
        order: "updated_at.desc",
        limit: "100",
      },
    }),
    rest<PlanRow[]>("mytempo_community_plans", {
      query: {
        select: "id,source_private_plan_id,status,copy_count,published_at",
        owner_account_id: `eq.${accountId}`,
        limit: "100",
      },
    }),
  ]);

  const publicationByPlan = new Map<string, MyPlan["publication"]>();
  for (const row of Array.isArray(publications) ? publications : []) {
    const sourcePlanId = asString(row.source_private_plan_id, 40);
    const id = asString(row.id, 40);
    if (!sourcePlanId || !isUuid(id)) continue;
    publicationByPlan.set(sourcePlanId, {
      id,
      status: row.status === "published" ? "published" : "unpublished",
      copyCount: asInteger(row.copy_count, 0, 1_000_000) ?? 0,
      publishedAt: asTimestamp(row.published_at) || null,
    });
  }

  const plans: MyPlan[] = [];
  for (const row of Array.isArray(rows) ? rows : []) {
    const id = asString(row.id, 40);
    const plan = toMyPlan(row, publicationByPlan.get(id) ?? null);
    if (plan) plans.push(plan);
  }
  return plans;
}

export async function getMyPlan(
  accountId: string,
  planId: string,
): Promise<MyPlan | null> {
  if (!isUuid(planId)) return null;
  const rows = await rest<PlanRow[]>("mytempo_training_plans", {
    query: {
      select: MY_PLAN_COLUMNS,
      id: `eq.${planId}`,
      account_id: `eq.${accountId}`,
      limit: "1",
    },
  });
  return toMyPlan(Array.isArray(rows) ? rows[0] : null);
}

export async function createMyPlan(input: {
  accountId: string;
  content: CommunityPlanContent;
  publish: boolean;
  authorName: string;
}): Promise<{ plan: MyPlan; communityPlan: CommunityPlanDetail | null }> {
  const now = new Date().toISOString();
  const inserted = await rest<PlanRow[]>("mytempo_training_plans", {
    method: "POST",
    query: { select: MY_PLAN_COLUMNS },
    prefer: "return=representation",
    body: {
      account_id: input.accountId,
      ...contentColumns(input.content),
      created_at: now,
      updated_at: now,
    },
  });
  const plan = toMyPlan(Array.isArray(inserted) ? inserted[0] : null);
  if (!plan) {
    throw new CommunityPlanStoreError(
      502,
      "community_plans_store_error",
      "Community plans storage did not save the plan. Try again.",
    );
  }

  if (!input.publish) return { plan, communityPlan: null };

  const communityPlan = await insertCommunityPlan({
    accountId: input.accountId,
    sourcePrivatePlanId: plan.id,
    content: input.content,
    authorName: input.authorName,
    publishedAt: now,
  });
  return {
    plan: {
      ...plan,
      publication: {
        id: communityPlan.id,
        status: "published",
        copyCount: communityPlan.copyCount,
        publishedAt: communityPlan.publishedAt,
      },
    },
    communityPlan,
  };
}

async function insertCommunityPlan(input: {
  accountId: string;
  sourcePrivatePlanId: string | null;
  content: CommunityPlanContent;
  authorName: string;
  publishedAt: string;
}): Promise<CommunityPlanDetail> {
  const now = new Date().toISOString();
  const inserted = await rest<PlanRow[]>("mytempo_community_plans", {
    method: "POST",
    query: { select: COMMUNITY_COLUMNS },
    prefer: "return=representation",
    body: {
      owner_account_id: input.accountId,
      source_private_plan_id: input.sourcePrivatePlanId,
      status: "published",
      ...contentColumns(input.content),
      author_name: cleanCommunityAuthorName(input.authorName),
      copy_count: 0,
      published_at: input.publishedAt,
      created_at: now,
      updated_at: now,
    },
  });
  const saved = toCommunityDetail(Array.isArray(inserted) ? inserted[0] : null);
  if (!saved) {
    throw new CommunityPlanStoreError(
      502,
      "community_plans_store_error",
      "Community plans storage did not publish the plan. Try again.",
    );
  }
  return saved;
}

export async function publishMyPlan(input: {
  accountId: string;
  planId: string;
  authorName: string;
}): Promise<CommunityPlanDetail> {
  const plan = await getMyPlan(input.accountId, input.planId);
  if (!plan) {
    throw new CommunityPlanStoreError(
      404,
      "not_found",
      "That plan was not found.",
    );
  }
  const existingRows = await rest<PlanRow[]>("mytempo_community_plans", {
    query: {
      select: OWNED_COMMUNITY_COLUMNS,
      source_private_plan_id: `eq.${plan.id}`,
      owner_account_id: `eq.${input.accountId}`,
      limit: "1",
    },
  });
  const existing = Array.isArray(existingRows) ? existingRows[0] : null;

  if (existing && existing.status === "published") {
    throw new CommunityPlanStoreError(
      409,
      "conflict",
      "This plan is already published in the community library.",
    );
  }

  const content = communityPlanContentSchema.safeParse({
    title: plan.title,
    description: plan.description,
    sport: plan.sport,
    goalType: plan.goalType,
    weeks: plan.weeks,
    sessionsPerWeek: plan.sessionsPerWeek,
    level: plan.level,
    tags: plan.tags,
    structure: plan.structure,
  });
  if (!content.success) throw asValidationError(content.error);

  const now = new Date().toISOString();
  if (existing) {
    // Republish the existing row so the public link stays the same.
    const existingId = asString(existing.id, 40);
    const updated = await rest<PlanRow[]>("mytempo_community_plans", {
      method: "PATCH",
      query: {
        id: `eq.${existingId}`,
        owner_account_id: `eq.${input.accountId}`,
        select: COMMUNITY_COLUMNS,
      },
      prefer: "return=representation",
      body: {
        status: "published",
        ...contentColumns(content.data),
        author_name: cleanCommunityAuthorName(input.authorName),
        published_at: now,
        updated_at: now,
      },
    });
    const saved = toCommunityDetail(
      Array.isArray(updated) ? updated[0] : null,
    );
    if (!saved) {
      throw new CommunityPlanStoreError(
        502,
        "community_plans_store_error",
        "Community plans storage did not publish the plan. Try again.",
      );
    }
    return saved;
  }

  return insertCommunityPlan({
    accountId: input.accountId,
    sourcePrivatePlanId: plan.id,
    content: content.data,
    authorName: input.authorName,
    publishedAt: now,
  });
}

export async function updateMyPlan(input: {
  accountId: string;
  planId: string;
  patch: MyPlanPatchInput;
}): Promise<MyPlan> {
  const existing = await getMyPlan(input.accountId, input.planId);
  if (!existing) {
    throw new CommunityPlanStoreError(
      404,
      "not_found",
      "That plan was not found.",
    );
  }
  const merged = communityPlanContentSchema.safeParse({
    title: input.patch.title ?? existing.title,
    description: input.patch.description ?? existing.description,
    sport: input.patch.sport ?? existing.sport,
    goalType: input.patch.goalType ?? existing.goalType,
    weeks: input.patch.weeks ?? existing.weeks,
    sessionsPerWeek: input.patch.sessionsPerWeek ?? existing.sessionsPerWeek,
    level: input.patch.level ?? existing.level,
    tags: input.patch.tags ?? existing.tags,
    structure: input.patch.structure ?? existing.structure,
  });
  if (!merged.success) throw asValidationError(merged.error);

  const updated = await rest<PlanRow[]>("mytempo_training_plans", {
    method: "PATCH",
    query: {
      id: `eq.${existing.id}`,
      account_id: `eq.${input.accountId}`,
      select: MY_PLAN_COLUMNS,
    },
    prefer: "return=representation",
    body: {
      ...contentColumns(merged.data),
      updated_at: new Date().toISOString(),
    },
  });
  const plan = toMyPlan(
    Array.isArray(updated) ? updated[0] : null,
    existing.publication,
  );
  if (!plan) {
    throw new CommunityPlanStoreError(
      404,
      "not_found",
      "That plan was not found.",
    );
  }
  return plan;
}

export async function deleteMyPlan(input: {
  accountId: string;
  planId: string;
}): Promise<void> {
  if (!isUuid(input.planId)) {
    throw new CommunityPlanStoreError(
      404,
      "not_found",
      "That plan was not found.",
    );
  }
  const deleted = await rest<{ id?: unknown }[]>("mytempo_training_plans", {
    method: "DELETE",
    query: {
      id: `eq.${input.planId}`,
      account_id: `eq.${input.accountId}`,
      select: "id",
    },
    prefer: "return=representation",
  });
  if (!Array.isArray(deleted) || deleted.length === 0) {
    throw new CommunityPlanStoreError(
      404,
      "not_found",
      "That plan was not found.",
    );
  }
}

/* -------------------------------------------------------------------------- */
/* Public community library                                                   */
/* -------------------------------------------------------------------------- */

export async function listPublicCommunityPlans(
  query: CommunityPlanQuery,
): Promise<CommunityPlanSummary[]> {
  const restQuery: Record<string, string | undefined> = {
    select: COMMUNITY_COLUMNS,
    status: "eq.published",
    limit: String(60),
  };
  const needle = likeQuery(query.q);
  if (needle.length > 0) restQuery.title = `ilike.*${needle}*`;
  if (query.sport !== "all") restQuery.sport = `eq.${query.sport}`;
  if (query.goal !== "all") restQuery.goal_type = `eq.${query.goal}`;
  if (query.level !== "all") restQuery.level = `eq.${query.level}`;
  // Narrow by one bound in PostgREST, then apply the exact week window in JS
  // below so the range filter stays easy to read and test.
  if (query.weeks === "1-4") restQuery.weeks = "lte.4";
  else if (query.weeks === "5-8") restQuery.weeks = "lte.8";
  else if (query.weeks === "9-12") restQuery.weeks = "lte.12";
  else if (query.weeks === "13+") restQuery.weeks = "gte.13";
  restQuery.order =
    query.sort === "copied"
      ? "copy_count.desc,published_at.desc"
      : query.sort === "updated"
        ? "updated_at.desc"
        : "published_at.desc";

  const rows = await rest<PlanRow[]>("mytempo_community_plans", {
    query: restQuery,
  });
  const details = (Array.isArray(rows) ? rows : [])
    // Never rely on the query filter alone: drop any non-published row.
    .filter((row) => row.status === "published")
    .map(toCommunityDetail)
    .filter((plan): plan is CommunityPlanDetail => plan !== null);
  // Filter and sort again in JS so query parsing never widens the result.
  // Built-in editorial plans stay in the library even when storage is empty.
  return filterAndSortCommunityPlans(
    [...details, ...BUILT_IN_COMMUNITY_PLANS],
    query,
  ).map(toCommunityPlanSummary);
}

export async function getPublishedCommunityPlan(
  planId: string,
): Promise<CommunityPlanDetail | null> {
  if (!isUuid(planId)) return null;
  const rows = await rest<PlanRow[]>("mytempo_community_plans", {
    query: {
      select: COMMUNITY_COLUMNS,
      id: `eq.${planId}`,
      status: "eq.published",
      limit: "1",
    },
  });
  const row = Array.isArray(rows) ? rows[0] : null;
  if (!row || row.status !== "published") return null;
  return toCommunityDetail(row);
}

export async function isCommunityPlanOwner(
  planId: string,
  accountId: string,
): Promise<boolean> {
  if (!isUuid(planId) || !isUuid(accountId)) return false;
  const rows = await rest<{ id?: unknown }[]>("mytempo_community_plans", {
    query: {
      select: "id",
      id: `eq.${planId}`,
      owner_account_id: `eq.${accountId}`,
      status: "eq.published",
      limit: "1",
    },
  });
  return Array.isArray(rows) && rows.length > 0;
}

async function getOwnedCommunityRecord(
  accountId: string,
  planId: string,
): Promise<{ plan: CommunityPlanDetail; status: string } | null> {
  if (!isUuid(planId)) return null;
  const rows = await rest<PlanRow[]>("mytempo_community_plans", {
    query: {
      select: OWNED_COMMUNITY_COLUMNS,
      id: `eq.${planId}`,
      owner_account_id: `eq.${accountId}`,
      limit: "1",
    },
  });
  const row = Array.isArray(rows) ? rows[0] : null;
  const plan = toCommunityDetail(row);
  if (!row || !plan) return null;
  return { plan, status: row.status === "published" ? "published" : "unpublished" };
}

export async function updateCommunityPlan(input: {
  accountId: string;
  planId: string;
  patch: CommunityPlanUpdateInput;
}): Promise<CommunityPlanDetail> {
  const record = await getOwnedCommunityRecord(input.accountId, input.planId);
  if (!record) {
    throw new CommunityPlanStoreError(
      404,
      "not_found",
      "That published plan was not found.",
    );
  }
  const { plan, status } = record;
  const merged = communityPlanContentSchema.safeParse({
    title: input.patch.title ?? plan.title,
    description: input.patch.description ?? plan.description,
    sport: input.patch.sport ?? plan.sport,
    goalType: input.patch.goalType ?? plan.goalType,
    weeks: input.patch.weeks ?? plan.weeks,
    sessionsPerWeek: input.patch.sessionsPerWeek ?? plan.sessionsPerWeek,
    level: input.patch.level ?? plan.level,
    tags: input.patch.tags ?? plan.tags,
    structure: input.patch.structure ?? plan.structure,
  });
  if (!merged.success) throw asValidationError(merged.error);

  const now = new Date().toISOString();
  const published = input.patch.published ?? status === "published";
  const authorName =
    input.patch.authorName !== undefined
      ? cleanCommunityAuthorName(input.patch.authorName)
      : plan.authorName;
  const publishedAt =
    published && status !== "published" ? now : published ? plan.publishedAt || now : null;

  const updated = await rest<PlanRow[]>("mytempo_community_plans", {
    method: "PATCH",
    query: {
      id: `eq.${plan.id}`,
      owner_account_id: `eq.${input.accountId}`,
      select: COMMUNITY_COLUMNS,
    },
    prefer: "return=representation",
    body: {
      status: published ? "published" : "unpublished",
      ...contentColumns(merged.data),
      author_name: authorName,
      published_at: publishedAt,
      updated_at: now,
    },
  });
  const saved = toCommunityDetail(Array.isArray(updated) ? updated[0] : null);
  if (!saved) {
    throw new CommunityPlanStoreError(
      404,
      "not_found",
      "That published plan was not found.",
    );
  }
  return saved;
}

export async function deleteCommunityPlan(input: {
  accountId: string;
  planId: string;
}): Promise<void> {
  if (!isUuid(input.planId)) {
    throw new CommunityPlanStoreError(
      404,
      "not_found",
      "That published plan was not found.",
    );
  }
  const deleted = await rest<{ id?: unknown }[]>("mytempo_community_plans", {
    method: "DELETE",
    query: {
      id: `eq.${input.planId}`,
      owner_account_id: `eq.${input.accountId}`,
      select: "id",
    },
    prefer: "return=representation",
  });
  if (!Array.isArray(deleted) || deleted.length === 0) {
    throw new CommunityPlanStoreError(
      404,
      "not_found",
      "That published plan was not found.",
    );
  }
}

/* -------------------------------------------------------------------------- */
/* Copy and reports                                                           */
/* -------------------------------------------------------------------------- */

export type CopyCommunityPlanResult = {
  plan: MyPlan;
  /** Copy count after this copy, for the page to show right away. */
  copyCount: number;
};

export async function copyCommunityPlan(input: {
  accountId: string;
  source: CommunityPlanDetail;
}): Promise<CopyCommunityPlanResult> {
  const now = new Date().toISOString();
  const source = input.source;
  const inserted = await rest<PlanRow[]>("mytempo_training_plans", {
    method: "POST",
    query: { select: MY_PLAN_COLUMNS },
    prefer: "return=representation",
    body: {
      account_id: input.accountId,
      title: source.title,
      description: source.description,
      sport: source.sport,
      goal_type: source.goalType,
      weeks: source.weeks,
      sessions_per_week: source.sessionsPerWeek,
      level: source.level,
      tags: source.tags,
      structure: source.structure,
      source_plan_id: source.id,
      source_title: source.title.slice(0, 160),
      source_author: source.authorName.slice(0, 80),
      created_at: now,
      updated_at: now,
    },
  });
  const plan = toMyPlan(Array.isArray(inserted) ? inserted[0] : null);
  if (!plan) {
    throw new CommunityPlanStoreError(
      502,
      "community_plans_store_error",
      "Community plans storage did not save the copy. Try again.",
    );
  }
  // Demo and built-in plans have no stored row to count against.
  let copyCount = source.copyCount;
  if (!source.demo && !isDemoCommunityPlanId(source.id)) {
    const counted = await incrementCommunityCopyCount(source.id, source.copyCount);
    if (counted !== null) copyCount = counted;
  }
  return { plan, copyCount };
}

/**
 * Add one to a published plan's copy count and return the new number. Uses
 * the atomic database function when it exists, so two copies at the same time
 * both count; otherwise falls back to a fresh read and PATCH. A failed
 * counter update never loses the saved copy.
 */
async function incrementCommunityCopyCount(
  planId: string,
  fallbackCount: number,
): Promise<number | null> {
  try {
    const value = await rest<unknown>("rpc/mytempo_increment_community_plan_copy", {
      method: "POST",
      body: { target_id: planId },
    });
    const parsed =
      typeof value === "number"
        ? value
        : typeof value === "string" && value.trim() !== ""
          ? Number(value)
          : Number.NaN;
    if (Number.isFinite(parsed) && parsed >= 0) return Math.floor(parsed);
  } catch {
    // Older deployments without the function use the fallback below.
  }
  let base = fallbackCount;
  try {
    const latest = await getPublishedCommunityPlan(planId);
    if (latest) base = Math.max(base, latest.copyCount);
  } catch {
    // Keep the count from the page load when the fresh read fails.
  }
  const next = base + 1;
  try {
    await rest<null>("mytempo_community_plans", {
      method: "PATCH",
      query: {
        id: `eq.${planId}`,
        status: "eq.published",
      },
      prefer: "return=minimal",
      body: { copy_count: next },
    });
  } catch {
    // The copy is already saved; a failed counter update must not lose it.
  }
  return next;
}

export async function saveCommunityPlanReport(input: {
  planRef: string;
  planTitle: string;
  reason: CommunityReportReason;
  details: string;
  reporterAccountId: string | null;
}): Promise<void> {
  await rest<null>("mytempo_community_plan_reports", {
    method: "POST",
    prefer: "return=minimal",
    body: {
      plan_ref: input.planRef.slice(0, 80),
      plan_title: input.planTitle.slice(0, 120),
      reason: input.reason,
      details: input.details.slice(0, 500),
      reporter_account_id: input.reporterAccountId,
    },
  });
}

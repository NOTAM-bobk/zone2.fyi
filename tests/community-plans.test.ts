import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";
import {
  GET as getCommunityPlans,
  POST as postCommunityPlan,
} from "@/app/api/community/plans/route";
import {
  DELETE as deleteCommunityPlanRoute,
  GET as getCommunityPlan,
  PATCH as patchCommunityPlan,
} from "@/app/api/community/plans/[id]/route";
import { POST as copyCommunityPlanRoute } from "@/app/api/community/plans/[id]/copy/route";
import { POST as reportCommunityPlanRoute } from "@/app/api/community/plans/[id]/report/route";
import {
  GET as getMyPlans,
  POST as postMyPlan,
} from "@/app/api/planning/plans/route";
import {
  DELETE as deleteMyPlanRoute,
  PATCH as patchMyPlan,
} from "@/app/api/planning/plans/[id]/route";
import {
  EMPTY_COMMUNITY_PLAN_QUERY,
  buildStarterStructure,
  cleanCommunityAuthorName,
  communityPlanContentSchema,
  communityPlanQuerySchema,
  communityPlanReportSchema,
  communityPlanUpdateSchema,
  countCommunityPlanSessions,
  filterAndSortCommunityPlans,
  myPlanCreateSchema,
  trainingPlanToCommunityContent,
  type CommunityPlanContent,
  type CommunityPlanDetail,
  type CommunityPlanQuery,
} from "@/lib/community-plans";
import {
  copyCommunityPlan,
  getPublishedCommunityPlan,
  listPublicCommunityPlans,
  updateCommunityPlan,
} from "@/lib/community-plans/supabase";
import {
  BUILT_IN_COMMUNITY_PLANS,
  DEMO_COMMUNITY_PLANS,
  getBuiltInCommunityPlan,
  getDemoCommunityPlan,
} from "@/lib/demo/community-plans";
import { buildTrainingPlan, defaultPlanForm } from "@/lib/plan-templates";
import { communityPlanPublishLimiter } from "@/lib/security/rate-limit";
import type { AccountInfo } from "@/lib/account/rules";
import {
  createSessionToken,
  readSessionToken,
  type SessionPayload,
} from "@/lib/session";

const ORIGIN = "http://localhost:3000";
const SUPABASE_URL = "https://db.example.test";
const ACCOUNT_ID = "11111111-1111-4111-8111-111111111111";
const FLOOD_ID = "33333333-3333-4333-8333-333333333333";
const PLAN_ID = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const COMMUNITY_ID = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
const COPY_ID = "cccccccc-cccc-4ccc-8ccc-cccccccccccc";
const NOW_ISO = "2026-12-28T09:00:00.000Z";

const ACCOUNT: AccountInfo = {
  id: ACCOUNT_ID,
  email: "owner@example.com",
  publicId: "Z2-OWNER234",
  displayName: "Maya Runner",
  namePublic: true,
};

const FLOOD_ACCOUNT: AccountInfo = {
  id: FLOOD_ID,
  email: "flood@example.com",
  publicId: "Z2-FLOOD234",
  displayName: "Flood Tester",
  namePublic: true,
};

let mockSession: SessionPayload | null = null;

vi.mock("@/lib/session-server", () => ({
  readSessionFromCookies: vi.fn(async () => mockSession),
  requireSession: vi.fn(async () => mockSession),
}));

type FetchCall = {
  url: URL;
  method: string;
  body: unknown;
  headers: Record<string, string>;
};

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

function installFetch(
  handler: (call: FetchCall) => Response | Promise<Response>,
) {
  const calls: FetchCall[] = [];
  const fetchMock = vi.fn(
    async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = new URL(
        typeof input === "string"
          ? input
          : input instanceof URL
            ? input.toString()
            : input.url,
      );
      const headers: Record<string, string> = {};
      if (init?.headers instanceof Headers) {
        init.headers.forEach((value, key) => {
          headers[key.toLowerCase()] = value;
        });
      } else if (init?.headers) {
        for (const [key, value] of Object.entries(
          init.headers as Record<string, string>,
        )) {
          headers[key.toLowerCase()] = value;
        }
      }
      const bodyText = typeof init?.body === "string" ? init.body : null;
      const call: FetchCall = {
        url,
        method: (init?.method ?? "GET").toUpperCase(),
        body: bodyText ? JSON.parse(bodyText) : null,
        headers,
      };
      calls.push(call);
      return handler(call);
    },
  );
  vi.stubGlobal("fetch", fetchMock);
  return { fetchMock, calls };
}

function tableOf(url: URL): string {
  return url.pathname.split("/").pop() ?? "";
}

function makeRequest(
  path: string,
  options: {
    method?: string;
    body?: unknown;
    origin?: string;
  } = {},
): NextRequest {
  const method = options.method ?? "GET";
  const headers = new Headers({ host: "localhost:3000" });
  if (method !== "GET") headers.set("origin", options.origin ?? ORIGIN);
  if (options.body !== undefined) {
    headers.set("content-type", "application/json");
  }
  return new NextRequest(`${ORIGIN}${path}`, {
    method,
    headers,
    body: options.body === undefined ? undefined : JSON.stringify(options.body),
  });
}

function context(id: string) {
  return { params: Promise.resolve({ id }) };
}

async function signIn(account: AccountInfo | null) {
  mockSession = account
    ? await readSessionToken(await createSessionToken({ account }))
    : null;
}

async function signInDemo() {
  mockSession = await readSessionToken(await createSessionToken({ demo: true }));
}

const STRUCTURE = buildStarterStructure({
  sport: "run",
  level: "beginner",
  weeks: 2,
  sessionsPerWeek: 2,
});

function makeContent(
  overrides: Partial<CommunityPlanContent> = {},
): CommunityPlanContent {
  return {
    title: "Spring 10K build",
    description: "A steady eight-week build for a first 10K.",
    sport: "run",
    goalType: "10k",
    weeks: 2,
    sessionsPerWeek: 2,
    level: "beginner",
    tags: ["10K"],
    structure: STRUCTURE,
    ...overrides,
  };
}

function communityRow(overrides: Record<string, unknown> = {}) {
  const content = makeContent();
  return {
    id: COMMUNITY_ID,
    owner_account_id: ACCOUNT_ID,
    owner_email: "owner@example.com",
    source_private_plan_id: PLAN_ID,
    status: "published",
    title: content.title,
    description: content.description,
    sport: content.sport,
    goal_type: content.goalType,
    weeks: content.weeks,
    sessions_per_week: content.sessionsPerWeek,
    level: content.level,
    tags: content.tags,
    structure: content.structure,
    author_name: "Maya R.",
    copy_count: 34,
    published_at: "2026-12-12T08:00:00.000Z",
    created_at: "2026-12-12T08:00:00.000Z",
    updated_at: "2026-12-12T08:00:00.000Z",
    ...overrides,
  };
}

function privateRow(overrides: Record<string, unknown> = {}) {
  const content = makeContent();
  return {
    id: PLAN_ID,
    account_id: ACCOUNT_ID,
    title: content.title,
    description: content.description,
    sport: content.sport,
    goal_type: content.goalType,
    weeks: content.weeks,
    sessions_per_week: content.sessionsPerWeek,
    level: content.level,
    tags: content.tags,
    structure: content.structure,
    source_plan_id: null,
    source_title: null,
    source_author: null,
    created_at: NOW_ISO,
    updated_at: NOW_ISO,
    ...overrides,
  };
}

beforeEach(() => {
  vi.stubEnv("SUPABASE_URL", SUPABASE_URL);
  vi.stubEnv("SUPABASE_SERVICE_ROLE_KEY", "service-role-test-key");
  mockSession = null;
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
  mockSession = null;
});

describe("community plan validation", () => {
  it("accepts a valid plan and rejects oversized or incomplete content", () => {
    expect(communityPlanContentSchema.safeParse(makeContent()).success).toBe(
      true,
    );
    expect(
      communityPlanContentSchema.safeParse(makeContent({ title: "ab" })).success,
    ).toBe(false);
    expect(
      communityPlanContentSchema.safeParse(
        makeContent({ title: "x".repeat(81) }),
      ).success,
    ).toBe(false);
    expect(
      communityPlanContentSchema.safeParse(
        makeContent({ description: "d".repeat(1201) }),
      ).success,
    ).toBe(false);
    expect(
      communityPlanContentSchema.safeParse(
        makeContent({ sessionsPerWeek: 15 }),
      ).success,
    ).toBe(false);
    expect(
      communityPlanContentSchema.safeParse(
        makeContent({
          tags: ["a", "b", "c", "d", "e", "f"],
        }),
      ).success,
    ).toBe(false);
    expect(
      communityPlanContentSchema.safeParse(
        makeContent({
          structure: buildStarterStructure({
            sport: "run",
            level: "beginner",
            weeks: 3,
            sessionsPerWeek: 2,
          }),
        }),
      ).success,
    ).toBe(false);

    const longSession = makeContent();
    const week = longSession.structure.weeks[0]!;
    const session = week.sessions[0]!;
    expect(
      communityPlanContentSchema.safeParse({
        ...longSession,
        structure: {
          weeks: [
            {
              ...week,
              sessions: [
                { ...session, name: "n".repeat(81) },
                ...week.sessions.slice(1),
              ],
            },
            ...longSession.structure.weeks.slice(1),
          ],
        },
      }).success,
    ).toBe(false);
    expect(
      communityPlanContentSchema.safeParse({
        ...longSession,
        structure: {
          weeks: [
            {
              ...week,
              sessions: [
                { ...session, description: "d".repeat(401) },
                ...week.sessions.slice(1),
              ],
            },
            ...longSession.structure.weeks.slice(1),
          ],
        },
      }).success,
    ).toBe(false);
    expect(
      communityPlanContentSchema.safeParse({
        ...makeContent(),
        extra: true,
      }).success,
    ).toBe(false);
    expect(
      communityPlanContentSchema.safeParse({
        ...makeContent(),
        structure: {
          weeks: [
            { ...STRUCTURE.weeks[0]!, weekNumber: 2 },
            { ...STRUCTURE.weeks[1]!, weekNumber: 3 },
          ],
        },
      }).success,
    ).toBe(false);
  });

  it("validates publish, update, report, and query inputs strictly", () => {
    expect(
      myPlanCreateSchema.safeParse({
        ...makeContent(),
        publish: true,
        authorName: "Maya R.",
      }).success,
    ).toBe(true);
    expect(
      myPlanCreateSchema.safeParse({ ...makeContent(), extra: 1 }).success,
    ).toBe(false);
    expect(
      communityPlanUpdateSchema.safeParse({ title: "New title" }).success,
    ).toBe(true);
    expect(
      communityPlanUpdateSchema.safeParse({ published: false }).success,
    ).toBe(true);
    expect(
      communityPlanUpdateSchema.safeParse({ title: "x".repeat(81) }).success,
    ).toBe(false);
    expect(
      communityPlanReportSchema.safeParse({
        reason: "spam",
        details: "Repeated link",
      }).success,
    ).toBe(true);
    expect(
      communityPlanReportSchema.safeParse({ reason: "boring" }).success,
    ).toBe(false);
    expect(
      communityPlanReportSchema.safeParse({
        reason: "spam",
        details: "d".repeat(501),
      }).success,
    ).toBe(false);
    expect(
      communityPlanQuerySchema.parse({
        q: " 10k ",
        sport: "run",
        sort: "copied",
      }),
    ).toMatchObject({ q: "10k", sport: "run", goal: "all", weeks: "all", sort: "copied" });
    expect(
      communityPlanQuerySchema.safeParse({ sort: "popular" }).success,
    ).toBe(false);
    expect(cleanCommunityAuthorName("  Maya   R.  ")).toBe("Maya R.");
    expect(cleanCommunityAuthorName("   ")).toBe("Zone2 athlete");
  });

  it("builds starter weeks and converts a race plan into publishable content", () => {
    const starter = buildStarterStructure({
      sport: "ride",
      level: "intermediate",
      weeks: 3,
      sessionsPerWeek: 3,
    });
    expect(starter.weeks).toHaveLength(3);
    expect(starter.weeks.every((week) => week.sessions.length === 3)).toBe(true);
    expect(starter.weeks[0]?.sessions.at(-1)?.type).toBe("long");
    expect(starter.weeks[0]?.sessions[0]?.day).toBe(1);
    expect(countCommunityPlanSessions(starter)).toBeGreaterThan(0);

    const built = buildTrainingPlan(
      defaultPlanForm("10k", "2026-12-28", "metric"),
      { today: "2026-12-28", units: "metric" },
    );
    expect(built.ok).toBe(true);
    if (!built.ok) return;
    const content = trainingPlanToCommunityContent(built.plan);
    expect(communityPlanContentSchema.safeParse(content).success).toBe(true);
    expect(content.sport).toBe("run");
    expect(content.goalType).toBe("10k");
    expect(content.structure.weeks).toHaveLength(built.plan.weeks.length);
    expect(content.structure.weeks[0]?.sessions.length).toBe(
      built.plan.weeks[0]?.sessions.length,
    );
  });
});

describe("demo community plans and library filters", () => {
  it("ships four realistic sample plans", () => {
    expect(DEMO_COMMUNITY_PLANS).toHaveLength(4);
    const ids = new Set(DEMO_COMMUNITY_PLANS.map((plan) => plan.id));
    expect(ids.size).toBe(4);
    for (const plan of DEMO_COMMUNITY_PLANS) {
      expect(plan.demo).toBe(true);
      expect(plan.structure.weeks).toHaveLength(plan.weeks);
      expect(plan.structure.weeks.length).toBeGreaterThanOrEqual(6);
      expect(plan.tags.length).toBeGreaterThan(0);
      expect(plan.authorName.length).toBeGreaterThan(0);
      expect(plan.copyCount).toBeGreaterThan(0);
      for (const week of plan.structure.weeks) {
        expect(week.sessions.length).toBeLessThanOrEqual(21);
        expect(week.sessions.length).toBeGreaterThan(0);
        for (const session of week.sessions) {
          expect(session.name.length).toBeGreaterThan(0);
          expect(session.name.length).toBeLessThanOrEqual(80);
          expect(session.description.length).toBeLessThanOrEqual(400);
        }
      }
      expect(countCommunityPlanSessions(plan.structure)).toBeGreaterThan(
        plan.weeks,
      );
    }
    expect(getDemoCommunityPlan("demo-10k-build")?.goalType).toBe("10k");
    expect(getDemoCommunityPlan("demo-cycling-base")?.sport).toBe("ride");
    expect(getDemoCommunityPlan("demo-missing")).toBeNull();
  });

  it("ships the built-in Josh Kerr training plan with valid content", () => {
    expect(BUILT_IN_COMMUNITY_PLANS).toHaveLength(1);
    const plan = getBuiltInCommunityPlan("demo-josh-kerr-training-plan");
    expect(plan).not.toBeNull();
    if (!plan) return;
    expect(plan.demo).toBeUndefined();
    expect(plan.title).toBe("Josh Kerr training plan");
    expect(plan.weeks).toBe(8);
    expect(plan.sessionsPerWeek).toBe(5);
    expect(plan.structure.weeks).toHaveLength(8);
    for (const week of plan.structure.weeks) {
      expect(
        week.sessions.filter((session) => session.type !== "rest"),
      ).toHaveLength(5);
    }
    expect(
      communityPlanContentSchema.safeParse({
        title: plan.title,
        description: plan.description,
        sport: plan.sport,
        goalType: plan.goalType,
        weeks: plan.weeks,
        sessionsPerWeek: plan.sessionsPerWeek,
        level: plan.level,
        tags: plan.tags,
        structure: plan.structure,
      }).success,
    ).toBe(true);
    expect(plan.description).toContain("not Josh Kerr's official plan");
  });

  it("searches by title, filters, and sorts", () => {
    const query = (overrides: Partial<CommunityPlanQuery>) => ({
      ...EMPTY_COMMUNITY_PLAN_QUERY,
      ...overrides,
    });
    expect(
      filterAndSortCommunityPlans(
        DEMO_COMMUNITY_PLANS,
        query({ q: "half" }),
      ).map((plan) => plan.id),
    ).toEqual(["demo-half-marathon"]);
    expect(
      filterAndSortCommunityPlans(
        DEMO_COMMUNITY_PLANS,
        query({ sport: "ride" }),
      ).map((plan) => plan.id),
    ).toEqual(["demo-cycling-base"]);
    expect(
      filterAndSortCommunityPlans(
        DEMO_COMMUNITY_PLANS,
        query({ goal: "5k" }),
      ).map((plan) => plan.id),
    ).toEqual(["demo-5k-beginner"]);
    expect(
      filterAndSortCommunityPlans(
        DEMO_COMMUNITY_PLANS,
        query({ level: "beginner" }),
      ).map((plan) => plan.id),
    ).toEqual(["demo-5k-beginner"]);
    expect(
      filterAndSortCommunityPlans(
        DEMO_COMMUNITY_PLANS,
        query({ weeks: "1-4" }),
      ),
    ).toHaveLength(0);
    expect(
      filterAndSortCommunityPlans(
        DEMO_COMMUNITY_PLANS,
        query({ weeks: "5-8" }),
      ),
    ).toHaveLength(3);
    expect(
      filterAndSortCommunityPlans(
        DEMO_COMMUNITY_PLANS,
        query({ weeks: "9-12" }),
      ).map((plan) => plan.id),
    ).toEqual(["demo-half-marathon"]);
    expect(
      filterAndSortCommunityPlans(
        DEMO_COMMUNITY_PLANS,
        query({ sort: "copied" }),
      )[0]?.id,
    ).toBe("demo-half-marathon");
    expect(
      filterAndSortCommunityPlans(
        DEMO_COMMUNITY_PLANS,
        query({ sort: "newest" }),
      )[0]?.id,
    ).toBe("demo-half-marathon");
    expect(
      filterAndSortCommunityPlans(
        DEMO_COMMUNITY_PLANS,
        query({ sort: "updated" }),
      )[0]?.id,
    ).toBe("demo-half-marathon");
    expect(
      filterAndSortCommunityPlans(DEMO_COMMUNITY_PLANS, {
        q: "10K",
        sport: "run",
        goal: "10k",
        level: "intermediate",
      }).map((plan) => plan.id),
    ).toEqual(["demo-10k-build"]);
  });
});

describe("community plan storage", () => {
  it("lists only published plans and builds safe public summaries", async () => {
    const { calls } = installFetch(({ url, method }) => {
      if (tableOf(url) === "mytempo_community_plans" && method === "GET") {
        return json([
          communityRow({ weeks: 6 }),
          communityRow({
            id: "dddddddd-dddd-4ddd-8ddd-dddddddddddd",
            status: "unpublished",
            title: "Hidden draft",
            weeks: 6,
          }),
          communityRow({
            id: "eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee",
            title: "Long 12-week plan",
            weeks: 12,
          }),
        ]);
      }
      throw new Error(`Unexpected request: ${method} ${url}`);
    });

    const plans = await listPublicCommunityPlans({
      q: "10K",
      sport: "run",
      goal: "all",
      weeks: "5-8",
      level: "beginner",
      sort: "copied",
    });
    expect(plans).toHaveLength(1);
    expect(plans[0]?.title).toBe("Spring 10K build");
    const request = calls[0]?.url;
    expect(request?.searchParams.get("status")).toBe("eq.published");
    expect(request?.searchParams.get("title")).toBe("ilike.*10K*");
    expect(request?.searchParams.get("sport")).toBe("eq.run");
    expect(request?.searchParams.get("weeks")).toBe("lte.8");
    expect(request?.searchParams.get("level")).toBe("eq.beginner");
    expect(request?.searchParams.get("order")).toBe(
      "copy_count.desc,published_at.desc",
    );
    const text = JSON.stringify(plans);
    expect(text).not.toContain(ACCOUNT_ID);
    expect(text).not.toContain("owner@example.com");
    expect(text).not.toContain("owner_account_id");
    expect(text).not.toContain("structure");
  });

  it("keeps the built-in Josh Kerr plan in an otherwise empty live library", async () => {
    installFetch(({ url, method }) => {
      if (tableOf(url) === "mytempo_community_plans" && method === "GET") {
        return json([]);
      }
      throw new Error(`Unexpected request: ${method} ${url}`);
    });
    const plans = await listPublicCommunityPlans(EMPTY_COMMUNITY_PLAN_QUERY);
    expect(plans.map((plan) => plan.id)).toEqual([
      "demo-josh-kerr-training-plan",
    ]);
    expect(plans[0]?.title).toBe("Josh Kerr training plan");
    expect(plans[0]?.description).toContain("not Josh Kerr's official plan");
  });

  it("returns null for unpublished or missing detail rows", async () => {
    const { calls } = installFetch(({ url, method }) => {
      if (tableOf(url) === "mytempo_community_plans" && method === "GET") {
        return json([communityRow({ status: "unpublished" })]);
      }
      throw new Error(`Unexpected request: ${method} ${url}`);
    });
    await expect(getPublishedCommunityPlan(COMMUNITY_ID)).resolves.toBeNull();
    expect(calls[0]?.url.searchParams.get("status")).toBe("eq.published");

    installFetch(() => json([]));
    await expect(getPublishedCommunityPlan(COMMUNITY_ID)).resolves.toBeNull();
    await expect(getPublishedCommunityPlan("not-a-uuid")).resolves.toBeNull();
  });

  it("unpublishing changes only the community row, never the private plan", async () => {
    const { calls } = installFetch(({ url, method }) => {
      if (tableOf(url) === "mytempo_community_plans" && method === "GET") {
        return json([communityRow()]);
      }
      if (tableOf(url) === "mytempo_community_plans" && method === "PATCH") {
        return json([
          communityRow({
            status: "unpublished",
            published_at: null,
            updated_at: NOW_ISO,
          }),
        ]);
      }
      throw new Error(`Unexpected request: ${method} ${url}`);
    });

    const updated = await updateCommunityPlan({
      accountId: ACCOUNT_ID,
      planId: COMMUNITY_ID,
      patch: { published: false },
    });
    expect(updated.id).toBe(COMMUNITY_ID);
    const patch = calls.find((call) => call.method === "PATCH");
    expect(patch?.body).toMatchObject({
      status: "unpublished",
      published_at: null,
    });
    expect(patch?.url.searchParams.get("owner_account_id")).toBe(
      `eq.${ACCOUNT_ID}`,
    );
    expect(
      calls.some((call) => tableOf(call.url) === "mytempo_training_plans"),
    ).toBe(false);
  });

  it("copies a plan with credit and keeps the copy independent", async () => {
    const now = Date.now();
    expect(
      communityPlanPublishLimiter.check(`unit-limit-${now}`).allowed,
    ).toBe(true);
    const { calls } = installFetch(({ url, method }) => {
      if (tableOf(url) === "mytempo_training_plans" && method === "POST") {
        return json(
          [
            privateRow({
              id: COPY_ID,
              source_plan_id: COMMUNITY_ID,
              source_title: "Spring 10K build",
              source_author: "Maya R.",
            }),
          ],
          201,
        );
      }
      if (tableOf(url) === "mytempo_community_plans" && method === "PATCH") {
        return new Response(null, { status: 204 });
      }
      throw new Error(`Unexpected request: ${method} ${url}`);
    });

    const source: CommunityPlanDetail = {
      id: COMMUNITY_ID,
      title: "Spring 10K build",
      description: "A steady build.",
      sport: "run",
      goalType: "10k",
      weeks: 2,
      sessionsPerWeek: 2,
      level: "beginner",
      tags: ["10K"],
      authorName: "Maya R.",
      copyCount: 34,
      publishedAt: "2026-12-12T08:00:00.000Z",
      updatedAt: "2026-12-12T08:00:00.000Z",
      structure: STRUCTURE,
    };
    const { plan: copy, copyCount } = await copyCommunityPlan({
      accountId: ACCOUNT_ID,
      source,
    });
    expect(copyCount).toBe(35);
    expect(copy.source).toEqual({
      planId: COMMUNITY_ID,
      title: "Spring 10K build",
      authorName: "Maya R.",
    });
    const insert = calls.find((call) => call.method === "POST");
    expect(insert?.body).toMatchObject({
      account_id: ACCOUNT_ID,
      source_plan_id: COMMUNITY_ID,
      source_title: "Spring 10K build",
      source_author: "Maya R.",
      structure: STRUCTURE,
    });
    const increment = calls.find((call) => call.method === "PATCH");
    expect(increment?.body).toEqual({ copy_count: 35 });
    expect(increment?.url.searchParams.get("id")).toBe(`eq.${COMMUNITY_ID}`);
    expect(increment?.url.searchParams.get("status")).toBe("eq.published");
  });

  const copySource: CommunityPlanDetail = {
    id: COMMUNITY_ID,
    title: "Spring 10K build",
    description: "A steady build.",
    sport: "run",
    goalType: "10k",
    weeks: 2,
    sessionsPerWeek: 2,
    level: "beginner",
    tags: ["10K"],
    authorName: "Maya R.",
    copyCount: 34,
    publishedAt: "2026-12-12T08:00:00.000Z",
    updatedAt: "2026-12-12T08:00:00.000Z",
    structure: STRUCTURE,
  };

  function copyFetch(handler: (call: FetchCall) => Response | Promise<Response>) {
    return installFetch((call) => {
      if (
        tableOf(call.url) === "mytempo_training_plans" &&
        call.method === "POST"
      ) {
        return json(
          [
            privateRow({
              id: COPY_ID,
              source_plan_id: COMMUNITY_ID,
              source_title: "Spring 10K build",
              source_author: "Maya R.",
            }),
          ],
          201,
        );
      }
      return handler(call);
    });
  }

  it("uses the atomic copy counter function when it is installed", async () => {
    const { calls } = copyFetch(({ url, method, body }) => {
      if (
        tableOf(url) === "mytempo_increment_community_plan_copy" &&
        method === "POST"
      ) {
        expect(body).toEqual({ target_id: COMMUNITY_ID });
        return json(37);
      }
      throw new Error(`Unexpected request: ${method} ${url}`);
    });
    const result = await copyCommunityPlan({
      accountId: ACCOUNT_ID,
      source: copySource,
    });
    expect(result.copyCount).toBe(37);
    expect(result.plan.id).toBe(COPY_ID);
    // No fallback read or PATCH when the atomic counter answered.
    expect(
      calls.some((call) => tableOf(call.url) === "mytempo_community_plans"),
    ).toBe(false);
  });

  it("reads a counter returned as text and ignores unreadable answers", async () => {
    copyFetch(({ url, method }) => {
      if (tableOf(url) === "mytempo_increment_community_plan_copy") {
        expect(method).toBe("POST");
        return json("38");
      }
      throw new Error(`Unexpected request: ${method} ${url}`);
    });
    const asText = await copyCommunityPlan({
      accountId: ACCOUNT_ID,
      source: copySource,
    });
    expect(asText.copyCount).toBe(38);

    const { calls } = copyFetch(({ url, method }) => {
      if (tableOf(url) === "mytempo_increment_community_plan_copy") {
        return json({ unexpected: true });
      }
      if (tableOf(url) === "mytempo_community_plans" && method === "GET") {
        return json([communityRow({ copy_count: 50 })]);
      }
      if (tableOf(url) === "mytempo_community_plans" && method === "PATCH") {
        return new Response(null, { status: 204 });
      }
      throw new Error(`Unexpected request: ${method} ${url}`);
    });
    const fallback = await copyCommunityPlan({
      accountId: ACCOUNT_ID,
      source: copySource,
    });
    expect(fallback.copyCount).toBe(51);
    const patch = calls.find((call) => call.method === "PATCH");
    expect(patch?.body).toEqual({ copy_count: 51 });
  });

  it("falls back to a fresh PATCH when the counter function is missing", async () => {
    const { calls } = copyFetch(({ url, method }) => {
      if (tableOf(url) === "mytempo_increment_community_plan_copy") {
        return json({ message: "Could not find the function" }, 404);
      }
      if (tableOf(url) === "mytempo_community_plans" && method === "GET") {
        expect(url.searchParams.get("status")).toBe("eq.published");
        return json([communityRow({ copy_count: 40 })]);
      }
      if (tableOf(url) === "mytempo_community_plans" && method === "PATCH") {
        return new Response(null, { status: 204 });
      }
      throw new Error(`Unexpected request: ${method} ${url}`);
    });
    const result = await copyCommunityPlan({
      accountId: ACCOUNT_ID,
      source: copySource,
    });
    // The fresh server count wins over the count from the page load.
    expect(result.copyCount).toBe(41);
    const patch = calls.find((call) => call.method === "PATCH");
    expect(patch?.body).toEqual({ copy_count: 41 });
    expect(patch?.url.searchParams.get("id")).toBe(`eq.${COMMUNITY_ID}`);
    expect(patch?.url.searchParams.get("status")).toBe("eq.published");
  });

  it("keeps the saved copy when the counter cannot be updated", async () => {
    const { calls } = copyFetch(({ url, method }) => {
      if (tableOf(url) === "mytempo_increment_community_plan_copy") {
        return json({ message: "Could not find the function" }, 404);
      }
      if (tableOf(url) === "mytempo_community_plans" && method === "GET") {
        return json({ message: "boom" }, 500);
      }
      if (tableOf(url) === "mytempo_community_plans" && method === "PATCH") {
        return json({ message: "boom" }, 500);
      }
      throw new Error(`Unexpected request: ${method} ${url}`);
    });
    const result = await copyCommunityPlan({
      accountId: ACCOUNT_ID,
      source: copySource,
    });
    // The copy exists and the page shows the next number from its own count.
    expect(result.plan.id).toBe(COPY_ID);
    expect(result.copyCount).toBe(35);
    const patch = calls.find((call) => call.method === "PATCH");
    expect(patch?.body).toEqual({ copy_count: 35 });
  });
});

describe("community plans API routes", () => {
  it("serves sample plans in demo mode without storage calls", async () => {
    await signInDemo();
    const { fetchMock } = installFetch(() => {
      throw new Error("Storage should not be called in demo mode");
    });
    const response = await getCommunityPlans(
      makeRequest("/api/community/plans?sort=copied"),
    );
    expect(response.status).toBe(200);
    expect(response.headers.get("cache-control")).toBe("no-store");
    const payload = await response.json();
    expect(payload.ok).toBe(true);
    expect(payload.demo).toBe(true);
    expect(payload.plans).toHaveLength(5);
    expect(payload.plans[0].id).toBe("demo-half-marathon");
    expect(
      payload.plans.some(
        (plan: { id: string }) => plan.id === "demo-josh-kerr-training-plan",
      ),
    ).toBe(true);
    expect(fetchMock).not.toHaveBeenCalled();

    const demoDetail = await getCommunityPlan(
      makeRequest("/api/community/plans/demo-10k-build"),
      context("demo-10k-build"),
    );
    expect(demoDetail.status).toBe(200);
    expect((await demoDetail.json()).plan.title).toBe("8-week 10K build");

    const missing = await getCommunityPlan(
      makeRequest("/api/community/plans/demo-missing"),
      context("demo-missing"),
    );
    expect(missing.status).toBe(404);
  });

  it("serves sample plans when no shared storage is configured", async () => {
    vi.stubEnv("SUPABASE_URL", "");
    vi.stubEnv("SUPABASE_SERVICE_ROLE_KEY", "");
    const { fetchMock } = installFetch(() => {
      throw new Error("Storage should not be called");
    });
    const response = await getCommunityPlans(
      makeRequest("/api/community/plans?sport=ride"),
    );
    expect(response.status).toBe(200);
    const payload = await response.json();
    expect(payload).toMatchObject({ ok: true, configured: false, demo: true });
    expect(payload.plans.map((plan: { id: string }) => plan.id)).toEqual([
      "demo-cycling-base",
    ]);
    expect(fetchMock).not.toHaveBeenCalled();

    await signIn(ACCOUNT);
    const publish = await postCommunityPlan(
      makeRequest("/api/community/plans", {
        method: "POST",
        body: { planId: PLAN_ID },
      }),
    );
    expect(publish.status).toBe(503);
    expect(await publish.json()).toMatchObject({
      error: { code: "community_plans_not_configured" },
    });

    const mine = await getMyPlans();
    expect(mine.status).toBe(200);
    expect(await mine.json()).toMatchObject({
      ok: true,
      configured: false,
      plans: [],
    });
  });

  it("lists published plans publicly without leaking account details", async () => {
    const { calls } = installFetch(({ url, method }) => {
      if (tableOf(url) === "mytempo_community_plans" && method === "GET") {
        return json([
          communityRow({ weeks: 6 }),
          communityRow({
            id: "eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee",
            title: "Winter half",
            goal_type: "half-marathon",
            weeks: 12,
          }),
        ]);
      }
      throw new Error(`Unexpected request: ${method} ${url}`);
    });
    const response = await getCommunityPlans(
      makeRequest(
        "/api/community/plans?q=10k&sport=run&goal=10k&weeks=5-8&level=beginner&sort=copied",
      ),
    );
    expect(response.status).toBe(200);
    const payload = await response.json();
    expect(payload.plans).toHaveLength(1);
    expect(payload.plans[0]).toMatchObject({
      id: COMMUNITY_ID,
      title: "Spring 10K build",
      authorName: "Maya R.",
      copyCount: 34,
    });
    const request = calls[0]?.url;
    expect(request?.searchParams.get("status")).toBe("eq.published");
    expect(request?.searchParams.get("title")).toBe("ilike.*10k*");
    expect(request?.searchParams.get("goal_type")).toBe("eq.10k");
    expect(request?.searchParams.get("weeks")).toBe("lte.8");
    expect(request?.searchParams.get("order")).toBe(
      "copy_count.desc,published_at.desc",
    );
    const text = JSON.stringify(payload);
    expect(text).not.toContain(ACCOUNT_ID);
    expect(text).not.toContain("owner@example.com");
    expect(text).not.toContain("owner_account_id");
  });

  it("serves the built-in Josh Kerr plan in a live empty library and copies it", async () => {
    installFetch(({ url, method }) => {
      if (tableOf(url) === "mytempo_community_plans" && method === "GET") {
        return json([]);
      }
      throw new Error(`Unexpected request: ${method} ${url}`);
    });
    const response = await getCommunityPlans(
      makeRequest("/api/community/plans"),
    );
    expect(response.status).toBe(200);
    const payload = await response.json();
    expect(payload).toMatchObject({ ok: true, configured: true, demo: false });
    expect(payload.plans.map((plan: { id: string }) => plan.id)).toEqual([
      "demo-josh-kerr-training-plan",
    ]);
    expect(payload.plans[0].demo).toBeUndefined();

    const detail = await getCommunityPlan(
      makeRequest("/api/community/plans/demo-josh-kerr-training-plan"),
      context("demo-josh-kerr-training-plan"),
    );
    expect(detail.status).toBe(200);
    expect((await detail.json()).plan).toMatchObject({
      title: "Josh Kerr training plan",
      weeks: 8,
      authorName: "Zone2 editorial",
    });

    await signIn(ACCOUNT);
    const { calls } = installFetch(({ url, method }) => {
      if (tableOf(url) === "mytempo_training_plans" && method === "POST") {
        return json(
          [
            privateRow({
              id: COPY_ID,
              title: "Josh Kerr training plan",
              source_plan_id: "demo-josh-kerr-training-plan",
              source_title: "Josh Kerr training plan",
              source_author: "Zone2 editorial",
            }),
          ],
          201,
        );
      }
      throw new Error(`Unexpected request: ${method} ${url}`);
    });
    const copy = await copyCommunityPlanRoute(
      makeRequest("/api/community/plans/demo-josh-kerr-training-plan/copy", {
        method: "POST",
      }),
      context("demo-josh-kerr-training-plan"),
    );
    expect(copy.status).toBe(200);
    expect((await copy.json()).plan).toMatchObject({
      id: COPY_ID,
      title: "Josh Kerr training plan",
      source: {
        planId: "demo-josh-kerr-training-plan",
        title: "Josh Kerr training plan",
        authorName: "Zone2 editorial",
      },
    });
    expect(
      calls.some((call) => tableOf(call.url) === "mytempo_community_plans"),
    ).toBe(false);
  });

  it("returns detail only for published plans", async () => {
    installFetch(({ url, method }) => {
      if (tableOf(url) === "mytempo_community_plans" && method === "GET") {
        return json([communityRow()]);
      }
      throw new Error(`Unexpected request: ${method} ${url}`);
    });
    const response = await getCommunityPlan(
      makeRequest(`/api/community/plans/${COMMUNITY_ID}`),
      context(COMMUNITY_ID),
    );
    expect(response.status).toBe(200);
    const payload = await response.json();
    expect(payload.plan.structure.weeks).toHaveLength(2);
    expect(JSON.stringify(payload)).not.toContain(ACCOUNT_ID);
    expect(JSON.stringify(payload)).not.toContain("owner@example.com");

    installFetch(({ url, method }) => {
      if (tableOf(url) === "mytempo_community_plans" && method === "GET") {
        return json([communityRow({ status: "unpublished" })]);
      }
      throw new Error(`Unexpected request: ${method} ${url}`);
    });
    const hidden = await getCommunityPlan(
      makeRequest(`/api/community/plans/${COMMUNITY_ID}`),
      context(COMMUNITY_ID),
    );
    expect(hidden.status).toBe(404);
    expect(await hidden.json()).toMatchObject({
      error: { code: "not_found" },
    });
  });

  it("guards publishing with account, origin, validation, and rate limits", async () => {
    const anonymous = await postCommunityPlan(
      makeRequest("/api/community/plans", {
        method: "POST",
        body: { planId: PLAN_ID },
      }),
    );
    expect(anonymous.status).toBe(401);
    expect(await anonymous.json()).toMatchObject({
      error: { code: "account_required" },
    });

    await signInDemo();
    const demo = await postCommunityPlan(
      makeRequest("/api/community/plans", {
        method: "POST",
        body: { planId: PLAN_ID },
      }),
    );
    expect(demo.status).toBe(403);
    expect(await demo.json()).toMatchObject({
      error: { code: "demo_read_only" },
    });

    await signIn(ACCOUNT);
    const crossSite = await postCommunityPlan(
      makeRequest("/api/community/plans", {
        method: "POST",
        origin: "https://evil.example",
        body: { planId: PLAN_ID },
      }),
    );
    expect(crossSite.status).toBe(403);

    const invalid = await postCommunityPlan(
      makeRequest("/api/community/plans", {
        method: "POST",
        body: { planId: "not-a-uuid" },
      }),
    );
    expect(invalid.status).toBe(400);
    expect(await invalid.json()).toMatchObject({
      error: { code: "validation_error", field: "planId" },
    });
  });

  it("publishes an owned plan and blocks duplicate publishing", async () => {
    await signIn(ACCOUNT);
    const { calls } = installFetch(({ url, method }) => {
      if (tableOf(url) === "mytempo_training_plans" && method === "GET") {
        return json([privateRow()]);
      }
      if (tableOf(url) === "mytempo_community_plans" && method === "GET") {
        return json([]);
      }
      if (tableOf(url) === "mytempo_community_plans" && method === "POST") {
        return json(
          [
            {
              ...communityRow(),
              author_name: "Maya R.",
              copy_count: 0,
            },
          ],
          201,
        );
      }
      throw new Error(`Unexpected request: ${method} ${url}`);
    });

    const response = await postCommunityPlan(
      makeRequest("/api/community/plans", {
        method: "POST",
        body: { planId: PLAN_ID, authorName: "Maya R." },
      }),
    );
    expect(response.status).toBe(200);
    const payload = await response.json();
    expect(payload).toMatchObject({
      ok: true,
      plan: { id: COMMUNITY_ID, authorName: "Maya R.", title: "Spring 10K build" },
    });
    const insert = calls.find(
      (call) =>
        call.method === "POST" &&
        tableOf(call.url) === "mytempo_community_plans",
    );
    expect(insert?.body).toMatchObject({
      owner_account_id: ACCOUNT_ID,
      source_private_plan_id: PLAN_ID,
      status: "published",
      author_name: "Maya R.",
      copy_count: 0,
    });
    expect(JSON.stringify(payload)).not.toContain(ACCOUNT_ID);
    expect(JSON.stringify(payload)).not.toContain("owner@example.com");

    installFetch(({ url, method }) => {
      if (tableOf(url) === "mytempo_training_plans" && method === "GET") {
        return json([privateRow()]);
      }
      if (tableOf(url) === "mytempo_community_plans" && method === "GET") {
        return json([communityRow()]);
      }
      throw new Error(`Unexpected request: ${method} ${url}`);
    });
    const duplicate = await postCommunityPlan(
      makeRequest("/api/community/plans", {
        method: "POST",
        body: { planId: PLAN_ID },
      }),
    );
    expect(duplicate.status).toBe(409);
    expect(await duplicate.json()).toMatchObject({
      error: { code: "conflict" },
    });
  });

  it("rate limits repeated publish attempts per account", async () => {
    await signIn(FLOOD_ACCOUNT);
    installFetch(({ url, method }) => {
      if (tableOf(url) === "mytempo_training_plans" && method === "GET") {
        return json([privateRow({ account_id: FLOOD_ID })]);
      }
      if (tableOf(url) === "mytempo_community_plans" && method === "GET") {
        return json([communityRow({ owner_account_id: FLOOD_ID })]);
      }
      throw new Error(`Unexpected request: ${method} ${url}`);
    });
    let lastStatus = 0;
    for (let attempt = 0; attempt < 11; attempt += 1) {
      const response = await postCommunityPlan(
        makeRequest("/api/community/plans", {
          method: "POST",
          body: { planId: PLAN_ID },
        }),
      );
      lastStatus = response.status;
      if (attempt < 10) expect(response.status).toBe(409);
    }
    expect(lastStatus).toBe(429);
  });

  it("lets the owner edit details, unpublish, republish, and delete", async () => {
    await signIn(ACCOUNT);
    let editedTitle = "Autumn 10K build";
    const { calls } = installFetch(({ url, method, body }) => {
      if (tableOf(url) === "mytempo_community_plans" && method === "GET") {
        return json([communityRow({ title: editedTitle })]);
      }
      if (tableOf(url) === "mytempo_community_plans" && method === "PATCH") {
        const patch = body as Record<string, unknown>;
        if (typeof patch.title === "string") editedTitle = patch.title;
        return json([
          communityRow({
            title: editedTitle,
            author_name:
              typeof patch.author_name === "string"
                ? patch.author_name
                : "Maya R.",
            status: patch.status ?? "published",
            published_at:
              "published_at" in patch
                ? (patch.published_at as string | null)
                : "2026-12-12T08:00:00.000Z",
          }),
        ]);
      }
      if (tableOf(url) === "mytempo_community_plans" && method === "DELETE") {
        return json([{ id: COMMUNITY_ID }]);
      }
      throw new Error(`Unexpected request: ${method} ${url}`);
    });

    const edit = await patchCommunityPlan(
      makeRequest(`/api/community/plans/${COMMUNITY_ID}`, {
        method: "PATCH",
        body: { title: "Autumn 10K build", authorName: "  Maya   R.  " },
      }),
      context(COMMUNITY_ID),
    );
    expect(edit.status).toBe(200);
    expect(await edit.json()).toMatchObject({
      ok: true,
      plan: { title: "Autumn 10K build", authorName: "Maya R." },
    });
    const patchCall = calls.find((call) => call.method === "PATCH");
    expect(patchCall?.body).toMatchObject({
      title: "Autumn 10K build",
      author_name: "Maya R.",
    });
    expect(patchCall?.url.searchParams.get("owner_account_id")).toBe(
      `eq.${ACCOUNT_ID}`,
    );

    const unpublish = await patchCommunityPlan(
      makeRequest(`/api/community/plans/${COMMUNITY_ID}`, {
        method: "PATCH",
        body: { published: false },
      }),
      context(COMMUNITY_ID),
    );
    expect(unpublish.status).toBe(200);
    const unpublishBody = (await unpublish.json()).plan;
    expect(unpublishBody.publishedAt).toBe("");
    const patchBodies = calls
      .filter((call) => call.method === "PATCH")
      .map((call) => call.body as Record<string, unknown>);
    expect(
      patchBodies.some(
        (body) => body.status === "unpublished" && body.published_at === null,
      ),
    ).toBe(true);
    expect(
      calls.some((call) => tableOf(call.url) === "mytempo_training_plans"),
    ).toBe(false);

    const removed = await deleteCommunityPlanRoute(
      makeRequest(`/api/community/plans/${COMMUNITY_ID}`, {
        method: "DELETE",
      }),
      context(COMMUNITY_ID),
    );
    expect(removed.status).toBe(200);
    const deleteCall = calls.find((call) => call.method === "DELETE");
    expect(deleteCall?.url.searchParams.get("owner_account_id")).toBe(
      `eq.${ACCOUNT_ID}`,
    );

    installFetch(({ url, method }) => {
      if (tableOf(url) === "mytempo_community_plans" && method === "GET") {
        return json([]);
      }
      throw new Error(`Unexpected request: ${method} ${url}`);
    });
    const missing = await patchCommunityPlan(
      makeRequest(`/api/community/plans/${COMMUNITY_ID}`, {
        method: "PATCH",
        body: { title: "Not mine" },
      }),
      context(COMMUNITY_ID),
    );
    expect(missing.status).toBe(404);
  });

  it("requires sign-in to copy and saves a credited private copy", async () => {
    const anonymous = await copyCommunityPlanRoute(
      makeRequest(`/api/community/plans/${COMMUNITY_ID}/copy`, {
        method: "POST",
      }),
      context(COMMUNITY_ID),
    );
    expect(anonymous.status).toBe(401);
    expect(await anonymous.json()).toMatchObject({
      error: {
        code: "account_required",
        message: "Sign in to copy this plan to your own Planning.",
      },
    });

    await signIn(ACCOUNT);
    const { calls } = installFetch(({ url, method }) => {
      if (tableOf(url) === "mytempo_community_plans" && method === "GET") {
        return json([communityRow()]);
      }
      if (tableOf(url) === "mytempo_community_plans" && method === "PATCH") {
        return new Response(null, { status: 204 });
      }
      if (tableOf(url) === "mytempo_training_plans" && method === "POST") {
        return json(
          [
            privateRow({
              id: COPY_ID,
              source_plan_id: COMMUNITY_ID,
              source_title: "Spring 10K build",
              source_author: "Maya R.",
            }),
          ],
          201,
        );
      }
      throw new Error(`Unexpected request: ${method} ${url}`);
    });
    const response = await copyCommunityPlanRoute(
      makeRequest(`/api/community/plans/${COMMUNITY_ID}/copy`, {
        method: "POST",
      }),
      context(COMMUNITY_ID),
    );
    expect(response.status).toBe(200);
    const payload = await response.json();
    expect(payload.copyCount).toBe(35);
    expect(payload.plan).toMatchObject({
      id: COPY_ID,
      title: "Spring 10K build",
      source: {
        planId: COMMUNITY_ID,
        title: "Spring 10K build",
        authorName: "Maya R.",
      },
      publication: null,
    });
    const insert = calls.find(
      (call) =>
        call.method === "POST" &&
        tableOf(call.url) === "mytempo_training_plans",
    );
    expect(insert?.body).toMatchObject({
      account_id: ACCOUNT_ID,
      source_plan_id: COMMUNITY_ID,
      source_title: "Spring 10K build",
      source_author: "Maya R.",
    });
    const increment = calls.find((call) => call.method === "PATCH");
    expect(increment?.body).toEqual({ copy_count: 35 });

    // Editing the copy touches only the private plan table.
    const editCalls = installFetch(({ url, method }) => {
      if (tableOf(url) === "mytempo_training_plans" && method === "GET") {
        return json([
          privateRow({
            id: COPY_ID,
            source_plan_id: COMMUNITY_ID,
            source_title: "Spring 10K build",
            source_author: "Maya R.",
          }),
        ]);
      }
      if (tableOf(url) === "mytempo_training_plans" && method === "PATCH") {
        return json([
          privateRow({
            id: COPY_ID,
            title: "My own spring 10K",
            source_plan_id: COMMUNITY_ID,
            source_title: "Spring 10K build",
            source_author: "Maya R.",
          }),
        ]);
      }
      throw new Error(`Unexpected request: ${method} ${url}`);
    });
    const edit = await patchMyPlan(
      makeRequest(`/api/planning/plans/${COPY_ID}`, {
        method: "PATCH",
        body: { title: "My own spring 10K" },
      }),
      context(COPY_ID),
    );
    expect(edit.status).toBe(200);
    expect(await edit.json()).toMatchObject({
      ok: true,
      plan: {
        id: COPY_ID,
        title: "My own spring 10K",
        source: { planId: COMMUNITY_ID, authorName: "Maya R." },
      },
    });
    expect(
      editCalls.calls.some(
        (call) => tableOf(call.url) === "mytempo_community_plans",
      ),
    ).toBe(false);
  });

  it("returns the atomic counter value from the copy route", async () => {
    await signIn(ACCOUNT);
    const { calls } = installFetch(({ url, method }) => {
      if (tableOf(url) === "mytempo_community_plans" && method === "GET") {
        return json([communityRow()]);
      }
      if (tableOf(url) === "mytempo_increment_community_plan_copy") {
        return json(41);
      }
      if (tableOf(url) === "mytempo_training_plans" && method === "POST") {
        return json(
          [
            privateRow({
              id: COPY_ID,
              source_plan_id: COMMUNITY_ID,
              source_title: "Spring 10K build",
              source_author: "Maya R.",
            }),
          ],
          201,
        );
      }
      throw new Error(`Unexpected request: ${method} ${url}`);
    });
    const response = await copyCommunityPlanRoute(
      makeRequest(`/api/community/plans/${COMMUNITY_ID}/copy`, {
        method: "POST",
      }),
      context(COMMUNITY_ID),
    );
    expect(response.status).toBe(200);
    const payload = await response.json();
    expect(payload.copyCount).toBe(41);
    expect(payload.plan.id).toBe(COPY_ID);
    expect(
      calls.some(
        (call) =>
          tableOf(call.url) === "mytempo_community_plans" &&
          call.method === "PATCH",
      ),
    ).toBe(false);
  });

  it("saves reports for review without changing the plan", async () => {
    const { calls } = installFetch(({ url, method }) => {
      if (tableOf(url) === "mytempo_community_plans" && method === "GET") {
        return json([communityRow()]);
      }
      if (tableOf(url) === "mytempo_community_plan_reports" && method === "POST") {
        return new Response(null, { status: 201 });
      }
      throw new Error(`Unexpected request: ${method} ${url}`);
    });
    const response = await reportCommunityPlanRoute(
      makeRequest(`/api/community/plans/${COMMUNITY_ID}/report`, {
        method: "POST",
        body: { reason: "spam", details: "  Repeated commercial link  " },
      }),
      context(COMMUNITY_ID),
    );
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ ok: true });
    const insert = calls.find((call) => call.method === "POST");
    expect(insert?.body).toEqual({
      plan_ref: COMMUNITY_ID,
      plan_title: "Spring 10K build",
      reason: "spam",
      details: "Repeated commercial link",
      reporter_account_id: null,
    });
    expect(calls.some((call) => call.method !== "GET" && call.method !== "POST")).toBe(false);

    installFetch(({ url, method }) => {
      if (tableOf(url) === "mytempo_community_plan_reports" && method === "POST") {
        return new Response(null, { status: 201 });
      }
      throw new Error(`Unexpected request: ${method} ${url}`);
    });
    const demoReport = await reportCommunityPlanRoute(
      makeRequest("/api/community/plans/demo-10k-build/report", {
        method: "POST",
        body: { reason: "inappropriate" },
      }),
      context("demo-10k-build"),
    );
    expect(demoReport.status).toBe(200);

    const bad = await reportCommunityPlanRoute(
      makeRequest(`/api/community/plans/${COMMUNITY_ID}/report`, {
        method: "POST",
        body: { reason: "nope" },
      }),
      context(COMMUNITY_ID),
    );
    expect(bad.status).toBe(400);
    expect(await bad.json()).toMatchObject({
      error: { code: "validation_error", field: "reason" },
    });
  });

  it("creates private plans from scratch and optionally publishes them", async () => {
    await signIn(ACCOUNT);
    const content = makeContent({ title: "From scratch 10K" });
    const { calls } = installFetch(({ url, method }) => {
      if (tableOf(url) === "mytempo_training_plans" && method === "POST") {
        return json([privateRow({ title: "From scratch 10K" })], 201);
      }
      if (tableOf(url) === "mytempo_community_plans" && method === "POST") {
        return json(
          [
            communityRow({
              title: "From scratch 10K",
              author_name: "Maya Runner",
              copy_count: 0,
            }),
          ],
          201,
        );
      }
      throw new Error(`Unexpected request: ${method} ${url}`);
    });

    const response = await postMyPlan(
      makeRequest("/api/planning/plans", {
        method: "POST",
        body: { ...content, publish: true },
      }),
    );
    expect(response.status).toBe(200);
    const payload = await response.json();
    expect(payload.plan).toMatchObject({
      id: PLAN_ID,
      title: "From scratch 10K",
      publication: { id: COMMUNITY_ID, status: "published" },
    });
    expect(payload.communityPlan).toMatchObject({
      id: COMMUNITY_ID,
      title: "From scratch 10K",
      authorName: "Maya Runner",
    });
    const insertCommunity = calls.find(
      (call) =>
        call.method === "POST" &&
        tableOf(call.url) === "mytempo_community_plans",
    );
    expect(insertCommunity?.body).toMatchObject({
      owner_account_id: ACCOUNT_ID,
      source_private_plan_id: PLAN_ID,
      author_name: "Maya Runner",
      status: "published",
    });

    installFetch(({ url, method }) => {
      if (tableOf(url) === "mytempo_training_plans" && method === "POST") {
        return json([privateRow({ title: "Private only" })], 201);
      }
      throw new Error(`Unexpected request: ${method} ${url}`);
    });
    const privateOnly = await postMyPlan(
      makeRequest("/api/planning/plans", {
        method: "POST",
        body: { ...content, title: "Private only", publish: false },
      }),
    );
    expect(privateOnly.status).toBe(200);
    expect((await privateOnly.json()).communityPlan).toBeUndefined();
  });

  it("lists and deletes only the athlete's own private plans", async () => {
    const anonymous = await getMyPlans();
    expect(anonymous.status).toBe(401);

    await signInDemo();
    const demo = await getMyPlans();
    expect(demo.status).toBe(200);
    expect(await demo.json()).toMatchObject({
      ok: true,
      demo: true,
      plans: [],
    });

    await signIn(ACCOUNT);
    const { calls } = installFetch(({ url, method }) => {
      if (tableOf(url) === "mytempo_training_plans" && method === "GET") {
        return json([
          privateRow({
            source_plan_id: COMMUNITY_ID,
            source_title: "Spring 10K build",
            source_author: "Maya R.",
          }),
        ]);
      }
      if (tableOf(url) === "mytempo_community_plans" && method === "GET") {
        return json([
          {
            id: COMMUNITY_ID,
            source_private_plan_id: PLAN_ID,
            status: "published",
            copy_count: 35,
            published_at: "2026-12-12T08:00:00.000Z",
          },
        ]);
      }
      if (tableOf(url) === "mytempo_training_plans" && method === "DELETE") {
        return json([{ id: PLAN_ID }]);
      }
      throw new Error(`Unexpected request: ${method} ${url}`);
    });
    const mine = await getMyPlans();
    expect(mine.status).toBe(200);
    const payload = await mine.json();
    expect(payload.plans).toHaveLength(1);
    expect(payload.plans[0]).toMatchObject({
      id: PLAN_ID,
      publication: {
        id: COMMUNITY_ID,
        status: "published",
        copyCount: 35,
      },
      source: { planId: COMMUNITY_ID, title: "Spring 10K build" },
    });
    expect(JSON.stringify(payload)).not.toContain(ACCOUNT_ID);
    const planQuery = calls.find(
      (call) => tableOf(call.url) === "mytempo_training_plans",
    )?.url;
    expect(planQuery?.searchParams.get("account_id")).toBe(`eq.${ACCOUNT_ID}`);

    const removed = await deleteMyPlanRoute(
      makeRequest(`/api/planning/plans/${PLAN_ID}`, { method: "DELETE" }),
      context(PLAN_ID),
    );
    expect(removed.status).toBe(200);
    const deleteCall = calls.find((call) => call.method === "DELETE");
    expect(deleteCall?.url.searchParams.get("account_id")).toBe(
      `eq.${ACCOUNT_ID}`,
    );

    installFetch(({ url, method }) => {
      if (tableOf(url) === "mytempo_training_plans" && method === "DELETE") {
        return json([]);
      }
      throw new Error(`Unexpected request: ${method} ${url}`);
    });
    const missing = await deleteMyPlanRoute(
      makeRequest(`/api/planning/plans/${PLAN_ID}`, { method: "DELETE" }),
      context(PLAN_ID),
    );
    expect(missing.status).toBe(404);
  });
});

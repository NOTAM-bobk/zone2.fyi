import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";
import { GET as oauthStartGet } from "@/app/api/wahoo/oauth/start/route";
import { POST as webhookPost } from "@/app/api/wahoo/webhook/route";
import { POST as workoutsPost } from "@/app/api/wahoo/workouts/route";
import { workoutPlanSchema, type GarminWorkoutPlan } from "@/lib/garmin-mcp/workout-spec";
import {
  createSessionToken,
  readSessionToken,
  type SessionInput,
  type SessionPayload,
} from "@/lib/session";
import { buildStructuredWorkoutDescription } from "@/lib/workout-planning";
import { ensureWahooTokens } from "@/lib/wahoo/session";
import {
  buildWahooPlanFile,
  buildWahooWorkoutSchedule,
  validateWahooScheduleDate,
  wahooDayCode,
  wahooPlanExternalId,
} from "@/lib/wahoo/workout";
import { workoutPlanFromCalendarEvent } from "@/lib/wahoo/calendar-workout";

const mocks = vi.hoisted(() => ({
  readSession: vi.fn(),
  findWahooAccountId: vi.fn(),
  importWahooActivity: vi.fn(),
  linkWahooAccount: vi.fn(),
  unlinkWahooAccount: vi.fn(),
  getWahooActivity: vi.fn(),
  listWahooActivities: vi.fn(),
}));

vi.mock("@/lib/session-server", () => ({
  readSessionFromCookies: () => mocks.readSession(),
}));

vi.mock("@/lib/wahoo/store", () => ({
  findWahooAccountId: (...args: unknown[]) => mocks.findWahooAccountId(...args),
  importWahooActivity: (...args: unknown[]) => mocks.importWahooActivity(...args),
  linkWahooAccount: (...args: unknown[]) => mocks.linkWahooAccount(...args),
  unlinkWahooAccount: (...args: unknown[]) => mocks.unlinkWahooAccount(...args),
  getWahooActivity: (...args: unknown[]) => mocks.getWahooActivity(...args),
  listWahooActivities: (...args: unknown[]) => mocks.listWahooActivities(...args),
}));

const NOW = Math.floor(Date.now() / 1_000);
const CLIENT_ID = "wahoo-test-client-id";
const CLIENT_SECRET = "wahoo-test-client-secret";
const WEBHOOK_TOKEN = "wahoo-webhook-token-123456";
const TEST_ACCOUNT = {
  id: "11111111-1111-4111-8111-111111111111",
  email: "sam@example.com",
  publicId: "Z2-ME234567",
  displayName: "Sam Lee",
  namePublic: true,
};

const FUTURE_DATE = new Date(Date.now() + 3 * 86_400_000).toISOString().slice(0, 10);

const RUN_PLAN = workoutPlanSchema.parse({
  name: "5 x 1 km",
  sport: "running",
  description: "Cruise intervals",
  scheduleDate: FUTURE_DATE,
  steps: [
    {
      kind: "warmup",
      duration: { type: "time", seconds: 600 },
      target: { type: "heart_rate_zone", zone: 2 },
    },
    {
      kind: "repeat",
      times: 5,
      steps: [
        {
          kind: "interval",
          duration: { type: "distance", meters: 1_000 },
          target: { type: "pace", fastest: "4:30", slowest: "4:45" },
        },
        {
          kind: "recovery",
          duration: { type: "time", seconds: 120 },
          target: { type: "heart_rate_zone", zone: 1 },
        },
      ],
    },
    {
      kind: "cooldown",
      duration: { type: "time", seconds: 300 },
    },
  ],
}) as GarminWorkoutPlan;

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

async function sessionFrom(credentials: SessionInput): Promise<SessionPayload> {
  const token = await createSessionToken(credentials);
  const session = await readSessionToken(token);
  if (!session) throw new Error("Test session token was rejected.");
  return session;
}

function wahooCredentials(overrides: Partial<SessionInput> = {}): SessionInput {
  return {
    account: TEST_ACCOUNT,
    wahooAccessToken: "wahoo-access-token-1234567890",
    wahooRefreshToken: "wahoo-refresh-token-1234567890",
    wahooExpiresAt: NOW + 3_600,
    wahooConnectedAt: NOW,
    wahooUserId: "60462",
    ...overrides,
  };
}

function webhookRequest(body: Record<string, unknown>): NextRequest {
  return new NextRequest("https://zone2.fyi/api/wahoo/webhook", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
}

function summaryPayload(overrides: Record<string, unknown> = {}) {
  return {
    event_type: "workout_summary",
    webhook_token: WEBHOOK_TOKEN,
    user: { id: 60462 },
    workout_summary: {
      id: 8297,
      ascent_accum: "450.00",
      cadence_avg: "52.00",
      calories_accum: "1500.00",
      distance_accum: "24909.71",
      duration_active_accum: "179.00",
      duration_paused_accum: "85.00",
      duration_total_accum: "275.20",
      heart_rate_avg: "124.23",
      power_avg: "94.59",
      speed_avg: "10.75",
      time_zone: "America/Denver",
      workout: {
        id: 56519,
        starts: "2015-08-12T09:00:00.000Z",
        minutes: 12,
        name: "Friday Fun",
        plan_id: null,
        workout_token: "123",
        workout_type_id: 40,
      },
    },
    ...overrides,
  };
}

beforeEach(() => {
  vi.stubEnv("WAHOO_CLIENT_ID", CLIENT_ID);
  vi.stubEnv("WAHOO_CLIENT_SECRET", CLIENT_SECRET);
  vi.stubEnv("WAHOO_WEBHOOK_TOKEN", WEBHOOK_TOKEN);
  mocks.readSession.mockReset();
  mocks.findWahooAccountId.mockReset();
  mocks.importWahooActivity.mockReset();
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

describe("Wahoo plan format", () => {
  it("maps running steps, repeats, and targets to Wahoo plan.json", () => {
    const built = buildWahooPlanFile(RUN_PLAN);
    expect(built.ok).toBe(true);
    if (!built.ok) return;

    expect(built.planFile.header).toMatchObject({
      name: "5 x 1 km",
      version: "1.0.0",
      workout_type_family: 1,
      description: "Cruise intervals",
    });
    expect(built.planFile.intervals).toHaveLength(3);

    const warmup = built.planFile.intervals[0]!;
    expect(warmup.exit_trigger_type).toBe("time");
    expect(warmup.exit_trigger_value).toBe(600);
    expect(warmup.intensity_type).toBe("wu");
    expect(warmup.targets).toEqual([{ type: "rpe", low: 3, high: 4 }]);

    const repeat = built.planFile.intervals[1]!;
    expect(repeat.exit_trigger_type).toBe("repeat");
    // Wahoo repeats AFTER the first iteration, so 5 sets means repeat value 4.
    expect(repeat.exit_trigger_value).toBe(4);
    expect(repeat.intervals).toHaveLength(2);
    const work = repeat.intervals![0]!;
    expect(work.exit_trigger_type).toBe("distance");
    expect(work.exit_trigger_value).toBe(1_000);
    const speed = work.targets![0]!;
    expect(speed.type).toBe("speed");
    // 4:30-4:45 /km is 3.51-3.70 m/s.
    expect(speed.low).toBeCloseTo(3.51, 2);
    expect(speed.high).toBeCloseTo(3.7, 2);
    expect(repeat.intervals![1]!.intensity_type).toBe("recover");

    expect(built.planFile.intervals[2]!.intensity_type).toBe("cd");
    expect(built.notes.join(" ")).toMatch(/RPE/);
  });

  it("schedules workouts with the Wahoo day code and duration", () => {
    expect(wahooDayCode("2021-01-01")).toBe(366);
    expect(wahooDayCode("2024-09-12")).toBe(1716);

    const schedule = buildWahooWorkoutSchedule(RUN_PLAN, FUTURE_DATE);
    expect(schedule.ok).toBe(true);
    if (!schedule.ok) return;
    expect(schedule.workout.dayCode).toBe(wahooDayCode(FUTURE_DATE));
    expect(schedule.workout.workoutTypeId).toBe(1);
    expect(schedule.workout.minutes).toBeGreaterThan(30);
    expect(schedule.workout.starts.startsWith(FUTURE_DATE)).toBe(true);
  });

  it("rejects sports Wahoo plan files do not support", () => {
    const swim = workoutPlanSchema.parse({
      ...RUN_PLAN,
      sport: "swimming",
    }) as GarminWorkoutPlan;
    const built = buildWahooPlanFile(swim);
    expect(built.ok).toBe(false);
    if (!built.ok) expect(built.message).toMatch(/running and cycling/i);
  });

  it("validates schedule dates", () => {
    expect(validateWahooScheduleDate(FUTURE_DATE, Date.now()).ok).toBe(true);
    expect(validateWahooScheduleDate("2020-01-01", Date.now()).ok).toBe(false);
    expect(validateWahooScheduleDate("not-a-date", Date.now()).ok).toBe(false);
  });

  it("builds a plan from a calendar event with structured workout text", () => {
    const event = {
      category: "WORKOUT",
      name: RUN_PLAN.name,
      type: "Run",
      description: buildStructuredWorkoutDescription(RUN_PLAN),
      startDateLocal: `${FUTURE_DATE}T06:00:00.000Z`,
    };
    const built = workoutPlanFromCalendarEvent(event, [], "metric");
    expect(built.ok).toBe(true);
    if (!built.ok) return;
    expect(built.plan.name).toBe(RUN_PLAN.name);
    expect(built.plan.sport).toBe("running");
    expect(built.plan.scheduleDate).toBe(FUTURE_DATE);
    expect(built.plan.steps.length).toBeGreaterThan(0);
  });

  it("explains when a calendar event has no structured steps", () => {
    const built = workoutPlanFromCalendarEvent(
      {
        category: "WORKOUT",
        name: "Free run",
        type: "Run",
        description: "Easy 30 minutes",
        startDateLocal: `${FUTURE_DATE}T06:00:00.000Z`,
      },
      [],
      "metric",
    );
    expect(built.ok).toBe(false);
  });
});

describe("Wahoo OAuth", () => {
  it("builds the authorize redirect with the required scopes and callback URL", async () => {
    mocks.readSession.mockResolvedValue(await sessionFrom({ account: TEST_ACCOUNT }));
    const request = new NextRequest(
      "https://zone2.fyi/api/wahoo/oauth/start?returnTo=/settings",
      { headers: { host: "zone2.fyi", "x-forwarded-proto": "https" } },
    );
    const response = await oauthStartGet(request);
    expect(response.status).toBe(302);
    const location = new URL(response.headers.get("location") ?? "");
    expect(`${location.origin}${location.pathname}`).toBe(
      "https://api.wahooligan.com/oauth/authorize",
    );
    expect(location.searchParams.get("client_id")).toBe(CLIENT_ID);
    expect(location.searchParams.get("redirect_uri")).toBe(
      "https://zone2.fyi/api/wahoo/oauth/callback",
    );
    expect(location.searchParams.get("response_type")).toBe("code");
    expect(location.searchParams.get("state")).toMatch(/^[A-Za-z0-9_-]{16,200}$/);
    expect(new Set((location.searchParams.get("scope") ?? "").split(" "))).toEqual(
      new Set([
        "email",
        "user_read",
        "power_zones_read",
        "workouts_read",
        "workouts_write",
        "plans_read",
        "plans_write",
        "routes_read",
        "offline_data",
      ]),
    );
  });

  it("refreshes an expiring access token and keeps the rotated refresh token", async () => {
    const calls: Array<{ url: string; body: string }> = [];
    const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      calls.push({ url: String(input), body: String(init?.body ?? "") });
      return json({
        access_token: "new-wahoo-access-token-123456",
        refresh_token: "new-wahoo-refresh-token-123456",
        expires_in: 7200,
        token_type: "Bearer",
      });
    });
    const refreshed = await ensureWahooTokens(
      {
        accessToken: "old-wahoo-access-token-123456",
        refreshToken: "old-wahoo-refresh-token-123456",
        expiresAt: Math.floor(Date.now() / 1_000) + 60,
        connectedAt: NOW,
        userId: "60462",
      },
      { fetchImpl: fetchMock as unknown as typeof fetch },
    );
    expect(calls).toHaveLength(1);
    expect(calls[0]!.url).toBe("https://api.wahooligan.com/oauth/token");
    const params = new URLSearchParams(calls[0]!.body);
    expect(params.get("grant_type")).toBe("refresh_token");
    expect(params.get("refresh_token")).toBe("old-wahoo-refresh-token-123456");
    expect(params.get("client_id")).toBe(CLIENT_ID);
    expect(params.get("client_secret")).toBe(CLIENT_SECRET);
    expect(refreshed.accessToken).toBe("new-wahoo-access-token-123456");
    expect(refreshed.refreshed?.refreshToken).toBe(
      "new-wahoo-refresh-token-123456",
    );
    expect(refreshed.refreshed?.expiresAt).toBeGreaterThan(NOW + 7_000);
  });

  it("uses a valid access token without calling the token endpoint", async () => {
    const fetchMock = vi.fn();
    const result = await ensureWahooTokens(
      {
        accessToken: "valid-wahoo-access-token-123456",
        refreshToken: "valid-wahoo-refresh-token-123456",
        expiresAt: Math.floor(Date.now() / 1_000) + 3_600,
        connectedAt: NOW,
        userId: "60462",
      },
      { fetchImpl: fetchMock as unknown as typeof fetch },
    );
    expect(result.accessToken).toBe("valid-wahoo-access-token-123456");
    expect(result.refreshed).toBeNull();
    expect(fetchMock).not.toHaveBeenCalled();
  });
});

describe("Wahoo webhook", () => {
  it("rejects a payload whose webhook_token does not match", async () => {
    const response = await webhookPost(
      webhookRequest(summaryPayload({ webhook_token: "wrong-token" })),
    );
    expect(response.status).toBe(401);
    expect(mocks.findWahooAccountId).not.toHaveBeenCalled();
    expect(mocks.importWahooActivity).not.toHaveBeenCalled();
  });

  it("rejects a missing webhook_token", async () => {
    const payload = summaryPayload();
    delete (payload as Record<string, unknown>).webhook_token;
    const response = await webhookPost(webhookRequest(payload));
    expect(response.status).toBe(401);
  });

  it("imports a workout_summary for the linked account", async () => {
    mocks.findWahooAccountId.mockResolvedValue(TEST_ACCOUNT.id);
    mocks.importWahooActivity.mockResolvedValue({ inserted: true });
    const response = await webhookPost(webhookRequest(summaryPayload()));
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({
      ok: true,
      imported: true,
      duplicate: false,
      activityId: "wahoo-56519",
    });
    expect(mocks.findWahooAccountId).toHaveBeenCalledWith("60462");
    expect(mocks.importWahooActivity).toHaveBeenCalledWith(
      expect.objectContaining({
        accountId: TEST_ACCOUNT.id,
        wahooWorkoutId: "56519",
        summaryId: "8297",
        name: "Friday Fun",
        activityType: "Workout",
        sportTypeId: 40,
        startsAt: "2015-08-12T09:00:00.000Z",
        timeZone: "America/Denver",
        durationSeconds: 179,
        elapsedSeconds: 275.2,
        distanceMeters: 24_909.7,
        elevationGainMeters: 450,
        averageHeartRate: 124.23,
        averagePower: 94.59,
        calories: 1_500,
      }),
    );
  });

  it("skips duplicate deliveries", async () => {
    mocks.findWahooAccountId.mockResolvedValue(TEST_ACCOUNT.id);
    mocks.importWahooActivity.mockResolvedValue({ inserted: false });
    const response = await webhookPost(webhookRequest(summaryPayload()));
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({
      ok: true,
      imported: false,
      duplicate: true,
      activityId: "wahoo-56519",
    });
  });

  it("acknowledges a workout for an unlinked Wahoo user", async () => {
    mocks.findWahooAccountId.mockResolvedValue(null);
    const response = await webhookPost(webhookRequest(summaryPayload()));
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({
      ok: true,
      imported: false,
      skipped: "no_account",
    });
    expect(mocks.importWahooActivity).not.toHaveBeenCalled();
  });

  it("ignores other event types after checking the token", async () => {
    const response = await webhookPost(
      webhookRequest({ event_type: "workout_created", webhook_token: WEBHOOK_TOKEN }),
    );
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ ok: true, ignored: true });
    expect(mocks.findWahooAccountId).not.toHaveBeenCalled();
  });
});

describe("Wahoo send workout route", () => {
  function workoutRequest(plan: GarminWorkoutPlan): NextRequest {
    return new NextRequest("https://zone2.fyi/api/wahoo/workouts", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        host: "zone2.fyi",
        "x-forwarded-proto": "https",
        origin: "https://zone2.fyi",
      },
      body: JSON.stringify(plan),
    });
  }

  it("refuses to send when Wahoo is not connected", async () => {
    mocks.readSession.mockResolvedValue(await sessionFrom({ account: TEST_ACCOUNT }));
    const response = await workoutsPost(workoutRequest(RUN_PLAN));
    expect(response.status).toBe(409);
  });

  it("uploads a plan and schedules it on its date, reusing the workout on repeat", async () => {
    mocks.readSession.mockResolvedValue(await sessionFrom(wahooCredentials()));
    const calls: Array<{ method: string; url: string; body: string; auth: string | null }> = [];
    let recentWorkouts: Array<Record<string, unknown>> = [];
    let planPosts = 0;
    let workoutPosts = 0;
    let createdPlanExternalId: string | null = null;

    const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      const method = init?.method ?? "GET";
      const headers = new Headers(init?.headers);
      calls.push({
        method,
        url,
        body: String(init?.body ?? ""),
        auth: headers.get("Authorization"),
      });
      if (url.startsWith("https://api.wahooligan.com/v1/plans?external_id=")) {
        const requested = new URL(url).searchParams.get("external_id");
        return json(
          createdPlanExternalId && requested === createdPlanExternalId
            ? [{ id: 901, provider_updated_at: "2026-12-29T00:00:00.000Z" }]
            : [],
        );
      }
      if (url === "https://api.wahooligan.com/v1/plans" && method === "POST") {
        planPosts += 1;
        const params = new URLSearchParams(String(init?.body ?? ""));
        createdPlanExternalId = params.get("plan[external_id]");
        return json({ id: 901 });
      }
      if (url.startsWith("https://api.wahooligan.com/v1/workouts?per_page=")) {
        return json({ workouts: recentWorkouts });
      }
      if (url === "https://api.wahooligan.com/v1/workouts" && method === "POST") {
        workoutPosts += 1;
        return json({ id: 777 });
      }
      return json({ error: "unexpected" }, 500);
    });
    vi.stubGlobal("fetch", fetchMock);

    const first = await workoutsPost(workoutRequest(RUN_PLAN));
    expect(first.status).toBe(200);
    const firstBody = (await first.json()) as {
      ok: boolean;
      alreadyScheduled: boolean;
      planId: string;
      workoutId: string;
      scheduledDate: string;
      message: string;
    };
    expect(firstBody).toMatchObject({
      ok: true,
      alreadyScheduled: false,
      planId: "901",
      workoutId: "777",
      scheduledDate: FUTURE_DATE,
    });
    expect(firstBody.message).toMatch(/Scheduled "5 x 1 km" in Wahoo/);
    expect(firstBody.message).toMatch(/ELEMNT or KICKR/);
    expect(planPosts).toBe(1);
    expect(workoutPosts).toBe(1);

    const planCall = calls.find(
      (call) => call.url === "https://api.wahooligan.com/v1/plans" && call.method === "POST",
    )!;
    expect(planCall.auth).toBe("Bearer wahoo-access-token-1234567890");
    const planParams = new URLSearchParams(planCall.body);
    const fileData = planParams.get("plan[file]") ?? "";
    expect(fileData.startsWith("data:application/json;base64,")).toBe(true);
    const decoded = JSON.parse(
      Buffer.from(fileData.slice("data:application/json;base64,".length), "base64").toString("utf8"),
    ) as { header: { version: string; workout_type_family: number } };
    expect(decoded.header.version).toBe("1.0.0");
    expect(decoded.header.workout_type_family).toBe(1);
    const built = buildWahooPlanFile(RUN_PLAN);
    expect(built.ok).toBe(true);
    if (built.ok) {
      expect(planParams.get("plan[external_id]")).toBe(
        await wahooPlanExternalId(built.planFile),
      );
    }
    const schedule = buildWahooWorkoutSchedule(RUN_PLAN, FUTURE_DATE);
    expect(schedule.ok).toBe(true);

    const workoutCall = calls.find(
      (call) => call.url === "https://api.wahooligan.com/v1/workouts" && call.method === "POST",
    )!;
    const workoutParams = new URLSearchParams(workoutCall.body);
    expect(workoutParams.get("workout[name]")).toBe("5 x 1 km");
    expect(workoutParams.get("workout[plan_id]")).toBe("901");
    expect(workoutParams.get("workout[day_code]")).toBe(String(wahooDayCode(FUTURE_DATE)));
    expect(workoutParams.get("workout[workout_type_id]")).toBe("1");
    expect(Number(workoutParams.get("workout[minutes]"))).toBeGreaterThan(30);
    expect(workoutParams.get("workout[starts]")).toBe(
      `${FUTURE_DATE}T06:00:00.000Z`,
    );

    // A second send of the same workout on the same date finds the workout
    // token and does not create another plan or scheduled workout.
    recentWorkouts = [
      {
        id: 888,
        workout_token: workoutParams.get("workout[workout_token]"),
        plan_id: 901,
        starts: `${FUTURE_DATE}T06:00:00.000Z`,
      },
    ];
    const second = await workoutsPost(workoutRequest(RUN_PLAN));
    expect(second.status).toBe(200);
    const secondBody = (await second.json()) as {
      ok: boolean;
      alreadyScheduled: boolean;
      workoutId: string;
      message: string;
    };
    expect(secondBody).toMatchObject({
      ok: true,
      alreadyScheduled: true,
      workoutId: "888",
    });
    expect(secondBody.message).toMatch(/already scheduled in Wahoo/);
    expect(planPosts).toBe(1);
    expect(workoutPosts).toBe(1);
  });

  it("requires a valid schedule date", async () => {
    mocks.readSession.mockResolvedValue(await sessionFrom(wahooCredentials()));
    const fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);
    const missing = workoutPlanSchema.parse({
      ...RUN_PLAN,
      scheduleDate: null,
    }) as GarminWorkoutPlan;
    const response = await workoutsPost(workoutRequest(missing));
    expect(response.status).toBe(400);
    expect(await response.json()).toEqual({
      error: {
        code: "validation_error",
        message: "Choose a date to schedule this workout in Wahoo.",
        field: "scheduleDate",
      },
    });

    const past = workoutPlanSchema.parse({
      ...RUN_PLAN,
      scheduleDate: "2020-01-01",
    }) as GarminWorkoutPlan;
    const pastResponse = await workoutsPost(workoutRequest(past));
    expect(pastResponse.status).toBe(400);
    expect(fetchMock).not.toHaveBeenCalled();
  });
});

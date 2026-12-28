import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest, type NextResponse } from "next/server";
import { GET as stravaHistory } from "@/app/api/strava/history/route";
import {
  createSessionToken,
  readSessionToken,
  SESSION_COOKIE_NAME,
  type SessionInput,
  type SessionPayload,
} from "@/lib/session";
import {
  STRAVA_FREE_HISTORY_DAYS,
  STRAVA_HISTORY_PAGE_SIZE,
  buildStravaHistoryCsv,
  buildStravaHistoryJson,
  historyEpochSpan,
  historyWindow,
  nextHistoryCursor,
  resolveHistoryPlan,
  stravaHistoryFilename,
} from "@/lib/strava/history";
import type { StravaActivity } from "@/lib/strava/types";

const billingMock = vi.hoisted(() => ({ loadBillingView: vi.fn() }));

vi.mock("@/lib/billing/service", () => ({
  loadBillingView: (accountId: string) => billingMock.loadBillingView(accountId),
}));

let mockSession: SessionPayload | null = null;

vi.mock("@/lib/session-server", () => ({
  readSessionFromCookies: vi.fn(async () => mockSession),
}));

const ORIGIN = "http://localhost:3000";
const ACCESS_TOKEN = "strava-access-token-1234567890";
const REFRESH_TOKEN = "strava-refresh-token-1234567890";
const NOW = Math.floor(Date.now() / 1_000);
const TEST_ACCOUNT = {
  id: "11111111-1111-4111-8111-111111111111",
  email: "sam@example.com",
  publicId: "Z2-ME234567",
  displayName: "Sam Lee",
  namePublic: true,
};

beforeEach(() => {
  mockSession = null;
  billingMock.loadBillingView.mockReset();
  billingMock.loadBillingView.mockResolvedValue({
    entitlements: { plus: false, clubs: false },
  });
  vi.stubEnv("STRAVA_CLIENT_ID", "123456");
  vi.stubEnv("STRAVA_CLIENT_SECRET", "strava-client-secret-1234567890");
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

async function makeSession(
  overrides: Partial<SessionInput> = {},
): Promise<SessionPayload> {
  const input: SessionInput = {
    stravaAccessToken: ACCESS_TOKEN,
    stravaRefreshToken: REFRESH_TOKEN,
    stravaExpiresAt: NOW + 3_600,
    stravaAthleteId: "12345678",
    stravaAthleteName: "Sam Lee",
    stravaConnectedAt: NOW - 86_400,
    stravaScope: "read,activity:read_all",
    ...overrides,
  };
  const token = await createSessionToken(input);
  const session = await readSessionToken(token);
  if (!session) throw new Error("Could not build test session");
  return session;
}

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

function installFetch(handler: (url: URL) => Response | Promise<Response>) {
  const mock = vi.fn(async (input: RequestInfo | URL) => {
    const raw =
      typeof input === "string"
        ? input
        : input instanceof URL
          ? input.toString()
          : input.url;
    return handler(new URL(raw));
  });
  vi.stubGlobal("fetch", mock);
  return mock;
}

function setCookie(response: Response, name: string): string | null {
  return (response as NextResponse).cookies.get(name)?.value ?? null;
}

function rawStravaActivity(id: number, startEpoch: number) {
  const start = new Date(startEpoch * 1_000);
  return {
    id,
    name: `Activity ${id}`,
    distance: 10_000,
    moving_time: 2_400,
    elapsed_time: 2_500,
    type: "Run",
    sport_type: "Run",
    start_date: start.toISOString(),
    start_date_local: start.toISOString().slice(0, 19),
    average_speed: 4.16,
    average_heartrate: 145,
    max_heartrate: 172,
    average_watts: 250,
    suffer_score: 55,
    commute: false,
    trainer: false,
    manual: false,
    athlete: { id: 12345678, email: "hidden@example.com" },
  };
}

function historyRequest(query = "") {
  return new NextRequest(`${ORIGIN}/api/strava/history${query}`);
}

function activity(overrides: Partial<StravaActivity> = {}): StravaActivity {
  return {
    id: "1",
    name: "Morning Run",
    description: null,
    sportType: "Run",
    type: "Run",
    startDate: "2026-01-02T07:00:00.000Z",
    startDateLocal: "2026-01-02T08:00:00",
    startEpoch: 1_767_337_200,
    distanceMeters: 10_000,
    movingTimeSeconds: 3_000,
    elapsedTimeSeconds: 3_100,
    averageSpeedMps: 3.33,
    averageHeartRate: 148,
    maxHeartRate: 171,
    averageWatts: null,
    trainingLoad: 64,
    gearId: null,
    manual: false,
    isPrivate: false,
    trainer: false,
    commute: false,
    ...overrides,
  };
}

describe("historyWindow", () => {
  const now = 1_800_000_000;

  it("blocks full history on the free plan", () => {
    expect(
      historyWindow({ range: "all", plan: "free", nowSeconds: now }),
    ).toBeNull();
  });

  it("caps free accounts at the last 90 days", () => {
    expect(
      historyWindow({ range: "3m", plan: "free", nowSeconds: now }),
    ).toEqual({
      after: now - STRAVA_FREE_HISTORY_DAYS * 86_400,
      limited: true,
      limitDays: 90,
    });
  });

  it("allows full history on Plus and keeps 3 months uncapped", () => {
    expect(
      historyWindow({ range: "all", plan: "plus", nowSeconds: now }),
    ).toEqual({ after: null, limited: false, limitDays: null });
    expect(
      historyWindow({ range: "3m", plan: "plus", nowSeconds: now }),
    ).toEqual({
      after: now - 90 * 86_400,
      limited: false,
      limitDays: null,
    });
  });

  it("resolves the plan from the Plus entitlement and rejects bad clocks", () => {
    expect(resolveHistoryPlan(true)).toBe("plus");
    expect(resolveHistoryPlan(false)).toBe("free");
    expect(
      historyWindow({ range: "3m", plan: "plus", nowSeconds: Number.NaN }),
    ).toBeNull();
  });
});

describe("nextHistoryCursor", () => {
  it("marks empty and short pages as done", () => {
    expect(
      nextHistoryCursor({ activities: [], pageSize: 100, previousBefore: null }),
    ).toEqual({ done: true, nextBefore: null, oldestEpoch: null });
    const short = nextHistoryCursor({
      activities: [{ startEpoch: 500 }, { startEpoch: 300 }],
      pageSize: 100,
      previousBefore: null,
    });
    expect(short).toEqual({ done: true, nextBefore: null, oldestEpoch: 300 });
  });

  it("returns the oldest start plus one for a full page", () => {
    const activities = Array.from({ length: STRAVA_HISTORY_PAGE_SIZE }, (_, index) => ({
      startEpoch: 10_000 - index,
    }));
    const cursor = nextHistoryCursor({
      activities,
      pageSize: STRAVA_HISTORY_PAGE_SIZE,
      previousBefore: null,
    });
    expect(cursor.done).toBe(false);
    expect(cursor.nextBefore).toBe(10_000 - 99 + 1);
    expect(cursor.oldestEpoch).toBe(10_000 - 99);
  });

  it("stops when a page makes no progress or has no usable times", () => {
    const activities = Array.from({ length: 2 }, (_, index) => ({
      startEpoch: 1_000 - index,
    }));
    expect(
      nextHistoryCursor({
        activities,
        pageSize: 2,
        previousBefore: 1_000,
      }),
    ).toEqual({ done: true, nextBefore: null, oldestEpoch: 999 });
    expect(
      nextHistoryCursor({
        activities: [{ startEpoch: null }, { startEpoch: null }],
        pageSize: 2,
        previousBefore: null,
      }),
    ).toEqual({ done: true, nextBefore: null, oldestEpoch: null });
  });
});

describe("history export builders", () => {
  it("builds a CSV oldest first with escaped cells and blanks for missing values", () => {
    const csv = buildStravaHistoryCsv([
      activity({ id: "2", startEpoch: 200, name: 'Ride, "fast"\nline', sportType: "Ride", type: "Ride", averageWatts: 210, distanceMeters: 12345.678 }),
      activity({ id: "1", startEpoch: 100, name: "Warm up", averageWatts: null, distanceMeters: null, commute: true }),
    ]);
    const lines = csv.split("\r\n");
    expect(lines[0]).toBe(
      "activity_id,start_date,start_date_local,name,sport,distance_m,moving_time_s,elapsed_time_s,average_speed_mps,average_heart_rate_bpm,max_heart_rate_bpm,average_power_w,relative_effort,commute,trainer,manual",
    );
    expect(lines[1]).toBe(
      '1,2026-01-02T07:00:00.000Z,2026-01-02T08:00:00,Warm up,Run,,3000,3100,3.33,148,171,,64,true,false,false',
    );
    expect(csv).toContain('"Ride, ""fast""\nline"');
    expect(csv).toContain(",12345.68,3000,3100,3.33,148,171,210,64,false,false,false");
  });

  it("builds a JSON export with metadata and chronological activities", () => {
    const json = buildStravaHistoryJson(
      [activity({ id: "2", startEpoch: 200 }), activity({ id: "1", startEpoch: 100 })],
      {
        range: "3m",
        plan: "free",
        limited: true,
        limitDays: 90,
        exportedAt: "2026-12-28T10:00:00.000Z",
      },
    );
    const parsed = JSON.parse(json) as {
      source: string;
      count: number;
      limited: boolean;
      limitDays: number;
      activities: Array<{ id: string }>;
    };
    expect(parsed.source).toBe("strava-api");
    expect(parsed.count).toBe(2);
    expect(parsed.limited).toBe(true);
    expect(parsed.limitDays).toBe(90);
    expect(parsed.activities.map((item) => item.id)).toEqual(["1", "2"]);
  });

  it("computes the epoch span and safe file names", () => {
    expect(
      historyEpochSpan([
        { startEpoch: 300 },
        { startEpoch: null },
        { startEpoch: 100 },
      ]),
    ).toEqual({ oldestEpoch: 100, newestEpoch: 300 });
    expect(historyEpochSpan([])).toBeNull();
    expect(stravaHistoryFilename("all", "json", "2026-12-28")).toBe(
      "strava-history-full-2026-12-28.json",
    );
    expect(stravaHistoryFilename("3m", "csv", "2026-12-28")).toBe(
      "strava-history-3-months-2026-12-28.csv",
    );
    expect(stravaHistoryFilename("3m", "csv", "../bad")).toMatch(
      /^strava-history-3-months-\d{4}-\d{2}-\d{2}\.csv$/,
    );
  });
});

describe("GET /api/strava/history", () => {
  it("rejects anonymous and non-Strava sessions before calling Strava", async () => {
    const fetchMock = installFetch(() => jsonResponse({ message: "no" }, 500));
    mockSession = null;
    const anonymous = await stravaHistory(historyRequest());
    expect(anonymous.status).toBe(401);

    mockSession = await readSessionToken(
      await createSessionToken({
        apiKey: "test-api-key-123456",
        athleteId: "i12345",
      }),
    );
    const noStrava = await stravaHistory(historyRequest());
    expect(noStrava.status).toBe(409);
    expect((await noStrava.json()).error.code).toBe("strava_not_connected");
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("blocks full history for free accounts and treats billing errors as free", async () => {
    mockSession = await makeSession({ account: TEST_ACCOUNT });
    const fetchMock = installFetch(() => jsonResponse([]));

    const blocked = await stravaHistory(historyRequest("?range=all"));
    expect(blocked.status).toBe(402);
    const body = (await blocked.json()) as { error: { code: string; message: string } };
    expect(body.error.code).toBe("plus_required");
    expect(body.error.message).toContain("3 months");
    expect(fetchMock).not.toHaveBeenCalled();

    billingMock.loadBillingView.mockRejectedValueOnce(new Error("billing down"));
    const failedBilling = await stravaHistory(historyRequest("?range=all"));
    expect(failedBilling.status).toBe(402);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("downloads the last 3 months for free accounts", async () => {
    mockSession = await makeSession({ account: TEST_ACCOUNT });
    let requested: URL | null = null;
    const fetchMock = installFetch((url) => {
      requested = url;
      return jsonResponse([
        rawStravaActivity(9002, NOW - 3_600),
        rawStravaActivity(9001, NOW - 2 * 86_400),
      ]);
    });

    const response = await stravaHistory(historyRequest("?range=3m"));
    expect(response.status).toBe(200);
    expect(response.headers.get("cache-control")).toBe("no-store");
    expect(fetchMock).toHaveBeenCalledTimes(1);
    const parsed = requested as unknown as URL;
    expect(parsed.origin + parsed.pathname).toBe(
      "https://www.strava.com/api/v3/athlete/activities",
    );
    expect(parsed.searchParams.get("after")).toBe(
      String(Math.floor(Date.now() / 1_000) - 90 * 86_400),
    );
    expect(parsed.searchParams.get("before")).toBeNull();
    expect(parsed.searchParams.get("per_page")).toBe("100");
    expect(parsed.searchParams.get("page")).toBe("1");

    const body = (await response.json()) as {
      activities: Array<Record<string, unknown>>;
      page: { fetched: number; done: boolean; nextBefore: number | null };
      meta: { range: string; plan: string; limited: boolean; limitDays: number };
    };
    expect(body.activities.map((item) => item.id)).toEqual(["9002", "9001"]);
    expect(body.page).toMatchObject({ fetched: 2, done: true, nextBefore: null });
    expect(body.meta).toMatchObject({
      range: "3m",
      plan: "free",
      limited: true,
      limitDays: 90,
    });
    expect(JSON.stringify(body)).not.toContain(ACCESS_TOKEN);
    expect(JSON.stringify(body)).not.toContain("hidden@example.com");
  });

  it("pages through full history for Plus accounts with a before cursor", async () => {
    mockSession = await makeSession({ account: TEST_ACCOUNT });
    billingMock.loadBillingView.mockResolvedValue({
      entitlements: { plus: true, clubs: false },
    });
    const requestedUrls: URL[] = [];
    fetchMockPages();
    function fetchMockPages() {
      return installFetch((url) => {
        requestedUrls.push(url);
        if (url.searchParams.get("before") === null) {
          return jsonResponse(
            Array.from({ length: STRAVA_HISTORY_PAGE_SIZE }, (_, index) =>
              rawStravaActivity(10_000 - index, NOW - 3_600 - index * 3_600),
            ),
          );
        }
        return jsonResponse([
          rawStravaActivity(500, NOW - 30 * 86_400),
          rawStravaActivity(499, NOW - 31 * 86_400),
        ]);
      });
    }

    const first = await stravaHistory(historyRequest("?range=all"));
    expect(first.status).toBe(200);
    const firstBody = (await first.json()) as {
      activities: Array<{ id: string }>;
      page: { done: boolean; nextBefore: number | null };
      meta: { range: string; plan: string; limited: boolean; limitDays: null };
    };
    expect(firstBody.activities).toHaveLength(100);
    expect(firstBody.page.done).toBe(false);
    expect(firstBody.meta).toMatchObject({
      range: "all",
      plan: "plus",
      limited: false,
      limitDays: null,
    });
    expect(requestedUrls[0]?.searchParams.get("after")).toBeNull();
    const nextBefore = firstBody.page.nextBefore;
    expect(nextBefore).toBe(NOW - 3_600 - 99 * 3_600 + 1);

    const second = await stravaHistory(
      historyRequest(`?range=all&before=${nextBefore}`),
    );
    expect(second.status).toBe(200);
    expect(requestedUrls[1]?.searchParams.get("before")).toBe(String(nextBefore));
    const secondBody = (await second.json()) as {
      activities: Array<{ id: string }>;
      page: { done: boolean; nextBefore: number | null };
    };
    expect(secondBody.activities.map((item) => item.id)).toEqual(["500", "499"]);
    expect(secondBody.page).toMatchObject({ done: true, nextBefore: null });
  });

  it("rejects bad ranges and cursors without calling Strava", async () => {
    mockSession = await makeSession({ account: TEST_ACCOUNT });
    const fetchMock = installFetch(() => jsonResponse([]));

    const badRange = await stravaHistory(historyRequest("?range=10y"));
    expect(badRange.status).toBe(400);
    expect((await badRange.json()).error).toMatchObject({
      code: "validation_error",
      field: "range",
    });

    const badBefore = await stravaHistory(historyRequest("?range=3m&before=-5"));
    expect(badBefore.status).toBe(400);
    expect((await badBefore.json()).error).toMatchObject({
      code: "validation_error",
      field: "before",
    });
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("clears the Strava connection when Strava rejects the token", async () => {
    mockSession = await makeSession();
    installFetch(() => jsonResponse({ message: "Unauthorized" }, 401));
    const response = await stravaHistory(historyRequest());
    expect(response.status).toBe(401);
    expect((await response.json()).error.code).toBe(
      "strava_reauth_required",
    );
    expect(setCookie(response, SESSION_COOKIE_NAME)).toBe("");
  });
});

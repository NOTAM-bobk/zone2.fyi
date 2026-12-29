import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  buildWearableAuthorizeUrl,
  getWearableConfig,
  hasWearableScope,
  isWearableConfigured,
} from "@/lib/wearables/config";
import { WearableApiError, WearableTokenError, wearableFailure } from "@/lib/wearables/errors";
import {
  createWearableOAuthState,
  createWearableOAuthStateToken,
  readWearableOAuthStateToken,
} from "@/lib/wearables/oauth-state";
import {
  exchangeWearableCode,
  refreshWearableToken,
} from "@/lib/wearables/tokens";
import { ensureWearableTokens, getWearableConnection, withWearableConnection, withoutWearableConnection } from "@/lib/wearables/session";
import {
  createSessionToken,
  readSessionToken,
  sessionCredentials,
  type SessionInput,
} from "@/lib/session";
import {
  activityFamily,
  filterDuplicateActivities,
  isDuplicateActivity,
} from "@/lib/wearables/dedupe";
import {
  parsePolarDailyActivity,
  parsePolarExercise,
  parsePolarPhysical,
  parsePolarSleep,
  registerPolarUser,
} from "@/lib/wearables/providers/polar";
import { parseSuuntoDaily, parseSuuntoWorkout } from "@/lib/wearables/providers/suunto";
import {
  parseWithingsActivity,
  parseWithingsMeasures,
  parseWithingsSleep,
} from "@/lib/wearables/providers/withings";
import {
  parseOuraDailyActivity,
  parseOuraDailySleep,
  parseOuraReadiness,
  parseOuraSleep,
  parseOuraWorkout,
} from "@/lib/wearables/providers/oura";
import {
  parseWhoopCycles,
  parseWhoopRecovery,
  parseWhoopSleep,
  parseWhoopWorkout,
} from "@/lib/wearables/providers/whoop";
import { pullWearableData } from "@/lib/wearables/sources";
import { mergeWearableWellnessRows } from "@/lib/wearables/store";
import {
  markWearableSyncFailure,
  syncRangeFor,
  syncWearableConnection,
} from "@/lib/wearables/sync";
import { isValidActivityId } from "@/lib/activity-id";

const store = vi.hoisted(() => ({
  getState: vi.fn(),
  listActivities: vi.fn(),
  listWellness: vi.fn(),
  upsertActivities: vi.fn(),
  upsertWellness: vi.fn(),
  saveState: vi.fn(),
}));

vi.mock("@/lib/wearables/store", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/wearables/store")>();
  return {
    ...actual,
    getWearableSyncState: (...args: unknown[]) => store.getState(...args),
    listWearableActivities: (...args: unknown[]) => store.listActivities(...args),
    listWearableWellness: (...args: unknown[]) => store.listWellness(...args),
    upsertWearableActivities: (...args: unknown[]) => store.upsertActivities(...args),
    upsertWearableWellness: (...args: unknown[]) => store.upsertWellness(...args),
    saveWearableSyncState: (...args: unknown[]) => store.saveState(...args),
  };
});

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

function stubFetch(
  handler: (url: URL, init?: RequestInit) => Response | Promise<Response>,
): void {
  vi.stubGlobal(
    "fetch",
    vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = new URL(
        typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url,
      );
      return handler(url, init);
    }),
  );
}

function configure(provider: "POLAR" | "SUUNTO" | "WITHINGS" | "OURA" | "WHOOP"): void {
  vi.stubEnv(`${provider}_CLIENT_ID`, `${provider.toLowerCase()}-client-id-1234`);
  vi.stubEnv(`${provider}_CLIENT_SECRET`, `${provider.toLowerCase()}-client-secret-123456`);
  vi.stubEnv(`${provider}_REDIRECT_URI`, "");
}

beforeEach(() => {
  vi.clearAllMocks();
  store.getState.mockResolvedValue(null);
  store.listActivities.mockResolvedValue([]);
  store.upsertActivities.mockImplementation(async (_id: string, rows: unknown[]) => rows.length);
  store.upsertWellness.mockImplementation(async (_id: string, rows: unknown[]) => rows.length);
  store.saveState.mockResolvedValue(undefined);
});

afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

describe("wearable config and OAuth", () => {
  it("degrades to not configured when keys are missing", () => {
    vi.stubEnv("POLAR_CLIENT_ID", "");
    vi.stubEnv("POLAR_CLIENT_SECRET", "");
    expect(getWearableConfig("polar")).toBeNull();
    expect(isWearableConfigured("polar")).toBe(false);
    expect(getWearableConfig("oura")).toBeNull();
  });

  it("returns config when client id and secret are set", () => {
    configure("OURA");
    const config = getWearableConfig("oura");
    expect(config?.clientId).toBe("oura-client-id-1234");
    expect(config?.clientSecret).toBe("oura-client-secret-123456");
    expect(isWearableConfigured("oura")).toBe(true);
  });

  it("keeps WHOOP off until the approval flag is set", () => {
    configure("WHOOP");
    vi.stubEnv("WHOOP_ENABLED", "");
    expect(getWearableConfig("whoop")).toBeNull();
    vi.stubEnv("WHOOP_ENABLED", "1");
    expect(getWearableConfig("whoop")?.clientId).toBe("whoop-client-id-1234");
  });

  it("builds authorize URLs with exact scopes and state", () => {
    const polar = new URL(
      buildWearableAuthorizeUrl("polar", {
        clientId: "cid",
        redirectUri: "https://zone2.fyi/api/wearables/polar/oauth/callback",
        state: "state-1234567890abcdef",
      }),
    );
    expect(polar.origin + polar.pathname).toBe("https://flow.polar.com/oauth2/authorization");
    expect(polar.searchParams.get("response_type")).toBe("code");
    expect(polar.searchParams.get("scope")).toBe("accesslink.read_all");
    expect(polar.searchParams.get("state")).toBe("state-1234567890abcdef");

    const whoop = new URL(
      buildWearableAuthorizeUrl("whoop", {
        clientId: "cid",
        redirectUri: "https://zone2.fyi/api/wearables/whoop/oauth/callback",
        state: "state-1234567890abcdef",
      }),
    );
    expect(whoop.searchParams.get("scope")).toBe(
      "read:recovery read:cycles read:sleep read:workout read:profile offline",
    );

    const withings = new URL(
      buildWearableAuthorizeUrl("withings", {
        clientId: "cid",
        redirectUri: "https://zone2.fyi/api/wearables/withings/oauth/callback",
        state: "s",
      }),
    );
    expect(withings.hostname).toBe("account.withings.com");
    expect(withings.searchParams.get("scope")).toBe(
      "user.metrics user.activity user.sleepevents",
    );
  });

  it("checks granted scope covers the requested scopes", () => {
    expect(hasWearableScope("oura", "personal daily heartrate workout")).toBe(true);
    expect(hasWearableScope("oura", "personal daily")).toBe(false);
    expect(hasWearableScope("whoop", "read:recovery, read:cycles read:sleep read:workout read:profile offline")).toBe(true);
    expect(hasWearableScope("suunto", null)).toBe(true);
  });
});

describe("token exchange and refresh", () => {
  it("exchanges Polar codes with Basic auth", async () => {
    configure("POLAR");
    const calls: { url: string; init?: RequestInit }[] = [];
    stubFetch((url, init) => {
      calls.push({ url: url.toString(), init });
      return json({
        access_token: "polar-access-token-123456",
        refresh_token: "polar-refresh-token-123456",
        expires_in: 3600,
      });
    });
    const tokens = await exchangeWearableCode(
      "polar",
      "auth-code",
      "https://zone2.fyi/api/wearables/polar/oauth/callback",
    );
    expect(tokens.accessToken).toBe("polar-access-token-123456");
    expect(tokens.refreshToken).toBe("polar-refresh-token-123456");
    expect(tokens.expiresAt).toBeGreaterThan(Math.floor(Date.now() / 1_000));
    const call = calls[0]!;
    expect(call.url).toBe("https://polarremote.com/v2/oauth2/token");
    const headers = call.init?.headers as Record<string, string>;
    expect(headers.Authorization).toBe(
      `Basic ${btoa("polar-client-id-1234:polar-client-secret-123456")}`,
    );
    const body = call.init?.body as URLSearchParams;
    expect(body.get("grant_type")).toBe("authorization_code");
    expect(body.get("code")).toBe("auth-code");
    expect(body.get("redirect_uri")).toBe("https://zone2.fyi/api/wearables/polar/oauth/callback");
  });

  it("unwraps Withings envelope and sends client credentials in the body", async () => {
    configure("WITHINGS");
    let captured: { init?: RequestInit } = {};
    stubFetch((_url, init) => {
      captured = { init };
      return json({
        status: 0,
        body: {
          access_token: "withings-access-token-123456",
          refresh_token: "withings-refresh-token-123456",
          expires_in: 10800,
          userid: 1234567,
        },
      });
    });
    const tokens = await refreshWearableToken("withings", "old-refresh-token-123456");
    expect(tokens.accessToken).toBe("withings-access-token-123456");
    expect(tokens.userId).toBe("1234567");
    const body = captured.init?.body as URLSearchParams;
    expect(body.get("action")).toBe("requesttoken");
    expect(body.get("grant_type")).toBe("refresh_token");
    expect(body.get("client_id")).toBe("withings-client-id-1234");
    expect(body.get("client_secret")).toBe("withings-client-secret-123456");
    const headers = captured.init?.headers as Record<string, string>;
    expect(headers.Authorization).toBeUndefined();
  });

  it("maps token errors without leaking provider details", async () => {
    configure("OURA");
    stubFetch(() => json({ error: "invalid_client" }, 401));
    await expect(refreshWearableToken("oura", "refresh-token-123456")).rejects.toMatchObject({
      kind: "config",
    });
    stubFetch(() => new Response("slow down", { status: 429 }));
    await expect(refreshWearableToken("oura", "refresh-token-123456")).rejects.toMatchObject({
      kind: "rate_limited",
      status: 429,
    });
    const failure = wearableFailure("oura", new WearableTokenError("rate_limited", 429));
    expect(failure.status).toBe(429);
    expect(failure.message).not.toMatch(/token|secret|env/i);
  });

  it("registers a Polar member and reuses the id on 409", async () => {
    stubFetch(() => json({ "polar-user-id": "polar-user-1" }));
    await expect(registerPolarUser("token-12345678", "acct-1")).resolves.toBe("polar-user-1");
    stubFetch(() => json({ "polar-user-id": "polar-user-2" }, 409));
    await expect(registerPolarUser("token-12345678", "acct-1")).resolves.toBe("polar-user-2");
    stubFetch(() => json({}, 409));
    await expect(registerPolarUser("token-12345678", "acct-1")).rejects.toBeInstanceOf(
      WearableApiError,
    );
  });
});

describe("OAuth state cookie", () => {
  it("round-trips state for the same provider and rejects others or expired tokens", async () => {
    const state = createWearableOAuthState();
    const token = await createWearableOAuthStateToken("oura", { state, returnTo: "/settings" });
    const pending = await readWearableOAuthStateToken("oura", token);
    expect(pending?.state).toBe(state);
    expect(pending?.returnTo).toBe("/settings");
    expect(await readWearableOAuthStateToken("polar", token)).toBeNull();
    expect(await readWearableOAuthStateToken("oura", "v1.bad.token")).toBeNull();
    expect(
      await readWearableOAuthStateToken("oura", token, Date.now() + 11 * 60 * 1_000),
    ).toBeNull();
  });
});

describe("wearable session and token refresh", () => {
  const NOW = Math.floor(Date.now() / 1_000);

  async function sessionWith(credentials: SessionInput) {
    const token = await createSessionToken(credentials);
    const session = await readSessionToken(token);
    if (!session) throw new Error("Test session token was rejected.");
    return session;
  }

  it("adds and removes wearable connections without touching others", () => {
    const base: SessionInput = {
      account: {
        id: "acct-1",
        email: "sam@example.com",
        publicId: "Z2-ME234567",
        displayName: "Sam",
        namePublic: true,
      },
    };
    const withOura = withWearableConnection(base, "oura", {
      accessToken: "oura-access-token-123456",
      refreshToken: "oura-refresh-token-123456",
      expiresAt: NOW + 3600,
      connectedAt: NOW,
    });
    expect(withOura.wearables?.oura?.accessToken).toBe("oura-access-token-123456");
    const withBoth = withWearableConnection(withOura, "polar", {
      accessToken: "polar-access-token-123456",
      refreshToken: "polar-refresh-token-123456",
      expiresAt: NOW + 3600,
      connectedAt: NOW,
      userId: "polar-user-1",
    });
    expect(Object.keys(withBoth.wearables ?? {}).sort()).toEqual(["oura", "polar"]);
    const withoutOura = withoutWearableConnection(withBoth, "oura");
    expect(Object.keys(withoutOura.wearables ?? {})).toEqual(["polar"]);
    expect(withoutWearableConnection(withoutOura, "polar").wearables).toBeUndefined();
  });

  it("returns the stored token while it is fresh", async () => {
    const session = await sessionWith({
      wearables: {
        oura: {
          accessToken: "oura-access-token-123456",
          refreshToken: "oura-refresh-token-123456",
          expiresAt: NOW + 3600,
          connectedAt: NOW,
        },
      },
    });
    const connection = getWearableConnection(session, "oura");
    stubFetch(() => {
      throw new Error("should not refresh a fresh token");
    });
    const result = await ensureWearableTokens(connection);
    expect(result.accessToken).toBe("oura-access-token-123456");
    expect(result.refreshed).toBeNull();
  });

  it("refreshes an expiring token and stores the rotated refresh token", async () => {
    configure("OURA");
    const session = await sessionWith({
      wearables: {
        oura: {
          accessToken: "oura-old-access-token-123456",
          refreshToken: "oura-old-refresh-token-123456",
          expiresAt: NOW - 10,
          connectedAt: NOW - 3600,
        },
      },
    });
    stubFetch((url, init) => {
      expect(url.toString()).toBe("https://api.ouraring.com/oauth/token");
      const body = init?.body as URLSearchParams;
      expect(body.get("grant_type")).toBe("refresh_token");
      expect(body.get("refresh_token")).toBe("oura-old-refresh-token-123456");
      return json({
        access_token: "oura-new-access-token-123456",
        refresh_token: "oura-new-refresh-token-123456",
        expires_in: 86400,
      });
    });
    const result = await ensureWearableTokens(getWearableConnection(session, "oura"));
    expect(result.accessToken).toBe("oura-new-access-token-123456");
    expect(result.refreshed?.refreshToken).toBe("oura-new-refresh-token-123456");
    expect(result.refreshed?.expiresAt).toBeGreaterThan(NOW);
  });

  it("throws when an expired token cannot be refreshed", async () => {
    configure("OURA");
    const session = await sessionWith({
      wearables: {
        oura: {
          accessToken: "oura-old-access-token-123456",
          refreshToken: "oura-expired-refresh-token-123456",
          expiresAt: NOW - 10,
          connectedAt: NOW - 3600,
        },
      },
    });
    stubFetch(() => json({ error: "invalid_grant" }, 400));
    await expect(ensureWearableTokens(getWearableConnection(session, "oura"))).rejects.toMatchObject({
      kind: "unauthorized",
    });
  });

  it("keeps auth credentials when reissuing a session", async () => {
    const session = await sessionWith({
      account: {
        id: "11111111-1111-4111-8111-111111111111",
        email: "sam@example.com",
        publicId: "Z2-ME234567",
        displayName: "Sam",
        namePublic: true,
      },
    });
    const credentials: SessionInput = sessionCredentials(session);
    expect(credentials.wearables).toBeUndefined();
    expect(credentials.account?.email).toBe("sam@example.com");
  });
});

describe("provider data mapping", () => {
  it("maps Polar exercise, sleep, activity, and physical data", () => {
    const exercise = parsePolarExercise({
      id: 987654,
      start_time: "2026-12-20T07:00:00.000",
      duration: "PT45M30S",
      distance: 10000,
      average_heart_rate: 142,
      max_heart_rate: 171,
      calories: 620,
      sport: "RUNNING",
      detailed_sport_info: "RUNNING_TRAIL",
      name: "Morning run",
    });
    expect(exercise).toMatchObject({
      provider: "polar",
      externalId: "987654",
      activityType: "TrailRun",
      name: "Morning run",
      dayKey: "2026-12-20",
      durationSeconds: 2730,
      distanceMeters: 10000,
      averageHeartRate: 142,
      maxHeartRate: 171,
      calories: 620,
    });
    expect(exercise && isValidActivityId(`polar-${exercise.externalId}`)).toBe(true);

    expect(
      parsePolarSleep({
        date: "2026-12-20",
        total_sleep_duration: "PT7H30M",
        sleep_score: 81,
      }),
    ).toMatchObject({ provider: "polar", dayKey: "2026-12-20", sleepSeconds: 27000, sleepScore: 81 });
    expect(parsePolarDailyActivity({ date: "2026-12-20", steps: 9123 })).toMatchObject({
      steps: 9123,
    });
    expect(
      parsePolarPhysical({ date: "2026-12-20", weight: 72.45, body_fat: 18.2 }),
    ).toMatchObject({ weightKg: 72.45, bodyFatPercent: 18.2 });
    expect(parsePolarExercise({ id: 1 })).toBeNull();
  });

  it("maps Suunto workouts and daily activity", () => {
    const workout = parseSuuntoWorkout({
      workoutKey: "wk-abc-123",
      startTime: 1797750000000,
      sportName: "Trail running",
      workoutName: "Hill loop",
      totalTime: 3600,
      elapsedTime: 3700,
      totalDistance: 12000,
      avgHR: 141,
      maxHR: 176,
      avgPower: 265,
      totalAscent: 420,
      energyConsumption: 800,
    });
    expect(workout).toMatchObject({
      provider: "suunto",
      externalId: "wk-abc-123",
      activityType: "TrailRun",
      name: "Hill loop",
      durationSeconds: 3600,
      elapsedSeconds: 3700,
      distanceMeters: 12000,
      elevationGainMeters: 420,
      averageHeartRate: 141,
      maxHeartRate: 176,
      averagePower: 265,
      calories: 800,
    });
    expect(workout && isValidActivityId(`suunto-${workout.externalId}`)).toBe(true);

    const daily = parseSuuntoDaily({
      date: "2026-12-20",
      steps: 10400,
      totalSleepTime: 25200,
      hrv: 58,
      restingHeartRate: 49,
    });
    expect(daily).toMatchObject({
      steps: 10400,
      sleepSeconds: 25200,
      hrv: 58,
      restingHeartRate: 49,
    });
    expect(parseSuuntoDaily({ date: "2026-12-20" })).toBeNull();
  });

  it("maps Withings weight, body fat, steps, and sleep", () => {
    const measures = parseWithingsMeasures({
      measuregrps: [
        {
          date: Date.UTC(2026, 11, 20, 7, 0) / 1000,
          category: 1,
          measures: [
            { type: 1, value: 7245, unit: -2 },
            { type: 6, value: 182, unit: -1 },
          ],
        },
        {
          date: Date.UTC(2026, 11, 20, 7, 5) / 1000,
          category: 2,
          measures: [{ type: 1, value: 9999, unit: -2 }],
        },
      ],
    });
    expect(measures).toHaveLength(1);
    expect(measures[0]).toMatchObject({
      provider: "withings",
      dayKey: "2026-12-20",
      weightKg: 72.45,
      bodyFatPercent: 18.2,
    });
    expect(parseWithingsActivity({ activities: [{ date: "2026-12-20", steps: 7654 }] })[0]).toMatchObject({
      steps: 7654,
    });
    expect(
      parseWithingsSleep({
        series: [{ date: "2026-12-20", data: { total_sleep_time: 26100, sleep_score: 79 } }],
      })[0],
    ).toMatchObject({ sleepSeconds: 26100, sleepScore: 79 });
  });

  it("maps Oura sleep, sleep score, readiness, steps, and workouts", () => {
    expect(
      parseOuraSleep({
        day: "2026-12-20",
        type: "long_sleep",
        total_sleep_duration: 27000,
        average_hrv: 62,
        lowest_heart_rate: 47,
        temperature_deviation: 0.31,
      }),
    ).toMatchObject({
      dayKey: "2026-12-20",
      sleepSeconds: 27000,
      hrv: 62,
      restingHeartRate: 47,
      bodyTemperatureDeviationC: 0.31,
    });
    expect(parseOuraSleep({ day: "2026-12-20", type: "late_nap", total_sleep_duration: 3600 })).toBeNull();
    expect(parseOuraDailySleep({ day: "2026-12-20", score: 84 })).toMatchObject({ sleepScore: 84 });
    expect(parseOuraReadiness({ day: "2026-12-20", score: 77 })).toMatchObject({ readiness: 77 });
    expect(parseOuraDailyActivity({ day: "2026-12-20", steps: 8210 })).toMatchObject({ steps: 8210 });
    const workout = parseOuraWorkout({
      id: "oura-workout-1",
      activity: "running",
      label: "Easy run",
      start_datetime: "2026-12-20T07:00:00+00:00",
      end_datetime: "2026-12-20T07:32:00+00:00",
      distance: 6200,
      calories: 410,
    });
    expect(workout).toMatchObject({
      provider: "oura",
      externalId: "oura-workout-1",
      activityType: "Run",
      name: "Easy run",
      dayKey: "2026-12-20",
      durationSeconds: 1920,
      distanceMeters: 6200,
      calories: 410,
    });
    expect(workout && isValidActivityId(`oura-${workout.externalId}`)).toBe(true);
  });

  it("maps WHOOP recovery, sleep, cycles, and workouts", () => {
    const cycles = parseWhoopCycles([
      { id: 55, start: "2026-12-20T05:00:00.000Z", timezone_offset: "+01:00" },
    ]);
    expect(cycles.get("55")).toBe("2026-12-20");
    expect(
      parseWhoopRecovery(
        {
          cycle_id: 55,
          score_state: "SCORED",
          recovery_score: 74,
          resting_heart_rate: 50,
          hrv_rmssd_milli: 64.5,
        },
        cycles,
      ),
    ).toMatchObject({ dayKey: "2026-12-20", readiness: 74, restingHeartRate: 50, hrv: 64.5 });
    expect(parseWhoopRecovery({ score_state: "PENDING_SCORE", recovery_score: 1 }, cycles)).toBeNull();
    expect(
      parseWhoopSleep({
        score_state: "SCORED",
        start: "2026-12-19T23:00:00.000Z",
        end: "2026-12-20T07:00:00.000Z",
        timezone_offset: "+01:00",
        nap: false,
        score: {
          sleep_performance_percentage: 88,
          stage_summary: {
            total_light_sleep_time_milli: 14_400_000,
            total_slow_wave_sleep_time_milli: 5_400_000,
            total_rem_sleep_time_milli: 8_100_000,
          },
        },
      }),
    ).toMatchObject({ dayKey: "2026-12-20", sleepSeconds: 27900, sleepScore: 88 });
    const workout = parseWhoopWorkout({
      id: "whoop-workout-1",
      score_state: "SCORED",
      start: "2026-12-20T06:00:00.000Z",
      end: "2026-12-20T07:00:00.000Z",
      timezone_offset: "+01:00",
      sport_name: "running",
      score: {
        average_heart_rate: 148,
        max_heart_rate: 178,
        distance_meter: 10000,
        altitude_gain_meter: 80,
        kilojoule: 2510.4,
      },
    });
    expect(workout).toMatchObject({
      provider: "whoop",
      externalId: "whoop-workout-1",
      activityType: "Run",
      dayKey: "2026-12-20",
      durationSeconds: 3600,
      distanceMeters: 10000,
      elevationGainMeters: 80,
      averageHeartRate: 148,
      maxHeartRate: 178,
      calories: 600,
    });
    expect(workout && isValidActivityId(`whoop-${workout.externalId}`)).toBe(true);
  });
});

describe("dedupe", () => {
  it("groups sports into families", () => {
    expect(activityFamily("TrailRun")).toBe("run");
    expect(activityFamily("Run")).toBe("run");
    expect(activityFamily("GravelRide")).toBe("ride");
    expect(activityFamily("OpenWaterSwim")).toBe("swim");
    expect(activityFamily("Walk")).toBe("walk");
  });

  it("treats the same sport within 5 minutes from another provider as a duplicate", () => {
    const ouraRun = {
      provider: "oura" as const,
      externalId: "w1",
      activityType: "Run",
      startsAt: "2026-12-20T07:02:00.000Z",
    };
    const polarRun = {
      provider: "polar" as const,
      externalId: "e1",
      activityType: "TrailRun",
      startsAt: "2026-12-20T07:00:00.000Z",
    };
    const polarRide = {
      provider: "polar" as const,
      externalId: "e2",
      activityType: "Ride",
      startsAt: "2026-12-20T07:00:00.000Z",
    };
    expect(isDuplicateActivity(ouraRun, polarRun)).toBe(true);
    expect(isDuplicateActivity(ouraRun, polarRide)).toBe(false);
    // The same provider's own row is not a cross-provider duplicate.
    expect(isDuplicateActivity(ouraRun, { ...polarRun, provider: "oura" })).toBe(false);
    // More than 5 minutes apart is a separate session.
    expect(
      isDuplicateActivity(ouraRun, { ...polarRun, startsAt: "2026-12-20T07:08:00.000Z" }),
    ).toBe(false);
  });

  it("keeps the earliest of two candidates and drops repeats", () => {
    const existing = [
      {
        provider: "polar",
        externalId: "e1",
        activityType: "Run",
        startsAt: "2026-12-20T07:00:00.000Z",
      },
    ];
    const { unique, duplicates } = filterDuplicateActivities(
      [
        { id: "a", provider: "oura" as const, activityType: "Run", startsAt: "2026-12-20T07:01:00.000Z" },
        { id: "b", provider: "suunto" as const, activityType: "Run", startsAt: "2026-12-20T18:00:00.000Z" },
        { id: "c", provider: "whoop" as const, activityType: "Run", startsAt: "2026-12-20T18:03:00.000Z" },
      ],
      existing,
    );
    expect(duplicates.map((item) => item.id)).toEqual(["a", "c"]);
    expect(unique.map((item) => item.id)).toEqual(["b"]);
  });
});

describe("wellness merge", () => {
  it("fills missing fields per day in priority order without overwriting", () => {
    const merged = mergeWearableWellnessRows([
      {
        provider: "withings",
        dayKey: "2026-12-20",
        hrv: null,
        restingHeartRate: null,
        sleepSeconds: 25000,
        sleepScore: null,
        steps: 5000,
        weightKg: 72.4,
        bodyFatPercent: 18.1,
        readiness: null,
        bodyTemperatureDeviationC: null,
      },
      {
        provider: "oura",
        dayKey: "2026-12-20",
        hrv: 60,
        restingHeartRate: 48,
        sleepSeconds: 27000,
        sleepScore: 83,
        steps: null,
        weightKg: null,
        bodyFatPercent: null,
        readiness: 79,
        bodyTemperatureDeviationC: 0.2,
      },
      {
        provider: "oura",
        dayKey: "2026-12-21",
        hrv: 61,
        restingHeartRate: 49,
        sleepSeconds: 26000,
        sleepScore: 80,
        steps: 7000,
        weightKg: null,
        bodyFatPercent: null,
        readiness: 76,
        bodyTemperatureDeviationC: null,
      },
    ]);
    expect(merged.map((row) => row.dayKey)).toEqual(["2026-12-20", "2026-12-21"]);
    expect(merged[0]).toMatchObject({
      hrv: 60,
      restingHeartRate: 48,
      sleepSeconds: 27000,
      sleepScore: 83,
      steps: 5000,
      weightKg: 72.4,
      bodyFatPercent: 18.1,
      readiness: 79,
      bodyTemperatureDeviationC: 0.2,
    });
  });
});

describe("sync job", () => {
  const TODAY = new Date("2026-12-29T09:00:00.000Z");

  it("uses 14 days for the first sync, overlaps 2 days, caps at 30 days", () => {
    expect(syncRangeFor(null, TODAY)).toEqual({ from: "2026-12-16", to: "2026-12-29" });
    expect(syncRangeFor("2026-12-28T10:00:00.000Z", TODAY)).toEqual({
      from: "2026-12-26",
      to: "2026-12-29",
    });
    expect(syncRangeFor("2026-11-01T10:00:00.000Z", TODAY)).toEqual({
      from: "2026-11-30",
      to: "2026-12-29",
    });
    expect(syncRangeFor("2027-01-05T10:00:00.000Z", TODAY)).toEqual({
      from: "2026-12-29",
      to: "2026-12-29",
    });
  });

  it("pulls Oura over mocked HTTP, dedupes against a stored Polar run, and stores wellness", async () => {
    stubFetch((url) => {
      const path = url.pathname;
      if (path.endsWith("/sleep")) {
        return json({
          data: [
            {
              day: "2026-12-28",
              type: "long_sleep",
              total_sleep_duration: 27000,
              average_hrv: 60,
              lowest_heart_rate: 48,
            },
          ],
        });
      }
      if (path.endsWith("/daily_sleep")) {
        return json({ data: [{ day: "2026-12-28", score: 83 }] });
      }
      if (path.endsWith("/daily_readiness")) {
        return json({ data: [{ day: "2026-12-28", score: 79 }] });
      }
      if (path.endsWith("/daily_activity")) {
        return json({ data: [{ day: "2026-12-28", steps: 8000 }] });
      }
      if (path.endsWith("/workout")) {
        return json({
          data: [
            {
              id: "oura-run-1",
              activity: "running",
              label: "Run",
              start_datetime: "2026-12-28T07:01:00Z",
              end_datetime: "2026-12-28T07:31:00Z",
              distance: 5000,
              calories: 300,
            },
          ],
        });
      }
      return json({ data: [] });
    });
    store.listActivities.mockResolvedValue([
      {
        provider: "polar",
        externalId: "polar-run-1",
        name: "Run",
        activityType: "Run",
        startsAt: "2026-12-28T07:00:00.000Z",
        dayKey: "2026-12-28",
        durationSeconds: 1800,
        elapsedSeconds: 1800,
        distanceMeters: 5000,
        elevationGainMeters: null,
        averageHeartRate: 145,
        maxHeartRate: 170,
        averagePower: null,
        averageSpeedMps: 2.78,
        calories: 300,
      },
    ]);

    const result = await syncWearableConnection({
      accountId: "acct-1",
      provider: "oura",
      accessToken: "oura-access-token-123456",
      userId: null,
      now: TODAY,
    });

    expect(result.activitiesPulled).toBe(1);
    expect(result.duplicatesSkipped).toBe(1);
    expect(result.activitiesStored).toBe(0);
    expect(result.wellnessDays).toBe(1);
    expect(store.upsertActivities).toHaveBeenCalledWith("acct-1", []);
    const storedWellness = store.upsertWellness.mock.calls[0]?.[1] as Record<string, unknown>[];
    expect(storedWellness).toHaveLength(1);
    expect(storedWellness[0]).toMatchObject({
      provider: "oura",
      dayKey: "2026-12-28",
      hrv: 60,
      restingHeartRate: 48,
      sleepSeconds: 27000,
      sleepScore: 83,
      steps: 8000,
      readiness: 79,
    });
    expect(store.saveState).toHaveBeenCalledWith(
      "acct-1",
      expect.objectContaining({
        provider: "oura",
        lastStatus: "ok",
        activitiesSynced: 0,
        wellnessSynced: 1,
        skippedDuplicates: 1,
      }),
    );
  });

  it("stores a new workout that has no duplicate", async () => {
    stubFetch((url) => {
      if (url.pathname.endsWith("/workout")) {
        return json({
          data: [
            {
              id: "oura-run-2",
              activity: "running",
              label: "Long run",
              start_datetime: "2026-12-27T08:00:00Z",
              end_datetime: "2026-12-27T09:00:00Z",
              distance: 10000,
            },
          ],
        });
      }
      return json({ data: [] });
    });
    const result = await syncWearableConnection({
      accountId: "acct-1",
      provider: "oura",
      accessToken: "oura-access-token-123456",
      userId: null,
      now: TODAY,
    });
    expect(result.activitiesStored).toBe(1);
    const stored = store.upsertActivities.mock.calls[0]?.[1] as Record<string, unknown>[];
    expect(stored[0]).toMatchObject({
      provider: "oura",
      externalId: "oura-run-2",
      activityType: "Run",
      dayKey: "2026-12-27",
    });
    expect(isValidActivityId(`oura-${String(stored[0]?.externalId)}`)).toBe(true);
  });

  it("maps Polar pull responses through the shared source switch", async () => {
    stubFetch((url) => {
      const path = url.pathname;
      if (path.endsWith("/exercises")) {
        return json({
          exercises: [
            {
              id: 123,
              start_time: "2026-12-28T06:00:00.000",
              duration: "PT30M",
              sport: "RUNNING",
            },
          ],
        });
      }
      if (path.endsWith("/sleep")) {
        return json({ sleeps: [{ date: "2026-12-28", total_sleep_duration: "PT7H", sleep_score: 80 }] });
      }
      if (path.endsWith("/activity")) {
        return json({ activities: [{ date: "2026-12-28", steps: 6000 }] });
      }
      if (path.endsWith("/physical-information")) {
        return json({ "physical-informations": [{ date: "2026-12-28", weight: 70.5 }] });
      }
      return json({});
    });
    const pulled = await pullWearableData(
      "polar",
      { accessToken: "polar-access-token-123456", userId: "polar-user-1" },
      { from: "2026-12-28", to: "2026-12-28" },
    );
    expect(pulled.activities).toHaveLength(1);
    expect(pulled.activities[0]).toMatchObject({ externalId: "123", activityType: "Run" });
    expect(pulled.wellness[0]).toMatchObject({
      dayKey: "2026-12-28",
      sleepSeconds: 25200,
      sleepScore: 80,
      steps: 6000,
      weightKg: 70.5,
    });
    expect(pulled.warnings).toEqual([]);
  });

  it("records a failed sync attempt without clearing the last good sync", async () => {
    store.getState.mockResolvedValue({
      provider: "oura",
      lastSyncedAt: "2026-12-28T09:00:00.000Z",
      lastAttemptAt: "2026-12-28T09:00:00.000Z",
      lastStatus: "ok",
      lastError: null,
      activitiesSynced: 2,
      wellnessSynced: 3,
      skippedDuplicates: 0,
    });
    await markWearableSyncFailure("acct-1", "oura", "Oura did not answer.", TODAY);
    expect(store.saveState).toHaveBeenCalledWith(
      "acct-1",
      expect.objectContaining({
        lastSyncedAt: "2026-12-28T09:00:00.000Z",
        lastStatus: "error",
        lastError: "Oura did not answer.",
        activitiesSynced: 2,
      }),
    );
  });
});

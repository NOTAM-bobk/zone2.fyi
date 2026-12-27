import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";
import { GET as intervalsGet } from "@/app/api/intervals/[...path]/route";
import {
  buildFitbitAuthorizeUrl,
  FITBIT_OAUTH_CALLBACK_PATH,
  getFitbitConfig,
  hasFitbitScope,
  isFitbitConfigured,
  resolveFitbitRedirectUri,
  type FitbitConfig,
} from "@/lib/fitbit/config";
import {
  FitbitHealthError,
  FitbitTokenError,
  FITBIT_ACCOUNT_NOT_LINKED_MESSAGE,
  fitbitFailure,
} from "@/lib/fitbit/errors";
import { buildFitbitNotice } from "@/lib/fitbit/notices";
import {
  createFitbitOAuthState,
  createFitbitOAuthStateToken,
  readFitbitOAuthStateToken,
} from "@/lib/fitbit/oauth-state";
import {
  buildFitbitProxyPayload,
  buildFitbitStreams,
  buildFitbitWellnessDays,
  clearFitbitReadCaches,
  fallbackExerciseName,
  fitbitTypeToIntervals,
  fitbitZoneSets,
  toFitbitActivitySummary,
} from "@/lib/fitbit/proxy";
import {
  getFitbitIdentity,
  listFitbitExercises,
  listFitbitHeartRateSamples,
  listFitbitSteps,
  normalizeFitbitExercise,
  normalizeFitbitSleep,
} from "@/lib/fitbit/server";
import {
  ensureFitbitTokens,
  getFitbitConnection,
  hasFitbitAccount,
} from "@/lib/fitbit/session";
import {
  exchangeFitbitCode,
  refreshFitbitToken,
  revokeFitbitToken,
} from "@/lib/fitbit/tokens";
import { getNavUnavailableReason } from "@/lib/nav";
import { providersFromSession, sessionHomePath } from "@/lib/providers";
import {
  SESSION_COOKIE_NAME,
  createSessionToken,
  readSessionToken,
  sessionCredentials,
} from "@/lib/session";

const CLIENT_ID =
  "1078028051682-smblvb0di27bgglekq43sj5k24kc9r2c.apps.googleusercontent.com";
const CLIENT_SECRET = "fitbit-test-secret-1234567890";
const ACCESS_TOKEN = "ya29.fitbit-access-token-1234";
const REFRESH_TOKEN = "1//fitbit-refresh-token-1234";

const originalEnv = {
  clientId: process.env.FITBIT_CLIENT_ID,
  clientSecret: process.env.FITBIT_CLIENT_SECRET,
  redirectUri: process.env.FITBIT_REDIRECT_URI,
  allowLocal: process.env.FITBIT_ALLOW_LOCAL,
};

function restoreEnv(
  key: "FITBIT_CLIENT_ID" | "FITBIT_CLIENT_SECRET" | "FITBIT_REDIRECT_URI" | "FITBIT_ALLOW_LOCAL",
  value: string | undefined,
): void {
  if (value === undefined) delete process.env[key];
  else process.env[key] = value;
}

function json(body: unknown, status = 200, headers: Record<string, string> = {}): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json", ...headers },
  });
}

const exercisePoint = {
  name: "users/me/dataTypes/exercise/dataPoints/7797423456789012",
  exercise: {
    interval: {
      startTime: "2026-12-18T06:12:00Z",
      endTime: "2026-12-18T06:44:00Z",
      startUtcOffset: "-28800s",
      endUtcOffset: "-28800s",
      civilStartTime: {
        date: { year: 2026, month: 12, day: 17 },
        time: { hours: 22, minutes: 12 },
      },
    },
    exerciseType: "RUNNING",
    displayName: "Morning Run",
    activeDuration: "1860s",
    metricsSummary: {
      caloriesKcal: 612.5,
      distanceMillimeters: 10_020_000,
      steps: "9300",
      averageHeartRateBeatsPerMinute: "148",
      activeZoneMinutes: "42",
      averageSpeedMillimetersPerSecond: 3235.4,
      elevationGainMillimeters: 85_000,
      runVo2Max: 52,
      heartRateZoneDurations: {
        lightTime: "300s",
        moderateTime: "1200s",
        vigorousTime: "300s",
        peakTime: "60s",
      },
      mobilityMetrics: {
        avgStrideLengthMillimeters: "1120",
        avgVerticalRatio: 7.4,
        avgCadenceStepsPerMinute: 176.5,
        avgGroundContactTimeDuration: "0.245s",
        avgVerticalOscillationMillimeters: "82",
      },
    },
    splitSummaries: [
      {
        startTime: "2026-12-18T06:12:00Z",
        endTime: "2026-12-18T06:17:00Z",
        activeDuration: "300s",
        metricsSummary: {
          distanceMillimeters: 1_000_000,
          averageHeartRateBeatsPerMinute: "140",
          averageSpeedMillimetersPerSecond: 3333.3,
          caloriesKcal: 92,
        },
      },
    ],
  },
  dataSource: { device: { displayName: "Fitbit Charge 6" }, platform: "FITBIT" },
};

const sleepPoint = {
  name: "users/me/dataTypes/sleep/dataPoints/9001",
  sleep: {
    interval: {
      startTime: "2026-12-17T22:30:00Z",
      endTime: "2026-12-18T06:30:00Z",
      startUtcOffset: "3600s",
      endUtcOffset: "3600s",
    },
    type: "STAGES",
    summary: {
      minutesAsleep: "450",
      minutesAwake: "30",
      minutesInSleepPeriod: "480",
      minutesToFallAsleep: "10",
    },
    metadata: { mainSleep: true, nap: false },
    stages: [
      { type: "DEEP", startTime: "2026-12-17T23:40:00Z", endTime: "2026-12-18T01:10:00Z" },
      { type: "LIGHT", startTime: "2026-12-17T22:40:00Z", endTime: "2026-12-17T23:40:00Z" },
    ],
  },
};

beforeEach(() => {
  process.env.FITBIT_CLIENT_ID = CLIENT_ID;
  process.env.FITBIT_CLIENT_SECRET = CLIENT_SECRET;
  delete process.env.FITBIT_REDIRECT_URI;
  delete process.env.FITBIT_ALLOW_LOCAL;
});

afterEach(() => {
  vi.unstubAllGlobals();
  restoreEnv("FITBIT_CLIENT_ID", originalEnv.clientId);
  restoreEnv("FITBIT_CLIENT_SECRET", originalEnv.clientSecret);
  restoreEnv("FITBIT_REDIRECT_URI", originalEnv.redirectUri);
  restoreEnv("FITBIT_ALLOW_LOCAL", originalEnv.allowLocal);
});

describe("Fitbit OAuth config", () => {
  it("reads FITBIT_CLIENT_ID and FITBIT_CLIENT_SECRET from the environment", () => {
    expect(getFitbitConfig()).toEqual({
      clientId: CLIENT_ID,
      clientSecret: CLIENT_SECRET,
      redirectUri: null,
    });
    expect(isFitbitConfigured()).toBe(true);

    delete process.env.FITBIT_CLIENT_SECRET;
    expect(getFitbitConfig()).toBeNull();
    expect(isFitbitConfigured()).toBe(false);

    process.env.FITBIT_CLIENT_SECRET = CLIENT_SECRET;
    process.env.FITBIT_CLIENT_ID = "not-a-google-client-id";
    expect(getFitbitConfig()).toBeNull();
  });

  it("resolves the registered callback URLs and rejects other paths", () => {
    const config = getFitbitConfig()!;
    const primary = new Request("https://zone2.fyi/api/fitbit/oauth/callback");
    expect(resolveFitbitRedirectUri(primary, config)).toBe(
      "https://zone2.fyi/api/fitbit/oauth/callback",
    );

    const preview = new Request("http://localhost:3000/api/fitbit/oauth/callback", {
      headers: {
        "x-forwarded-host": "my.benlaunches.icu",
        "x-forwarded-proto": "https",
      },
    });
    expect(resolveFitbitRedirectUri(preview, config)).toBe(
      "https://my.benlaunches.icu/api/fitbit/oauth/callback",
    );

    // Local HTTP callbacks work in tests and local development only.
    const local = new Request("http://localhost:3000/api/fitbit/oauth/callback");
    expect(resolveFitbitRedirectUri(local, config)).toBe(
      `http://localhost:3000${FITBIT_OAUTH_CALLBACK_PATH}`,
    );

    expect(
      resolveFitbitRedirectUri(primary, {
        ...config,
        redirectUri: "https://zone2.fyi/api/google/oauth/callback",
      }),
    ).toBeNull();
    expect(
      resolveFitbitRedirectUri(primary, {
        ...config,
        redirectUri: "http://zone2.fyi/api/fitbit/oauth/callback",
      }),
    ).toBeNull();
    expect(
      resolveFitbitRedirectUri(primary, {
        ...config,
        redirectUri: "https://zone2.fyi/api/fitbit/oauth/callback",
      }),
    ).toBe("https://zone2.fyi/api/fitbit/oauth/callback");
  });

  it("builds the Google authorize URL with offline read-only Health scopes", () => {
    const config = getFitbitConfig()! as FitbitConfig;
    const url = new URL(
      buildFitbitAuthorizeUrl({
        clientId: config.clientId,
        redirectUri: "https://zone2.fyi/api/fitbit/oauth/callback",
        state: "state-1234567890abcdef",
      }),
    );
    expect(url.origin).toBe("https://accounts.google.com");
    expect(url.pathname).toBe("/o/oauth2/v2/auth");
    expect(url.searchParams.get("client_id")).toBe(CLIENT_ID);
    expect(url.searchParams.get("redirect_uri")).toBe(
      "https://zone2.fyi/api/fitbit/oauth/callback",
    );
    expect(url.searchParams.get("response_type")).toBe("code");
    expect(url.searchParams.get("access_type")).toBe("offline");
    expect(url.searchParams.get("prompt")).toBe("consent");
    expect(url.searchParams.get("state")).toBe("state-1234567890abcdef");
    const scopes = (url.searchParams.get("scope") ?? "").split(" ");
    expect(scopes).toEqual([
      "https://www.googleapis.com/auth/googlehealth.activity_and_fitness.readonly",
      "https://www.googleapis.com/auth/googlehealth.sleep.readonly",
      "https://www.googleapis.com/auth/googlehealth.health_metrics_and_measurements.readonly",
    ]);
    expect(scopes.join(" ")).not.toContain("client_secret");
    expect(url.toString()).not.toContain(CLIENT_SECRET);

    expect(hasFitbitScope(scopes.join(" "))).toBe(true);
    expect(hasFitbitScope(scopes.slice(0, 2).join(" "))).toBe(false);
    expect(hasFitbitScope(null)).toBe(false);
  });

  it("keeps the OAuth state in an encrypted, expiring cookie token", async () => {
    const now = 1_800_000_000_000;
    const state = createFitbitOAuthState();
    expect(state.length).toBeGreaterThanOrEqual(16);
    const token = await createFitbitOAuthStateToken(
      { state, returnTo: "/settings" },
      now,
    );
    expect(token).not.toContain(state);
    const pending = await readFitbitOAuthStateToken(token, now + 1_000);
    expect(pending).toMatchObject({ state, returnTo: "/settings" });
    const onboarding = await createFitbitOAuthStateToken(
      { state, returnTo: "/onboarding" },
      now,
    );
    expect(
      await readFitbitOAuthStateToken(onboarding, now + 1_000),
    ).toMatchObject({ state, returnTo: "/onboarding" });
    expect(await readFitbitOAuthStateToken(token, now + 601_000)).toBeNull();
    expect(
      await readFitbitOAuthStateToken(`${token.slice(0, -2)}xx`, now + 1_000),
    ).toBeNull();
    expect(await readFitbitOAuthStateToken("not-a-token", now)).toBeNull();
  });
});

describe("Fitbit tokens and error mapping", () => {
  it("exchanges, refreshes, and revokes Google tokens", async () => {
    const requests: { url: string; body: string }[] = [];
    const fetchImpl = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = input instanceof Request ? input.url : String(input);
      requests.push({ url, body: String(init?.body ?? "") });
      if (url.includes("/revoke")) return new Response("{}", { status: 200 });
      return json({
        access_token: "ya29.new-access-token-1234",
        refresh_token: "1//new-refresh-token-1234",
        expires_in: 3599,
        scope:
          "https://www.googleapis.com/auth/googlehealth.activity_and_fitness.readonly https://www.googleapis.com/auth/googlehealth.sleep.readonly https://www.googleapis.com/auth/googlehealth.health_metrics_and_measurements.readonly",
        token_type: "Bearer",
      });
    });

    const exchanged = await exchangeFitbitCode(
      "auth-code",
      "https://zone2.fyi/api/fitbit/oauth/callback",
      { fetchImpl },
    );
    expect(exchanged.accessToken).toBe("ya29.new-access-token-1234");
    expect(exchanged.refreshToken).toBe("1//new-refresh-token-1234");
    expect(exchanged.expiresAt).toBeGreaterThan(Math.floor(Date.now() / 1_000));
    expect(requests[0]!.url).toBe("https://oauth2.googleapis.com/token");
    const body = new URLSearchParams(requests[0]!.body);
    expect(body.get("grant_type")).toBe("authorization_code");
    expect(body.get("code")).toBe("auth-code");
    expect(body.get("client_id")).toBe(CLIENT_ID);
    expect(body.get("client_secret")).toBe(CLIENT_SECRET);
    expect(body.get("redirect_uri")).toBe(
      "https://zone2.fyi/api/fitbit/oauth/callback",
    );

    const refreshed = await refreshFitbitToken("1//old-refresh-token-1234", {
      fetchImpl,
    });
    expect(refreshed.accessToken).toBe("ya29.new-access-token-1234");
    expect(new URLSearchParams(requests[1]!.body).get("grant_type")).toBe(
      "refresh_token",
    );

    await expect(revokeFitbitToken("1//old-refresh-token-1234", { fetchImpl })).resolves.toBe(true);
    expect(new URLSearchParams(requests[2]!.body).get("token")).toBe(
      "1//old-refresh-token-1234",
    );

    await expect(
      exchangeFitbitCode("bad-code", "https://zone2.fyi/api/fitbit/oauth/callback", {
        fetchImpl: vi.fn(async () => json({ error: "invalid_grant" }, 400)),
      }),
    ).rejects.toMatchObject({ kind: "unauthorized" });
  });

  it("refreshes only when the access token is near expiry and keeps old tokens on temporary failures", async () => {
    const now = Math.floor(Date.now() / 1_000);
    const base = {
      accessToken: "ya29.current-access-token-1234",
      refreshToken: REFRESH_TOKEN,
      connectedAt: now - 86_400,
      healthUserId: "111111256096816351",
      legacyUserId: "A1B2C3",
    };
    const freshFetch = vi.fn();
    const fresh = await ensureFitbitTokens(
      { ...base, expiresAt: now + 3_600 },
      { fetchImpl: freshFetch },
    );
    expect(fresh.accessToken).toBe(base.accessToken);
    expect(fresh.refreshed).toBeNull();
    expect(freshFetch).not.toHaveBeenCalled();

    const refreshFetch = vi.fn(async () =>
      json({
        access_token: "ya29.refreshed-access-token",
        expires_in: 3600,
        scope: "https://www.googleapis.com/auth/googlehealth.sleep.readonly",
      }),
    );
    const rotated = await ensureFitbitTokens(
      { ...base, expiresAt: now + 60 },
      { fetchImpl: refreshFetch },
    );
    expect(rotated.accessToken).toBe("ya29.refreshed-access-token");
    expect(rotated.refreshed).toEqual({
      accessToken: "ya29.refreshed-access-token",
      refreshToken: REFRESH_TOKEN,
      expiresAt: expect.any(Number),
    });
    expect(refreshFetch).toHaveBeenCalledTimes(1);

    // A temporary token-endpoint failure still uses a valid, unexpired token.
    const temporary = await ensureFitbitTokens(
      { ...base, expiresAt: now + 60 },
      { fetchImpl: vi.fn(async () => json({ error: "server_error" }, 500)) },
    );
    expect(temporary.accessToken).toBe(base.accessToken);
    expect(temporary.refreshed).toBeNull();

    // An explicit rejection with an expired token surfaces as unauthorized.
    await expect(
      ensureFitbitTokens(
        { ...base, expiresAt: now - 10 },
        { fetchImpl: vi.fn(async () => json({ error: "invalid_grant" }, 400)) },
      ),
    ).rejects.toMatchObject({ kind: "unauthorized" });
  });

  it("maps every Google Health failure to a short user-facing error", () => {
    const notLinked = fitbitFailure(
      new FitbitHealthError("account_not_linked", 400, {
        signupUrl: "https://fitbit.google.com/auth/signup",
      }),
    );
    expect(notLinked).toEqual({
      status: 409,
      code: "account_not_linked",
      message: FITBIT_ACCOUNT_NOT_LINKED_MESSAGE,
      signupUrl: "https://fitbit.google.com/auth/signup",
    });
    expect(notLinked.message).toContain("not linked to Google Health");
    expect(notLinked.message).toContain("Google Health app");

    expect(fitbitFailure(new FitbitHealthError("unauthorized", 401))).toMatchObject({
      status: 401,
      code: "fitbit_reauth_required",
    });
    expect(fitbitFailure(new FitbitHealthError("forbidden", 403))).toMatchObject({
      status: 401,
      code: "fitbit_reauth_required",
    });
    expect(
      fitbitFailure(new FitbitHealthError("rate_limited", 429, { retryAfterMs: 30_000 })),
    ).toMatchObject({ status: 429, code: "rate_limited", retryAfterSeconds: 30 });
    expect(fitbitFailure(new FitbitHealthError("api_disabled", 403))).toMatchObject({
      status: 503,
      code: "api_disabled",
    });
    expect(fitbitFailure(new FitbitTokenError("config"))).toMatchObject({
      status: 503,
      code: "config_error",
    });
    expect(fitbitFailure(new FitbitHealthError("network"))).toMatchObject({
      status: 502,
      code: "network",
    });
  });

  it("builds Settings notices, including the not-linked account message", () => {
    expect(buildFitbitNotice({ fitbit: "connected" })).toEqual({
      tone: "success",
      message: "Fitbit is connected through Google Health.",
    });
    expect(
      buildFitbitNotice({ fitbit: "error", reason: "account_not_linked" }),
    ).toEqual({ tone: "error", message: FITBIT_ACCOUNT_NOT_LINKED_MESSAGE });
    expect(buildFitbitNotice({ fitbit: "error", reason: "scope" })?.message).toMatch(
      /activity, sleep, and health data/,
    );
    expect(buildFitbitNotice({ fitbit: "error", reason: "nonsense" })).toEqual({
      tone: "error",
      message: "Could not connect Fitbit right now. Try again in a moment.",
    });
    expect(buildFitbitNotice({})).toBeNull();
  });
});

describe("Fitbit session, providers, and navigation", () => {
  const fitbitFields = {
    fitbitAccessToken: ACCESS_TOKEN,
    fitbitRefreshToken: REFRESH_TOKEN,
    fitbitExpiresAt: Math.floor(Date.now() / 1_000) + 3_600,
    fitbitConnectedAt: Math.floor(Date.now() / 1_000),
    fitbitHealthUserId: "111111256096816351",
    fitbitLegacyUserId: "A1B2C3",
  };

  it("round-trips a Fitbit-only session and sets it as a training provider", async () => {
    const token = await createSessionToken(fitbitFields);
    const session = await readSessionToken(token);
    expect(session).not.toBeNull();
    if (!session) return;
    expect(hasFitbitAccount(session)).toBe(true);
    expect(getFitbitConnection(session)).toMatchObject({
      accessToken: ACCESS_TOKEN,
      refreshToken: REFRESH_TOKEN,
      healthUserId: "111111256096816351",
      legacyUserId: "A1B2C3",
    });
    expect(sessionCredentials(session)).toEqual(fitbitFields);

    const providers = providersFromSession(session);
    expect(providers).toMatchObject({
      intervals: false,
      garmin: false,
      fitbit: true,
      strava: false,
    });
    expect(sessionHomePath(providers)).toBe("/fitness");
    const preferences = { progressEnabled: true };
    expect(getNavUnavailableReason("calendar", providers, preferences)).toBeNull();
    expect(getNavUnavailableReason("activities", providers, preferences)).toBeNull();
    expect(getNavUnavailableReason("fitness", providers, preferences)).toBeNull();

    const none = providersFromSession(null);
    expect(none.fitbit).toBe(false);
    expect(getNavUnavailableReason("fitness", none, preferences)).toMatch(
      /Fitbit/,
    );
  });

  it("rejects incomplete Fitbit sessions and Fitbit inside a demo session", async () => {
    await expect(
      createSessionToken({ fitbitAccessToken: ACCESS_TOKEN }),
    ).rejects.toThrow();
    await expect(
      createSessionToken({
        fitbitAccessToken: ACCESS_TOKEN,
        fitbitRefreshToken: "bad",
        fitbitExpiresAt: Math.floor(Date.now() / 1_000) + 3_600,
        fitbitConnectedAt: Math.floor(Date.now() / 1_000),
      }),
    ).rejects.toThrow();
    await expect(
      createSessionToken({ ...fitbitFields, demo: true }),
    ).rejects.toThrow();
    await expect(
      createSessionToken({
        apiKey: "test-api-key-1234567890",
        athleteId: "i12345",
        ...fitbitFields,
      }),
    ).resolves.toBeTypeOf("string");
  });
});

describe("Google Health API client", () => {
  it("reads the linked Google Health identity and handles ACCOUNT_NOT_LINKED", async () => {
    const fetchImpl = vi.fn(async () =>
      json({
        name: "users/me",
        legacyUserId: "A1B2C3",
        healthUserId: "111111256096816351",
      }),
    );
    const identity = await getFitbitIdentity(ACCESS_TOKEN, { fetchImpl });
    expect(identity).toEqual({
      healthUserId: "111111256096816351",
      legacyUserId: "A1B2C3",
    });
    const [url, init] = fetchImpl.mock.calls[0]! as unknown as [string, RequestInit];
    expect(url).toBe("https://health.googleapis.com/v4/users/me/identity");
    expect(init.headers).toMatchObject({ Authorization: `Bearer ${ACCESS_TOKEN}` });
    expect(init.redirect).toBe("manual");

    const notLinkedBody = {
      error: {
        code: 400,
        message: "Google Health account is not linked.",
        status: "FAILED_PRECONDITION",
        details: [
          {
            "@type": "type.googleapis.com/google.rpc.ErrorInfo",
            reason: "ACCOUNT_NOT_LINKED",
            domain: "googlehealth.googleapis.com",
            metadata: { redirect_uri: "https://fitbit.google.com/auth/signup" },
          },
        ],
      },
    };
    await expect(
      getFitbitIdentity(ACCESS_TOKEN, {
        fetchImpl: vi.fn(async () => json(notLinkedBody, 400)),
      }),
    ).rejects.toMatchObject({
      kind: "account_not_linked",
      signupUrl: "https://fitbit.google.com/auth/signup",
    });

    // A signup link outside Google/Fitbit hosts falls back to the known URL.
    const unsafeBody = {
      error: {
        ...notLinkedBody.error,
        details: [
          {
            ...notLinkedBody.error.details[0],
            metadata: { redirect_uri: "https://evil.example/steal" },
          },
        ],
      },
    };
    await expect(
      getFitbitIdentity(ACCESS_TOKEN, {
        fetchImpl: vi.fn(async () => json(unsafeBody, 400)),
      }),
    ).rejects.toMatchObject({
      kind: "account_not_linked",
      signupUrl: "https://fitbit.google.com/auth/signup",
    });

    await expect(
      getFitbitIdentity(ACCESS_TOKEN, {
        fetchImpl: vi.fn(async () =>
          json({ error: { code: 403, message: "Insufficient Permission" } }, 403),
        ),
      }),
    ).rejects.toMatchObject({ kind: "forbidden", status: 403 });

    await expect(
      getFitbitIdentity(ACCESS_TOKEN, {
        fetchImpl: vi.fn(async () =>
          json(
            { error: { code: 429, message: "Rate limit exceeded" } },
            429,
            { "retry-after": "30" },
          ),
        ),
      }),
    ).rejects.toMatchObject({ kind: "rate_limited", retryAfterMs: 30_000 });

    await expect(
      getFitbitIdentity(ACCESS_TOKEN, {
        fetchImpl: vi.fn(async () =>
          json(
            {
              error: {
                code: 403,
                status: "PERMISSION_DENIED",
                message:
                  "Google Health API has not been used in project 123 before or it is disabled.",
              },
            },
            403,
          ),
        ),
      }),
    ).rejects.toMatchObject({ kind: "api_disabled", status: 403 });

    await expect(
      getFitbitIdentity(ACCESS_TOKEN, {
        fetchImpl: vi.fn(async () => json({}, 401)),
      }),
    ).rejects.toMatchObject({ kind: "unauthorized", status: 401 });
  });

  it("normalizes exercise data points with local time, metrics, zones, and splits", () => {
    const exercise = normalizeFitbitExercise(exercisePoint);
    expect(exercise).toEqual({
      id: "7797423456789012",
      name: "Morning Run",
      exerciseType: "RUNNING",
      startTime: "2026-12-18T06:12:00.000Z",
      endTime: "2026-12-18T06:44:00.000Z",
      startDateLocal: "2026-12-17T22:12:00",
      startUtcOffsetSeconds: -28_800,
      activeDurationSeconds: 1_860,
      caloriesKcal: 612.5,
      distanceMeters: 10_020,
      steps: 9_300,
      averageHeartRate: 148,
      averageSpeedMps: 3.235,
      elevationGainMeters: 85,
      activeZoneMinutes: 42,
      averageCadence: 176.5,
      strideLengthMeters: 1.12,
      verticalOscillationMm: 82,
      verticalRatio: 7.4,
      stanceTimeMs: 245,
      zoneSeconds: { light: 300, moderate: 1_200, vigorous: 300, peak: 60 },
      splits: [
        {
          startTime: "2026-12-18T06:12:00.000Z",
          endTime: "2026-12-18T06:17:00.000Z",
          activeDurationSeconds: 300,
          distanceMeters: 1_000,
          averageHeartRate: 140,
          averageSpeedMps: 3.333,
          calories: 92,
        },
      ],
      deviceName: "Fitbit Charge 6",
    });
    expect(normalizeFitbitExercise({ exercise: exercisePoint.exercise })).toBeNull();
    expect(normalizeFitbitExercise(null)).toBeNull();
  });

  it("normalizes sleep sessions with wake date, stages, and main-sleep flags", () => {
    const sleep = normalizeFitbitSleep(sleepPoint);
    expect(sleep).toMatchObject({
      id: "9001",
      startTime: "2026-12-17T22:30:00.000Z",
      endTime: "2026-12-18T06:30:00.000Z",
      minutesAsleep: 450,
      minutesAwake: 30,
      isMainSleep: true,
      isNap: false,
      wakeDate: "2026-12-18",
    });
    expect(sleep?.stages.map((stage) => stage.type)).toEqual(["LIGHT", "DEEP"]);
    expect(normalizeFitbitSleep({ sleep: { interval: {} } })).toBeNull();
  });

  it("passes date filters to Google Health and paginates exercise results", async () => {
    const calls: URL[] = [];
    const fetchImpl = vi.fn(async (input: RequestInfo | URL) => {
      const url = new URL(String(input));
      calls.push(url);
      if (!url.searchParams.get("pageToken")) {
        return json({
          dataPoints: [exercisePoint],
          nextPageToken: "page-2",
        });
      }
      const second = {
        ...exercisePoint,
        name: "users/me/dataTypes/exercise/dataPoints/7797423456789013",
      };
      return json({ dataPoints: [second, exercisePoint] });
    });
    const result = await listFitbitExercises(
      ACCESS_TOKEN,
      { from: "2026-12-14", to: "2026-12-20" },
      { fetchImpl },
    );
    expect(result.map((item) => item.id)).toEqual([
      "7797423456789012",
      "7797423456789013",
    ]);
    expect(calls).toHaveLength(2);
    expect(calls[0]!.pathname).toBe(
      "/v4/users/me/dataTypes/exercise/dataPoints:reconcile",
    );
    expect(calls[0]!.searchParams.get("filter")).toBe(
      'exercise.interval.civil_start_time >= "2026-12-14" AND exercise.interval.civil_start_time < "2026-12-21"',
    );
    expect(calls[0]!.searchParams.get("pageSize")).toBe("25");
    expect(calls[1]!.searchParams.get("pageToken")).toBe("page-2");
  });

  it("reads heart-rate samples and chunks daily step rollups at 90 days", async () => {
    const requests: { url: string; body: Record<string, unknown> | null }[] = [];
    const fetchImpl = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = new URL(String(input));
      const body = init?.body ? (JSON.parse(String(init.body)) as Record<string, unknown>) : null;
      requests.push({ url: url.toString(), body });
      if (url.pathname.endsWith("/heart-rate/dataPoints")) {
        return json({
          dataPoints: [
            {
              heartRate: {
                sampleTime: { physicalTime: "2026-12-18T06:13:00Z" },
                beatsPerMinute: "130",
              },
            },
            {
              heartRate: {
                sampleTime: { physicalTime: "2026-12-18T06:12:00Z" },
                beatsPerMinute: "120",
              },
            },
          ],
        });
      }
      if (url.pathname.endsWith("/steps/dataPoints:dailyRollUp")) {
        const range = body?.range as {
          start: { date: { month: number; day: number } };
        };
        return json({
          rollupDataPoints: [
            {
              civilStartTime: { date: { year: 2026, month: range.start.date.month, day: range.start.date.day } },
              steps: { countSum: "9300" },
            },
          ],
        });
      }
      return json({ error: { code: 404, message: "Not found" } }, 404);
    });

    const samples = await listFitbitHeartRateSamples(
      ACCESS_TOKEN,
      "2026-12-18T06:12:00Z",
      "2026-12-18T06:14:00Z",
      { fetchImpl },
    );
    expect(samples).toEqual([
      { timeMs: Date.parse("2026-12-18T06:12:00Z"), bpm: 120 },
      { timeMs: Date.parse("2026-12-18T06:13:00Z"), bpm: 130 },
    ]);
    const hrUrl = new URL(requests[0]!.url);
    expect(hrUrl.pathname).toBe("/v4/users/me/dataTypes/heart-rate/dataPoints");
    expect(hrUrl.searchParams.get("filter")).toBe(
      'heart_rate.sample_time.physical_time >= "2026-12-18T06:12:00Z" AND heart_rate.sample_time.physical_time < "2026-12-18T06:14:00Z"',
    );

    // A 100-day range is split into two dailyRollUp requests of at most 90 days.
    await listFitbitSteps(
      ACCESS_TOKEN,
      { from: "2026-09-01", to: "2026-12-09" },
      { fetchImpl },
    );
    const rollups = requests.filter((item) =>
      item.url.includes("/steps/dataPoints:dailyRollUp"),
    );
    expect(rollups).toHaveLength(2);
    expect(rollups[0]!.body).toMatchObject({
      range: {
        start: { date: { year: 2026, month: 9, day: 1 } },
        // The rollup end is exclusive: the last covered day is 2026-11-29.
        end: { date: { year: 2026, month: 11, day: 30 } },
      },
      windowSizeDays: 1,
    });
    expect(rollups[1]!.body).toMatchObject({
      range: {
        start: { date: { year: 2026, month: 11, day: 30 } },
        end: { date: { year: 2026, month: 12, day: 10 } },
      },
    });
  });
});

describe("Fitbit proxy payloads", () => {
  it("maps Fitbit exercise types and summaries", () => {
    expect(fitbitTypeToIntervals("RUNNING")).toBe("Run");
    expect(fitbitTypeToIntervals("TRAIL_RUN")).toBe("TrailRun");
    expect(fitbitTypeToIntervals("OUTDOOR_BIKE")).toBe("Ride");
    expect(fitbitTypeToIntervals("GRAVEL_BIKING")).toBe("GravelRide");
    expect(fitbitTypeToIntervals("MOUNTAIN_BIKE")).toBe("MountainBikeRide");
    expect(fitbitTypeToIntervals("SWIMMING_OPEN_WATER")).toBe("OpenWaterSwim");
    expect(fitbitTypeToIntervals("WALKING")).toBe("Walk");
    expect(fitbitTypeToIntervals("HIKING")).toBe("Hike");
    expect(fitbitTypeToIntervals("YOGA_VINYASA")).toBe("Yoga");
    expect(fitbitTypeToIntervals("PILATES_REFORMER")).toBe("Pilates");
    expect(fitbitTypeToIntervals("WEIGHTLIFTING")).toBe("WeightTraining");
    expect(fitbitTypeToIntervals("HIIT")).toBe("HighIntensityIntervalTraining");
    expect(fitbitTypeToIntervals("SOMETHING_NEW")).toBe("Workout");
    expect(fallbackExerciseName("OUTDOOR_BIKE")).toBe("Outdoor bike");
    expect(fallbackExerciseName(null)).toBe("Workout");

    const exercise = normalizeFitbitExercise(exercisePoint)!;
    expect(toFitbitActivitySummary(exercise)).toMatchObject({
      id: "fb7797423456789012",
      name: "Morning Run",
      startDateLocal: "2026-12-17T22:12:00",
      startDate: "2026-12-18T06:12:00.000Z",
      type: "Run",
      distanceMeters: 10_020,
      movingTimeSeconds: 1_860,
      elevationGainMeters: 85,
      averageSpeedMps: 3.235,
      averageHeartRate: 148,
      averageWatts: null,
      trainingLoad: null,
      calories: 613,
      averageCadence: 176.5,
      limited: false,
    });
    const unnamed = { ...exercise, name: null };
    expect(toFitbitActivitySummary(unnamed).name).toBe("Running");
    expect(fitbitZoneSets(exercise)).toEqual([
      {
        kind: "heartRate",
        totalSeconds: 1_860,
        buckets: [
          { zone: 1, seconds: 300, lower: null, upper: null },
          { zone: 2, seconds: 1_200, lower: null, upper: null },
          { zone: 3, seconds: 300, lower: null, upper: null },
          { zone: 4, seconds: 60, lower: null, upper: null },
        ],
      },
    ]);
    expect(
      fitbitZoneSets({
        ...exercise,
        zoneSeconds: { light: 0, moderate: 0, vigorous: 0, peak: 0 },
      }),
    ).toEqual([]);
  });

  it("builds activity streams from heart-rate samples and distance records", () => {
    const start = Date.parse("2026-12-18T06:12:00Z");
    const exercise = { startTime: "2026-12-18T06:12:00Z", endTime: "2026-12-18T06:44:00Z" };
    const streams = buildFitbitStreams(
      exercise,
      [
        { timeMs: start, bpm: 120 },
        { timeMs: start + 60_000, bpm: 130 },
        { timeMs: start + 120_000, bpm: 135 },
      ],
      [
        { timeMs: start, meters: 100 },
        { timeMs: start + 60_000, meters: 150 },
      ],
    );
    expect(streams).toEqual({
      originalLength: 3,
      time: [0, 60, 120],
      distance: [100, 250, 250],
      watts: [null, null, null],
      heartrate: [120, 130, 135],
      speed: [null, null, null],
      cadence: [null, null, null],
      altitude: [null, null, null],
      temp: [null, null, null],
      latitude: [null, null, null],
      longitude: [null, null, null],
    });

    // Distance-only sessions still chart; no data at all returns null.
    const distanceOnly = buildFitbitStreams(
      exercise,
      [],
      [
        { timeMs: start + 10_000, meters: 50 },
        { timeMs: start + 70_000, meters: 100 },
      ],
    );
    expect(distanceOnly?.time).toEqual([10, 70]);
    expect(distanceOnly?.heartrate).toEqual([null, null]);
    expect(distanceOnly?.distance).toEqual([50, 150]);
    expect(buildFitbitStreams(exercise, [], [])).toBeNull();

    // Long sessions keep at most 2000 evenly spaced points with both ends.
    const many = Array.from({ length: 5_000 }, (_, index) => ({
      timeMs: start + index * 1_000,
      bpm: 100 + (index % 50),
    }));
    const thin = buildFitbitStreams(
      { startTime: "2026-12-18T06:12:00Z", endTime: "2026-12-18T07:40:00Z" },
      many,
      [],
    );
    expect(thin?.originalLength).toBe(5_000);
    expect(thin?.time).toHaveLength(2_000);
    expect(thin?.time[0]).toBe(0);
    expect(thin?.time[thin.time.length - 1]).toBe(4_999);
    expect(thin?.heartrate[thin.heartrate.length - 1]).toBe(100 + (4_999 % 50));
  });

  it("merges daily readings into wellness days and groups sleep by wake day", () => {
    const sleep = normalizeFitbitSleep(sleepPoint)!;
    const nap = normalizeFitbitSleep({
      name: "users/me/dataTypes/sleep/dataPoints/9002",
      sleep: {
        ...sleepPoint.sleep,
        interval: {
          startTime: "2026-12-18T14:00:00Z",
          endTime: "2026-12-18T14:25:00Z",
          startUtcOffset: "3600s",
          endUtcOffset: "3600s",
        },
        summary: { minutesAsleep: "20" },
        metadata: { mainSleep: false, nap: true },
      },
    })!;
    const days = buildFitbitWellnessDays("2026-12-17", "2026-12-19", {
      resting: [{ date: "2026-12-18", bpm: 52 }],
      hrv: [{ date: "2026-12-18", ms: 48.5 }],
      sleep: [sleep, nap],
      steps: [{ date: "2026-12-18", steps: 9_300 }],
      weight: [{ date: "2026-12-17", weightKg: 71.2 }],
    });
    expect(days).toEqual([
      {
        date: "2026-12-17",
        restingHeartRate: null,
        hrv: null,
        sleepSeconds: null,
        sleepScore: null,
        steps: null,
        weightKg: 71.2,
        ctl: null,
        atl: null,
        rampRate: null,
        readiness: null,
      },
      {
        date: "2026-12-18",
        restingHeartRate: 52,
        hrv: 48.5,
        sleepSeconds: 27_000,
        sleepScore: null,
        steps: 9_300,
        weightKg: null,
        ctl: null,
        atl: null,
        rampRate: null,
        readiness: null,
      },
    ]);
    expect(
      buildFitbitWellnessDays("2026-12-19", "2026-12-18", {
        resting: [],
        hrv: [],
        sleep: [],
        steps: [],
        weight: [],
      }),
    ).toEqual([]);
  });

  it("serves activities, detail, streams, and wellness to a Fitbit-only session", async () => {
    const requests: { url: URL; auth: string | null }[] = [];
    const fetchImpl = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = new URL(String(input));
      const headers = (init?.headers ?? {}) as Record<string, string>;
      requests.push({ url, auth: headers.Authorization ?? null });
      if (url.pathname.endsWith("/exercise/dataPoints:reconcile")) {
        return json({ dataPoints: [exercisePoint] });
      }
      if (url.pathname.endsWith("/exercise/dataPoints/7797423456789012")) {
        return json(exercisePoint);
      }
      if (url.pathname.endsWith("/heart-rate/dataPoints")) {
        return json({
          dataPoints: [
            {
              heartRate: {
                sampleTime: { physicalTime: "2026-12-18T06:12:00Z" },
                beatsPerMinute: "120",
              },
            },
            {
              heartRate: {
                sampleTime: { physicalTime: "2026-12-18T06:13:00Z" },
                beatsPerMinute: "130",
              },
            },
          ],
        });
      }
      if (url.pathname.endsWith("/distance/dataPoints")) {
        return json({
          dataPoints: [
            {
              distance: {
                interval: { startTime: "2026-12-18T06:12:00Z" },
                millimeters: "100000",
              },
            },
          ],
        });
      }
      if (url.pathname.endsWith("/daily-resting-heart-rate/dataPoints")) {
        return json({
          dataPoints: [
            {
              dailyRestingHeartRate: {
                date: { year: 2026, month: 12, day: 18 },
                beatsPerMinute: "52",
              },
            },
          ],
        });
      }
      if (url.pathname.endsWith("/daily-heart-rate-variability/dataPoints")) {
        return json({
          dataPoints: [
            {
              dailyHeartRateVariability: {
                date: { year: 2026, month: 12, day: 18 },
                averageHeartRateVariabilityMilliseconds: 48.5,
              },
            },
          ],
        });
      }
      if (url.pathname.endsWith("/sleep/dataPoints:reconcile")) {
        return json({ dataPoints: [sleepPoint] });
      }
      if (url.pathname.endsWith("/steps/dataPoints:dailyRollUp")) {
        return json({
          rollupDataPoints: [
            {
              civilStartTime: { date: { year: 2026, month: 12, day: 18 } },
              steps: { countSum: "9300" },
            },
          ],
        });
      }
      if (url.pathname.endsWith("/weight/dataPoints:dailyRollUp")) {
        return json({ rollupDataPoints: [] });
      }
      return json({ error: { code: 404, message: "Not found" } }, 404);
    });
    vi.stubGlobal("fetch", fetchImpl);

    const token = await createSessionToken({
      fitbitAccessToken: ACCESS_TOKEN,
      fitbitRefreshToken: REFRESH_TOKEN,
      fitbitExpiresAt: Math.floor(Date.now() / 1_000) + 3_600,
      fitbitConnectedAt: Math.floor(Date.now() / 1_000) - 60,
      fitbitHealthUserId: "111111256096816351",
      fitbitLegacyUserId: "A1B2C3",
    });

    async function call(path: string, query = ""): Promise<Response> {
      const request = new NextRequest(
        `http://localhost:3000/api/intervals/${path}${query}`,
        {
          headers: {
            host: "localhost:3000",
            cookie: `${SESSION_COOKIE_NAME}=${encodeURIComponent(token)}`,
          },
        },
      );
      return intervalsGet(request, {
        params: Promise.resolve({ path: path.split("/") }),
      });
    }

    const listResponse = await call(
      "athlete/0/activities",
      "?oldest=2026-12-14&newest=2026-12-20",
    );
    expect(listResponse.status).toBe(200);
    const listBody = (await listResponse.json()) as {
      activities: { id: string; name: string; type: string; trainingLoad: null }[];
    };
    expect(listBody.activities).toHaveLength(1);
    expect(listBody.activities[0]).toMatchObject({
      id: "fb7797423456789012",
      name: "Morning Run",
      type: "Run",
      trainingLoad: null,
    });

    const detailResponse = await call("activity/fb7797423456789012");
    expect(detailResponse.status).toBe(200);
    const detailBody = (await detailResponse.json()) as {
      activity: Record<string, unknown>;
    };
    expect(detailBody.activity).toMatchObject({
      id: "fb7797423456789012",
      deviceName: "Fitbit Charge 6",
      averageHeartRate: 148,
      averageWatts: null,
      trainingLoad: null,
      strideLengthMeters: 1.12,
    });
    expect(detailBody.activity.zoneSets).toEqual([
      expect.objectContaining({ kind: "heartRate", totalSeconds: 1_860 }),
    ]);

    const streamsResponse = await call("activity/fb7797423456789012/streams");
    expect(streamsResponse.status).toBe(200);
    const streamsBody = (await streamsResponse.json()) as {
      streams: {
        originalLength: number;
        time: number[];
        heartrate: (number | null)[];
        distance: (number | null)[];
      };
    };
    expect(streamsBody.streams.originalLength).toBe(2);
    expect(streamsBody.streams.time).toEqual([0, 60]);
    expect(streamsBody.streams.heartrate).toEqual([120, 130]);
    expect(streamsBody.streams.distance).toEqual([100, 100]);

    const wellnessResponse = await call(
      "athlete/0/wellness",
      "?oldest=2026-12-17&newest=2026-12-18",
    );
    expect(wellnessResponse.status).toBe(200);
    const wellnessBody = (await wellnessResponse.json()) as {
      wellness: Record<string, unknown>[];
    };
    expect(wellnessBody.wellness).toEqual([
      expect.objectContaining({
        date: "2026-12-18",
        restingHeartRate: 52,
        hrv: 48.5,
        sleepSeconds: 27_000,
        steps: 9_300,
        sleepScore: null,
      }),
    ]);

    // Every Google Health read used the Fitbit access token and read-only GET/POST.
    const healthCalls = requests.filter((item) =>
      item.url.pathname.startsWith("/v4/users/me/"),
    );
    expect(healthCalls.length).toBeGreaterThan(0);
    for (const callItem of healthCalls) {
      expect(callItem.auth).toBe(`Bearer ${ACCESS_TOKEN}`);
    }
    const listRequest = requests.find((item) =>
      item.url.pathname.endsWith("/exercise/dataPoints:reconcile"),
    );
    expect(listRequest?.url.searchParams.get("filter")).toContain(
      'exercise.interval.civil_start_time >= "2026-12-14"',
    );
  });

  it("refreshes an expiring Fitbit token through the proxy route and reissues the session", async () => {
    const now = Math.floor(Date.now() / 1_000);
    const requests: { url: string; auth: string | null }[] = [];
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
        const url = new URL(String(input));
        const headers = (init?.headers ?? {}) as Record<string, string>;
        requests.push({ url: url.toString(), auth: headers.Authorization ?? null });
        if (url.hostname === "oauth2.googleapis.com" && url.pathname === "/token") {
          return json({
            access_token: "ya29.refreshed-access-token",
            refresh_token: "1//rotated-refresh-token-1234",
            expires_in: 3600,
          });
        }
        if (url.pathname.endsWith("/exercise/dataPoints:reconcile")) {
          return json({ dataPoints: [exercisePoint] });
        }
        return json({ error: { code: 404, message: "Not found" } }, 404);
      }),
    );
    const token = await createSessionToken({
      fitbitAccessToken: "ya29.expiring-access-token-1234",
      fitbitRefreshToken: REFRESH_TOKEN,
      fitbitExpiresAt: now + 60,
      fitbitConnectedAt: now - 3_600,
    });
    const request = new NextRequest(
      "http://localhost:3000/api/intervals/athlete/0/activities?oldest=2026-12-14&newest=2026-12-20",
      {
        headers: {
          host: "localhost:3000",
          cookie: `${SESSION_COOKIE_NAME}=${encodeURIComponent(token)}`,
        },
      },
    );
    const response = await intervalsGet(request, {
      params: Promise.resolve({ path: ["athlete", "0", "activities"] }),
    });
    expect(response.status).toBe(200);
    expect(response.headers.get("set-cookie") ?? "").toContain(SESSION_COOKIE_NAME);
    const exerciseCall = requests.find((item) =>
      item.url.includes("exercise/dataPoints:reconcile"),
    );
    expect(exerciseCall?.auth).toBe("Bearer ya29.refreshed-access-token");
    expect(
      requests.some((item) => item.url === "https://oauth2.googleapis.com/token"),
    ).toBe(true);
  });

  it("returns payloads directly from buildFitbitProxyPayload for events and curves", async () => {
    const target = {
      resource: "events" as const,
      upstreamPath: "/athlete/fitbit/events",
      query: { oldest: "2026-12-14", newest: "2026-12-20" },
    };
    const payload = await buildFitbitProxyPayload(
      target,
      ["athlete", "0", "events"],
      {
        accessToken: ACCESS_TOKEN,
        accountName: "Sam Runner",
        loadAccountEvents: async () => [
          {
            id: "1",
            startDateLocal: "2026-12-18",
            endDateLocal: null,
            category: "WORKOUT",
            type: "Run",
            name: "Easy run",
            description: null,
            plannedTimeSeconds: 1_800,
            plannedDistanceMeters: null,
            plannedLoad: 30,
          },
          {
            id: "2",
            startDateLocal: "2026-11-01",
            endDateLocal: null,
            category: "WORKOUT",
            type: "Run",
            name: "Old run",
            description: null,
            plannedTimeSeconds: 1_800,
            plannedDistanceMeters: null,
            plannedLoad: 30,
          },
        ],
      },
    );
    expect(payload).toEqual({
      events: [expect.objectContaining({ id: "1", name: "Easy run" })],
    });

    const athlete = await buildFitbitProxyPayload(
      { resource: "athlete", upstreamPath: "/athlete/fitbit" },
      ["athlete", "0"],
      { accessToken: ACCESS_TOKEN, accountName: "Sam Runner" },
    );
    expect(athlete).toEqual({
      athlete: expect.objectContaining({
        id: "fitbit",
        name: "Sam Runner",
        firstName: "Sam",
        lastName: "Runner",
      }),
    });
  });

  it("shares exercise reads between activities and zones and reuses wellness days across ranges", async () => {
    clearFitbitReadCaches();
    vi.stubEnv("NODE_ENV", "production");
    try {
      const requests: { url: URL; body: Record<string, unknown> | null }[] =
        [];
      const fetchImpl = vi.fn(
        async (input: RequestInfo | URL, init?: RequestInit) => {
          const url = new URL(String(input));
          let body: Record<string, unknown> | null = null;
          if (typeof init?.body === "string") {
            body = JSON.parse(init.body) as Record<string, unknown>;
          }
          requests.push({ url, body });
          if (url.pathname.endsWith("/exercise/dataPoints:reconcile")) {
            return json({ dataPoints: [exercisePoint] });
          }
          if (url.pathname.endsWith("/daily-resting-heart-rate/dataPoints")) {
            return json({
              dataPoints: [
                {
                  dailyRestingHeartRate: {
                    date: { year: 2026, month: 12, day: 10 },
                    beatsPerMinute: "52",
                  },
                },
              ],
            });
          }
          if (url.pathname.endsWith("/daily-heart-rate-variability/dataPoints")) {
            return json({ dataPoints: [] });
          }
          if (url.pathname.endsWith("/sleep/dataPoints:reconcile")) {
            return json({ dataPoints: [sleepPoint] });
          }
          if (url.pathname.endsWith("/steps/dataPoints:dailyRollUp")) {
            return json({
              rollupDataPoints: [
                {
                  civilStartTime: {
                    date: { year: 2026, month: 12, day: 10 },
                  },
                  steps: { countSum: "9300" },
                },
              ],
            });
          }
          if (url.pathname.endsWith("/weight/dataPoints:dailyRollUp")) {
            return json({ rollupDataPoints: [] });
          }
          return json({ error: { code: 404, message: "Not found" } }, 404);
        },
      );
      vi.stubGlobal("fetch", fetchImpl);

      const context = { accessToken: ACCESS_TOKEN, accountName: "Sam Runner" };
      const activityRange = { oldest: "2026-12-14", newest: "2026-12-20" };
      const [activities, zones] = await Promise.all([
        buildFitbitProxyPayload(
          {
            resource: "activities",
            upstreamPath: "/athlete/fitbit/activities",
            query: activityRange,
          },
          ["athlete", "0", "activities"],
          context,
        ),
        buildFitbitProxyPayload(
          {
            resource: "activityZones",
            upstreamPath: "/athlete/fitbit/activity-zones",
            query: activityRange,
          },
          ["athlete", "0", "activity-zones"],
          context,
        ),
      ]);
      expect(activities?.activities).toHaveLength(1);
      expect(zones?.activities).toHaveLength(1);
      const exerciseCalls = () =>
        requests.filter((item) =>
          item.url.pathname.endsWith("/exercise/dataPoints:reconcile"),
        );
      // The two routes asked for the same workouts at the same time; Google
      // Health was read once.
      expect(exerciseCalls()).toHaveLength(1);

      const again = await buildFitbitProxyPayload(
        {
          resource: "activities",
          upstreamPath: "/athlete/fitbit/activities",
          query: activityRange,
        },
        ["athlete", "0", "activities"],
        context,
      );
      expect(again?.activities).toHaveLength(1);
      expect(exerciseCalls()).toHaveLength(1);

      const wellnessTarget = (oldest: string, newest: string) => ({
        resource: "wellnessRange" as const,
        upstreamPath: "/athlete/fitbit/wellness",
        query: { oldest, newest },
      });
      const wellnessPath = ["athlete", "0", "wellness"];

      requests.length = 0;
      const first = await buildFitbitProxyPayload(
        wellnessTarget("2026-12-01", "2026-12-10"),
        wellnessPath,
        context,
      );
      expect(first?.wellness).toEqual([
        expect.objectContaining({
          date: "2026-12-10",
          restingHeartRate: 52,
          steps: 9_300,
        }),
      ]);
      expect(requests).toHaveLength(5);

      requests.length = 0;
      const cached = await buildFitbitProxyPayload(
        wellnessTarget("2026-12-01", "2026-12-10"),
        wellnessPath,
        context,
      );
      expect(cached).toEqual(first);
      expect(requests).toHaveLength(0);

      requests.length = 0;
      const extended = await buildFitbitProxyPayload(
        wellnessTarget("2026-12-01", "2026-12-13"),
        wellnessPath,
        context,
      );
      expect(extended?.wellness).toEqual(first?.wellness);
      expect(requests).toHaveLength(5);
      const stepsCall = requests.find((item) =>
        item.url.pathname.endsWith("/steps/dataPoints:dailyRollUp"),
      );
      expect(stepsCall?.body).toMatchObject({
        range: {
          start: { date: { year: 2026, month: 12, day: 11 } },
          end: { date: { year: 2026, month: 12, day: 14 } },
        },
      });
      const sleepCall = requests.find((item) =>
        item.url.pathname.endsWith("/sleep/dataPoints:reconcile"),
      );
      const sleepFilter = sleepCall?.url.searchParams.get("filter") ?? "";
      expect(sleepFilter).toContain('>= "2026-12-11"');
      expect(sleepFilter).toContain('< "2026-12-14"');
    } finally {
      clearFitbitReadCaches();
      vi.unstubAllEnvs();
    }
  });

  it("builds Fitbit pace curves from streams and reuses the cached streams for activity charts", async () => {
    clearFitbitReadCaches();
    vi.stubEnv("NODE_ENV", "production");
    try {
      const start = Date.parse("2026-12-18T06:12:00Z");
      const ridePoint = {
        ...exercisePoint,
        name: "users/me/dataTypes/exercise/dataPoints/7797423456789099",
        exercise: {
          ...exercisePoint.exercise,
          exerciseType: "OUTDOOR_BIKE",
          displayName: "Evening Ride",
        },
      };
      const requests: URL[] = [];
      const fetchImpl = vi.fn(async (input: RequestInfo | URL) => {
        const url = new URL(String(input));
        requests.push(url);
        if (url.pathname.endsWith("/exercise/dataPoints:reconcile")) {
          return json({ dataPoints: [exercisePoint, ridePoint] });
        }
        if (url.pathname.endsWith("/exercise/dataPoints/7797423456789012")) {
          return json(exercisePoint);
        }
        if (url.pathname.endsWith("/heart-rate/dataPoints")) {
          return json({
            dataPoints: Array.from({ length: 31 }, (_, minute) => ({
              heartRate: {
                sampleTime: {
                  physicalTime: new Date(start + minute * 60_000).toISOString(),
                },
                beatsPerMinute: String(120 + (minute % 10)),
              },
            })),
          });
        }
        if (url.pathname.endsWith("/distance/dataPoints")) {
          return json({
            dataPoints: Array.from({ length: 31 }, (_, minute) => ({
              distance: {
                interval: {
                  startTime: new Date(start + minute * 60_000).toISOString(),
                },
                millimeters: "100000",
              },
            })),
          });
        }
        return json({ error: { code: 404, message: "Not found" } }, 404);
      });
      vi.stubGlobal("fetch", fetchImpl);

      const context = { accessToken: ACCESS_TOKEN, accountName: "Sam Runner" };
      const streamRequests = () =>
        requests.filter(
          (url) =>
            url.pathname.endsWith("/heart-rate/dataPoints") ||
            url.pathname.endsWith("/distance/dataPoints"),
        );
      const exerciseListCalls = () =>
        requests.filter((url) =>
          url.pathname.endsWith("/exercise/dataPoints:reconcile"),
        );

      // Fitness activity charts load the streams first.
      const chart = await buildFitbitProxyPayload(
        {
          resource: "activityStreams",
          upstreamPath: "/activity/fb7797423456789012/streams",
        },
        ["activity", "fb7797423456789012", "streams"],
        context,
      );
      const chartStreams = chart?.streams as {
        time: number[];
        distance: (number | null)[];
        heartrate: (number | null)[];
      };
      expect(chartStreams.time).toHaveLength(31);
      expect(chartStreams.time[30]).toBe(1_800);
      expect(chartStreams.distance[0]).toBe(100);
      expect(chartStreams.distance[30]).toBe(3_100);
      expect(chartStreams.heartrate[0]).toBe(120);
      expect(streamRequests()).toHaveLength(2);

      // Tools pace curves reuse that cached stream; only the workout list is read.
      const curveTarget = {
        resource: "athleteCurves" as const,
        curveKind: "pace" as const,
        upstreamPath: "/athlete/fitbit/pace-curves.json",
        query: { type: "Run", curves: "r.2026-12-01.2026-12-20,all" },
      };
      const pace = await buildFitbitProxyPayload(
        curveTarget,
        ["athlete", "0", "curves", "pace"],
        context,
      );
      const curves = pace?.curves as {
        id: string;
        label: string;
        startDateLocal: string | null;
        endDateLocal: string | null;
        days: number | null;
        movingTimeSeconds: number | null;
        trainingLoad: number | null;
        points: { x: number; y: number; activityId: string | null }[];
      }[];
      expect(curves.map((curve) => curve.id)).toEqual([
        "r.2026-12-01.2026-12-20",
        "all",
      ]);
      expect(curves[0]).toMatchObject({
        label: "2026-12-01 to 2026-12-20",
        startDateLocal: "2026-12-01",
        endDateLocal: "2026-12-20",
        days: 20,
        movingTimeSeconds: 1_860,
        trainingLoad: null,
      });
      expect(curves[0]?.points.find((point) => point.x === 400)).toEqual({
        x: 400,
        y: 240,
        activityId: "fb7797423456789012",
      });
      expect(curves[0]?.points.find((point) => point.x === 1000)).toEqual({
        x: 1000,
        y: 600,
        activityId: "fb7797423456789012",
      });
      expect(curves[1]).toMatchObject({
        label: "All time",
        startDateLocal: "2026-12-17",
        endDateLocal: "2026-12-17",
        days: 1,
      });
      // The ride is not a run, so its stream is never read.
      expect(streamRequests()).toHaveLength(2);
      expect(exerciseListCalls()).toHaveLength(1);

      // A second curve request reads nothing more.
      const countBefore = requests.length;
      const again = await buildFitbitProxyPayload(
        curveTarget,
        ["athlete", "0", "curves", "pace"],
        context,
      );
      expect(again).toEqual(pace);
      expect(requests).toHaveLength(countBefore);
    } finally {
      clearFitbitReadCaches();
      vi.unstubAllEnvs();
    }
  });

  it("returns no Fitbit power curve without reading Google Health", async () => {
    clearFitbitReadCaches();
    vi.stubEnv("NODE_ENV", "production");
    try {
      const fetchImpl = vi.fn(async () => json({}, 404));
      vi.stubGlobal("fetch", fetchImpl);
      const power = await buildFitbitProxyPayload(
        {
          resource: "athleteCurves",
          curveKind: "power",
          upstreamPath: "/athlete/fitbit/power-curves.json",
          query: { type: "Ride", curves: "r.2026-12-01.2026-12-20" },
        },
        ["athlete", "0", "curves", "power"],
        { accessToken: ACCESS_TOKEN },
      );
      expect(power).toEqual({ curves: [] });
      expect(fetchImpl).not.toHaveBeenCalled();
    } finally {
      clearFitbitReadCaches();
      vi.unstubAllEnvs();
    }
  });
});

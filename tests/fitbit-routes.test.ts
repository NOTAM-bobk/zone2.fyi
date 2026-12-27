import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";
import { GET as startGet } from "@/app/api/fitbit/oauth/start/route";
import { GET as callbackGet } from "@/app/api/fitbit/oauth/callback/route";
import { POST as connectionCheckPost } from "@/app/api/fitbit/connection-check/route";
import { DELETE as connectionsDelete } from "@/app/api/auth/connections/route";
import {
  FITBIT_OAUTH_COOKIE,
  createFitbitOAuthState,
  createFitbitOAuthStateToken,
  readFitbitOAuthStateToken,
  type FitbitReturnTo,
} from "@/lib/fitbit/oauth-state";
import {
  getFitbitConfig,
  resolveFitbitRedirectUri,
} from "@/lib/fitbit/config";
import {
  SESSION_COOKIE_NAME,
  createSessionToken,
  readSessionToken,
  type SessionInput,
  type SessionPayload,
} from "@/lib/session";

const mocks = vi.hoisted(() => ({ readSession: vi.fn() }));

vi.mock("@/lib/session-server", () => ({
  readSessionFromCookies: () => mocks.readSession(),
}));

const CLIENT_ID =
  "1078028051682-smblvb0di27bgglekq43sj5k24kc9r2c.apps.googleusercontent.com";
const CLIENT_SECRET = "fitbit-test-client-secret-1234567890";
const ACCESS_TOKEN = "ya29.fitbit-access-token-1234567890";
const REFRESH_TOKEN = "1//fitbit-refresh-token-1234567890";
const NEW_REFRESH_TOKEN = "1//fitbit-rotated-refresh-token-1234567890";
const NOW = Math.floor(Date.now() / 1_000);
const SCOPES = [
  "https://www.googleapis.com/auth/googlehealth.activity_and_fitness.readonly",
  "https://www.googleapis.com/auth/googlehealth.sleep.readonly",
  "https://www.googleapis.com/auth/googlehealth.health_metrics_and_measurements.readonly",
].join(" ");
const CALLBACK_URL = "https://zone2.fyi/api/fitbit/oauth/callback";
const TEST_ACCOUNT = {
  id: "11111111-1111-4111-8111-111111111111",
  email: "sam@example.com",
  publicId: "Z2-ME234567",
  displayName: "Sam Lee",
  namePublic: true,
};

const ORIGIN_HEADERS = {
  host: "zone2.fyi",
  "x-forwarded-proto": "https",
  origin: "https://zone2.fyi",
};

async function sessionFrom(credentials: SessionInput): Promise<SessionPayload> {
  const token = await createSessionToken(credentials);
  const session = await readSessionToken(token);
  if (!session) throw new Error("Test session token was rejected.");
  return session;
}

function fitbitCredentials(): SessionInput {
  return {
    fitbitAccessToken: ACCESS_TOKEN,
    fitbitRefreshToken: REFRESH_TOKEN,
    fitbitExpiresAt: NOW + 3_600,
    fitbitConnectedAt: NOW,
    fitbitHealthUserId: "111111256096816351",
    fitbitLegacyUserId: "A1B2C3",
  };
}

function accountCredentials(): SessionInput {
  return { account: TEST_ACCOUNT };
}

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

function accountNotLinkedResponse(): Response {
  return jsonResponse(
    {
      error: {
        code: 400,
        status: "FAILED_PRECONDITION",
        message: "The user does not have a Google Health profile.",
        details: [
          {
            "@type": "type.googleapis.com/google.rpc.ErrorInfo",
            reason: "ACCOUNT_NOT_LINKED",
            domain: "health.googleapis.com",
            metadata: { redirect_uri: "https://fitbit.google.com/auth/signup" },
          },
        ],
      },
    },
    400,
  );
}

type FetchCall = { url: string; init?: RequestInit };

function stubFetch(
  handler: (url: string, init?: RequestInit) => Response | Promise<Response>,
): FetchCall[] {
  const calls: FetchCall[] = [];
  vi.stubGlobal(
    "fetch",
    vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url =
        typeof input === "string"
          ? input
          : input instanceof URL
            ? input.href
            : input.url;
      calls.push({ url, init });
      return handler(url, init);
    }),
  );
  return calls;
}

function formBody(init?: RequestInit): URLSearchParams {
  return new URLSearchParams(String(init?.body ?? ""));
}

function redirectTarget(response: Response): URL {
  const location = response.headers.get("location");
  if (!location) throw new Error("Response has no Location header.");
  return new URL(location);
}

async function pendingStateCookie(
  returnTo: FitbitReturnTo = "/settings",
): Promise<{
  state: string;
  token: string;
}> {
  const state = createFitbitOAuthState();
  const token = await createFitbitOAuthStateToken({ state, returnTo });
  return { state, token };
}

beforeEach(() => {
  vi.stubEnv("FITBIT_CLIENT_ID", CLIENT_ID);
  vi.stubEnv("FITBIT_CLIENT_SECRET", CLIENT_SECRET);
  vi.stubEnv("FITBIT_REDIRECT_URI", "");
  vi.stubEnv("FITBIT_ALLOW_LOCAL", "");
  mocks.readSession.mockReset();
});

afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("Fitbit OAuth start", () => {
  it("sends a signed-in account to Google with the registered callback and read-only scopes", async () => {
    mocks.readSession.mockResolvedValue(
      await sessionFrom(accountCredentials()),
    );
    const request = new NextRequest(
      "https://zone2.fyi/api/fitbit/oauth/start?returnTo=/settings",
      { headers: ORIGIN_HEADERS },
    );

    const response = await startGet(request);

    expect(response.status).toBe(302);
    const target = redirectTarget(response);
    expect(`${target.origin}${target.pathname}`).toBe(
      "https://accounts.google.com/o/oauth2/v2/auth",
    );
    expect(target.searchParams.get("client_id")).toBe(CLIENT_ID);
    expect(target.searchParams.get("redirect_uri")).toBe(CALLBACK_URL);
    expect(target.searchParams.get("response_type")).toBe("code");
    expect(target.searchParams.get("access_type")).toBe("offline");
    expect(target.searchParams.get("prompt")).toBe("consent");
    expect(target.searchParams.get("scope")?.split(" ").sort()).toEqual(
      SCOPES.split(" ").sort(),
    );
    expect(target.searchParams.get("state")).toMatch(/^[A-Za-z0-9_-]{16,}$/);
    expect(target.searchParams.has("client_secret")).toBe(false);

    const cookie = response.cookies.get(FITBIT_OAUTH_COOKIE);
    expect(cookie?.value).toBeTruthy();
    expect(response.headers.get("set-cookie")).toContain("HttpOnly");
    expect(response.headers.get("set-cookie")).toContain(
      "Path=/api/fitbit/oauth",
    );
    // Nothing secret goes in the redirect URL.
    expect(target.toString()).not.toContain(CLIENT_SECRET);
  });

  it("keeps the onboarding return path and sends start errors back to the wearable step", async () => {
    mocks.readSession.mockResolvedValue(
      await sessionFrom(accountCredentials()),
    );
    const onboardingRequest = new NextRequest(
      "https://zone2.fyi/api/fitbit/oauth/start?returnTo=/onboarding",
      { headers: ORIGIN_HEADERS },
    );
    const started = await startGet(onboardingRequest);
    expect(started.status).toBe(302);
    const pending = await readFitbitOAuthStateToken(
      started.cookies.get(FITBIT_OAUTH_COOKIE)?.value,
    );
    expect(pending?.returnTo).toBe("/onboarding");

    const unknownReturn = await startGet(
      new NextRequest(
        "https://zone2.fyi/api/fitbit/oauth/start?returnTo=/elsewhere",
        { headers: ORIGIN_HEADERS },
      ),
    );
    expect(
      (
        await readFitbitOAuthStateToken(
          unknownReturn.cookies.get(FITBIT_OAUTH_COOKIE)?.value,
        )
      )?.returnTo,
    ).toBe("/settings");

    mocks.readSession.mockResolvedValue({
      ...(await sessionFrom(fitbitCredentials())),
      demo: true,
    });
    const demo = await startGet(onboardingRequest);
    expect(demo.status).toBe(303);
    const demoUrl = redirectTarget(demo);
    expect(demoUrl.pathname).toBe("/onboarding");
    expect(demoUrl.searchParams.get("fitbit")).toBe("error");
    expect(demoUrl.searchParams.get("reason")).toBe("demo");
    expect(demoUrl.searchParams.get("step")).toBe("wearable");
  });

  it("uses the registered apex callback when the request comes from www.zone2.fyi", () => {
    const config = getFitbitConfig();
    expect(config).not.toBeNull();
    const request = new Request(
      "https://www.zone2.fyi/api/fitbit/oauth/start",
      { headers: { host: "www.zone2.fyi", "x-forwarded-proto": "https" } },
    );
    expect(resolveFitbitRedirectUri(request, config!)).toBe(CALLBACK_URL);
  });

  it("returns clear reasons for missing session, demo, non-account, and missing config", async () => {
    const request = new NextRequest(
      "https://zone2.fyi/api/fitbit/oauth/start",
      { headers: ORIGIN_HEADERS },
    );

    mocks.readSession.mockResolvedValue(null);
    const signedOut = await startGet(request);
    expect(signedOut.status).toBe(303);
    expect(redirectTarget(signedOut).pathname).toBe("/");

    mocks.readSession.mockResolvedValue({
      ...(await sessionFrom(fitbitCredentials())),
      demo: true,
    });
    const demo = await startGet(request);
    expect(redirectTarget(demo).searchParams.get("reason")).toBe("demo");

    mocks.readSession.mockResolvedValue(
      await sessionFrom(fitbitCredentials()),
    );
    const noAccount = await startGet(request);
    const noAccountUrl = redirectTarget(noAccount);
    expect(noAccountUrl.pathname).toBe("/settings");
    expect(noAccountUrl.searchParams.get("fitbit")).toBe("error");
    expect(noAccountUrl.searchParams.get("reason")).toBe("account");
    expect(noAccount.cookies.get(FITBIT_OAUTH_COOKIE)).toBeUndefined();

    mocks.readSession.mockResolvedValue(
      await sessionFrom(accountCredentials()),
    );
    vi.stubEnv("FITBIT_CLIENT_SECRET", "");
    const noConfig = await startGet(request);
    expect(redirectTarget(noConfig).searchParams.get("reason")).toBe("config");
  });
});

describe("Fitbit OAuth callback", () => {
  function callbackRequest(query: string, cookie?: string): NextRequest {
    const headers = new Headers(ORIGIN_HEADERS);
    if (cookie) headers.set("cookie", cookie);
    return new NextRequest(`${CALLBACK_URL}?${query}`, { headers });
  }

  it("exchanges the code, checks Google Health identity, and saves the connection", async () => {
    mocks.readSession.mockResolvedValue(
      await sessionFrom(accountCredentials()),
    );
    const pending = await pendingStateCookie();
    const calls = stubFetch((url, init) => {
      if (url === "https://oauth2.googleapis.com/token") {
        return jsonResponse({
          access_token: ACCESS_TOKEN,
          refresh_token: NEW_REFRESH_TOKEN,
          expires_in: 3_600,
          scope: SCOPES,
          token_type: "Bearer",
        });
      }
      if (url === "https://health.googleapis.com/v4/users/me/identity") {
        expect(
          (init?.headers as Record<string, string> | undefined)?.Authorization,
        ).toBe(`Bearer ${ACCESS_TOKEN}`);
        return jsonResponse({
          healthUserId: "111111256096816351",
          legacyUserId: "A1B2C3",
        });
      }
      throw new Error(`Unexpected fetch: ${url}`);
    });

    const response = await callbackGet(
      callbackRequest(
        `code=auth-code-123&state=${encodeURIComponent(pending.state)}&scope=${encodeURIComponent(SCOPES)}`,
        `${FITBIT_OAUTH_COOKIE}=${pending.token}`,
      ),
    );

    expect(response.status).toBe(303);
    const target = redirectTarget(response);
    expect(target.pathname).toBe("/settings");
    expect(target.searchParams.get("fitbit")).toBe("connected");
    expect(response.cookies.get(FITBIT_OAUTH_COOKIE)?.value).toBe("");

    const tokenCall = calls.find((call) => call.url.includes("/token"));
    expect(tokenCall).toBeDefined();
    const body = formBody(tokenCall?.init);
    expect(tokenCall?.init?.method).toBe("POST");
    expect(tokenCall?.init?.redirect).toBe("manual");
    expect(body.get("grant_type")).toBe("authorization_code");
    expect(body.get("code")).toBe("auth-code-123");
    expect(body.get("client_id")).toBe(CLIENT_ID);
    expect(body.get("client_secret")).toBe(CLIENT_SECRET);
    expect(body.get("redirect_uri")).toBe(CALLBACK_URL);

    const sessionCookie = response.cookies.get(SESSION_COOKIE_NAME);
    expect(sessionCookie?.value).toBeTruthy();
    const saved = await readSessionToken(sessionCookie?.value);
    expect(saved).not.toBeNull();
    expect(saved?.account?.email).toBe("sam@example.com");
    expect(saved?.fitbitAccessToken).toBe(ACCESS_TOKEN);
    expect(saved?.fitbitRefreshToken).toBe(NEW_REFRESH_TOKEN);
    expect(saved?.fitbitExpiresAt).toBeGreaterThan(NOW);
    expect(saved?.fitbitConnectedAt).toBeGreaterThanOrEqual(NOW);
    expect(saved?.fitbitHealthUserId).toBe("111111256096816351");
    expect(saved?.fitbitLegacyUserId).toBe("A1B2C3");
  });

  it("returns to the onboarding wearable step after connecting or failing", async () => {
    mocks.readSession.mockResolvedValue(
      await sessionFrom(accountCredentials()),
    );
    const pending = await pendingStateCookie("/onboarding");
    stubFetch((url) => {
      if (url === "https://oauth2.googleapis.com/token") {
        return jsonResponse({
          access_token: ACCESS_TOKEN,
          refresh_token: NEW_REFRESH_TOKEN,
          expires_in: 3_600,
          scope: SCOPES,
          token_type: "Bearer",
        });
      }
      if (url === "https://health.googleapis.com/v4/users/me/identity") {
        return jsonResponse({ healthUserId: "111111256096816351" });
      }
      throw new Error(`Unexpected fetch: ${url}`);
    });

    const response = await callbackGet(
      callbackRequest(
        `code=auth-code-123&state=${encodeURIComponent(pending.state)}&scope=${encodeURIComponent(SCOPES)}`,
        `${FITBIT_OAUTH_COOKIE}=${pending.token}`,
      ),
    );

    expect(response.status).toBe(303);
    const target = redirectTarget(response);
    expect(target.pathname).toBe("/onboarding");
    expect(target.searchParams.get("fitbit")).toBe("connected");
    expect(target.searchParams.get("step")).toBe("wearable");
    expect(response.cookies.get(SESSION_COOKIE_NAME)?.value).toBeTruthy();

    const denied = await callbackGet(
      callbackRequest(
        "error=access_denied",
        `${FITBIT_OAUTH_COOKIE}=${pending.token}`,
      ),
    );
    const deniedUrl = redirectTarget(denied);
    expect(deniedUrl.pathname).toBe("/onboarding");
    expect(deniedUrl.searchParams.get("fitbit")).toBe("error");
    expect(deniedUrl.searchParams.get("reason")).toBe("denied");
    expect(deniedUrl.searchParams.get("step")).toBe("wearable");
  });

  it("does not save the connection when Google answers ACCOUNT_NOT_LINKED", async () => {
    mocks.readSession.mockResolvedValue(
      await sessionFrom(accountCredentials()),
    );
    const pending = await pendingStateCookie();
    const calls = stubFetch((url) => {
      if (url === "https://oauth2.googleapis.com/token") {
        return jsonResponse({
          access_token: ACCESS_TOKEN,
          refresh_token: NEW_REFRESH_TOKEN,
          expires_in: 3_600,
          scope: SCOPES,
        });
      }
      if (url === "https://health.googleapis.com/v4/users/me/identity") {
        return accountNotLinkedResponse();
      }
      if (url === "https://oauth2.googleapis.com/revoke") {
        return jsonResponse({});
      }
      throw new Error(`Unexpected fetch: ${url}`);
    });

    const response = await callbackGet(
      callbackRequest(
        `code=auth-code-123&state=${encodeURIComponent(pending.state)}`,
        `${FITBIT_OAUTH_COOKIE}=${pending.token}`,
      ),
    );

    expect(response.status).toBe(303);
    const target = redirectTarget(response);
    expect(target.pathname).toBe("/settings");
    expect(target.searchParams.get("fitbit")).toBe("error");
    expect(target.searchParams.get("reason")).toBe("account_not_linked");
    expect(response.cookies.get(SESSION_COOKIE_NAME)).toBeUndefined();
    expect(response.cookies.get(FITBIT_OAUTH_COOKIE)?.value).toBe("");
    const revokeCall = calls.find((call) => call.url.includes("/revoke"));
    expect(revokeCall).toBeDefined();
    expect(formBody(revokeCall?.init).get("token")).toBe(ACCESS_TOKEN);
  });

  it("rejects a missing scope and revoked state without saving", async () => {
    mocks.readSession.mockResolvedValue(
      await sessionFrom(accountCredentials()),
    );
    const pending = await pendingStateCookie();
    const calls = stubFetch((url) => {
      if (url === "https://oauth2.googleapis.com/token") {
        return jsonResponse({
          access_token: ACCESS_TOKEN,
          refresh_token: NEW_REFRESH_TOKEN,
          expires_in: 3_600,
          scope: "https://www.googleapis.com/auth/googlehealth.sleep.readonly",
        });
      }
      if (url === "https://oauth2.googleapis.com/revoke") {
        return jsonResponse({});
      }
      throw new Error(`Unexpected fetch: ${url}`);
    });

    const scopeResponse = await callbackGet(
      callbackRequest(
        `code=auth-code-123&state=${encodeURIComponent(pending.state)}`,
        `${FITBIT_OAUTH_COOKIE}=${pending.token}`,
      ),
    );
    expect(redirectTarget(scopeResponse).searchParams.get("reason")).toBe(
      "scope",
    );
    expect(scopeResponse.cookies.get(SESSION_COOKIE_NAME)).toBeUndefined();
    expect(calls.some((call) => call.url.includes("/revoke"))).toBe(true);

    const fresh = await pendingStateCookie();
    const stateResponse = await callbackGet(
      callbackRequest(
        `code=auth-code-123&state=${encodeURIComponent("wrong-state-value-0000")}`,
        `${FITBIT_OAUTH_COOKIE}=${fresh.token}`,
      ),
    );
    expect(redirectTarget(stateResponse).searchParams.get("reason")).toBe(
      "state",
    );
    expect(stateResponse.cookies.get(SESSION_COOKIE_NAME)).toBeUndefined();

    const denied = await callbackGet(
      callbackRequest("error=access_denied", `${FITBIT_OAUTH_COOKIE}=${fresh.token}`),
    );
    expect(redirectTarget(denied).searchParams.get("reason")).toBe("denied");
  });
});

describe("Fitbit connection check", () => {
  function checkRequest(headers: Record<string, string> = ORIGIN_HEADERS) {
    return new NextRequest("https://zone2.fyi/api/fitbit/connection-check", {
      method: "POST",
      headers: { ...headers, "content-type": "application/json" },
      body: "{}",
    });
  }

  it("reports success through Google Health identity", async () => {
    mocks.readSession.mockResolvedValue(
      await sessionFrom(fitbitCredentials()),
    );
    const calls = stubFetch((url) => {
      if (url === "https://health.googleapis.com/v4/users/me/identity") {
        return jsonResponse({
          healthUserId: "111111256096816351",
          legacyUserId: "A1B2C3",
        });
      }
      throw new Error(`Unexpected fetch: ${url}`);
    });

    const response = await connectionCheckPost(checkRequest());

    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({
      ok: true,
      message: "Fitbit is ready through Google Health.",
    });
    expect(calls[0]?.url).toBe(
      "https://health.googleapis.com/v4/users/me/identity",
    );
    expect(
      (calls[0]?.init?.headers as Record<string, string>).Authorization,
    ).toBe(`Bearer ${ACCESS_TOKEN}`);
  });

  it("reports ACCOUNT_NOT_LINKED with the Google Health signup link", async () => {
    mocks.readSession.mockResolvedValue(
      await sessionFrom(fitbitCredentials()),
    );
    stubFetch(() => accountNotLinkedResponse());

    const response = await connectionCheckPost(checkRequest());

    expect(response.status).toBe(409);
    const body = (await response.json()) as {
      error: { code: string; message: string; signupUrl?: string };
    };
    expect(body.error.code).toBe("account_not_linked");
    expect(body.error.message).toMatch(/not linked to Google Health/i);
    expect(body.error.signupUrl).toBe("https://fitbit.google.com/auth/signup");
  });

  it("refreshes an expiring token and stores the rotated session", async () => {
    mocks.readSession.mockResolvedValue(
      await sessionFrom({
        ...fitbitCredentials(),
        fitbitExpiresAt: NOW + 30,
      }),
    );
    stubFetch((url) => {
      if (url === "https://oauth2.googleapis.com/token") {
        return jsonResponse({
          access_token: "ya29.refreshed-access-token-1234567890",
          refresh_token: NEW_REFRESH_TOKEN,
          expires_in: 3_600,
        });
      }
      if (url === "https://health.googleapis.com/v4/users/me/identity") {
        return jsonResponse({ healthUserId: "111111256096816351" });
      }
      throw new Error(`Unexpected fetch: ${url}`);
    });

    const response = await connectionCheckPost(checkRequest());

    expect(response.status).toBe(200);
    const cookie = response.cookies.get(SESSION_COOKIE_NAME);
    const saved = await readSessionToken(cookie?.value);
    expect(saved?.fitbitAccessToken).toBe(
      "ya29.refreshed-access-token-1234567890",
    );
    expect(saved?.fitbitRefreshToken).toBe(NEW_REFRESH_TOKEN);
    expect(saved?.fitbitHealthUserId).toBe("111111256096816351");
  });

  it("blocks cross-origin, signed-out, demo, and not-connected requests", async () => {
    const crossOrigin = await connectionCheckPost(
      checkRequest({ ...ORIGIN_HEADERS, origin: "https://evil.example" }),
    );
    expect(crossOrigin.status).toBe(403);

    mocks.readSession.mockResolvedValue(null);
    expect((await connectionCheckPost(checkRequest())).status).toBe(401);

    mocks.readSession.mockResolvedValue({
      ...(await sessionFrom(fitbitCredentials())),
      demo: true,
    });
    expect((await connectionCheckPost(checkRequest())).status).toBe(403);

    mocks.readSession.mockResolvedValue(
      await sessionFrom(accountCredentials()),
    );
    expect((await connectionCheckPost(checkRequest())).status).toBe(401);
  });
});

describe("Removing the Fitbit connection", () => {
  function deleteRequest(provider: string) {
    return new NextRequest("https://zone2.fyi/api/auth/connections", {
      method: "DELETE",
      headers: { ...ORIGIN_HEADERS, "content-type": "application/json" },
      body: JSON.stringify({ provider }),
    });
  }

  it("clears Fitbit tokens, revokes the Google grant, and keeps the account", async () => {
    mocks.readSession.mockResolvedValue(
      await sessionFrom({ ...accountCredentials(), ...fitbitCredentials() }),
    );
    const calls = stubFetch((url) => {
      if (url === "https://oauth2.googleapis.com/revoke") {
        return jsonResponse({});
      }
      throw new Error(`Unexpected fetch: ${url}`);
    });

    const response = await connectionsDelete(deleteRequest("fitbit"));

    expect(response.status).toBe(200);
    const body = (await response.json()) as {
      ok: boolean;
      providers: { fitbit: boolean };
      keyStorage: string;
    };
    expect(body.ok).toBe(true);
    expect(body.providers.fitbit).toBe(false);

    const revokeCall = calls.find((call) => call.url.includes("/revoke"));
    expect(revokeCall).toBeDefined();
    expect(formBody(revokeCall?.init).get("token")).toBe(REFRESH_TOKEN);

    const cookie = response.cookies.get(SESSION_COOKIE_NAME);
    const saved = await readSessionToken(cookie?.value);
    expect(saved?.account?.email).toBe("sam@example.com");
    expect(saved?.fitbitAccessToken).toBeUndefined();
    expect(saved?.fitbitRefreshToken).toBeUndefined();
    expect(saved?.fitbitExpiresAt).toBeUndefined();
    expect(saved?.fitbitConnectedAt).toBeUndefined();
    expect(saved?.fitbitHealthUserId).toBeUndefined();
    expect(saved?.fitbitLegacyUserId).toBeUndefined();
  });

  it("rejects cross-origin and unknown-provider removals", async () => {
    mocks.readSession.mockResolvedValue(
      await sessionFrom({ ...accountCredentials(), ...fitbitCredentials() }),
    );

    const crossOrigin = await connectionsDelete(
      new NextRequest("https://zone2.fyi/api/auth/connections", {
        method: "DELETE",
        headers: {
          ...ORIGIN_HEADERS,
          origin: "https://evil.example",
          "content-type": "application/json",
        },
        body: JSON.stringify({ provider: "fitbit" }),
      }),
    );
    expect(crossOrigin.status).toBe(403);

    const badProvider = await connectionsDelete(deleteRequest("fitbit-ish"));
    expect(badProvider.status).toBe(400);
  });
});

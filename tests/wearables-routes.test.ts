import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";
import { GET as startGet } from "@/app/api/wearables/[provider]/oauth/start/route";
import { GET as callbackGet } from "@/app/api/wearables/[provider]/oauth/callback/route";
import {
  GET as syncGet,
  POST as syncPost,
} from "@/app/api/wearables/[provider]/sync/route";
import { POST as connectionCheckPost } from "@/app/api/wearables/[provider]/connection-check/route";
import { DELETE as connectionsDelete } from "@/app/api/auth/connections/route";
import {
  createWearableOAuthState,
  createWearableOAuthStateToken,
  readWearableOAuthStateToken,
  wearableOAuthCookieName,
  type WearableReturnTo,
} from "@/lib/wearables/oauth-state";
import type { WearableProviderId } from "@/lib/wearables/catalog";
import {
  SESSION_COOKIE_NAME,
  createSessionToken,
  readSessionToken,
  type SessionInput,
  type SessionPayload,
} from "@/lib/session";

const mocks = vi.hoisted(() => ({
  readSession: vi.fn(),
  syncConnection: vi.fn(),
  markFailure: vi.fn(),
  getSyncState: vi.fn(),
}));

vi.mock("@/lib/session-server", () => ({
  readSessionFromCookies: () => mocks.readSession(),
}));

vi.mock("@/lib/wearables/store", () => ({
  getWearableSyncState: (...args: unknown[]) => mocks.getSyncState(...args),
  deleteWearableData: vi.fn(async () => undefined),
  listWearableActivities: vi.fn(async () => []),
  listWearableWellness: vi.fn(async () => []),
  getWearableActivity: vi.fn(async () => null),
  saveWearableSyncState: vi.fn(async () => undefined),
  upsertWearableActivities: vi.fn(async () => 0),
  upsertWearableWellness: vi.fn(async () => 0),
}));

vi.mock("@/lib/wearables/sync", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/wearables/sync")>();
  return {
    ...actual,
    syncWearableConnection: (...args: unknown[]) => mocks.syncConnection(...args),
    markWearableSyncFailure: (...args: unknown[]) => mocks.markFailure(...args),
  };
});

const NOW = Math.floor(Date.now() / 1_000);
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
  "content-type": "application/json",
};

function params(provider: string) {
  return { params: Promise.resolve({ provider }) };
}

function jsonResponse(body: unknown, status = 200): Response {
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

function redirectTarget(response: Response): URL {
  const location = response.headers.get("location");
  if (!location) throw new Error("Response has no Location header.");
  return new URL(location);
}

async function sessionFrom(credentials: SessionInput): Promise<SessionPayload> {
  const token = await createSessionToken(credentials);
  const session = await readSessionToken(token);
  if (!session) throw new Error("Test session token was rejected.");
  return session;
}

function ouraCredentials(expiresAt = NOW + 3_600): SessionInput {
  return {
    account: TEST_ACCOUNT,
    wearables: {
      oura: {
        accessToken: "oura-access-token-123456",
        refreshToken: "oura-refresh-token-123456",
        expiresAt,
        connectedAt: NOW,
      },
    },
  };
}

async function pendingStateCookie(
  provider: WearableProviderId,
  returnTo: WearableReturnTo = "/settings",
): Promise<{ state: string; token: string }> {
  const state = createWearableOAuthState();
  const token = await createWearableOAuthStateToken(provider, { state, returnTo });
  return { state, token };
}

beforeEach(() => {
  vi.clearAllMocks();
  vi.stubEnv("OURA_CLIENT_ID", "oura-client-id-1234");
  vi.stubEnv("OURA_CLIENT_SECRET", "oura-client-secret-123456");
  vi.stubEnv("OURA_REDIRECT_URI", "");
  vi.stubEnv("OURA_ALLOW_LOCAL", "");
  vi.stubEnv("WHOOP_CLIENT_ID", "whoop-client-id-1234");
  vi.stubEnv("WHOOP_CLIENT_SECRET", "whoop-client-secret-123456");
  vi.stubEnv("WHOOP_ENABLED", "");
  mocks.readSession.mockReset();
  mocks.getSyncState.mockResolvedValue(null);
  mocks.syncConnection.mockResolvedValue({
    provider: "oura",
    activitiesPulled: 1,
    activitiesStored: 1,
    duplicatesSkipped: 0,
    wellnessDays: 1,
    warnings: [],
    lastSyncedAt: "2026-12-29T09:00:00.000Z",
  });
});

afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("wearable OAuth start", () => {
  it("redirects to Oura with the expected callback, scopes, and encrypted state cookie", async () => {
    mocks.readSession.mockResolvedValue(await sessionFrom({ account: TEST_ACCOUNT }));
    const request = new NextRequest(
      "https://zone2.fyi/api/wearables/oura/oauth/start?returnTo=/settings",
      { headers: ORIGIN_HEADERS },
    );
    const response = await startGet(request, params("oura"));
    expect(response.status).toBe(302);
    const target = redirectTarget(response);
    expect(`${target.origin}${target.pathname}`).toBe("https://cloud.ouraring.com/oauth/authorize");
    expect(target.searchParams.get("client_id")).toBe("oura-client-id-1234");
    expect(target.searchParams.get("redirect_uri")).toBe(
      "https://zone2.fyi/api/wearables/oura/oauth/callback",
    );
    expect(target.searchParams.get("scope")).toBe("personal daily heartrate workout");
    expect(target.searchParams.get("state")).toMatch(/^[A-Za-z0-9_-]{16,}$/);
    expect(target.toString()).not.toContain("oura-client-secret-123456");

    const cookieName = wearableOAuthCookieName("oura");
    const cookie = response.cookies.get(cookieName);
    expect(cookie?.value).toBeTruthy();
    const setCookie = response.headers.get("set-cookie") ?? "";
    expect(setCookie).toContain("HttpOnly");
    expect(setCookie).toContain("Path=/api/wearables/oura/oauth");
    const pending = await readWearableOAuthStateToken("oura", cookie?.value);
    expect(pending?.state).toBe(target.searchParams.get("state"));
  });

  it("returns clear reasons for unknown provider, demo, no account, and WHOOP flag off", async () => {
    const unknown = await startGet(
      new NextRequest("https://zone2.fyi/api/wearables/nope/oauth/start"),
      params("nope"),
    );
    expect(unknown.status).toBe(303);
    expect(redirectTarget(unknown).pathname).toBe("/settings");

    const request = new NextRequest("https://zone2.fyi/api/wearables/whoop/oauth/start", {
      headers: ORIGIN_HEADERS,
    });
    mocks.readSession.mockResolvedValue(await sessionFrom({ account: TEST_ACCOUNT }));
    const whoopOff = await startGet(request, params("whoop"));
    expect(whoopOff.status).toBe(303);
    expect(redirectTarget(whoopOff).searchParams.get("whoop")).toBe("error");
    expect(redirectTarget(whoopOff).searchParams.get("reason")).toBe("config");

    mocks.readSession.mockResolvedValue({ ...(await sessionFrom({ account: TEST_ACCOUNT })), demo: true });
    const demo = await startGet(
      new NextRequest("https://zone2.fyi/api/wearables/oura/oauth/start?returnTo=/onboarding", {
        headers: ORIGIN_HEADERS,
      }),
      params("oura"),
    );
    const demoUrl = redirectTarget(demo);
    expect(demoUrl.pathname).toBe("/onboarding");
    expect(demoUrl.searchParams.get("reason")).toBe("demo");
    expect(demoUrl.searchParams.get("step")).toBe("wearable");

    mocks.readSession.mockResolvedValue(await sessionFrom({ wearables: ouraCredentials().wearables }));
    const noAccount = await startGet(
      new NextRequest("https://zone2.fyi/api/wearables/oura/oauth/start", { headers: ORIGIN_HEADERS }),
      params("oura"),
    );
    expect(redirectTarget(noAccount).searchParams.get("reason")).toBe("account");
  });
});

describe("wearable OAuth callback", () => {
  const CALLBACK_URL = "https://zone2.fyi/api/wearables/oura/oauth/callback";

  function callbackRequest(query: string, cookie?: string): NextRequest {
    const headers = new Headers(ORIGIN_HEADERS);
    if (cookie) headers.set("cookie", cookie);
    return new NextRequest(`${CALLBACK_URL}?${query}`, { headers });
  }

  it("exchanges the code, saves encrypted-session tokens, and returns to Settings", async () => {
    mocks.readSession.mockResolvedValue(await sessionFrom({ account: TEST_ACCOUNT }));
    const pending = await pendingStateCookie("oura");
    stubFetch((url) => {
      if (url.toString() === "https://api.ouraring.com/oauth/token") {
        return jsonResponse({
          access_token: "oura-new-access-token-123456",
          refresh_token: "oura-new-refresh-token-123456",
          expires_in: 86_400,
          scope: "personal daily heartrate workout",
        });
      }
      return jsonResponse({});
    });
    const response = await callbackGet(
      callbackRequest(
        `code=code-123&state=${encodeURIComponent(pending.state)}&scope=${encodeURIComponent("personal daily heartrate workout")}`,
        `${wearableOAuthCookieName("oura")}=${pending.token}`,
      ),
      params("oura"),
    );
    expect(response.status).toBe(303);
    const target = redirectTarget(response);
    expect(target.pathname).toBe("/settings");
    expect(target.searchParams.get("oura")).toBe("connected");
    // The pending state cookie is cleared.
    expect(response.cookies.get(wearableOAuthCookieName("oura"))?.value).toBe("");

    const saved = await readSessionToken(response.cookies.get(SESSION_COOKIE_NAME)?.value);
    expect(saved?.account?.email).toBe("sam@example.com");
    expect(saved?.wearables?.oura?.accessToken).toBe("oura-new-access-token-123456");
    expect(saved?.wearables?.oura?.refreshToken).toBe("oura-new-refresh-token-123456");
    expect(saved?.wearables?.oura?.expiresAt).toBeGreaterThan(NOW);
    expect(saved?.wearables?.oura?.connectedAt).toBeGreaterThanOrEqual(NOW);
  });

  it("rejects a scope mismatch, a bad state, and a cancelled sign-in", async () => {
    mocks.readSession.mockResolvedValue(await sessionFrom({ account: TEST_ACCOUNT }));
    const pending = await pendingStateCookie("oura");
    stubFetch(() =>
      jsonResponse({
        access_token: "oura-new-access-token-123456",
        refresh_token: "oura-new-refresh-token-123456",
        expires_in: 86_400,
        scope: "personal daily",
      }),
    );
    const scope = await callbackGet(
      callbackRequest(
        `code=code-123&state=${encodeURIComponent(pending.state)}`,
        `${wearableOAuthCookieName("oura")}=${pending.token}`,
      ),
      params("oura"),
    );
    const scopeUrl = redirectTarget(scope);
    expect(scopeUrl.searchParams.get("oura")).toBe("error");
    expect(scopeUrl.searchParams.get("reason")).toBe("scope");
    expect(scope.cookies.get(SESSION_COOKIE_NAME)).toBeUndefined();

    const badState = await callbackGet(
      callbackRequest(
        "code=code-123&state=wrong-state-1234567890",
        `${wearableOAuthCookieName("oura")}=${pending.token}`,
      ),
      params("oura"),
    );
    expect(redirectTarget(badState).searchParams.get("reason")).toBe("state");
    expect(badState.cookies.get(SESSION_COOKIE_NAME)).toBeUndefined();

    const denied = await callbackGet(
      callbackRequest("error=access_denied", `${wearableOAuthCookieName("oura")}=${pending.token}`),
      params("oura"),
    );
    expect(redirectTarget(denied).searchParams.get("reason")).toBe("denied");
  });
});

describe("wearable sync route", () => {
  it("pulls data for the connected provider and returns the result", async () => {
    mocks.readSession.mockResolvedValue(await sessionFrom(ouraCredentials()));
    const request = new NextRequest("https://zone2.fyi/api/wearables/oura/sync", {
      method: "POST",
      headers: ORIGIN_HEADERS,
      body: "{}",
    });
    const response = await syncPost(request, params("oura"));
    expect(response.status).toBe(200);
    const body = (await response.json()) as Record<string, unknown>;
    expect(body).toMatchObject({
      ok: true,
      provider: "oura",
      activitiesStored: 1,
      duplicatesSkipped: 0,
      wellnessDays: 1,
    });
    expect(mocks.syncConnection).toHaveBeenCalledWith(
      expect.objectContaining({
        accountId: TEST_ACCOUNT.id,
        provider: "oura",
        accessToken: "oura-access-token-123456",
      }),
    );
  });

  it("refreshes an expiring token on sync and stores the new session cookie", async () => {
    vi.stubEnv("OURA_CLIENT_ID", "oura-client-id-1234");
    vi.stubEnv("OURA_CLIENT_SECRET", "oura-client-secret-123456");
    mocks.readSession.mockResolvedValue(await sessionFrom(ouraCredentials(NOW + 30)));
    stubFetch((url) => {
      if (url.toString() === "https://api.ouraring.com/oauth/token") {
        return jsonResponse({
          access_token: "oura-refreshed-access-token-123456",
          refresh_token: "oura-refreshed-refresh-token-123456",
          expires_in: 86_400,
        });
      }
      return jsonResponse({});
    });
    const response = await syncPost(
      new NextRequest("https://zone2.fyi/api/wearables/oura/sync", {
        method: "POST",
        headers: ORIGIN_HEADERS,
        body: "{}",
      }),
      params("oura"),
    );
    expect(response.status).toBe(200);
    expect(mocks.syncConnection).toHaveBeenCalledWith(
      expect.objectContaining({ accessToken: "oura-refreshed-access-token-123456" }),
    );
    const saved = await readSessionToken(response.cookies.get(SESSION_COOKIE_NAME)?.value);
    expect(saved?.wearables?.oura?.refreshToken).toBe("oura-refreshed-refresh-token-123456");
  });

  it("rejects cross-origin, signed-out, not-connected, and demo requests", async () => {
    const crossOrigin = await syncPost(
      new NextRequest("https://zone2.fyi/api/wearables/oura/sync", {
        method: "POST",
        headers: { ...ORIGIN_HEADERS, origin: "https://evil.example" },
        body: "{}",
      }),
      params("oura"),
    );
    expect(crossOrigin.status).toBe(403);

    mocks.readSession.mockResolvedValue(null);
    expect(
      (await syncPost(
        new NextRequest("https://zone2.fyi/api/wearables/oura/sync", {
          method: "POST",
          headers: ORIGIN_HEADERS,
          body: "{}",
        }),
        params("oura"),
      )).status,
    ).toBe(401);

    mocks.readSession.mockResolvedValue(await sessionFrom({ account: TEST_ACCOUNT }));
    const notConnected = await syncPost(
      new NextRequest("https://zone2.fyi/api/wearables/oura/sync", {
        method: "POST",
        headers: ORIGIN_HEADERS,
        body: "{}",
      }),
      params("oura"),
    );
    expect(notConnected.status).toBe(409);

    mocks.readSession.mockResolvedValue({ ...(await sessionFrom(ouraCredentials())), demo: true });
    const demo = await syncPost(
      new NextRequest("https://zone2.fyi/api/wearables/oura/sync", {
        method: "POST",
        headers: ORIGIN_HEADERS,
        body: "{}",
      }),
      params("oura"),
    );
    expect(demo.status).toBe(403);
  });

  it("maps provider failures to a safe message and records the failed attempt", async () => {
    const { WearableApiError } = await import("@/lib/wearables/errors");
    mocks.readSession.mockResolvedValue(await sessionFrom(ouraCredentials()));
    mocks.syncConnection.mockRejectedValue(new WearableApiError("timeout"));
    const response = await syncPost(
      new NextRequest("https://zone2.fyi/api/wearables/oura/sync", {
        method: "POST",
        headers: ORIGIN_HEADERS,
        body: "{}",
      }),
      params("oura"),
    );
    expect(response.status).toBe(504);
    const body = (await response.json()) as { error: { code: string; message: string } };
    expect(body.error.message).toMatch(/took too long/i);
    expect(mocks.markFailure).toHaveBeenCalledWith(
      TEST_ACCOUNT.id,
      "oura",
      expect.any(String),
    );
  });

  it("returns last sync status from GET", async () => {
    mocks.readSession.mockResolvedValue(await sessionFrom(ouraCredentials()));
    mocks.getSyncState.mockResolvedValue({
      provider: "oura",
      lastSyncedAt: "2026-12-29T09:00:00.000Z",
      lastAttemptAt: "2026-12-29T09:00:00.000Z",
      lastStatus: "ok",
      lastError: null,
      activitiesSynced: 3,
      wellnessSynced: 5,
      skippedDuplicates: 1,
    });
    const response = await syncGet(
      new NextRequest("https://zone2.fyi/api/wearables/oura/sync"),
      params("oura"),
    );
    expect(response.status).toBe(200);
    const body = (await response.json()) as Record<string, unknown>;
    expect(body).toMatchObject({
      ok: true,
      provider: "oura",
      connected: true,
      storageReady: true,
      lastSyncedAt: "2026-12-29T09:00:00.000Z",
      activitiesSynced: 3,
      wellnessSynced: 5,
      skippedDuplicates: 1,
    });
  });
});

describe("wearable connection check", () => {
  it("confirms the token with a light read and returns a short message", async () => {
    mocks.readSession.mockResolvedValue(await sessionFrom(ouraCredentials()));
    stubFetch((url) => {
      expect(url.toString()).toContain("api.ouraring.com/v2/usercollection/personal_info");
      return jsonResponse({ id: "oura-user-1" });
    });
    const response = await connectionCheckPost(
      new NextRequest("https://zone2.fyi/api/wearables/oura/connection-check", {
        method: "POST",
        headers: ORIGIN_HEADERS,
      }),
      params("oura"),
    );
    expect(response.status).toBe(200);
    const body = (await response.json()) as { ok: boolean; message: string };
    expect(body).toEqual({ ok: true, message: "Oura is connected." });
  });

  it("asks to reconnect when the provider rejects the token", async () => {
    mocks.readSession.mockResolvedValue(await sessionFrom(ouraCredentials()));
    stubFetch(() => jsonResponse({ detail: "unauthorized" }, 401));
    const response = await connectionCheckPost(
      new NextRequest("https://zone2.fyi/api/wearables/oura/connection-check", {
        method: "POST",
        headers: ORIGIN_HEADERS,
      }),
      params("oura"),
    );
    expect(response.status).toBe(401);
    const body = (await response.json()) as { error: { code: string } };
    expect(body.error.code).toBe("oura_reauth_required");
  });
});

describe("removing a wearable connection", () => {
  it("clears the provider tokens and keeps the account and other connections", async () => {
    mocks.readSession.mockResolvedValue(
      await sessionFrom({
        account: TEST_ACCOUNT,
        wearables: {
          oura: {
            accessToken: "oura-access-token-123456",
            refreshToken: "oura-refresh-token-123456",
            expiresAt: NOW + 3_600,
            connectedAt: NOW,
          },
          polar: {
            accessToken: "polar-access-token-123456",
            refreshToken: "polar-refresh-token-123456",
            expiresAt: NOW + 3_600,
            connectedAt: NOW,
            userId: "polar-user-1",
          },
        },
      }),
    );
    stubFetch(() => jsonResponse({}, 204));
    const response = await connectionsDelete(
      new NextRequest("https://zone2.fyi/api/auth/connections", {
        method: "DELETE",
        headers: ORIGIN_HEADERS,
        body: JSON.stringify({ provider: "oura" }),
      }),
    );
    expect(response.status).toBe(200);
    const body = (await response.json()) as { ok: boolean; providers: Record<string, boolean> };
    expect(body.ok).toBe(true);
    expect(body.providers.oura).toBe(false);
    expect(body.providers.polar).toBe(true);
    const saved = await readSessionToken(response.cookies.get(SESSION_COOKIE_NAME)?.value);
    expect(saved?.account?.email).toBe("sam@example.com");
    expect(saved?.wearables?.oura).toBeUndefined();
    expect(saved?.wearables?.polar?.accessToken).toBe("polar-access-token-123456");
  });
});

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";
import { GET as startGet } from "@/app/api/coros/oauth/start/route";
import { GET as callbackGet } from "@/app/api/coros/oauth/callback/route";
import { POST as connectionCheckPost } from "@/app/api/coros/connection-check/route";
import { POST as workoutsPost } from "@/app/api/coros/workouts/route";
import { GET as intervalsGet } from "@/app/api/intervals/[...path]/route";
import { DELETE as connectionsDelete } from "@/app/api/auth/connections/route";
import {
  COROS_OAUTH_COOKIE,
  createCorosOAuthStateToken,
  readCorosOAuthStateToken,
} from "@/lib/coros/oauth-state";
import { callCorosTool, clearCorosToolCache } from "@/lib/coros/client";
import {
  fetchPublicActivities,
  fetchPublicWellness,
} from "@/lib/public-api/data";
import { clearCorosReadCaches } from "@/lib/coros/proxy";
import {
  SESSION_COOKIE_NAME,
  createSessionToken,
  readSessionToken,
  sessionCredentials,
  type SessionInput,
  type SessionPayload,
} from "@/lib/session";

const mocks = vi.hoisted(() => ({ readSession: vi.fn() }));

vi.mock("@/lib/session-server", () => ({
  readSessionFromCookies: () => mocks.readSession(),
}));

const NOW = Math.floor(Date.now() / 1_000);
const MCP_URL = "https://mcpus.coros.com/mcp";
const TOKEN_ENDPOINT = "https://mcpus.coros.com/oauth/token";
const REVOCATION_ENDPOINT = "https://mcpus.coros.com/oauth/revoke";
const ACCESS_TOKEN = "coros-access-token-1234567890";
const REFRESH_TOKEN = "coros-refresh-token-1234567890";
const ROTATED_ACCESS_TOKEN = "coros-rotated-access-token-1234567890";
const ROTATED_REFRESH_TOKEN = "coros-rotated-refresh-token-1234567890";
const CLIENT_ID = "coros-client-abc123";
const CALLBACK_URL = "https://zone2.fyi/api/coros/oauth/callback";
const SCOPE = "openid mcp.tools offline_access";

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

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

function jsonRpc(id: unknown, result: unknown): Response {
  return json({ jsonrpc: "2.0", id, result });
}

async function sessionFrom(credentials: SessionInput): Promise<SessionPayload> {
  const token = await createSessionToken(credentials);
  const session = await readSessionToken(token);
  if (!session) throw new Error("Test session token was rejected.");
  return session;
}

function accountCredentials(): SessionInput {
  return { account: TEST_ACCOUNT };
}

function corosCredentials(
  overrides: Partial<SessionInput> = {},
): SessionInput {
  return {
    corosAccessToken: ACCESS_TOKEN,
    corosRefreshToken: REFRESH_TOKEN,
    corosExpiresAt: NOW + 2_000_000,
    corosConnectedAt: NOW,
    corosClientId: CLIENT_ID,
    corosMcpUrl: MCP_URL,
    corosTokenEndpoint: TOKEN_ENDPOINT,
    corosResource: MCP_URL,
    corosRevocationEndpoint: REVOCATION_ENDPOINT,
    corosScope: SCOPE,
    ...overrides,
  };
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

function utcDay(offsetDays: number): string {
  return new Date(Date.now() + offsetDays * 86_400_000).toISOString().slice(0, 10);
}

function compact(date: string): string {
  return date.replace(/-/g, "");
}

/* -------------------------------------------------------------------------- */
/* MCP mock                                                                   */
/* -------------------------------------------------------------------------- */

type ToolHandler =
  | string
  | Record<string, unknown>
  | { isError: true; text: string }
  | { status: number; text?: string };

function mcpFetch(handlers: Record<string, ToolHandler>) {
  const toolCalls: { name: string; args: Record<string, unknown> }[] = [];
  const fetchImpl = vi.fn(
    async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      expect(url).toBe(MCP_URL);
      const headers = new Headers(init?.headers);
      expect(headers.get("authorization")).toMatch(/^Bearer /);
      const body = JSON.parse(String(init?.body)) as {
        id: number;
        method: string;
        params: { name?: string; arguments?: Record<string, unknown> };
      };
      if (body.method === "tools/list") {
        return jsonRpc(body.id, {
          tools: Object.keys(handlers).map((name) => ({ name: `coros__${name}` })),
        });
      }
      if (body.method === "tools/call") {
        const name = String(body.params.name).replace(/^coros__/, "");
        const args = body.params.arguments ?? {};
        toolCalls.push({ name, args });
        const handler = handlers[name];
        if (handler === undefined) {
          return json({ error: { code: -32601, message: "Method not found" } });
        }
        if (typeof handler === "object" && "isError" in handler) {
          return jsonRpc(body.id, {
            isError: true,
            content: [{ type: "text", text: handler.text }],
          });
        }
        if (typeof handler === "object" && "status" in handler) {
          return new Response(
            typeof handler.text === "string" ? handler.text : "",
            { status: Number(handler.status) },
          );
        }
        const text =
          typeof handler === "string" ? handler : JSON.stringify(handler);
        return jsonRpc(body.id, { content: [{ type: "text", text }] });
      }
      throw new Error(`Unexpected MCP method ${body.method}`);
    },
  );
  return { fetchImpl, toolCalls };
}

/* -------------------------------------------------------------------------- */
/* OAuth discovery mock                                                       */
/* -------------------------------------------------------------------------- */

function oauthServerFetch(options: {
  mcpUrl: string;
  issuer: string;
  registrationStatus?: number;
  discoveryStatus?: number;
}) {
  const { mcpUrl, issuer, registrationStatus = 201, discoveryStatus = 200 } =
    options;
  const origin = new URL(mcpUrl).origin;
  return stubFetch((url) => {
    if (url === `${origin}/.well-known/oauth-protected-resource/mcp`) {
      if (discoveryStatus !== 200) return json({}, discoveryStatus);
      return json({
        resource: mcpUrl,
        authorization_servers: [issuer],
        scopes_supported: ["openid", "mcp.tools", "offline_access"],
      });
    }
    if (url === `${issuer.replace(/\/$/, "")}/.well-known/oauth-authorization-server`) {
      return json({
        issuer,
        authorization_endpoint: `${issuer}/oauth/authorize`,
        token_endpoint: `${issuer}/oauth/token`,
        revocation_endpoint: `${issuer}/oauth/revoke`,
        registration_endpoint: `${issuer}/oauth/register`,
        response_types_supported: ["code"],
        grant_types_supported: ["authorization_code", "refresh_token"],
        code_challenge_methods_supported: ["S256"],
        token_endpoint_auth_methods_supported: ["none"],
      });
    }
    if (url === `${issuer}/oauth/register`) {
      if (registrationStatus !== 201) return json({}, registrationStatus);
      return json({ client_id: CLIENT_ID }, 201);
    }
    if (url === `${issuer}/oauth/token`) {
      return json({
        access_token: ACCESS_TOKEN,
        refresh_token: REFRESH_TOKEN,
        expires_in: 2_592_000,
        scope: SCOPE,
        token_type: "Bearer",
      });
    }
    if (url === `${issuer}/oauth/revoke`) {
      return json({ ok: true });
    }
    return json({ error: "not_found" }, 404);
  });
}

beforeEach(() => {
  vi.stubEnv("COROS_REDIRECT_URI", "");
  vi.stubEnv("COROS_ALLOW_LOCAL", "");
  mocks.readSession.mockReset();
  clearCorosToolCache();
});

afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  vi.useRealTimers();
  clearCorosToolCache();
  clearCorosReadCaches();
});

/* -------------------------------------------------------------------------- */
/* OAuth start                                                                */
/* -------------------------------------------------------------------------- */

describe("COROS OAuth start", () => {
  it("registers a public client and redirects to COROS with PKCE and a pending cookie", async () => {
    mocks.readSession.mockResolvedValue(
      await sessionFrom(accountCredentials()),
    );
    const calls = oauthServerFetch({
      mcpUrl: "https://mcp.coros.com/mcp",
      issuer: "https://mcpus.coros.com",
    });

    const response = await startGet(
      new NextRequest("https://zone2.fyi/api/coros/oauth/start", {
        headers: ORIGIN_HEADERS,
      }),
    );

    expect(response.status).toBe(302);
    const target = redirectTarget(response);
    expect(`${target.origin}${target.pathname}`).toBe(
      "https://mcpus.coros.com/oauth/authorize",
    );
    expect(target.searchParams.get("response_type")).toBe("code");
    expect(target.searchParams.get("client_id")).toBe(CLIENT_ID);
    expect(target.searchParams.get("redirect_uri")).toBe(CALLBACK_URL);
    expect(target.searchParams.get("scope")).toBe(SCOPE);
    // The gateway MCP URL stays the resource indicator for default discovery.
    expect(target.searchParams.get("resource")).toBe(
      "https://mcp.coros.com/mcp",
    );
    expect(target.searchParams.get("code_challenge_method")).toBe("S256");
    expect(target.searchParams.get("code_challenge")).toMatch(
      /^[A-Za-z0-9_-]{43}$/,
    );
    expect(target.searchParams.get("state")).toMatch(/^[A-Za-z0-9_-]{16,}$/);
    expect(target.toString()).not.toContain("client_secret");

    const cookie = response.cookies.get(COROS_OAUTH_COOKIE);
    expect(cookie?.value).toBeTruthy();
    expect(response.headers.get("set-cookie")).toContain("HttpOnly");
    expect(response.headers.get("set-cookie")).toContain("Path=/api/coros/oauth");
    const pending = await readCorosOAuthStateToken(cookie?.value);
    expect(pending).toMatchObject({
      state: target.searchParams.get("state"),
      returnTo: "/settings",
      clientId: CLIENT_ID,
      mcpUrl: "https://mcp.coros.com/mcp",
      resource: "https://mcp.coros.com/mcp",
      tokenEndpoint: TOKEN_ENDPOINT,
      revocationEndpoint: REVOCATION_ENDPOINT,
      redirectUri: CALLBACK_URL,
      scope: SCOPE,
    });
    expect(pending?.verifier).toMatch(/^[A-Za-z0-9_-]{43,128}$/);

    const registration = calls.find(
      (call) => call.url === "https://mcpus.coros.com/oauth/register",
    );
    const registrationBody = JSON.parse(
      String(registration?.init?.body),
    ) as Record<string, unknown>;
    expect(registrationBody.redirect_uris).toEqual([CALLBACK_URL]);
    expect(registrationBody.token_endpoint_auth_method).toBe("none");
  });

  it("discovers a regional COROS endpoint and keeps the onboarding return path", async () => {
    mocks.readSession.mockResolvedValue(
      await sessionFrom(accountCredentials()),
    );
    const calls = oauthServerFetch({
      mcpUrl: "https://mcpeu.coros.com/mcp",
      issuer: "https://mcpeu.coros.com",
    });

    const response = await startGet(
      new NextRequest(
        "https://zone2.fyi/api/coros/oauth/start?region=eu&returnTo=/onboarding",
        { headers: ORIGIN_HEADERS },
      ),
    );

    expect(response.status).toBe(302);
    const target = redirectTarget(response);
    expect(`${target.origin}${target.pathname}`).toBe(
      "https://mcpeu.coros.com/oauth/authorize",
    );
    expect(target.searchParams.get("resource")).toBe(
      "https://mcpeu.coros.com/mcp",
    );
    expect(
      calls.some((call) =>
        call.url.startsWith("https://mcpeu.coros.com/.well-known/"),
      ),
    ).toBe(true);
    const pending = await readCorosOAuthStateToken(
      response.cookies.get(COROS_OAUTH_COOKIE)?.value,
    );
    expect(pending).toMatchObject({
      returnTo: "/onboarding",
      mcpUrl: "https://mcpeu.coros.com/mcp",
      resource: "https://mcpeu.coros.com/mcp",
      tokenEndpoint: "https://mcpeu.coros.com/oauth/token",
      revocationEndpoint: "https://mcpeu.coros.com/oauth/revoke",
    });
  });

  it("sends signed-out, demo, missing-account, discovery, registration, and rate-limit errors to clear reasons", async () => {
    const request = new Request("https://zone2.fyi/api/coros/oauth/start", {
      headers: ORIGIN_HEADERS,
    });

    mocks.readSession.mockResolvedValue(null);
    const signedOut = await startGet(new NextRequest(request));
    expect(signedOut.status).toBe(303);
    expect(redirectTarget(signedOut).pathname).toBe("/");

    mocks.readSession.mockResolvedValue({
      ...(await sessionFrom(accountCredentials())),
      demo: true,
    });
    const demo = await startGet(new NextRequest(request));
    expect(redirectTarget(demo).searchParams.get("reason")).toBe("demo");

    mocks.readSession.mockResolvedValue(
      await sessionFrom({
        apiKey: "test-api-key-123456",
        athleteId: "i12345",
      }),
    );
    const noAccount = await startGet(new NextRequest(request));
    const noAccountUrl = redirectTarget(noAccount);
    expect(noAccountUrl.pathname).toBe("/settings");
    expect(noAccountUrl.searchParams.get("coros")).toBe("error");
    expect(noAccountUrl.searchParams.get("reason")).toBe("account");
    expect(noAccount.cookies.get(COROS_OAUTH_COOKIE)).toBeUndefined();

    mocks.readSession.mockResolvedValue(
      await sessionFrom(accountCredentials()),
    );
    oauthServerFetch({
      mcpUrl: "https://mcp.coros.com/mcp",
      issuer: "https://mcpus.coros.com",
      discoveryStatus: 404,
    });
    const discoveryDown = await startGet(new NextRequest(request));
    const discoveryUrl = redirectTarget(discoveryDown);
    expect(discoveryUrl.searchParams.get("coros")).toBe("error");
    expect(discoveryUrl.searchParams.get("reason")).toBe("discovery");
    expect(discoveryDown.cookies.get(COROS_OAUTH_COOKIE)).toBeUndefined();

    oauthServerFetch({
      mcpUrl: "https://mcp.coros.com/mcp",
      issuer: "https://mcpus.coros.com",
      registrationStatus: 400,
    });
    const registrationDown = await startGet(
      new NextRequest(
        "https://zone2.fyi/api/coros/oauth/start?returnTo=/onboarding",
        { headers: ORIGIN_HEADERS },
      ),
    );
    const registrationUrl = redirectTarget(registrationDown);
    expect(registrationUrl.pathname).toBe("/onboarding");
    expect(registrationUrl.searchParams.get("reason")).toBe("registration");
    expect(registrationUrl.searchParams.get("step")).toBe("wearable");

    oauthServerFetch({
      mcpUrl: "https://mcp.coros.com/mcp",
      issuer: "https://mcpus.coros.com",
    });
    const first = await startGet(new NextRequest(request));
    expect(first.status).toBe(302);
    let last = first;
    for (let attempt = 0; attempt < 30 && last.status === 302; attempt += 1) {
      last = await startGet(new NextRequest(request));
    }
    const limited = redirectTarget(last);
    expect(limited.searchParams.get("coros")).toBe("error");
    expect(limited.searchParams.get("reason")).toBe("rate");
  });
});

/* -------------------------------------------------------------------------- */
/* OAuth callback                                                             */
/* -------------------------------------------------------------------------- */

async function pendingState(overrides: Record<string, unknown> = {}) {
  const state = "state-value-1234567890abcdef";
  const token = await createCorosOAuthStateToken({
    state,
    verifier: "verifier-abcdefghijklmnopqrstuvwxyz0123456789ABCDEFG",
    returnTo: "/settings",
    clientId: CLIENT_ID,
    mcpUrl: MCP_URL,
    resource: MCP_URL,
    tokenEndpoint: TOKEN_ENDPOINT,
    revocationEndpoint: REVOCATION_ENDPOINT,
    redirectUri: CALLBACK_URL,
    scope: SCOPE,
    ...overrides,
  });
  return { state, token };
}

function callbackRequest(query: string, cookie?: string): NextRequest {
  const headers = new Headers(ORIGIN_HEADERS);
  if (cookie) headers.set("cookie", cookie);
  return new NextRequest(
    `https://zone2.fyi/api/coros/oauth/callback?${query}`,
    { headers },
  );
}

describe("COROS OAuth callback", () => {
  it("exchanges the code with PKCE, stores the session, and lands on Settings", async () => {
    mocks.readSession.mockResolvedValue(
      await sessionFrom(accountCredentials()),
    );
    const pending = await pendingState();
    const calls = stubFetch((url, init) => {
      if (url === TOKEN_ENDPOINT) {
        return json({
          access_token: ACCESS_TOKEN,
          refresh_token: REFRESH_TOKEN,
          expires_in: 2_592_000,
          scope: SCOPE,
          token_type: "Bearer",
        });
      }
      throw new Error(`Unexpected fetch: ${url} ${init?.method ?? "GET"}`);
    });

    const response = await callbackGet(
      callbackRequest(
        `code=auth-code-123&state=${encodeURIComponent(pending.state)}`,
        `${COROS_OAUTH_COOKIE}=${pending.token}`,
      ),
    );

    expect(response.status).toBe(303);
    const location = redirectTarget(response);
    expect(`${location.origin}${location.pathname}`).toBe(
      "https://zone2.fyi/settings",
    );
    expect(location.searchParams.get("coros")).toBe("connected");

    const exchange = calls.find((call) => call.url === TOKEN_ENDPOINT);
    const form = formBody(exchange?.init);
    expect(form.get("grant_type")).toBe("authorization_code");
    expect(form.get("code")).toBe("auth-code-123");
    expect(form.get("redirect_uri")).toBe(CALLBACK_URL);
    expect(form.get("client_id")).toBe(CLIENT_ID);
    expect(form.get("code_verifier")).toBe(
      "verifier-abcdefghijklmnopqrstuvwxyz0123456789ABCDEFG",
    );
    expect(form.get("resource")).toBe(MCP_URL);

    const saved = await readSessionToken(
      response.cookies.get(SESSION_COOKIE_NAME)?.value,
    );
    expect(saved).toMatchObject({
      account: expect.objectContaining({ email: "sam@example.com" }),
      corosAccessToken: ACCESS_TOKEN,
      corosRefreshToken: REFRESH_TOKEN,
      corosClientId: CLIENT_ID,
      corosMcpUrl: MCP_URL,
      corosTokenEndpoint: TOKEN_ENDPOINT,
      corosResource: MCP_URL,
      corosRevocationEndpoint: REVOCATION_ENDPOINT,
      corosScope: SCOPE,
    });
    expect(saved?.corosExpiresAt).toBeGreaterThan(NOW + 2_500_000);
    expect(response.cookies.get(COROS_OAUTH_COOKIE)?.value).toBe("");
  });

  it("returns to the onboarding wearable step", async () => {
    mocks.readSession.mockResolvedValue(
      await sessionFrom(accountCredentials()),
    );
    const pending = await pendingState({ returnTo: "/onboarding" });
    stubFetch((url) => {
      if (url === TOKEN_ENDPOINT) {
        return json({
          access_token: ACCESS_TOKEN,
          refresh_token: REFRESH_TOKEN,
          expires_in: 2_592_000,
          scope: SCOPE,
        });
      }
      throw new Error(`Unexpected fetch: ${url}`);
    });

    const response = await callbackGet(
      callbackRequest(
        `code=auth-code-123&state=${encodeURIComponent(pending.state)}`,
        `${COROS_OAUTH_COOKIE}=${pending.token}`,
      ),
    );

    const location = redirectTarget(response);
    expect(location.pathname).toBe("/onboarding");
    expect(location.searchParams.get("coros")).toBe("connected");
    // The onboarding step and wearable choice are applied by the page.
    expect(location.searchParams.get("step")).toBe("wearable");
  });

  it("rejects missing state, denied consent, missing refresh tokens, and missing scopes", async () => {
    mocks.readSession.mockResolvedValue(
      await sessionFrom(accountCredentials()),
    );
    const pending = await pendingState();

    const stateMismatch = await callbackGet(
      callbackRequest(
        `code=auth-code-123&state=wrong-state`,
        `${COROS_OAUTH_COOKIE}=${pending.token}`,
      ),
    );
    expect(redirectTarget(stateMismatch).searchParams.get("reason")).toBe("state");
    expect(stateMismatch.cookies.get(SESSION_COOKIE_NAME)).toBeUndefined();

    const noCookie = await callbackGet(
      callbackRequest(`code=auth-code-123&state=${pending.state}`),
    );
    expect(redirectTarget(noCookie).searchParams.get("reason")).toBe("state");

    const denied = await callbackGet(
      callbackRequest(
        `error=access_denied&state=${pending.state}`,
        `${COROS_OAUTH_COOKIE}=${pending.token}`,
      ),
    );
    expect(redirectTarget(denied).searchParams.get("reason")).toBe("denied");

    const revokedTokens: string[] = [];
    stubFetch((url, init) => {
      if (url === TOKEN_ENDPOINT) {
        return json({
          access_token: ACCESS_TOKEN,
          expires_in: 2_592_000,
          scope: SCOPE,
        });
      }
      if (url === REVOCATION_ENDPOINT) {
        revokedTokens.push(formBody(init).get("token") ?? "");
        return json({ ok: true });
      }
      throw new Error(`Unexpected fetch: ${url}`);
    });
    const noRefresh = await callbackGet(
      callbackRequest(
        `code=auth-code-123&state=${encodeURIComponent(pending.state)}`,
        `${COROS_OAUTH_COOKIE}=${pending.token}`,
      ),
    );
    expect(redirectTarget(noRefresh).searchParams.get("reason")).toBe("token");
    expect(noRefresh.cookies.get(SESSION_COOKIE_NAME)).toBeUndefined();
    expect(revokedTokens).toEqual([ACCESS_TOKEN]);

    stubFetch((url, init) => {
      if (url === TOKEN_ENDPOINT) {
        return json({
          access_token: ACCESS_TOKEN,
          refresh_token: REFRESH_TOKEN,
          expires_in: 2_592_000,
          scope: "openid mcp.tools",
        });
      }
      if (url === REVOCATION_ENDPOINT) {
        revokedTokens.push(formBody(init).get("token") ?? "");
        return json({ ok: true });
      }
      throw new Error(`Unexpected fetch: ${url}`);
    });
    const missingScope = await callbackGet(
      callbackRequest(
        `code=auth-code-123&state=${encodeURIComponent(pending.state)}`,
        `${COROS_OAUTH_COOKIE}=${pending.token}`,
      ),
    );
    expect(redirectTarget(missingScope).searchParams.get("reason")).toBe("scope");
    expect(missingScope.cookies.get(SESSION_COOKIE_NAME)).toBeUndefined();
    expect(revokedTokens).toEqual([ACCESS_TOKEN, REFRESH_TOKEN]);

    mocks.readSession.mockResolvedValue(null);
    const signedOut = await callbackGet(
      callbackRequest(
        `code=auth-code-123&state=${encodeURIComponent(pending.state)}`,
        `${COROS_OAUTH_COOKIE}=${pending.token}`,
      ),
    );
    expect(redirectTarget(signedOut).searchParams.get("reason")).toBe("state");
  });
});

/* -------------------------------------------------------------------------- */
/* Connection check                                                           */
/* -------------------------------------------------------------------------- */

describe("COROS connection check", () => {
  function checkRequest(headers: Record<string, string> = ORIGIN_HEADERS) {
    return new NextRequest("https://zone2.fyi/api/coros/connection-check", {
      method: "POST",
      headers,
    });
  }

  it("calls queryUserInfo through COROS MCP and reports the connection", async () => {
    mocks.readSession.mockResolvedValue(
      await sessionFrom({ ...accountCredentials(), ...corosCredentials() }),
    );
    const { fetchImpl, toolCalls } = mcpFetch({
      queryUserInfo: "Name: Sam Lee",
    });
    vi.stubGlobal("fetch", fetchImpl);

    const response = await connectionCheckPost(checkRequest());

    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({
      ok: true,
      message: "COROS is connected.",
    });
    expect(toolCalls).toEqual([{ name: "queryUserInfo", args: {} }]);
    expect(response.cookies.get(SESSION_COOKIE_NAME)).toBeUndefined();
  });

  it("refreshes an expiring token once and stores the rotated session", async () => {
    mocks.readSession.mockResolvedValue(
      await sessionFrom({
        ...accountCredentials(),
        ...corosCredentials({ corosExpiresAt: NOW + 60 }),
      }),
    );
    stubFetch((url, init) => {
      if (url === TOKEN_ENDPOINT) {
        expect(formBody(init).get("grant_type")).toBe("refresh_token");
        expect(formBody(init).get("client_id")).toBe(CLIENT_ID);
        return json({
          access_token: ROTATED_ACCESS_TOKEN,
          refresh_token: ROTATED_REFRESH_TOKEN,
          expires_in: 2_592_000,
        });
      }
      if (url === MCP_URL) {
        const body = JSON.parse(String(init?.body)) as {
          id: number;
          method: string;
          params: { name?: string };
        };
        if (body.method === "tools/list") {
          return jsonRpc(body.id, { tools: [{ name: "queryUserInfo" }] });
        }
        expect(body.params.name).toBe("queryUserInfo");
        return jsonRpc(body.id, {
          content: [{ type: "text", text: "Name: Sam Lee" }],
        });
      }
      throw new Error(`Unexpected fetch: ${url}`);
    });

    const response = await connectionCheckPost(checkRequest());

    expect(response.status).toBe(200);
    const saved = await readSessionToken(
      response.cookies.get(SESSION_COOKIE_NAME)?.value,
    );
    expect(saved?.corosAccessToken).toBe(ROTATED_ACCESS_TOKEN);
    expect(saved?.corosRefreshToken).toBe(ROTATED_REFRESH_TOKEN);
    expect(saved?.corosConnectedAt).toBe(NOW);
    expect(saved?.corosClientId).toBe(CLIENT_ID);
  });

  it("maps an auth failure to coros_reauth_required", async () => {
    mocks.readSession.mockResolvedValue(
      await sessionFrom({ ...accountCredentials(), ...corosCredentials() }),
    );
    stubFetch((url, init) => {
      const body = JSON.parse(String(init?.body)) as {
        id: number;
        method: string;
      };
      if (body.method === "tools/list") {
        return jsonRpc(body.id, { tools: [{ name: "queryUserInfo" }] });
      }
      return new Response("", { status: 401 });
    });

    const response = await connectionCheckPost(checkRequest());

    expect(response.status).toBe(401);
    const body = (await response.json()) as {
      error: { code: string; message: string };
    };
    expect(body.error.code).toBe("coros_reauth_required");
    expect(body.error.message).toMatch(/Connect COROS again in Settings/);
  });

  it("blocks cross-origin, signed-out, demo, and not-connected requests", async () => {
    const crossOrigin = await connectionCheckPost(
      checkRequest({ ...ORIGIN_HEADERS, origin: "https://evil.example" }),
    );
    expect(crossOrigin.status).toBe(403);

    mocks.readSession.mockResolvedValue(null);
    expect((await connectionCheckPost(checkRequest())).status).toBe(401);

    mocks.readSession.mockResolvedValue({
      ...(await sessionFrom({ ...accountCredentials(), ...corosCredentials() })),
      demo: true,
    });
    expect((await connectionCheckPost(checkRequest())).status).toBe(403);

    mocks.readSession.mockResolvedValue(
      await sessionFrom(accountCredentials()),
    );
    expect((await connectionCheckPost(checkRequest())).status).toBe(401);
  });
});

/* -------------------------------------------------------------------------- */
/* Workout delivery                                                           */
/* -------------------------------------------------------------------------- */

describe("COROS workout delivery", () => {
  function plan(overrides: Record<string, unknown> = {}) {
    return {
      name: "Threshold 4 x 1 km",
      sport: "running",
      description: "Controlled threshold work.",
      scheduleDate: null,
      steps: [
        {
          kind: "warmup",
          duration: { type: "time", seconds: 600 },
          target: { type: "heart_rate_zone", zone: 2 },
        },
        {
          kind: "interval",
          duration: { type: "distance", meters: 1000 },
          target: { type: "pace", fastest: "3:50", slowest: "4:00" },
        },
        {
          kind: "cooldown",
          duration: { type: "time", seconds: 600 },
        },
      ],
      ...overrides,
    };
  }

  function workoutRequest(
    body: unknown,
    headers: Record<string, string> = {},
  ) {
    return new NextRequest("https://zone2.fyi/api/coros/workouts", {
      method: "POST",
      headers: {
        ...ORIGIN_HEADERS,
        "content-type": "application/json",
        ...headers,
      },
      body: JSON.stringify(body),
    });
  }

  async function connect() {
    mocks.readSession.mockResolvedValue(
      await sessionFrom({ ...accountCredentials(), ...corosCredentials() }),
    );
  }

  it("schedules a dated workout on the COROS calendar with the mapped course", async () => {
    await connect();
    const date = utcDay(3);
    const { fetchImpl, toolCalls } = mcpFetch({
      queryTrainingSchedule: "No workouts scheduled for this date.",
      createScheduledWorkout:
        'Workout scheduled. "idInPlan": 9223372036854775701, "name": "Threshold 4 x 1 km"',
    });
    vi.stubGlobal("fetch", fetchImpl);

    const response = await workoutsPost(
      workoutRequest(plan({ scheduleDate: date })),
    );

    expect(response.status).toBe(200);
    const body = (await response.json()) as Record<string, unknown>;
    expect(body).toMatchObject({
      ok: true,
      alreadyScheduled: false,
      scheduled: true,
      scheduledDate: date,
      name: "Threshold 4 x 1 km",
      workoutId: "9223372036854775701",
    });
    expect(body.message).toBe(
      `Scheduled "Threshold 4 x 1 km" in COROS for ${date}. Note: Warm up: HR zone 2. It syncs to your COROS watch with the COROS app.`,
    );
    expect(toolCalls.map((call) => call.name)).toEqual([
      "queryTrainingSchedule",
      "createScheduledWorkout",
    ]);
    expect(toolCalls[0]?.args).toEqual({
      startDate: compact(date),
      endDate: compact(date),
    });
    const created = toolCalls[1]?.args as {
      date: string;
      course: {
        courseName: string;
        sportType: number;
        sections: Record<string, unknown>[];
      };
    };
    expect(created.date).toBe(compact(date));
    expect(created.course.sportType).toBe(1);
    expect(created.course.sections).toEqual([
      { sectionType: 1, targetType: 2, targetValue: 600 },
      {
        sectionType: 2,
        targetType: 1,
        targetValue: 1000,
        intensityType: 2,
        intensityValueStart: 240,
        intensityValueEnd: 230,
      },
      { sectionType: 4, targetType: 2, targetValue: 600 },
    ]);
    expect(response.headers.get("cache-control")).toBe("no-store");
  });

  it("does not add a second copy when the same workout name is already scheduled", async () => {
    await connect();
    const date = utcDay(3);
    const { fetchImpl, toolCalls } = mcpFetch({
      queryTrainingSchedule: `Training Schedule — ${date}\n- Threshold 4 x 1 km (Run): idInPlan=9223372036854775799 | status: planned`,
      createScheduledWorkout: 'Workout scheduled. "idInPlan": 1',
    });
    vi.stubGlobal("fetch", fetchImpl);

    const response = await workoutsPost(
      workoutRequest(plan({ scheduleDate: date })),
    );

    expect(response.status).toBe(200);
    const body = (await response.json()) as Record<string, unknown>;
    expect(body).toMatchObject({
      ok: true,
      alreadyScheduled: true,
      scheduled: true,
      scheduledDate: date,
      workoutId: "9223372036854775799",
    });
    expect(body.message).toBe(
      `"Threshold 4 x 1 km" is already scheduled in COROS for ${date}.`,
    );
    expect(toolCalls.map((call) => call.name)).toEqual(["queryTrainingSchedule"]);
  });

  it("saves an undated workout to the COROS workout library", async () => {
    await connect();
    const { fetchImpl, toolCalls } = mcpFetch({
      createSingleWorkout:
        'Saved to your workout library. idInPlan: 9223372036854775801',
    });
    vi.stubGlobal("fetch", fetchImpl);

    const response = await workoutsPost(workoutRequest(plan()));

    expect(response.status).toBe(200);
    const body = (await response.json()) as Record<string, unknown>;
    expect(body).toMatchObject({
      ok: true,
      alreadyScheduled: false,
      scheduled: false,
      name: "Threshold 4 x 1 km",
      workoutId: "9223372036854775801",
      notes: ["Warm up: HR zone 2"],
    });
    expect(body).not.toHaveProperty("scheduledDate");
    expect(body.message).toMatch(/Saved "Threshold 4 x 1 km" to your COROS workout library/);
    expect(toolCalls.map((call) => call.name)).toEqual(["createSingleWorkout"]);
    expect(toolCalls[0]?.args).not.toHaveProperty("date");
  });

  it("rejects unsupported sports, bad dates, and invalid plans before calling COROS", async () => {
    await connect();
    const { fetchImpl, toolCalls } = mcpFetch({});
    vi.stubGlobal("fetch", fetchImpl);

    const swimming = await workoutsPost(
      workoutRequest(plan({ sport: "swimming" })),
    );
    expect(swimming.status).toBe(422);
    const swimmingBody = (await swimming.json()) as {
      error: { code: string; message: string };
    };
    expect(swimmingBody.error.code).toBe("coros_unsupported_workout");
    expect(swimmingBody.error.message).toMatch(/running and cycling/i);

    const farFuture = await workoutsPost(
      workoutRequest(plan({ scheduleDate: utcDay(120) })),
    );
    expect(farFuture.status).toBe(400);
    const farBody = (await farFuture.json()) as {
      error: { code: string; field?: string; message: string };
    };
    expect(farBody.error.code).toBe("validation_error");
    expect(farBody.error.field).toBe("scheduleDate");
    expect(farBody.error.message).toMatch(/90 days/);

    const past = await workoutsPost(
      workoutRequest(plan({ scheduleDate: utcDay(-3) })),
    );
    expect(past.status).toBe(400);

    const invalid = await workoutsPost(
      workoutRequest({ name: "", sport: "running", steps: [] }),
    );
    expect(invalid.status).toBe(400);
    expect(((await invalid.json()) as { error: { code: string } }).error.code).toBe(
      "validation_error",
    );

    const wrongType = await workoutsPost(
      workoutRequest(plan(), { "content-type": "text/plain" }),
    );
    expect(wrongType.status).toBe(415);

    expect(toolCalls).toEqual([]);
  });

  it("reports a disabled write scope without retrying", async () => {
    await connect();
    const { fetchImpl, toolCalls } = mcpFetch({
      createSingleWorkout: {
        isError: true,
        text: "Permission denied: this connection cannot create workouts.",
      },
    });
    vi.stubGlobal("fetch", fetchImpl);

    const response = await workoutsPost(workoutRequest(plan()));

    expect(response.status).toBe(403);
    const body = (await response.json()) as { error: { code: string } };
    expect(body.error.code).toBe("coros_write_disabled");
    expect(toolCalls.filter((call) => call.name === "createSingleWorkout")).toHaveLength(1);
  });

  it("returns coros_timeout for a timed-out write without sending it twice", async () => {
    await connect();
    // Resolve the tool name first, as a previous request would have done.
    const primer = mcpFetch({ createSingleWorkout: "ok" });
    await callCorosTool(
      { mcpUrl: MCP_URL, accessToken: ACCESS_TOKEN },
      "createSingleWorkout",
      { course: {} },
      { fetchImpl: primer.fetchImpl },
    );

    let createCalls = 0;
    vi.stubGlobal(
      "fetch",
      vi.fn(async (_input: RequestInfo | URL, init?: RequestInit) => {
        createCalls += 1;
        return new Promise<Response>((_resolve, reject) => {
          const signal = init?.signal;
          if (signal?.aborted) {
            reject(new Error("aborted"));
            return;
          }
          signal?.addEventListener("abort", () => reject(new Error("aborted")));
        });
      }),
    );

    vi.useFakeTimers();
    const pending = workoutsPost(workoutRequest(plan()));
    await vi.advanceTimersByTimeAsync(30_000);
    const response = await pending;

    expect(response.status).toBe(504);
    const body = (await response.json()) as {
      error: { code: string; message: string };
    };
    expect(body.error.code).toBe("coros_timeout");
    expect(body.error.message).toMatch(/Check your COROS workout library/);
    expect(createCalls).toBe(1);
  });

  it("blocks cross-origin, signed-out, demo, and not-connected requests", async () => {
    await connect();
    const crossOrigin = await workoutsPost(
      workoutRequest(plan(), { origin: "https://evil.example" }),
    );
    expect(crossOrigin.status).toBe(403);

    mocks.readSession.mockResolvedValue(null);
    expect((await workoutsPost(workoutRequest(plan()))).status).toBe(401);

    mocks.readSession.mockResolvedValue({
      ...(await sessionFrom({ ...accountCredentials(), ...corosCredentials() })),
      demo: true,
    });
    expect((await workoutsPost(workoutRequest(plan()))).status).toBe(403);

    mocks.readSession.mockResolvedValue(
      await sessionFrom(accountCredentials()),
    );
    const notConnected = await workoutsPost(workoutRequest(plan()));
    expect(notConnected.status).toBe(409);
    expect(
      ((await notConnected.json()) as { error: { code: string } }).error.code,
    ).toBe("coros_not_connected");
  });
});

/* -------------------------------------------------------------------------- */
/* Intervals proxy with COROS-only session                                    */
/* -------------------------------------------------------------------------- */

describe("COROS-backed reads through the intervals proxy", () => {
  async function corosOnlyToken(sid: string): Promise<string> {
    return createSessionToken(
      sessionCredentials({
        v: 1,
        sid,
        iat: 1_700_000_000,
        exp: 1_900_000_000,
        account: TEST_ACCOUNT,
        ...corosCredentials(),
      }),
    );
  }

  function proxyRequest(token: string, path: string, query = ""): NextRequest {
    return new NextRequest(`http://localhost:3000/api/intervals/${path}${query}`, {
      headers: {
        host: "localhost:3000",
        cookie: `${SESSION_COOKIE_NAME}=${encodeURIComponent(token)}`,
      },
    });
  }

  const ACTIVITY_PUBLIC_ID = "cr480858305181286402-100-20261006";
  const RECORDS = `Sport Records — 2026-10-01 to 2026-10-31 (2 records)

1.
Indoor Run — 2026-10-06
   Duration: 52:39 | Distance: 12.53 km
   Average Pace: 4:12 /km | Avg HR: 171 bpm | Calories: 710 kcal
   LabelId: 480858305181286402 | SportType: 100

2. Outdoor Run — 2026-10-03
   Duration: 1:00:00 | Distance: 10.2 km
   Average Pace: 5:53 /km | Avg HR: 142 bpm | Calories: 640 kcal
   LabelId: 480858305181286403 | SportType: 101`;

  it("serves the athlete and activity list from COROS MCP", async () => {
    const token = await corosOnlyToken("coros-proxy-session-1234567890");
    const { fetchImpl, toolCalls } = mcpFetch({
      querySportRecords: RECORDS,
    });
    vi.stubGlobal("fetch", fetchImpl);

    const athlete = await intervalsGet(
      proxyRequest(token, "athlete/0"),
      { params: Promise.resolve({ path: ["athlete", "0"] }) },
    );
    expect(athlete.status).toBe(200);
    const athleteBody = (await athlete.json()) as {
      athlete: { id: string; name: string };
    };
    expect(athleteBody.athlete).toMatchObject({ id: "coros", name: "Sam Lee" });

    const response = await intervalsGet(
      proxyRequest(
        token,
        "athlete/0/activities",
        "?oldest=2026-10-01&newest=2026-10-31",
      ),
      { params: Promise.resolve({ path: ["athlete", "0", "activities"] }) },
    );

    expect(response.status).toBe(200);
    const body = (await response.json()) as {
      activities: { id: string; name: string; type: string; distanceMeters: number }[];
    };
    expect(body.activities.map((activity) => activity.id)).toEqual([
      "cr480858305181286403-101-20261003",
      "cr480858305181286402-100-20261006",
    ]);
    expect(body.activities[1]).toMatchObject({
      name: "Indoor Run",
      type: "Run",
      distanceMeters: 12530,
    });
    expect(toolCalls.find((call) => call.name === "querySportRecords")?.args).toEqual({
      startDate: "20261001",
      endDate: "20261031",
      sportTypeCodes: [65535],
      limit: 200,
    });
  });

  it("serves public API activities and wellness from a COROS connection", async () => {
    const session = await sessionFrom({
      ...accountCredentials(),
      ...corosCredentials(),
    });
    const { fetchImpl } = mcpFetch({
      querySportRecords: RECORDS,
      queryDailyHealthData:
        "Daily Health Data\n\n--- 20261014 ---\nSteps: 8,420 | Calories: 2,310 kcal\nTest RHR: 48 bpm\nHeart Rate: Avg 61 bpm | Min 39 bpm | Max 142 bpm",
      querySleepOverview:
        "Sleep Overview\n\n2026-10-14\nSleep Score: 80\nDaily Sleep: 7h 0min (incl. naps)\nMain Sleep (asleep): 6h 50min",
      querySleepHrv:
        "2026-10-14\nDaily average: 62.5 ms\nNormal range: 50-70 ms",
    });
    vi.stubGlobal("fetch", fetchImpl);

    const activities = await fetchPublicActivities(
      session,
      { oldest: "2026-10-01", newest: "2026-10-31" },
      10,
    );
    expect(activities.source).toBe("coros");
    expect(activities.total).toBe(2);
    expect(activities.activities.map((activity) => activity.id)).toEqual([
      ACTIVITY_PUBLIC_ID,
      "cr480858305181286403-101-20261003",
    ]);

    const wellness = await fetchPublicWellness(session, {
      oldest: "2026-10-13",
      newest: "2026-10-15",
    });
    expect(wellness.source).toBe("coros");
    expect(wellness.wellness).toEqual([
      {
        date: "2026-10-14",
        restingHeartRate: 48,
        hrv: 62.5,
        sleepSeconds: 24_600,
        sleepScore: 80,
        steps: 8420,
        weightKg: null,
        ctl: null,
        atl: null,
        rampRate: null,
        readiness: null,
      },
    ]);
  });

  it("asks the athlete to reconnect when COROS rejects the token", async () => {
    const token = await corosOnlyToken("coros-proxy-session-0987654321");
    stubFetch((url, init) => {
      expect(url).toBe(MCP_URL);
      const body = JSON.parse(String(init?.body)) as {
        id: number;
        method: string;
      };
      if (body.method === "tools/list") {
        return jsonRpc(body.id, {
          tools: [{ name: "coros__querySportRecords" }],
        });
      }
      return new Response("", { status: 401 });
    });

    const response = await intervalsGet(
      proxyRequest(
        token,
        "athlete/0/activities",
        "?oldest=2026-10-01&newest=2026-10-31",
      ),
      { params: Promise.resolve({ path: ["athlete", "0", "activities"] }) },
    );

    expect(response.status).toBe(401);
    const body = (await response.json()) as {
      error: { code: string; message: string };
    };
    expect(body.error.code).toBe("coros_reauth_required");
    expect(body.error.message).toMatch(/Connect COROS again in Settings/);
  });
});

/* -------------------------------------------------------------------------- */
/* Disconnect                                                                 */
/* -------------------------------------------------------------------------- */

describe("Removing the COROS connection", () => {
  function deleteRequest(provider: string) {
    return new NextRequest("https://zone2.fyi/api/auth/connections", {
      method: "DELETE",
      headers: { ...ORIGIN_HEADERS, "content-type": "application/json" },
      body: JSON.stringify({ provider }),
    });
  }

  it("revokes the COROS refresh token, clears COROS fields, and keeps the account", async () => {
    mocks.readSession.mockResolvedValue(
      await sessionFrom({ ...accountCredentials(), ...corosCredentials() }),
    );
    const calls = stubFetch((url) => {
      if (url === REVOCATION_ENDPOINT) return json({ ok: true });
      throw new Error(`Unexpected fetch: ${url}`);
    });

    const response = await connectionsDelete(deleteRequest("coros"));

    expect(response.status).toBe(200);
    const body = (await response.json()) as {
      ok: boolean;
      providers: { coros: boolean };
    };
    expect(body.ok).toBe(true);
    expect(body.providers.coros).toBe(false);

    const revoke = calls.find((call) => call.url === REVOCATION_ENDPOINT);
    expect(revoke).toBeDefined();
    expect(formBody(revoke?.init).get("token")).toBe(REFRESH_TOKEN);
    expect(formBody(revoke?.init).get("client_id")).toBe(CLIENT_ID);

    const saved = await readSessionToken(
      response.cookies.get(SESSION_COOKIE_NAME)?.value,
    );
    expect(saved?.account?.email).toBe("sam@example.com");
    expect(saved?.corosAccessToken).toBeUndefined();
    expect(saved?.corosRefreshToken).toBeUndefined();
    expect(saved?.corosExpiresAt).toBeUndefined();
    expect(saved?.corosConnectedAt).toBeUndefined();
    expect(saved?.corosClientId).toBeUndefined();
    expect(saved?.corosMcpUrl).toBeUndefined();
    expect(saved?.corosTokenEndpoint).toBeUndefined();
    expect(saved?.corosResource).toBeUndefined();
    expect(saved?.corosRevocationEndpoint).toBeUndefined();
    expect(saved?.corosScope).toBeUndefined();
  });
});

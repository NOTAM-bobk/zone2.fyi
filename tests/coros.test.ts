import { afterEach, describe, expect, it, vi } from "vitest";
import {
  callCorosTool,
  clearCorosToolCache,
  pickCorosToolName,
} from "@/lib/coros/client";
import { CorosMcpError, CorosOAuthError, CorosTokenError, corosFailure } from "@/lib/coros/errors";
import {
  buildCorosAuthorizeUrl,
  createCorosPkcePair,
  discoverCorosOAuth,
  exchangeCorosCode,
  refreshCorosToken,
  registerCorosOAuthClient,
  revokeCorosToken,
} from "@/lib/coros/oauth";
import {
  createCorosOAuthStateToken,
  readCorosOAuthStateToken,
} from "@/lib/coros/oauth-state";
import {
  extractCorosIdInPlan,
  findCorosScheduledWorkout,
  isCorosEmptyText,
  parseCorosActivitySummary,
  parseCorosDailyHealth,
  parseCorosDuration,
  parseCorosLapData,
  parseCorosSleepHrv,
  parseCorosSleepOverview,
  parseCorosSportRecords,
} from "@/lib/coros/parse";
import {
  buildCorosProxyPayload,
  clearCorosReadCaches,
  corosActivityId,
  corosSportTypeToIntervals,
  parseCorosActivityId,
  pickCorosLapGroup,
} from "@/lib/coros/proxy";
import {
  ensureCorosTokens,
  getCorosConnection,
  type CorosConnectionTokens,
} from "@/lib/coros/session";
import {
  buildCorosCourse,
  COROS_SUPPORTED_SPORTS_MESSAGE,
  corosScheduleDateWindow,
  validateCorosScheduleDate,
} from "@/lib/coros/workout";
import type { GarminWorkoutPlan } from "@/lib/garmin-mcp/workout-spec";

const NOW = Math.floor(Date.now() / 1_000);
const MCP_URL = "https://mcpus.coros.com/mcp";
const TOKEN_ENDPOINT = "https://mcpus.coros.com/oauth/token";
const REGISTRATION_ENDPOINT = "https://mcpus.coros.com/oauth/register";
const REVOCATION_ENDPOINT = "https://mcpus.coros.com/oauth/revoke";
const CALLBACK = "https://zone2.fyi/api/coros/oauth/callback";

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

function jsonRpc(id: unknown, result: unknown): Response {
  return json({ jsonrpc: "2.0", id, result });
}

const ORIGINAL_FETCH = globalThis.fetch;

afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
  vi.useRealTimers();
  globalThis.fetch = ORIGINAL_FETCH;
  clearCorosToolCache();
  clearCorosReadCaches();
});

/* -------------------------------------------------------------------------- */
/* OAuth                                                                      */
/* -------------------------------------------------------------------------- */

function oauthFetch() {
  const requests: {
    url: string;
    method: string;
    body: string | null;
    auth: string | null;
  }[] = [];
  const fetchImpl = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input);
    const body = typeof init?.body === "string" ? init.body : null;
    requests.push({
      url,
      method: init?.method ?? "GET",
      body,
      auth: new Headers(init?.headers).get("authorization"),
    });
    if (url === "https://mcp.coros.com/.well-known/oauth-protected-resource/mcp") {
      return json({
        resource: MCP_URL,
        authorization_servers: ["https://mcpus.coros.com"],
        scopes_supported: ["openid", "mcp.tools", "offline_access"],
      });
    }
    if (url === "https://mcpus.coros.com/.well-known/oauth-authorization-server") {
      return json({
        issuer: "https://mcpus.coros.com",
        authorization_endpoint: "https://mcpus.coros.com/oauth/authorize",
        token_endpoint: TOKEN_ENDPOINT,
        revocation_endpoint: REVOCATION_ENDPOINT,
        registration_endpoint: REGISTRATION_ENDPOINT,
        response_types_supported: ["code"],
        grant_types_supported: ["authorization_code", "refresh_token"],
        code_challenge_methods_supported: ["S256"],
        token_endpoint_auth_methods_supported: ["none"],
      });
    }
    if (url === REGISTRATION_ENDPOINT) {
      return json({ client_id: "coros-client-abc123" }, 201);
    }
    if (url === TOKEN_ENDPOINT) {
      const form = new URLSearchParams(body ?? "");
      if (form.get("grant_type") === "refresh_token") {
        if (form.get("refresh_token") === "revoked-refresh-token") {
          return json({ error: "invalid_grant" }, 400);
        }
        return json({
          access_token: "coros-refreshed-access-token-1234567890",
          refresh_token: "coros-rotated-refresh-token-1234567890",
          expires_in: 2_592_000,
          token_type: "Bearer",
        });
      }
      return json({
        access_token: "coros-access-token-1234567890",
        refresh_token: "coros-refresh-token-1234567890",
        expires_in: 2_592_000,
        scope: "openid mcp.tools offline_access",
        token_type: "Bearer",
      });
    }
    if (url === REVOCATION_ENDPOINT) {
      return json({ ok: true });
    }
    return json({ error: "not_found" }, 404);
  }) as typeof fetch;
  return { fetchImpl, requests };
}

describe("COROS OAuth client", () => {
  it("discovers metadata, registers a public client, and builds a PKCE authorize URL", async () => {
    const { fetchImpl, requests } = oauthFetch();
    const server = await discoverCorosOAuth("https://mcp.coros.com/mcp", {
      fetchImpl,
    });
    expect(server).toMatchObject({
      issuer: "https://mcpus.coros.com/",
      authorizationEndpoint: "https://mcpus.coros.com/oauth/authorize",
      tokenEndpoint: TOKEN_ENDPOINT,
      revocationEndpoint: REVOCATION_ENDPOINT,
      registrationEndpoint: REGISTRATION_ENDPOINT,
      resource: MCP_URL,
    });
    expect(requests[0]?.url).toBe(
      "https://mcp.coros.com/.well-known/oauth-protected-resource/mcp",
    );

    const client = await registerCorosOAuthClient(
      server.registrationEndpoint!,
      CALLBACK,
      { fetchImpl },
    );
    expect(client).toEqual({
      clientId: "coros-client-abc123",
      tokenAuthMethod: "none",
    });
    const registration = JSON.parse(
      requests.find((request) => request.url === REGISTRATION_ENDPOINT)!.body!,
    ) as Record<string, unknown>;
    expect(registration).toMatchObject({
      client_name: "zone2.fyi",
      redirect_uris: [CALLBACK],
      grant_types: ["authorization_code", "refresh_token"],
      response_types: ["code"],
      token_endpoint_auth_method: "none",
      scope: "openid mcp.tools offline_access",
    });
    expect(JSON.stringify(registration)).not.toContain("client_secret");

    const pkce = await createCorosPkcePair();
    expect(pkce.verifier).toMatch(/^[A-Za-z0-9_-]{43,128}$/);
    const digest = await crypto.subtle.digest(
      "SHA-256",
      new TextEncoder().encode(pkce.verifier),
    );
    const expectedChallenge = btoa(
      Array.from(new Uint8Array(digest), (byte) => String.fromCharCode(byte)).join(
        "",
      ),
    )
      .replace(/\+/g, "-")
      .replace(/\//g, "_")
      .replace(/=+$/, "");
    expect(pkce.challenge).toBe(expectedChallenge);

    const authorize = new URL(
      buildCorosAuthorizeUrl({
        authorizationEndpoint: server.authorizationEndpoint,
        clientId: client.clientId,
        redirectUri: CALLBACK,
        state: "state-value-1234567890",
        codeChallenge: pkce.challenge,
        resource: server.resource,
      }),
    );
    expect(`${authorize.origin}${authorize.pathname}`).toBe(
      "https://mcpus.coros.com/oauth/authorize",
    );
    expect(authorize.searchParams.get("response_type")).toBe("code");
    expect(authorize.searchParams.get("client_id")).toBe("coros-client-abc123");
    expect(authorize.searchParams.get("redirect_uri")).toBe(CALLBACK);
    expect(authorize.searchParams.get("code_challenge")).toBe(pkce.challenge);
    expect(authorize.searchParams.get("code_challenge_method")).toBe("S256");
    expect(authorize.searchParams.get("resource")).toBe(MCP_URL);
    expect(authorize.searchParams.get("scope")).toBe(
      "openid mcp.tools offline_access",
    );
    expect(authorize.searchParams.has("client_secret")).toBe(false);
  });

  it("exchanges the code, refreshes with rotation, and revokes tokens", async () => {
    const { fetchImpl, requests } = oauthFetch();
    const exchanged = await exchangeCorosCode({
      tokenEndpoint: TOKEN_ENDPOINT,
      code: "auth-code-123",
      redirectUri: CALLBACK,
      clientId: "coros-client-abc123",
      codeVerifier: "verifier-1234567890",
      resource: MCP_URL,
      options: { fetchImpl },
    });
    expect(exchanged).toMatchObject({
      accessToken: "coros-access-token-1234567890",
      refreshToken: "coros-refresh-token-1234567890",
      tokenType: "Bearer",
      scope: "openid mcp.tools offline_access",
    });
    expect(exchanged.expiresAt).toBeGreaterThan(NOW + 2_000_000);
    const exchangeForm = new URLSearchParams(
      requests.find((request) => request.url === TOKEN_ENDPOINT)!.body!,
    );
    expect(exchangeForm.get("grant_type")).toBe("authorization_code");
    expect(exchangeForm.get("code")).toBe("auth-code-123");
    expect(exchangeForm.get("redirect_uri")).toBe(CALLBACK);
    expect(exchangeForm.get("client_id")).toBe("coros-client-abc123");
    expect(exchangeForm.get("code_verifier")).toBe("verifier-1234567890");
    expect(exchangeForm.get("resource")).toBe(MCP_URL);

    const refreshed = await refreshCorosToken({
      tokenEndpoint: TOKEN_ENDPOINT,
      refreshToken: "coros-refresh-token-1234567890",
      clientId: "coros-client-abc123",
      resource: MCP_URL,
      options: { fetchImpl },
    });
    expect(refreshed.accessToken).toBe("coros-refreshed-access-token-1234567890");
    expect(refreshed.refreshToken).toBe("coros-rotated-refresh-token-1234567890");

    await expect(
      refreshCorosToken({
        tokenEndpoint: TOKEN_ENDPOINT,
        refreshToken: "revoked-refresh-token",
        clientId: "coros-client-abc123",
        resource: MCP_URL,
        options: { fetchImpl },
      }),
    ).rejects.toMatchObject({ kind: "token" });

    expect(
      await revokeCorosToken({
        revocationEndpoint: REVOCATION_ENDPOINT,
        token: "coros-refresh-token-1234567890",
        clientId: "coros-client-abc123",
        options: { fetchImpl },
      }),
    ).toBe(true);
    const revokeForm = new URLSearchParams(
      requests.find((request) => request.url === REVOCATION_ENDPOINT)!.body!,
    );
    expect(revokeForm.get("token")).toBe("coros-refresh-token-1234567890");
    expect(revokeForm.get("client_id")).toBe("coros-client-abc123");
  });

  it("rejects metadata whose issuer or endpoints leave the issuer host", async () => {
    const fetchImpl = (async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.includes("oauth-protected-resource")) {
        return json({
          resource: MCP_URL,
          authorization_servers: ["https://mcpus.coros.com"],
        });
      }
      return json({
        issuer: "https://evil.example",
        authorization_endpoint: "https://evil.example/authorize",
        token_endpoint: "https://evil.example/token",
      });
    }) as typeof fetch;
    await expect(
      discoverCorosOAuth("https://mcp.coros.com/mcp", { fetchImpl }),
    ).rejects.toMatchObject({ kind: "discovery" });

    const crossHost = (async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.includes("oauth-protected-resource")) {
        return json({
          resource: MCP_URL,
          authorization_servers: ["https://mcpus.coros.com"],
        });
      }
      return json({
        issuer: "https://mcpus.coros.com",
        authorization_endpoint: "https://mcpus.coros.com/oauth/authorize",
        token_endpoint: "https://other.example/oauth/token",
      });
    }) as typeof fetch;
    await expect(
      discoverCorosOAuth("https://mcp.coros.com/mcp", {
        fetchImpl: crossHost,
      }),
    ).rejects.toBeInstanceOf(CorosOAuthError);
  });

  it("encrypts the pending OAuth state and rejects tampered or expired tokens", async () => {
    const input = {
      state: "state-value-1234567890abcdef",
      verifier: "verifier-abcdefghijklmnopqrstuvwxyz0123456789ABCDEFG",
      returnTo: "/settings" as const,
      clientId: "coros-client-abc123",
      mcpUrl: MCP_URL,
      resource: MCP_URL,
      tokenEndpoint: TOKEN_ENDPOINT,
      revocationEndpoint: REVOCATION_ENDPOINT,
      redirectUri: CALLBACK,
      scope: "openid mcp.tools offline_access",
    };
    const token = await createCorosOAuthStateToken(input);
    const pending = await readCorosOAuthStateToken(token);
    expect(pending).toMatchObject(input);

    const parts = token.split(".");
    const tampered = `${parts[0]}.${parts[1]}.${parts[2]!.slice(0, -4)}AAAA`;
    expect(await readCorosOAuthStateToken(tampered)).toBeNull();

    const old = Date.now() - 20 * 60 * 1_000;
    const expired = await createCorosOAuthStateToken(input, old);
    expect(await readCorosOAuthStateToken(expired)).toBeNull();
  });
});

/* -------------------------------------------------------------------------- */
/* MCP client                                                                 */
/* -------------------------------------------------------------------------- */

describe("COROS MCP client", () => {
  it("picks prefixed tool names, preferring exact and COROS-prefixed matches", () => {
    expect(
      pickCorosToolName(
        ["coros__querySportRecords", "coros__queryDailyHealthData"],
        "querySportRecords",
      ),
    ).toBe("coros__querySportRecords");
    expect(pickCorosToolName(["querySportRecords"], "querySportRecords")).toBe(
      "querySportRecords",
    );
    expect(
      pickCorosToolName(["other__querySportRecords", "coros__querySportRecords"], "querySportRecords"),
    ).toBe("coros__querySportRecords");
    expect(pickCorosToolName(["coros__querySleepData"], "querySleepOverview")).toBe(
      "coros__querySleepData",
    );
    expect(pickCorosToolName([], "querySportRecords")).toBeNull();
  });

  it("lists prefixed tools, calls them, and reads SSE replies", async () => {
    const calls: { method: string; params: Record<string, unknown> }[] = [];
    let sse = false;
    const fetchImpl = (async (input: RequestInfo | URL, init?: RequestInit) => {
      expect(String(input)).toBe(MCP_URL);
      expect(init?.method).toBe("POST");
      const headers = new Headers(init?.headers);
      expect(headers.get("authorization")).toBe("Bearer coros-access-token");
      expect(headers.get("mcp-protocol-version")).toBe("2025-06-18");
      expect(headers.get("accept")).toBe("application/json, text/event-stream");
      const body = JSON.parse(String(init?.body)) as {
        id: number;
        method: string;
        params: Record<string, unknown>;
      };
      calls.push({ method: body.method, params: body.params });
      if (body.method === "tools/list") {
        return jsonRpc(body.id, {
          tools: [{ name: "coros__querySportRecords" }, { name: "coros__queryUserInfo" }],
        });
      }
      if (sse) {
        return new Response(
          `event: message\ndata: ${JSON.stringify({
            jsonrpc: "2.0",
            id: body.id,
            result: { content: [{ type: "text", text: "SSE says hello" }] },
          })}\n\n`,
          { headers: { "Content-Type": "text/event-stream" } },
        );
      }
      return jsonRpc(body.id, {
        content: [{ type: "text", text: '"double encoded \\"text\\""' }],
      });
    }) as typeof fetch;

    const config = { mcpUrl: MCP_URL, accessToken: "coros-access-token" };
    const first = await callCorosTool(config, "querySportRecords", { limit: 1 }, { fetchImpl });
    expect(first.text).toBe('double encoded "text"');
    expect(calls.map((call) => call.method)).toEqual(["tools/list", "tools/call"]);
    expect(calls[1]?.params).toEqual({
      name: "coros__querySportRecords",
      arguments: { limit: 1 },
    });

    // The tool list is cached for later calls.
    sse = true;
    const second = await callCorosTool(config, "queryUserInfo", {}, { fetchImpl });
    expect(second.text).toBe("SSE says hello");
    expect(calls.map((call) => call.method)).toEqual([
      "tools/list",
      "tools/call",
      "tools/call",
    ]);
  });

  it("maps HTTP and JSON-RPC failures to typed errors", async () => {
    const config = { mcpUrl: MCP_URL, accessToken: "coros-access-token" };
    const cacheTools = async (id: number) =>
      jsonRpc(id, { tools: [{ name: "queryUserInfo" }] });

    const rateLimited = vi.fn(async (_input: RequestInfo | URL, init?: RequestInit) => {
      const body = JSON.parse(String(init?.body)) as { id: number; method: string };
      if (body.method === "tools/list") return cacheTools(body.id);
      return new Response("slow down", { status: 429, headers: { "Retry-After": "30" } });
    });
    await expect(
      callCorosTool(config, "queryUserInfo", {}, { fetchImpl: rateLimited as typeof fetch }),
    ).rejects.toMatchObject({ kind: "rate_limited" });

    const rejected = vi.fn(async (_input: RequestInfo | URL, init?: RequestInit) => {
      const body = JSON.parse(String(init?.body)) as { id: number; method: string };
      if (body.method === "tools/list") return cacheTools(body.id);
      return new Response("", { status: 401 });
    });
    try {
      await callCorosTool(config, "queryUserInfo", {}, { fetchImpl: rejected as typeof fetch });
      throw new Error("expected a failure");
    } catch (error) {
      expect(error).toBeInstanceOf(CorosMcpError);
      const failure = corosFailure(error);
      expect(failure).toMatchObject({
        status: 401,
        code: "coros_reauth_required",
      });
      expect(failure.message).toMatch(/Connect COROS again in Settings/);
    }

    clearCorosToolCache();
    const authText = vi.fn(async (_input: RequestInfo | URL, init?: RequestInit) => {
      const body = JSON.parse(String(init?.body)) as { id: number; method: string };
      if (body.method === "tools/list") return cacheTools(body.id);
      return jsonRpc(body.id, {
        content: [
          { type: "text", text: "Token expired. Please sign in again." },
        ],
      });
    });
    await expect(
      callCorosTool(config, "queryUserInfo", {}, { fetchImpl: authText as typeof fetch }),
    ).rejects.toMatchObject({ kind: "unauthorized" });

    clearCorosToolCache();
    const anomaly = vi.fn(async (_input: RequestInfo | URL, init?: RequestInit) => {
      const body = JSON.parse(String(init?.body)) as { id: number; method: string };
      if (body.method === "tools/list") return cacheTools(body.id);
      return jsonRpc(body.id, {
        isError: true,
        content: [
          {
            type: "text",
            text: "tool call anomalies: session context pollution. resolution strategy: retry",
          },
        ],
      });
    });
    await expect(
      callCorosTool(config, "queryUserInfo", {}, { fetchImpl: anomaly as typeof fetch }),
    ).rejects.toMatchObject({ kind: "rpc" });
  });

  it("raises protocol and argument errors for tool drift instead of returning them as data", async () => {
    const config = { mcpUrl: MCP_URL, accessToken: "coros-access-token" };
    const makeFetch = (errorText: string) => {
      const counter = { lists: 0, calls: 0 };
      const fetchImpl = (async (_input: RequestInfo | URL, init?: RequestInit) => {
        const body = JSON.parse(String(init?.body)) as {
          id: number;
          method: string;
          params: { name?: string };
        };
        if (body.method === "tools/list") {
          counter.lists += 1;
          return jsonRpc(body.id, {
            tools: [{ name: "coros__querySportRecords" }],
          });
        }
        counter.calls += 1;
        expect(body.params.name).toBe("coros__querySportRecords");
        return jsonRpc(body.id, {
          isError: true,
          content: [{ type: "text", text: errorText }],
        });
      }) as unknown as typeof fetch;
      return { fetchImpl, counter };
    };

    const missing = makeFetch("Unknown tool: querySportRecords");
    await expect(
      callCorosTool(config, "querySportRecords", {}, { fetchImpl: missing.fetchImpl }),
    ).rejects.toMatchObject({ kind: "protocol" });
    // The cached tool list is cleared and resolved once more before giving up.
    // The tool itself is not called again when the name did not change.
    expect(missing.counter.lists).toBe(2);
    expect(missing.counter.calls).toBe(1);

    clearCorosToolCache();
    const badArgs = makeFetch(
      "Invalid parameters: startDate format must be YYYY-MM-DD",
    );
    await expect(
      callCorosTool(config, "querySportRecords", {}, { fetchImpl: badArgs.fetchImpl }),
    ).rejects.toMatchObject({ kind: "rpc" });
    // Argument errors are not retried.
    expect(badArgs.counter.lists).toBe(1);
    expect(badArgs.counter.calls).toBe(1);
  });
});

/* -------------------------------------------------------------------------- */
/* Token refresh                                                              */
/* -------------------------------------------------------------------------- */

function connection(overrides: Partial<CorosConnectionTokens> = {}): CorosConnectionTokens {
  return {
    accessToken: "coros-access-token-1234567890",
    refreshToken: "coros-refresh-token-1234567890",
    expiresAt: NOW + 2_000_000,
    connectedAt: NOW,
    clientId: "coros-client-abc123",
    mcpUrl: MCP_URL,
    tokenEndpoint: TOKEN_ENDPOINT,
    resource: MCP_URL,
    revocationEndpoint: REVOCATION_ENDPOINT,
    scope: "openid mcp.tools offline_access",
    ...overrides,
  };
}

describe("COROS token refresh", () => {
  it("skips refresh when the token is fresh", async () => {
    const fetchImpl = vi.fn();
    const result = await ensureCorosTokens(connection(), {
      fetchImpl: fetchImpl as unknown as typeof fetch,
    });
    expect(result.accessToken).toBe("coros-access-token-1234567890");
    expect(result.refreshed).toBeNull();
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  it("shares one rotation between parallel refreshes", async () => {
    const { fetchImpl, requests } = oauthFetch();
    const expiring = connection({ expiresAt: NOW + 30 });
    const [first, second] = await Promise.all([
      ensureCorosTokens(expiring, { fetchImpl }),
      ensureCorosTokens(expiring, { fetchImpl }),
    ]);
    expect(first.accessToken).toBe("coros-refreshed-access-token-1234567890");
    expect(second.accessToken).toBe("coros-refreshed-access-token-1234567890");
    expect(first.refreshed).toEqual({
      accessToken: "coros-refreshed-access-token-1234567890",
      refreshToken: "coros-rotated-refresh-token-1234567890",
      expiresAt: expect.any(Number),
    });
    expect(
      requests.filter((request) => request.url === TOKEN_ENDPOINT),
    ).toHaveLength(1);
    const form = new URLSearchParams(
      requests.find((request) => request.url === TOKEN_ENDPOINT)!.body!,
    );
    expect(form.get("grant_type")).toBe("refresh_token");
    expect(form.get("client_id")).toBe("coros-client-abc123");
    expect(form.get("resource")).toBe(MCP_URL);
  });

  it("throws only when a rejected refresh leaves no valid access token", async () => {
    const { fetchImpl } = oauthFetch();
    await expect(
      ensureCorosTokens(
        connection({ refreshToken: "revoked-refresh-token", expiresAt: NOW + 30 }),
        { fetchImpl },
      ),
    ).rejects.toBeInstanceOf(CorosTokenError);

    // An explicit rejection always asks for a reconnect, even inside the window.
    await expect(
      ensureCorosTokens(
        connection({ refreshToken: "revoked-refresh-token", expiresAt: NOW + 10 }),
        { fetchImpl },
      ),
    ).rejects.toBeInstanceOf(CorosTokenError);

    // A network failure can still use a token that has not expired yet.
    const offline = (async () => {
      throw new TypeError("fetch failed");
    }) as unknown as typeof fetch;
    const stillValid = await ensureCorosTokens(
      connection({ expiresAt: NOW + 10 }),
      { fetchImpl: offline },
    );
    expect(stillValid.accessToken).toBe("coros-access-token-1234567890");
    expect(stillValid.refreshed).toBeNull();

    const expiredOffline = ensureCorosTokens(
      connection({ expiresAt: NOW - 10 }),
      { fetchImpl: offline },
    );
    await expect(expiredOffline).rejects.toMatchObject({ kind: "network" });
  });

  it("reuses a finished rotation when a stale cookie presents the old refresh token", async () => {
    const oldConnection = connection({
      refreshToken: "grace-old-refresh-token-000001",
      expiresAt: NOW + 30,
    });
    let oldTokenUsed = false;
    const fetchImpl = vi.fn(async (_input: RequestInfo | URL, init?: RequestInit) => {
      const form = new URLSearchParams(String(init?.body));
      const token = form.get("refresh_token");
      if (token === "grace-old-refresh-token-000001" && !oldTokenUsed) {
        oldTokenUsed = true;
        return json({
          access_token: "grace-new-access-token-000001",
          refresh_token: "grace-new-refresh-token-000001",
          expires_in: 2_592_000,
        });
      }
      if (token === "grace-new-refresh-token-000001") {
        return json({
          access_token: "grace-third-access-token-00001",
          refresh_token: "grace-third-refresh-token-00001",
          expires_in: 2_592_000,
        });
      }
      return json({ error: "invalid_grant" }, 400);
    }) as unknown as typeof fetch;

    const rotatedOnce = await ensureCorosTokens(oldConnection, { fetchImpl });
    expect(rotatedOnce.refreshed?.refreshToken).toBe(
      "grace-new-refresh-token-000001",
    );

    // Another request still carries the pre-refresh cookie. COROS rejects the
    // used refresh token, and the newer tokens are reused instead.
    const stale = await ensureCorosTokens(oldConnection, { fetchImpl });
    expect(stale.accessToken).toBe("grace-new-access-token-000001");
    expect(stale.refreshed).toMatchObject({
      accessToken: "grace-new-access-token-000001",
      refreshToken: "grace-new-refresh-token-000001",
      expiresAt: expect.any(Number),
    });

    // A cookie with the rotated token refreshes normally when it expires.
    const next = await ensureCorosTokens(
      connection({
        accessToken: "grace-new-access-token-000001",
        refreshToken: "grace-new-refresh-token-000001",
        expiresAt: NOW + 30,
      }),
      { fetchImpl },
    );
    expect(next.refreshed?.refreshToken).toBe("grace-third-refresh-token-00001");

    // A token that was never rotated here still asks for a reconnect.
    await expect(
      ensureCorosTokens(
        connection({
          refreshToken: "grace-dead-refresh-token-00001",
          expiresAt: NOW + 30,
        }),
        { fetchImpl },
      ),
    ).rejects.toBeInstanceOf(CorosTokenError);
  });

  it("reads a full COROS connection from a session payload", () => {
    expect(getCorosConnection(null)).toBeNull();
    expect(
      getCorosConnection({
        v: 1,
        sid: "session-1234567890",
        iat: 1,
        exp: 2,
        corosAccessToken: "a".repeat(20),
        corosRefreshToken: "b".repeat(20),
        corosExpiresAt: NOW,
        corosConnectedAt: NOW,
        corosClientId: "coros-client-abc123",
        corosMcpUrl: MCP_URL,
        corosTokenEndpoint: TOKEN_ENDPOINT,
      }),
    ).toMatchObject({
      accessToken: "a".repeat(20),
      refreshToken: "b".repeat(20),
      resource: MCP_URL,
      revocationEndpoint: null,
    });
  });
});

/* -------------------------------------------------------------------------- */
/* Parsers                                                                    */
/* -------------------------------------------------------------------------- */

const SPORT_RECORDS = `Sport Records — 2026-10-01 to 2026-10-06 (2 records)

1.
Indoor Run — 2026-10-06
   Time Window: startTimestamp=1791333579 | endTimestamp=1791336739
   Duration: 52:39 | Distance: 12.53 km
   Average Pace: 4:12 /km | Avg HR: 171 bpm | Calories: 710 kcal
   LabelId: 480858305181286402 | SportType: 100

2. Outdoor Run — 2026-10-03
   Time Window: startTimestamp=1791072000 | endTimestamp=1791075600
   Duration: 1:00:00 | Distance: 10.2 km
   Average Pace: 5:53 /km | Avg HR: 142 bpm | Calories: 640 kcal
   Location: Cusy Course
   Start Coordinates: 41.318001, 2.094000
   LabelId: 480858305181286403 | SportType: 101`;

describe("COROS text parsers", () => {
  it("parses sport records, old headers, JSON, and empty replies", () => {
    const records = parseCorosSportRecords(SPORT_RECORDS);
    expect(records).toHaveLength(2);
    expect(records[0]).toMatchObject({
      labelId: "480858305181286402",
      sportType: 100,
      sportLabel: "Indoor Run",
      date: "2026-10-06",
      startTimestamp: 1791333579,
      endTimestamp: 1791336739,
      durationSeconds: 3159,
      distanceMeters: 12530,
      averagePaceSecPerKm: 252,
      averageHeartrate: 171,
      calories: 710,
      location: null,
    });
    expect(records[1]).toMatchObject({
      labelId: "480858305181286403",
      sportType: 101,
      sportLabel: "Outdoor Run",
      date: "2026-10-03",
      durationSeconds: 3600,
      distanceMeters: 10200,
      averagePaceSecPerKm: 353,
      location: "Cusy Course",
      latitude: 41.318001,
      longitude: 2.094,
    });

    const old = parseCorosSportRecords(
      "1. Sport(9807) — 2026-10-03\n   Duration: 2:12:38 | Distance: 12.03 km\n   Average Pace: 11:01 /km\n   LabelId: 123456789012345678 | SportType: 9807",
    );
    expect(old[0]).toMatchObject({
      labelId: "123456789012345678",
      sportType: 9807,
      sportLabel: null,
      date: "2026-10-03",
      durationSeconds: 7958,
      distanceMeters: 12030,
      averagePaceSecPerKm: 661,
    });

    expect(
      parseCorosSportRecords(
        JSON.stringify({
          records: [
            {
              labelId: "480858305181286402",
              sportType: 102,
              sportLabel: "Trail Run",
              startTimestamp: 1791333579,
              duration: "52:39",
              distance: "12.53 km",
              avgHr: 171,
              calories: 710,
            },
          ],
        }),
      ),
    ).toEqual([
      expect.objectContaining({
        labelId: "480858305181286402",
        sportType: 102,
        sportLabel: "Trail Run",
        date: "2026-10-07",
        durationSeconds: 3159,
        distanceMeters: 12530,
        averageHeartrate: 171,
      }),
    ]);

    for (const empty of [
      "No sport records found for the period 2026-10-01 to 2026-10-06.",
      "No data found",
      "Sport Records — 2026-10-01 to 2026-10-06 (0 records)",
      "null",
      "Data not available yet",
    ]) {
      expect(isCorosEmptyText(empty)).toBe(true);
      expect(parseCorosSportRecords(empty)).toEqual([]);
    }
  });

  it("parses activity summaries and durations", () => {
    expect(parseCorosDuration("52:39")).toBe(3159);
    expect(parseCorosDuration("1:02:03")).toBe(3723);
    expect(parseCorosDuration("7h 57min")).toBe(28_620);
    expect(parseCorosDuration("52m 39s")).toBe(3159);

    expect(
      parseCorosActivitySummary(
        "Sport(100) Activity Details\n\nWorkout Time: 52:39\nDistance: 12.53 km\nAverage Pace: 4:12 /km\nAverage Heart Rate: 171 bpm\nMax Heart Rate: 184 bpm\nCalories: 710 kcal\nElevation Gain: 120 m\nAverage Cadence: 178 spm\nTraining Load: 132\nDevice: COROS PACE 3",
      ),
    ).toEqual({
      durationSeconds: 3159,
      distanceMeters: 12530,
      averagePaceSecPerKm: 252,
      averageHeartrate: 171,
      maxHeartrate: 184,
      calories: 710,
      elevationGainMeters: 120,
      averageCadence: 178,
      averagePower: null,
      trainingLoad: 132,
      deviceName: "COROS PACE 3",
      location: null,
      title: null,
      weatherTempC: null,
    });
    expect(parseCorosActivitySummary("No data found").durationSeconds).toBeNull();
  });

  it("parses lap JSON and picks centimeters or meters from the activity distance", () => {
    const text = JSON.stringify({
      lapGroups: [
        {
          laps: [
            {
              lapIndex: 1,
              distance: 100_000,
              time: 360.41,
              totalLength: 360.41,
              avgPace: 360.41,
              avgHr: 143,
              maxHr: 152,
              avgCadence: 155,
              avgPower: 236,
              elevGain: 7,
            },
            {
              lapIndex: 2,
              distance: 200_000,
              time: 700,
              totalLength: 1_060.41,
              avgHr: 150,
              maxHr: 160,
            },
          ],
        },
      ],
    });
    const groups = parseCorosLapData(text);
    expect(groups).toHaveLength(1);
    expect(groups[0]?.laps[0]).toMatchObject({
      index: 1,
      distance: 100_000,
      timeSeconds: 360.41,
      avgHr: 143,
      maxHr: 152,
      avgCadence: 155,
      avgPower: 236,
      elevationGainMeters: 7,
    });
    // Distance values in centimeters need a 100x scale to match 3 km.
    expect(pickCorosLapGroup(groups, 3_000)).toEqual({
      laps: groups[0]!.laps,
      distanceScale: 100,
    });
    // Without a known distance, an impossible speed implies centimeters.
    expect(pickCorosLapGroup(groups, 0)?.distanceScale).toBe(100);
    expect(parseCorosLapData("No data found")).toEqual([]);
  });

  it("parses daily health, sleep overview, and sleep HRV replies", () => {
    const health = parseCorosDailyHealth(
      `Daily Health Data — Last 3 days | Resting HR (current): 99 bpm

--- 20261014 ---
Steps: 22 | Calories: 407 kcal
Test RHR: No data
Heart Rate: Avg 64 bpm | Min 41 bpm | Max 150 bpm

--- 20261015 ---
Steps: 8,420 | Calories: 2,310 kcal
Test RHR: 48 bpm
Heart Rate: Avg 61 bpm | Min 39 bpm | Max 142 bpm`,
    );
    expect(health).toEqual([
      {
        date: "2026-10-14",
        steps: 22,
        calories: 407,
        restingHeartRate: null,
        averageHeartRate: 64,
        minHeartRate: 41,
        maxHeartRate: 150,
        hrv: null,
        weightKg: null,
      },
      {
        date: "2026-10-15",
        steps: 8420,
        calories: 2310,
        restingHeartRate: 48,
        averageHeartRate: 61,
        minHeartRate: 39,
        maxHeartRate: 142,
        hrv: null,
        weightKg: null,
      },
    ]);
    expect(
      parseCorosDailyHealth(
        JSON.stringify([{ happenDay: 20261015, step: 8420, calorie: 2310, rhr: 48 }]),
      ),
    ).toEqual([
      expect.objectContaining({
        date: "2026-10-15",
        steps: 8420,
        calories: 2310,
        restingHeartRate: 48,
      }),
    ]);

    const sleep = parseCorosSleepOverview(
      `Sleep Overview

2026-10-15
Sleep Score: 91
Daily Sleep: 7h 57min (incl. naps)
Main Sleep (asleep): 7h 30min
Awake Time: 5 min
Naps Total: 27 min

2026-10-14
Sleep Score: 0
Daily Sleep: 6h 10min (incl. naps)`,
    );
    expect(sleep).toEqual([
      {
        date: "2026-10-14",
        sleepScore: null,
        sleepSeconds: 22_200,
        napSeconds: null,
        awakeSeconds: null,
      },
      {
        date: "2026-10-15",
        sleepScore: 91,
        sleepSeconds: 27_000,
        napSeconds: 1_620,
        awakeSeconds: 300,
      },
    ]);

    const hrv = parseCorosSleepHrv(
      "2026-10-15\nDaily average: 62.5 ms\nNormal range: 50-70 ms\n\n2026-10-14\nDaily average: 55 ms\nNormal range: 45-65 ms",
    );
    expect(hrv).toEqual([
      { date: "2026-10-14", hrvMs: 55 },
      { date: "2026-10-15", hrvMs: 62.5 },
    ]);
  });

  it("reads 64-bit plan IDs and finds an already scheduled workout", () => {
    expect(
      extractCorosIdInPlan(
        'Created. "idInPlan": 9223372036854775701, "name": "Easy run"',
      ),
    ).toBe("9223372036854775701");
    expect(extractCorosIdInPlan("idInPlan: 480858305181286402")).toBe(
      "480858305181286402",
    );
    expect(extractCorosIdInPlan("No ID here")).toBeNull();

    const scheduleText = `Training Schedule — 2026-12-31
- Easy Run (Run): idInPlan=9223372036854775701 | status: planned
- Tempo Run (Run): idInPlan=9223372036854775702 | status: planned`;
    expect(findCorosScheduledWorkout(scheduleText, "Easy Run")).toEqual({
      found: true,
      id: "9223372036854775701",
    });
    // Partial words do not count as a match.
    expect(findCorosScheduledWorkout(scheduleText, "Easy")).toEqual({
      found: false,
      id: null,
    });
    expect(findCorosScheduledWorkout(scheduleText, "Long Run")).toEqual({
      found: false,
      id: null,
    });
    expect(
      findCorosScheduledWorkout(
        JSON.stringify({
          days: [
            {
              date: "20261231",
              workouts: [
                { workoutName: "Easy Run", idInPlan: "9223372036854775701" },
              ],
            },
          ],
        }),
        "easy run",
      ),
    ).toEqual({ found: true, id: "9223372036854775701" });
    expect(findCorosScheduledWorkout("No workouts scheduled", "Easy Run")).toEqual({
      found: false,
      id: null,
    });
  });
});

/* -------------------------------------------------------------------------- */
/* Course mapping                                                             */
/* -------------------------------------------------------------------------- */

function runPlan(overrides: Partial<GarminWorkoutPlan> = {}): GarminWorkoutPlan {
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
        kind: "repeat",
        times: 4,
        steps: [
          {
            kind: "interval",
            duration: { type: "distance", meters: 1000 },
            target: { type: "pace", fastest: "3:50", slowest: "4:00" },
          },
          { kind: "rest", duration: { type: "time", seconds: 90 } },
        ],
      },
      {
        kind: "cooldown",
        duration: { type: "time", seconds: 600 },
        target: { type: "heart_rate_zone", zone: 1 },
      },
    ],
    ...overrides,
  };
}

describe("COROS course mapping", () => {
  it("maps running warmups, repeat groups, pace targets, and cooldowns", () => {
    const built = buildCorosCourse(runPlan());
    if (!built.ok) throw new Error("expected a course");
    expect(built.course.courseName).toBe("Threshold 4 x 1 km");
    expect(built.course.sportType).toBe(1);
    expect(built.course.sections).toEqual([
      { sectionType: 1, targetType: 2, targetValue: 600 },
      {
        intervalGroup: true,
        repeats: 4,
        sets: [
          {
            sectionType: 2,
            targetType: 1,
            targetValue: 1000,
            intensityType: 2,
            intensityValueStart: 240,
            intensityValueEnd: 230,
          },
          { sectionType: 3, targetType: 2, targetValue: 90 },
        ],
      },
      { sectionType: 4, targetType: 2, targetValue: 600 },
    ]);
    expect(built.notes).toEqual(["Warm up: HR zone 2", "Cool down: HR zone 1"]);
    expect(built.course.courseDescription).toContain("Controlled threshold work.");
    expect(built.course.courseDescription).toContain("Targets: Warm up: HR zone 2");
    for (const section of built.course.sections) {
      if ("intervalGroup" in section) {
        expect(section.repeats).toBeLessThanOrEqual(20);
      }
    }
  });

  it("maps custom heart-rate and power zones, and notes unsupported targets", () => {
    const running = buildCorosCourse(
      runPlan({
        steps: [
          {
            kind: "interval",
            duration: { type: "time", seconds: 300 },
            target: {
              type: "custom_zone",
              setId: "set-1",
              setName: "HR",
              stream: "heartrate",
              zoneIndex: 1,
              zoneName: "Zone 2",
              zoneCount: 5,
              min: 130,
              max: 150,
            },
          },
          {
            kind: "interval",
            duration: { type: "time", seconds: 300 },
            target: {
              type: "custom_zone",
              setId: "set-2",
              setName: "Power",
              stream: "watts",
              zoneIndex: 2,
              zoneName: "Zone 3",
              zoneCount: 5,
              min: 250,
              max: 280,
            },
          },
          {
            kind: "interval",
            duration: { type: "time", seconds: 300 },
            target: {
              type: "custom_zone",
              setId: "set-3",
              setName: "Cadence",
              stream: "cadence",
              zoneIndex: 1,
              zoneName: "Zone 2",
              zoneCount: 5,
              min: 170,
              max: 180,
            },
          },
        ],
      }),
    );
    if (!running.ok) throw new Error("expected a course");
    expect(running.course.sections[0]).toEqual({
      sectionType: 2,
      targetType: 2,
      targetValue: 300,
      intensityType: 1,
      intensityValueStart: 130,
      intensityValueEnd: 150,
    });
    expect(running.course.sections[1]).toEqual({
      sectionType: 2,
      targetType: 2,
      targetValue: 300,
    });
    expect(running.course.sections[2]).toEqual({
      sectionType: 2,
      targetType: 2,
      targetValue: 300,
    });
    expect(running.notes.join(" ")).toMatch(/power targets are only sent to COROS for cycling/);
    expect(running.notes.join(" ")).toMatch(/cadence targets are not supported/);

    const cycling = buildCorosCourse(
      runPlan({
        sport: "cycling",
        steps: [
          {
            kind: "interval",
            duration: { type: "time", seconds: 300 },
            target: {
              type: "custom_zone",
              setId: "set-2",
              setName: "Power",
              stream: "watts",
              zoneIndex: 2,
              zoneName: "Zone 3",
              zoneCount: 5,
              min: 250,
              max: 280,
            },
          },
          {
            kind: "interval",
            duration: { type: "time", seconds: 300 },
            target: {
              type: "custom_zone",
              setId: "set-4",
              setName: "Pace",
              stream: "pace",
              zoneIndex: 1,
              zoneName: "Zone 2",
              zoneCount: 4,
              min: 300,
              max: 330,
            },
          },
        ],
      }),
    );
    if (!cycling.ok) throw new Error("expected a course");
    expect(cycling.course.sportType).toBe(2);
    expect(cycling.course.sections[0]).toMatchObject({
      intensityType: 4,
      intensityValueStart: 250,
      intensityValueEnd: 280,
    });
    // Pace bands keep the faster bound in min; COROS takes the slow bound first.
    expect(cycling.course.sections[1]).toMatchObject({
      intensityType: 2,
      intensityValueStart: 330,
      intensityValueEnd: 300,
    });
  });

  it("keeps COROS warmup limits, rejects unsupported sports, and bounds text", () => {
    const longWarmup = buildCorosCourse(
      runPlan({
        steps: [
          { kind: "warmup", duration: { type: "time", seconds: 4_500 } },
          { kind: "cooldown", duration: { type: "lap_button" } },
          { kind: "interval", duration: { type: "lap_button" } },
        ],
      }),
    );
    if (!longWarmup.ok) throw new Error("expected a course");
    expect(longWarmup.course.sections).toEqual([
      { sectionType: 2, targetType: 2, targetValue: 4_500 },
      { sectionType: 2, targetType: 4 },
      { sectionType: 2, targetType: 4 },
    ]);
    expect(longWarmup.notes.join(" ")).toMatch(/saved as a training block/);

    expect(buildCorosCourse(runPlan({ sport: "swimming" }))).toEqual({
      ok: false,
      message: COROS_SUPPORTED_SPORTS_MESSAGE,
    });
    expect(buildCorosCourse(runPlan({ sport: "other" })).ok).toBe(false);

    const long = buildCorosCourse(
      runPlan({
        name: "N".repeat(150),
        description: "D".repeat(480),
        steps: [
          {
            kind: "warmup",
            duration: { type: "time", seconds: 600 },
            target: { type: "heart_rate_zone", zone: 2 },
          },
          {
            kind: "interval",
            duration: { type: "time", seconds: 300 },
            target: {
              type: "custom_zone",
              setId: "set-1",
              setName: "HR",
              stream: "heartrate",
              zoneIndex: 0,
              zoneName: "Zone 1",
              zoneCount: 5,
              min: 10,
              max: 400,
            },
          },
        ],
      }),
    );
    if (!long.ok) throw new Error("expected a course");
    expect(long.course.courseName.length).toBeLessThanOrEqual(100);
    expect(long.course.courseDescription.length).toBeLessThanOrEqual(1000);
    // Out-of-range heart-rate bounds are clamped and noted.
    expect(long.course.sections[1]).toMatchObject({
      intensityType: 1,
      intensityValueStart: 30,
      intensityValueEnd: 240,
    });
    expect(long.notes.join(" ")).toMatch(/adjusted to the COROS range of 30 to 240 bpm/);
  });

  it("validates the COROS schedule date window", () => {
    const now = Date.parse("2026-12-29T12:00:00Z");
    const window = corosScheduleDateWindow(now);
    expect(window).toEqual({ earliest: "2026-12-28", latest: "2027-03-29" });
    expect(validateCorosScheduleDate("2026-12-29", now)).toEqual({
      ok: true,
      date: "20261229",
    });
    expect(validateCorosScheduleDate("2026-12-28", now).ok).toBe(true);
    expect(validateCorosScheduleDate("2026-12-27", now).ok).toBe(false);
    expect(validateCorosScheduleDate("2027-03-29", now).ok).toBe(true);
    expect(validateCorosScheduleDate("2027-03-30", now).ok).toBe(false);
    expect(validateCorosScheduleDate("2026-02-30", now).ok).toBe(false);
    expect(validateCorosScheduleDate("tomorrow", now).ok).toBe(false);
  });
});

/* -------------------------------------------------------------------------- */
/* Proxy payloads                                                             */
/* -------------------------------------------------------------------------- */

const ACTIVITY_ID = corosActivityId({
  labelId: "480858305181286402",
  sportType: 100,
  date: "2026-10-06",
});

type ToolHandlers = Record<
  string,
  string | Record<string, unknown> | { isError: true; text: string }
>;

function mcpFetch(handlers: ToolHandlers) {
  const mcpCalls: { name: string; args: Record<string, unknown> }[] = [];
  const fetchImpl = vi.fn(async (_input: RequestInfo | URL, init?: RequestInit) => {
    const body = JSON.parse(String(init?.body)) as {
      id: number;
      method: string;
      params: Record<string, unknown>;
    };
    if (body.method === "tools/list") {
      return jsonRpc(body.id, {
        tools: Object.keys(handlers).map((name) => ({ name: `coros__${name}` })),
      });
    }
    if (body.method === "tools/call") {
      const name = String(body.params.name).replace(/^coros__/, "");
      const args = body.params.arguments as Record<string, unknown>;
      mcpCalls.push({ name, args });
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
      const text = typeof handler === "string" ? handler : JSON.stringify(handler);
      return jsonRpc(body.id, { content: [{ type: "text", text }] });
    }
    throw new Error(`Unexpected MCP method ${body.method}`);
  });
  return { fetchImpl: fetchImpl as unknown as typeof fetch, mcpCalls, mock: fetchImpl };
}

describe("COROS proxy payloads", () => {
  it("round-trips activity IDs and maps sport types", () => {
    expect(ACTIVITY_ID).toBe("cr480858305181286402-100-20261006");
    expect(parseCorosActivityId(ACTIVITY_ID)).toEqual({
      labelId: "480858305181286402",
      sportType: 100,
      date: "2026-10-06",
    });
    expect(parseCorosActivityId("fb123")).toBeNull();
    expect(parseCorosActivityId("cr123-100-20261399")).toBeNull();
    expect(corosSportTypeToIntervals(102)).toBe("TrailRun");
    expect(corosSportTypeToIntervals(204)).toBe("GravelRide");
    expect(corosSportTypeToIntervals(205)).toBe("MountainBikeRide");
    expect(corosSportTypeToIntervals(301)).toBe("Swim");
    expect(corosSportTypeToIntervals(402)).toBe("WeightTraining");
    expect(corosSportTypeToIntervals(9807, "Trail Run")).toBe("TrailRun");
    expect(corosSportTypeToIntervals(9807, "Indoor Cycling")).toBe("VirtualRide");
    expect(corosSportTypeToIntervals(9807)).toBe("Workout");
  });

  it("builds activity lists, detail, laps, and wellness from MCP tools", async () => {
    const { fetchImpl, mcpCalls } = mcpFetch({
      querySportRecords: SPORT_RECORDS,
      queryActivitySummary:
        "Sport(100) Activity Details\n\nWorkout Time: 52:39\nDistance: 12.53 km\nAverage Pace: 4:12 /km\nAverage Heart Rate: 171 bpm\nMax Heart Rate: 184 bpm\nCalories: 710 kcal",
      queryActivityDetail: "Device: COROS PACE 3\nLocation: Track",
      queryActivityLapData: {
        lapGroups: [
          {
            laps: [
              { lapIndex: 1, distance: 100_000, time: 252, avgHr: 165, maxHr: 175, avgCadence: 178 },
              { lapIndex: 2, distance: 100_000, time: 250, avgHr: 168, maxHr: 178, avgCadence: 179 },
            ],
          },
        ],
      },
      queryDailyHealthData:
        "Daily Health Data\n\n--- 20261014 ---\nSteps: 22 | Calories: 407 kcal\nTest RHR: No data\nHeart Rate: Avg 64 bpm | Min 41 bpm | Max 150 bpm",
      querySleepOverview:
        "Sleep Overview\n\n2026-10-14\nSleep Score: 80\nDaily Sleep: 7h 0min (incl. naps)\nMain Sleep (asleep): 6h 50min",
      querySleepHrv: "2026-10-14\nDaily average: 62.5 ms\nNormal range: 50-70 ms",
    });
    const context = {
      accessToken: "coros-access-token-1234567890",
      mcpUrl: MCP_URL,
      accountName: "Sam Lee",
      fetchImpl,
    };

    const athlete = await buildCorosProxyPayload(
      { resource: "athlete", upstreamPath: "/athlete/coros" },
      ["athlete", "coros"],
      context,
    );
    expect(athlete?.athlete).toMatchObject({ id: "coros", name: "Sam Lee" });

    const target = {
      resource: "activities" as const,
      upstreamPath: "/athlete/coros/activities",
      query: { oldest: "2026-10-01", newest: "2026-10-31" },
    };
    const list = await buildCorosProxyPayload(
      target,
      ["athlete", "coros", "activities"],
      context,
    );
    const activities = list?.activities as Record<string, unknown>[];
    expect(activities.map((activity) => activity.id)).toEqual([
      "cr480858305181286403-101-20261003",
      ACTIVITY_ID,
    ]);
    expect(activities[0]).toMatchObject({
      name: "Outdoor Run",
      type: "Run",
      distanceMeters: 10200,
      movingTimeSeconds: 3600,
      averageHeartRate: 142,
      averageSpeedMps: 2.83,
      calories: 640,
      trainingLoad: null,
    });
    expect(activities[1]).toMatchObject({
      id: ACTIVITY_ID,
      name: "Indoor Run",
      type: "Run",
      distanceMeters: 12530,
      movingTimeSeconds: 3159,
      averageHeartRate: 171,
      averageSpeedMps: 3.97,
      calories: 710,
    });
    expect(mcpCalls.find((call) => call.name === "querySportRecords")?.args).toEqual({
      startDate: "20261001",
      endDate: "20261031",
      sportTypeCodes: [65535],
      limit: 200,
    });

    // A second read for the same window comes from the cache.
    const callsBefore = mcpCalls.length;
    await buildCorosProxyPayload(
      target,
      ["athlete", "coros", "activities"],
      context,
    );
    expect(mcpCalls.length).toBe(callsBefore);

    const detail = await buildCorosProxyPayload(
      { resource: "activityDetail", upstreamPath: `/activity/${ACTIVITY_ID}` },
      ["activity", ACTIVITY_ID],
      context,
    );
    expect(detail?.activity).toMatchObject({
      id: ACTIVITY_ID,
      name: "Indoor Run",
      type: "Run",
      deviceName: "COROS PACE 3",
      distanceMeters: 12530,
      movingTimeSeconds: 3159,
      maxHeartRate: 184,
      averageHeartRate: 171,
      calories: 710,
      averageSpeedMps: 3.97,
      zoneSets: [],
    });

    const intervals = await buildCorosProxyPayload(
      { resource: "activityIntervals", upstreamPath: `/activity/${ACTIVITY_ID}/intervals` },
      ["activity", ACTIVITY_ID, "intervals"],
      context,
    );
    const rows = intervals?.intervals as Record<string, unknown>[];
    expect(rows).toHaveLength(2);
    // 100,000 cm laps become 1 km each.
    expect(rows[0]).toMatchObject({
      label: "Lap 1",
      distanceMeters: 1000,
      movingTimeSeconds: 252,
      averageSpeedMps: 3.97,
      averageHeartRate: 165,
      maxHeartRate: 175,
    });
    expect(rows[1]).toMatchObject({ startTimeSeconds: 252, endTimeSeconds: 502 });

    const wellness = await buildCorosProxyPayload(
      {
        resource: "wellnessRange",
        upstreamPath: "/athlete/coros/wellness",
        query: { oldest: "2026-10-13", newest: "2026-10-15" },
      },
      ["athlete", "coros", "wellness"],
      context,
    );
    expect(wellness?.wellness).toEqual([
      {
        date: "2026-10-14",
        restingHeartRate: null,
        hrv: 62.5,
        sleepSeconds: 24_600,
        sleepScore: 80,
        steps: 22,
        weightKg: null,
        ctl: null,
        atl: null,
        rampRate: null,
        readiness: null,
      },
    ]);
    expect(mcpCalls.find((call) => call.name === "queryDailyHealthData")?.args).toEqual({
      startDate: "20261013",
      endDate: "20261015",
      metrics: "all",
    });
    const wellnessCall = await buildCorosProxyPayload(
      { resource: "wellness", upstreamPath: "/athlete/coros/wellness/2026-10-14" },
      ["athlete", "coros", "wellness", "2026-10-15"],
      context,
    );
    expect(wellnessCall).toEqual({ wellness: null });
  });

  it("returns account events, empty curves, and no streams", async () => {
    const { fetchImpl } = mcpFetch({});
    const context = {
      accessToken: "coros-access-token-1234567890",
      mcpUrl: MCP_URL,
      loadAccountEvents: async () => [
        {
          id: "e1",
          startDateLocal: "2026-10-06T07:00:00",
          endDateLocal: null,
          category: "WORKOUT",
          type: "Run",
          name: "Easy run",
          description: null,
          plannedTimeSeconds: null,
          plannedDistanceMeters: null,
          plannedLoad: null,
        },
        {
          id: "e2",
          startDateLocal: "2026-11-06T07:00:00",
          endDateLocal: null,
          category: "WORKOUT",
          type: "Run",
          name: "Far away",
          description: null,
          plannedTimeSeconds: null,
          plannedDistanceMeters: null,
          plannedLoad: null,
        },
      ],
      fetchImpl,
    };
    const events = await buildCorosProxyPayload(
      {
        resource: "events",
        upstreamPath: "/athlete/coros/events",
        query: { oldest: "2026-10-01", newest: "2026-10-31" },
      },
      ["athlete", "coros", "events"],
      context,
    );
    expect(events?.events).toEqual([
      expect.objectContaining({ id: "e1", name: "Easy run" }),
    ]);

    const curves = await buildCorosProxyPayload(
      {
        resource: "athleteCurves",
        upstreamPath: "/athlete/coros/curves/pace",
        curveKind: "pace",
        query: { curves: "r.2026-10-01.2026-10-31" },
      },
      ["athlete", "coros", "curves", "pace"],
      context,
    );
    expect(curves).toEqual({ curves: [] });

    const streams = await buildCorosProxyPayload(
      { resource: "activityStreams", upstreamPath: `/activity/${ACTIVITY_ID}/streams` },
      ["activity", ACTIVITY_ID, "streams"],
      context,
    );
    expect(streams).toBeNull();
  });

  it("surfaces tool drift and argument errors instead of returning empty data", async () => {
    const target = {
      resource: "activities" as const,
      upstreamPath: "/athlete/coros/activities",
      query: { oldest: "2026-10-01", newest: "2026-10-31" },
    };
    const baseContext = {
      accessToken: "coros-access-token-1234567890",
      mcpUrl: MCP_URL,
    };

    // A renamed or missing core tool must fail loudly and must not be cached
    // as an empty activity list.
    const drift = mcpFetch({
      querySportRecords: { isError: true, text: "Unknown tool querySportRecords" },
    });
    const driftContext = { ...baseContext, fetchImpl: drift.fetchImpl };
    await expect(
      buildCorosProxyPayload(target, ["athlete", "coros", "activities"], driftContext),
    ).rejects.toMatchObject({ kind: "protocol" });
    await expect(
      buildCorosProxyPayload(target, ["athlete", "coros", "activities"], driftContext),
    ).rejects.toMatchObject({ kind: "protocol" });
    expect(
      drift.mcpCalls.filter((call) => call.name === "querySportRecords").length,
    ).toBeGreaterThanOrEqual(2);

    // Argument mismatches are reported too.
    clearCorosToolCache();
    const badArgs = mcpFetch({
      querySportRecords: {
        isError: true,
        text: "Invalid parameters: startDate format must be YYYY-MM-DD",
      },
    });
    await expect(
      buildCorosProxyPayload(target, ["athlete", "coros", "activities"], {
        ...baseContext,
        fetchImpl: badArgs.fetchImpl,
      }),
    ).rejects.toMatchObject({ kind: "rpc" });

    // Daily health is required for wellness, even when sleep loaded.
    clearCorosToolCache();
    const wellnessDrift = mcpFetch({
      queryDailyHealthData: {
        isError: true,
        text: "Unknown tool queryDailyHealthData",
      },
      querySleepOverview:
        "Sleep Overview\n\n2026-10-14\nSleep Score: 80\nDaily Sleep: 7h 0min (incl. naps)",
      querySleepHrv: "2026-10-14\nDaily average: 62.5 ms",
    });
    await expect(
      buildCorosProxyPayload(
        {
          resource: "wellnessRange",
          upstreamPath: "/athlete/coros/wellness",
          query: { oldest: "2026-10-13", newest: "2026-10-15" },
        },
        ["athlete", "coros", "wellness"],
        { ...baseContext, fetchImpl: wellnessDrift.fetchImpl },
      ),
    ).rejects.toMatchObject({ kind: "protocol" });

    // Optional detail tools still degrade to the activity record alone.
    clearCorosToolCache();
    const optional = mcpFetch({
      querySportRecords: SPORT_RECORDS,
      queryActivitySummary: {
        isError: true,
        text: "Unknown tool queryActivitySummary",
      },
    });
    const detail = await buildCorosProxyPayload(
      { resource: "activityDetail", upstreamPath: `/activity/${ACTIVITY_ID}` },
      ["activity", ACTIVITY_ID],
      { ...baseContext, fetchImpl: optional.fetchImpl },
    );
    expect(detail?.activity).toMatchObject({
      id: ACTIVITY_ID,
      name: "Indoor Run",
      distanceMeters: 12530,
      movingTimeSeconds: 3159,
    });
  });

  it("turns an auth-text reply into a reconnect error", async () => {
    const { fetchImpl } = mcpFetch({
      querySportRecords: { isError: true, text: "Token expired. Please sign in again." },
    });
    await expect(
      buildCorosProxyPayload(
        {
          resource: "activities",
          upstreamPath: "/athlete/coros/activities",
          query: { oldest: "2026-10-01", newest: "2026-10-31" },
        },
        ["athlete", "coros", "activities"],
        {
          accessToken: "coros-access-token-1234567890",
          mcpUrl: MCP_URL,
          fetchImpl,
        },
      ),
    ).rejects.toMatchObject({ kind: "unauthorized" });
  });
});

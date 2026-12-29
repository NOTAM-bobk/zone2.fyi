import { afterEach, describe, expect, it, vi } from "vitest";
import {
  OAUTH_ACCESS_TOKEN_PREFIX,
  API_KEY_PREFIX,
  formatScopes,
  hasApiScope,
  parseScopeList,
} from "@/lib/public-api/scopes";
import {
  generateApiKey,
  generateOpaqueToken,
  pkceS256Challenge,
  safeEqual,
  verifyPkceS256,
} from "@/lib/public-api/tokens";
import {
  isAllowedRedirectUri,
  parseClientAuth,
  parseRequestedScopes,
  redirectWithParams,
  validateAuthorizeRequest,
} from "@/lib/public-api/oauth";
import {
  parsePublicApiLimit,
  parsePublicApiRange,
} from "@/lib/public-api/data";
import { safeAuthNextPath } from "@/lib/auth/next-path";
import { requestOrigin } from "@/lib/public-api/http";
import {
  consumeOAuthCode,
  rotateOAuthToken,
  type StoredOAuthClient,
} from "@/lib/public-api/store";

describe("public API scopes", () => {
  it("parses space and comma lists in canonical order", () => {
    expect(parseScopeList("wellness:read profile:read")).toEqual([
      "profile:read",
      "wellness:read",
    ]);
    expect(parseScopeList("activities:read,unknown:scope")).toEqual([
      "activities:read",
    ]);
    expect(parseScopeList(undefined)).toEqual([]);
    expect(formatScopes(["wellness:read", "profile:read"])).toBe(
      "profile:read wellness:read",
    );
    expect(hasApiScope(["profile:read"], "activities:read")).toBe(false);
    expect(hasApiScope(["profile:read", "activities:read"], "activities:read")).toBe(
      true,
    );
  });

  it("rejects unknown OAuth scope requests", () => {
    expect(parseRequestedScopes(null)).toEqual(["profile:read"]);
    expect(parseRequestedScopes("activities:read profile:read")).toEqual([
      "profile:read",
      "activities:read",
    ]);
    expect(parseRequestedScopes("activities:read admin:all")).toBeNull();
  });
});

describe("public API tokens", () => {
  it("generates prefixed keys with a matching hash", async () => {
    const key = await generateApiKey();
    expect(key.key.startsWith(API_KEY_PREFIX)).toBe(true);
    expect(key.key.startsWith(key.prefix)).toBe(true);
    expect(key.prefix).toHaveLength(12);
    expect(key.hash).toMatch(/^[a-f0-9]{64}$/);
    const again = await generateApiKey();
    expect(again.key).not.toBe(key.key);
  });

  it("generates OAuth access tokens with the z2a prefix", async () => {
    const token = await generateOpaqueToken("z2a");
    expect(token.token.startsWith(OAUTH_ACCESS_TOKEN_PREFIX)).toBe(true);
    expect(safeEqual(token.hash, token.hash)).toBe(true);
    expect(safeEqual("abc", "abd")).toBe(false);
    expect(safeEqual("abc", "abcd")).toBe(false);
  });

  it("verifies PKCE S256 challenges", async () => {
    const verifier = "a".repeat(64);
    const challenge = await pkceS256Challenge(verifier);
    expect(challenge).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(await verifyPkceS256(verifier, challenge)).toBe(true);
    expect(await verifyPkceS256(`${verifier}b`, challenge)).toBe(false);
    expect(await verifyPkceS256("short", challenge)).toBe(false);
  });
});

describe("OAuth helpers", () => {
  it("allows HTTPS and loopback redirect URIs only", () => {
    expect(isAllowedRedirectUri("https://app.example.com/callback")).toBe(true);
    expect(isAllowedRedirectUri("http://localhost:3000/callback")).toBe(true);
    expect(isAllowedRedirectUri("http://127.0.0.1:8080/cb")).toBe(true);
    expect(isAllowedRedirectUri("http://app.example.com/callback")).toBe(false);
    expect(isAllowedRedirectUri("https://user:pass@app.example.com/cb")).toBe(false);
    expect(isAllowedRedirectUri("https://app.example.com/cb#frag")).toBe(false);
    expect(isAllowedRedirectUri("javascript:alert(1)")).toBe(false);
    expect(isAllowedRedirectUri("not a url")).toBe(false);
  });

  it("reads basic and form client credentials", () => {
    const basic = new Request("https://zone2.fyi/api/oauth/token", {
      headers: {
        Authorization: `Basic ${btoa("client%201:sec%3Aret")}`,
      },
    });
    expect(parseClientAuth(basic, new URLSearchParams())).toEqual({
      clientId: "client 1",
      clientSecret: "sec:ret",
    });
    const form = new Request("https://zone2.fyi/api/oauth/token");
    expect(
      parseClientAuth(
        form,
        new URLSearchParams({ client_id: "abc", client_secret: "xyz" }),
      ),
    ).toEqual({ clientId: "abc", clientSecret: "xyz" });
    expect(parseClientAuth(form, new URLSearchParams())).toBeNull();
  });

  it("appends parameters without dropping existing query values", () => {
    const url = redirectWithParams("https://app.example.com/cb?keep=1", {
      code: "z2c_abc",
      state: "s",
    });
    expect(url).toBe("https://app.example.com/cb?keep=1&code=z2c_abc&state=s");
  });

  it("validates authorization requests against registered redirect URIs", async () => {
    const client: StoredOAuthClient = {
      clientId: "z2c_test",
      clientSecretHash: null,
      tokenEndpointAuthMethod: "none",
      name: "Test App",
      description: "",
      homepageUrl: "",
      redirectUris: ["https://app.example.com/cb"],
      createdAt: "",
    };
    const findClient = async (id: string) => (id === client.clientId ? client : null);
    const challenge = await pkceS256Challenge("v".repeat(64));

    const ok = await validateAuthorizeRequest(findClient, {
      clientId: "z2c_test",
      redirectUri: "https://app.example.com/cb",
      responseType: "code",
      scope: "profile:read activities:read",
      state: "state-1",
      codeChallenge: challenge,
      codeChallengeMethod: "S256",
    });
    expect(ok.ok).toBe(true);
    if (ok.ok) {
      expect(ok.scopes).toEqual(["profile:read", "activities:read"]);
      expect(ok.state).toBe("state-1");
    }

    const badRedirect = await validateAuthorizeRequest(findClient, {
      clientId: "z2c_test",
      redirectUri: "https://evil.example.com/cb",
      responseType: "code",
      scope: "profile:read",
      state: null,
      codeChallenge: challenge,
      codeChallengeMethod: "S256",
    });
    expect(badRedirect.ok).toBe(false);
    if (!badRedirect.ok) expect(badRedirect.kind).toBe("redirect");

    const noPkce = await validateAuthorizeRequest(findClient, {
      clientId: "z2c_test",
      redirectUri: "https://app.example.com/cb",
      responseType: "code",
      scope: "profile:read",
      state: "s",
      codeChallenge: challenge,
      codeChallengeMethod: "plain",
    });
    expect(noPkce.ok).toBe(false);
    if (!noPkce.ok) {
      expect(noPkce.kind).toBe("request");
      expect(noPkce.redirectUri).toBe("https://app.example.com/cb");
    }

    const unknownClient = await validateAuthorizeRequest(findClient, {
      clientId: "z2c_missing",
      redirectUri: "https://app.example.com/cb",
      responseType: "code",
      scope: "profile:read",
      state: null,
      codeChallenge: challenge,
      codeChallengeMethod: "S256",
    });
    expect(unknownClient.ok).toBe(false);
    if (!unknownClient.ok) expect(unknownClient.kind).toBe("client");
  });
});

describe("public API query parsing", () => {
  const now = new Date("2026-12-27T12:00:00Z");

  it("defaults to the last 30 days", () => {
    const parsed = parsePublicApiRange(new URLSearchParams(), now);
    expect(parsed).toEqual({
      ok: true,
      range: { oldest: "2026-11-28", newest: "2026-12-27" },
    });
  });

  it("rejects bad dates, reversed ranges, and long ranges", () => {
    expect(
      parsePublicApiRange(new URLSearchParams({ newest: "2026-13-01" }), now).ok,
    ).toBe(false);
    expect(
      parsePublicApiRange(
        new URLSearchParams({ oldest: "2026-12-27", newest: "2026-12-01" }),
        now,
      ).ok,
    ).toBe(false);
    expect(
      parsePublicApiRange(
        new URLSearchParams({ oldest: "2025-01-01", newest: "2026-12-27" }),
        now,
      ).ok,
    ).toBe(false);
    expect(
      parsePublicApiRange(
        new URLSearchParams({ oldest: "2026-01-01", newest: "2026-12-27" }),
        now,
      ).ok,
    ).toBe(true);
  });

  it("validates limits", () => {
    expect(parsePublicApiLimit(new URLSearchParams())).toEqual({
      ok: true,
      limit: 100,
    });
    expect(parsePublicApiLimit(new URLSearchParams({ limit: "25" }))).toEqual({
      ok: true,
      limit: 25,
    });
    expect(parsePublicApiLimit(new URLSearchParams({ limit: "0" })).ok).toBe(false);
    expect(parsePublicApiLimit(new URLSearchParams({ limit: "501" })).ok).toBe(false);
    expect(parsePublicApiLimit(new URLSearchParams({ limit: "abc" })).ok).toBe(false);
  });
});

describe("sign-in next path", () => {
  it("accepts only same-site paths", () => {
    expect(safeAuthNextPath("/oauth/authorize?client_id=x")).toBe(
      "/oauth/authorize?client_id=x",
    );
    expect(safeAuthNextPath("https://evil.example.com")).toBeNull();
    expect(safeAuthNextPath("//evil.example.com")).toBeNull();
    expect(safeAuthNextPath("/\\evil")).toBeNull();
    expect(safeAuthNextPath("/login?next=/x")).toBeNull();
    expect(safeAuthNextPath(undefined)).toBeNull();
  });
});

describe("public API redirect origin", () => {
  function fakeRequest(url: string, headers: Record<string, string>): Request {
    return { url, headers: new Headers(headers) } as unknown as Request;
  }

  it("prefers the public host over the server bind address", () => {
    expect(
      requestOrigin(
        fakeRequest("http://0.0.0.0:3015/api/oauth/authorize", {
          host: "127.0.0.1:3015",
        }),
      ),
    ).toBe("http://127.0.0.1:3015");
  });

  it("prefers the first forwarded host and protocol from a proxy", () => {
    expect(
      requestOrigin(
        fakeRequest("http://0.0.0.0:3015/api/oauth/authorize", {
          host: "internal:3015",
          "x-forwarded-host": "preview.example.site, internal:3015",
          "x-forwarded-proto": "https,http",
        }),
      ),
    ).toBe("https://preview.example.site");
  });

  it("falls back to the request URL for unsafe forwarded values", () => {
    expect(
      requestOrigin(
        fakeRequest("http://127.0.0.1:3015/x", {
          "x-forwarded-host": "bad host/<script>",
          "x-forwarded-proto": "ftp",
        }),
      ),
    ).toBe("http://127.0.0.1:3015");
  });
});

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

describe("OAuth token rotation storage", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.unstubAllEnvs();
  });

  it("rotates a token only while the old refresh hash still matches", async () => {
    vi.stubEnv("SUPABASE_URL", "http://db.example.test");
    vi.stubEnv("SUPABASE_SERVICE_ROLE_KEY", "service-role-test-key");
    const calls: {
      url: string;
      method: string;
      prefer: string | null;
      body: Record<string, unknown> | null;
    }[] = [];
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
        calls.push({
          url: String(input),
          method: init?.method ?? "GET",
          prefer: new Headers(init?.headers).get("prefer"),
          body:
            typeof init?.body === "string"
              ? (JSON.parse(init.body) as Record<string, unknown>)
              : null,
        });
        return jsonResponse([{ id: "token-id" }]);
      }),
    );

    const rotated = await rotateOAuthToken("token-id", "old-refresh-hash", {
      scopes: ["profile:read"],
      accessTokenHash: "a".repeat(64),
      refreshTokenHash: "b".repeat(64),
      accessExpiresAt: "2026-12-27T13:00:00.000Z",
      refreshExpiresAt: "2027-01-26T12:00:00.000Z",
    });

    expect(rotated).toBe(true);
    expect(calls).toHaveLength(1);
    expect(calls[0]?.method).toBe("PATCH");
    expect(calls[0]?.url).toContain("/rest/v1/mytempo_oauth_tokens");
    expect(calls[0]?.url).toContain("id=eq.token-id");
    expect(calls[0]?.url).toContain("refresh_token_hash=eq.old-refresh-hash");
    expect(calls[0]?.url).toContain("revoked_at=is.null");
    expect(calls[0]?.prefer).toContain("return=representation");
    expect(calls[0]?.body).toMatchObject({
      scopes: "profile:read",
      access_token_hash: "a".repeat(64),
      refresh_token_hash: "b".repeat(64),
    });
  });

  it("reports a lost refresh race when no row changes", async () => {
    vi.stubEnv("SUPABASE_URL", "http://db.example.test");
    vi.stubEnv("SUPABASE_SERVICE_ROLE_KEY", "service-role-test-key");
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => jsonResponse([])),
    );

    const rotated = await rotateOAuthToken("token-id", "old-refresh-hash", {
      scopes: ["profile:read"],
      accessTokenHash: "a".repeat(64),
      refreshTokenHash: "b".repeat(64),
      accessExpiresAt: "2026-12-27T13:00:00.000Z",
      refreshExpiresAt: "2027-01-26T12:00:00.000Z",
    });
    expect(rotated).toBe(false);
  });

  it("consumes an OAuth code atomically while it is unused", async () => {
    vi.stubEnv("SUPABASE_URL", "http://db.example.test");
    vi.stubEnv("SUPABASE_SERVICE_ROLE_KEY", "service-role-test-key");
    const calls: { url: string; method: string; prefer: string | null }[] = [];
    let consumed = false;
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
        calls.push({
          url: String(input),
          method: init?.method ?? "GET",
          prefer: new Headers(init?.headers).get("prefer"),
        });
        if (consumed) return jsonResponse([]);
        consumed = true;
        return jsonResponse([{ id: "code-id" }]);
      }),
    );

    expect(await consumeOAuthCode("code-id")).toBe(true);
    expect(await consumeOAuthCode("code-id")).toBe(false);
    expect(calls).toHaveLength(2);
    expect(calls[0]?.method).toBe("PATCH");
    expect(calls[0]?.url).toContain("/rest/v1/mytempo_oauth_codes");
    expect(calls[0]?.url).toContain("id=eq.code-id");
    expect(calls[0]?.url).toContain("used_at=is.null");
    expect(calls[0]?.prefer).toContain("return=representation");
  });
});

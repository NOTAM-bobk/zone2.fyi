import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";

let mockSession: SessionPayload | null = null;

vi.mock("@/lib/session-server", () => ({
  readSessionFromCookies: vi.fn(async () => mockSession),
  requireSession: vi.fn(async () => mockSession),
}));

import {
  DELETE as deletePeerBests,
  PUT as putPeerBests,
} from "@/app/api/peer/bests/route";
import { GET as getPeerCompare } from "@/app/api/peer/compare/route";
import type { SessionPayload } from "@/lib/session";

const ORIGIN = "http://localhost:3000";
const SUPABASE_URL = "https://db.example.test";
const SERVICE_KEY = "service-role-test-key";
const ACCOUNT_ID = "11111111-1111-4111-8111-111111111111";
const ACCOUNT = {
  id: ACCOUNT_ID,
  email: "sam@example.com",
  publicId: "Z2-ME234567",
  displayName: "Sam Lee",
  namePublic: false,
};
const JOINED_SETTINGS = {
  trainingProfile: {
    ageBand: "40-49",
    gender: "woman",
    peerComparison: true,
  },
};

function accountSession(
  overrides: Record<string, unknown> = {},
): SessionPayload {
  return {
    sid: "sess-1234567890",
    iat: 1_700_000_000,
    exp: 1_900_000_000,
    account: ACCOUNT,
    ...overrides,
  } as unknown as SessionPayload;
}

type FetchCall = {
  url: URL;
  method: string;
  headers: Record<string, string>;
  bodyText: string | null;
  body: unknown;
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
      } else if (Array.isArray(init?.headers)) {
        for (const [key, value] of init.headers) {
          headers[key.toLowerCase()] = value;
        }
      } else if (init?.headers) {
        for (const [key, value] of Object.entries(init.headers)) {
          headers[key.toLowerCase()] = String(value);
        }
      }
      const bodyText = typeof init?.body === "string" ? init.body : null;
      const call: FetchCall = {
        url,
        method: (init?.method ?? "GET").toUpperCase(),
        headers,
        bodyText,
        body: bodyText ? JSON.parse(bodyText) : null,
      };
      calls.push(call);
      return handler(call);
    },
  );
  vi.stubGlobal("fetch", fetchMock);
  return { fetchMock, calls };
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

function comparePath(overrides: Record<string, string> = {}): string {
  const params = new URLSearchParams({
    sport: "run",
    distanceId: "run-5k",
    season: "all",
    ageBand: "40-49",
    gender: "woman",
    today: "2026-12-28",
    ...overrides,
  });
  return `/api/peer/compare?${params.toString()}`;
}

function withJoinedProfile(
  call: FetchCall,
  next: () => Response = () => new Response(null, { status: 204 }),
): Response {
  if (call.url.pathname === "/rest/v1/mytempo_account_data") {
    return json([{ settings: JOINED_SETTINGS }]);
  }
  return next();
}

beforeEach(() => {
  vi.stubEnv("SUPABASE_URL", SUPABASE_URL);
  vi.stubEnv("SUPABASE_SERVICE_ROLE_KEY", SERVICE_KEY);
  mockSession = null;
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
  mockSession = null;
});

describe("PUT /api/peer/bests", () => {
  it("replaces the athlete's best times with one rounded row per distance and season", async () => {
    mockSession = accountSession();
    const { calls } = installFetch((call) => withJoinedProfile(call));
    const response = await putPeerBests(
      makeRequest("/api/peer/bests", {
        method: "PUT",
        body: {
          today: "2026-12-28",
          bests: [
            { sport: "run", distanceId: "run-5k", season: "all", timeSeconds: 1334.4 },
            // A slower duplicate for the same key is ignored.
            { sport: "run", distanceId: "run-5k", season: "all", timeSeconds: 1500 },
            { sport: "run", distanceId: "run-5k", season: "year", timeSeconds: 1360 },
            { sport: "run", distanceId: "run-5k", season: "90d", timeSeconds: 1390 },
            { sport: "ride", distanceId: "ride-40k", season: "all", timeSeconds: 3900 },
          ],
        },
      }),
    );

    expect(response.status).toBe(200);
    expect(response.headers.get("cache-control")).toBe("no-store");
    expect(await response.json()).toEqual({ ok: true, saved: 4 });
    expect(calls).toHaveLength(3);

    const [profile, remove, insert] = calls;
    expect(profile!.method).toBe("GET");
    expect(profile!.url.pathname).toBe("/rest/v1/mytempo_account_data");
    expect(profile!.url.searchParams.get("select")).toBe("settings");
    expect(profile!.url.searchParams.get("account_id")).toBe(`eq.${ACCOUNT_ID}`);

    expect(remove!.method).toBe("DELETE");
    expect(remove!.url.pathname).toBe("/rest/v1/mytempo_peer_bests");
    expect(remove!.url.searchParams.get("account_id")).toBe(`eq.${ACCOUNT_ID}`);
    expect(remove!.headers.prefer).toBe("return=minimal");

    expect(insert!.method).toBe("POST");
    expect(insert!.url.pathname).toBe("/rest/v1/mytempo_peer_bests");
    expect(insert!.headers.authorization).toBe(`Bearer ${SERVICE_KEY}`);
    expect(insert!.headers.prefer).toBe("return=minimal");
    const rows = insert!.body as Record<string, unknown>[];
    expect(rows).toHaveLength(4);
    expect(rows.find((row) => row.distance_id === "run-5k" && row.season === "all")).toMatchObject({
      account_id: ACCOUNT_ID,
      sport: "run",
      distance_id: "run-5k",
      season: "all",
      season_key: "all",
      time_seconds: 1334,
      // The group comes from the saved profile, never the request body.
      age_band: "40-49",
      gender: "woman",
    });
    expect(rows.find((row) => row.season === "year")?.season_key).toBe("2026");
    expect(rows.find((row) => row.season === "90d")?.season_key).toBe("2026-12-28");
  });

  it("refuses to save when the saved profile has not joined peer comparison", async () => {
    mockSession = accountSession();
    const { calls } = installFetch((call) =>
      call.url.pathname === "/rest/v1/mytempo_account_data"
        ? json([
            {
              settings: {
                trainingProfile: {
                  ageBand: "40-49",
                  gender: "woman",
                  peerComparison: false,
                },
              },
            },
          ])
        : new Response(null, { status: 204 }),
    );
    const response = await putPeerBests(
      makeRequest("/api/peer/bests", {
        method: "PUT",
        body: {
          today: "2026-12-28",
          bests: [
            { sport: "run", distanceId: "run-5k", season: "all", timeSeconds: 1400 },
          ],
        },
      }),
    );
    expect(response.status).toBe(403);
    expect(await response.json()).toMatchObject({
      error: { code: "peer_not_joined" },
    });
    // Only the profile read ran; nothing was written.
    expect(calls).toHaveLength(1);
    expect(calls[0]!.method).toBe("GET");
  });

  it("saves the height band from saved settings and filters compare groups by it", async () => {
    mockSession = accountSession();
    const put = installFetch((call) =>
      call.url.pathname === "/rest/v1/mytempo_account_data"
        ? json([
            {
              settings: {
                trainingProfile: {
                  ...JOINED_SETTINGS.trainingProfile,
                  heightCm: 175,
                },
              },
            },
          ])
        : new Response(null, { status: 204 }),
    );
    const response = await putPeerBests(
      makeRequest("/api/peer/bests", {
        method: "PUT",
        body: {
          today: "2026-12-28",
          bests: [
            { sport: "run", distanceId: "run-5k", season: "all", timeSeconds: 1334 },
          ],
        },
      }),
    );
    expect(response.status).toBe(200);
    const insert = put.calls.find((call) => call.method === "POST");
    expect((insert!.body as Record<string, unknown>[])[0]).toMatchObject({
      age_band: "40-49",
      gender: "woman",
      height_band: "170-179",
    });

    const compare = installFetch(() =>
      json([
        { time_seconds: 1200 },
        { time_seconds: 1300 },
        { time_seconds: 1400 },
        { time_seconds: 1500 },
        { time_seconds: 1600 },
      ]),
    );
    const filtered = await getPeerCompare(
      makeRequest(comparePath({ heightBand: "170-179" })),
    );
    expect(filtered.status).toBe(200);
    expect(compare.calls[0]!.url.searchParams.get("height_band")).toBe(
      "eq.170-179",
    );
    expect((await filtered.json()).summary).toEqual({
      enough: true,
      minGroupSize: 5,
      count: 5,
      medianSeconds: 1400,
    });

    const invalid = await getPeerCompare(
      makeRequest(comparePath({ heightBand: "tall" })),
    );
    expect(invalid.status).toBe(400);

    // A height band in the request body is rejected, not trusted.
    const heightInBody = await putPeerBests(
      makeRequest("/api/peer/bests", {
        method: "PUT",
        body: {
          heightBand: "190plus",
          today: "2026-12-28",
          bests: [],
        },
      }),
    );
    expect(heightInBody.status).toBe(400);
  });

  it("removes saved times when the best list is empty", async () => {
    mockSession = accountSession();
    const { calls } = installFetch((call) => withJoinedProfile(call));
    const response = await putPeerBests(
      makeRequest("/api/peer/bests", {
        method: "PUT",
        body: { today: "2026-12-28", bests: [] },
      }),
    );
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ ok: true, saved: 0 });
    expect(calls.map((call) => call.method)).toEqual(["GET", "DELETE"]);
  });

  it("rejects non-standard distances, unknown fields, and group fields from the body", async () => {
    mockSession = accountSession();
    const { calls } = installFetch((call) => withJoinedProfile(call));
    const badDistance = await putPeerBests(
      makeRequest("/api/peer/bests", {
        method: "PUT",
        body: {
          today: "2026-12-28",
          bests: [
            { sport: "run", distanceId: "run-2k", season: "all", timeSeconds: 400 },
          ],
        },
      }),
    );
    expect(badDistance.status).toBe(400);
    expect(await badDistance.json()).toMatchObject({
      error: { code: "validation_error", message: "Choose a standard distance." },
    });

    const extraField = await putPeerBests(
      makeRequest("/api/peer/bests", {
        method: "PUT",
        body: {
          today: "2026-12-28",
          bests: [],
          activityName: "Morning run",
        },
      }),
    );
    expect(extraField.status).toBe(400);
    expect((await extraField.json()).error.code).toBe("validation_error");

    // The group is read from the saved profile, so a group in the body is rejected.
    const groupInBody = await putPeerBests(
      makeRequest("/api/peer/bests", {
        method: "PUT",
        body: {
          ageBand: "30-39",
          gender: "man",
          today: "2026-12-28",
          bests: [],
        },
      }),
    );
    expect(groupInBody.status).toBe(400);
    expect((await groupInBody.json()).error.code).toBe("validation_error");
    expect(calls).toHaveLength(0);
  });

  it("rejects implausible times and seasons that are out of order", async () => {
    mockSession = accountSession();
    const { calls } = installFetch((call) => withJoinedProfile(call));
    const tooFast = await putPeerBests(
      makeRequest("/api/peer/bests", {
        method: "PUT",
        body: {
          today: "2026-12-28",
          bests: [
            { sport: "run", distanceId: "run-5k", season: "all", timeSeconds: 1 },
          ],
        },
      }),
    );
    expect(tooFast.status).toBe(400);
    expect(await tooFast.json()).toMatchObject({
      error: {
        code: "validation_error",
        message: expect.stringContaining("outside the range"),
      },
    });

    const outOfOrder = await putPeerBests(
      makeRequest("/api/peer/bests", {
        method: "PUT",
        body: {
          today: "2026-12-28",
          bests: [
            { sport: "run", distanceId: "run-5k", season: "all", timeSeconds: 1500 },
            { sport: "run", distanceId: "run-5k", season: "year", timeSeconds: 1400 },
          ],
        },
      }),
    );
    expect(outOfOrder.status).toBe(400);
    expect((await outOfOrder.json()).error.message).toContain("all-time");
    expect(calls).toHaveLength(0);
  });

  it("requires a signed-in zone2 account and a same-origin request", async () => {
    const { calls } = installFetch((call) => withJoinedProfile(call));
    const body = {
      today: "2026-12-28",
      bests: [],
    };

    const anonymous = await putPeerBests(
      makeRequest("/api/peer/bests", { method: "PUT", body }),
    );
    expect(anonymous.status).toBe(401);
    expect((await anonymous.json()).error.code).toBe("account_required");

    // Demo sessions are read-only and cannot join.
    mockSession = accountSession({ demo: true });
    const demo = await putPeerBests(
      makeRequest("/api/peer/bests", { method: "PUT", body }),
    );
    expect(demo.status).toBe(401);

    mockSession = accountSession();
    const crossSite = await putPeerBests(
      makeRequest("/api/peer/bests", {
        method: "PUT",
        body,
        origin: "https://evil.example",
      }),
    );
    expect(crossSite.status).toBe(403);
    expect((await crossSite.json()).error.code).toBe("forbidden");
    expect(calls).toHaveLength(0);
  });

  it("reports when the peer table has not been created yet", async () => {
    mockSession = accountSession();
    installFetch(
      () =>
        new Response(
          JSON.stringify({
            code: "PGRST205",
            message: "Could not find the table 'public.mytempo_peer_bests'",
          }),
          { status: 404, headers: { "Content-Type": "application/json" } },
        ),
    );
    const response = await putPeerBests(
      makeRequest("/api/peer/bests", {
        method: "PUT",
        body: {
          today: "2026-12-28",
          bests: [],
        },
      }),
    );
    expect(response.status).toBe(503);
    expect(await response.json()).toMatchObject({
      error: {
        code: "peer_store_not_ready",
        message: "Something's not right. Try again.",
      },
    });
  });

  it("reports when Supabase storage is not configured", async () => {
    mockSession = accountSession();
    vi.stubEnv("SUPABASE_URL", "");
    const response = await putPeerBests(
      makeRequest("/api/peer/bests", {
        method: "PUT",
        body: {
          today: "2026-12-28",
          bests: [],
        },
      }),
    );
    expect(response.status).toBe(503);
    expect((await response.json()).error.code).toBe("peer_store_not_configured");
  });
});

describe("DELETE /api/peer/bests", () => {
  it("removes every saved best time for the athlete", async () => {
    mockSession = accountSession();
    const { calls } = installFetch(() => new Response(null, { status: 204 }));
    const response = await deletePeerBests(
      makeRequest("/api/peer/bests", { method: "DELETE" }),
    );
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ ok: true });
    expect(calls).toHaveLength(1);
    expect(calls[0]!.method).toBe("DELETE");
    expect(calls[0]!.url.pathname).toBe("/rest/v1/mytempo_peer_bests");
    expect(calls[0]!.url.searchParams.get("account_id")).toBe(`eq.${ACCOUNT_ID}`);
  });

  it("succeeds when the peer store has nothing stored yet", async () => {
    mockSession = accountSession();
    const { calls } = installFetch(() => json({}, 500));
    vi.stubEnv("SUPABASE_URL", "");
    const response = await deletePeerBests(
      makeRequest("/api/peer/bests", { method: "DELETE" }),
    );
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ ok: true });
    expect(calls).toHaveLength(0);
  });

  it("requires a signed-in account", async () => {
    const response = await deletePeerBests(
      makeRequest("/api/peer/bests", { method: "DELETE" }),
    );
    expect(response.status).toBe(401);
  });
});

describe("GET /api/peer/compare", () => {
  it("returns only fixed group numbers for a group with five or more athletes", async () => {
    mockSession = accountSession();
    const { calls } = installFetch(() =>
      json([
        { time_seconds: 1200 },
        { time_seconds: 1300 },
        { time_seconds: 1400 },
        { time_seconds: 1500 },
        { time_seconds: 1600 },
      ]),
    );
    const response = await getPeerCompare(makeRequest(comparePath()));
    expect(response.status).toBe(200);
    expect(response.headers.get("cache-control")).toBe("no-store");
    const text = await response.text();
    expect(JSON.parse(text)).toEqual({
      ok: true,
      summary: {
        enough: true,
        minGroupSize: 5,
        count: 5,
        medianSeconds: 1400,
      },
    });
    // Individual peer times, account ids, and any rank oracle stay off the wire.
    expect(text).not.toContain("fasterThanPercent");
    expect(text).not.toContain("1200");
    expect(text).not.toContain("account_id");
    expect(text).not.toContain(ACCOUNT_ID);

    expect(calls).toHaveLength(1);
    const call = calls[0]!;
    expect(call.method).toBe("GET");
    expect(call.url.pathname).toBe("/rest/v1/mytempo_peer_bests");
    expect(call.url.searchParams.get("select")).toBe("time_seconds");
    expect(call.url.searchParams.get("sport")).toBe("eq.run");
    expect(call.url.searchParams.get("distance_id")).toBe("eq.run-5k");
    expect(call.url.searchParams.get("season")).toBe("eq.all");
    expect(call.url.searchParams.get("age_band")).toBe("eq.40-49");
    expect(call.url.searchParams.get("gender")).toBe("eq.woman");
    expect(call.url.searchParams.get("season_key")).toBe("eq.all");
    expect(call.url.searchParams.get("limit")).toBe("5000");
  });

  it("ignores an extra seconds query value so the answer cannot be probed", async () => {
    mockSession = accountSession();
    installFetch(() =>
      json([
        { time_seconds: 1200 },
        { time_seconds: 1300 },
        { time_seconds: 1400 },
        { time_seconds: 1500 },
        { time_seconds: 1600 },
      ]),
    );
    const response = await getPeerCompare(
      makeRequest(comparePath({ seconds: "1250" })),
    );
    expect(response.status).toBe(200);
    expect((await response.json()).summary).toEqual({
      enough: true,
      minGroupSize: 5,
      count: 5,
      medianSeconds: 1400,
    });
  });

  it("hides the count and numbers for a group smaller than five", async () => {
    mockSession = accountSession();
    installFetch(() =>
      json([
        { time_seconds: 1201 },
        { time_seconds: 1302 },
        { time_seconds: 1403 },
        { time_seconds: 1504 },
      ]),
    );
    const response = await getPeerCompare(makeRequest(comparePath()));
    expect(response.status).toBe(200);
    const text = await response.text();
    expect(JSON.parse(text)).toEqual({
      ok: true,
      summary: {
        enough: false,
        minGroupSize: 5,
        count: null,
        medianSeconds: null,
      },
    });
    for (const time of ["1201", "1302", "1403", "1504"]) {
      expect(text).not.toContain(time);
    }
  });

  it("applies exact season keys for this year and a seven-day floor for last 90 days", async () => {
    mockSession = accountSession();
    const { calls } = installFetch(() =>
      json([
        { time_seconds: 1200 },
        { time_seconds: 1300 },
        { time_seconds: 1400 },
        { time_seconds: 1500 },
        { time_seconds: 1600 },
      ]),
    );
    await getPeerCompare(makeRequest(comparePath({ season: "year" })));
    await getPeerCompare(makeRequest(comparePath({ season: "90d" })));
    expect(calls[0]!.url.searchParams.get("season")).toBe("eq.year");
    expect(calls[0]!.url.searchParams.get("season_key")).toBe("eq.2026");
    expect(calls[1]!.url.searchParams.get("season")).toBe("eq.90d");
    expect(calls[1]!.url.searchParams.get("season_key")).toBe("gte.2026-12-22");
  });

  it("validates the group and requires a signed-in account", async () => {
    mockSession = accountSession();
    const { calls } = installFetch(() => json([]));
    const missingGender = await getPeerCompare(
      makeRequest("/api/peer/compare?sport=run&distanceId=run-5k&season=all&ageBand=40-49&today=2026-12-28"),
    );
    expect(missingGender.status).toBe(400);
    const badDistance = await getPeerCompare(
      makeRequest(comparePath({ sport: "run", distanceId: "run-2k" })),
    );
    expect(badDistance.status).toBe(400);
    expect((await badDistance.json()).error.message).toBe("Choose a standard distance.");
    expect(calls).toHaveLength(0);

    mockSession = null;
    const anonymous = await getPeerCompare(makeRequest(comparePath()));
    expect(anonymous.status).toBe(401);
    expect((await anonymous.json()).error.code).toBe("account_required");
  });

  it("reports when Supabase storage is not configured", async () => {
    mockSession = accountSession();
    vi.stubEnv("SUPABASE_URL", "");
    const response = await getPeerCompare(makeRequest(comparePath()));
    expect(response.status).toBe(503);
    expect((await response.json()).error.code).toBe("peer_store_not_configured");
  });
});

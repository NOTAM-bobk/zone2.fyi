import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";
import {
  GET as getGroups,
  POST as postGroup,
} from "@/app/api/coach/groups/route";
import { PATCH as patchGroup } from "@/app/api/coach/groups/[groupId]/route";
import {
  DELETE as deleteGroupMember,
  POST as addGroupMember,
} from "@/app/api/coach/groups/[groupId]/athletes/route";
import {
  GET as getAthleteSettings,
  PUT as putAthleteSettings,
} from "@/app/api/coach/athletes/settings/route";
import {
  coachAthleteBulkSettingsSchema,
  coachAthleteZonesSchema,
  coachCustomFieldsSchema,
  coachGroupCreateSchema,
  coachGroupUpdateSchema,
  mergeCoachAthleteSettings,
  normalizeCoachGroupSettings,
} from "@/lib/coach/rules";
import {
  addCoachGroupMember,
  createCoachGroup,
  deleteCoachGroup,
  listCoachGroups,
  saveCoachAthleteSettings,
  updateCoachGroup,
  GROUPS_NOT_READY_MESSAGE,
} from "@/lib/coach/groups";
import { CoachStoreError } from "@/lib/coach/supabase";
import type { AccountInfo } from "@/lib/account/rules";
import {
  createSessionToken,
  readSessionToken,
  type SessionPayload,
} from "@/lib/session";

const ORIGIN = "http://localhost:3000";
const SUPABASE_URL = "https://db.example.test";
const COACH_ID = "11111111-1111-4111-8111-111111111111";
const ATHLETE_ID = "22222222-2222-4222-8222-222222222222";
const CONTACT_ID = "44444444-4444-4444-8444-444444444444";
const COACH_PUBLIC = "Z2-CACH2345";
const ATHLETE_PUBLIC = "Z2-ME234567";
const CONTACT_PUBLIC = "Z2-MAYA2345";
const GROUP_ID = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const LINK_ID = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
const NOW_ISO = "2026-12-28T09:00:00.000Z";

const COACH_ACCOUNT = {
  id: COACH_ID,
  email: "coach@example.com",
  publicId: COACH_PUBLIC,
  displayName: "Coach Casey",
  namePublic: true,
};

const ACCOUNT_ROWS = [
  { id: COACH_ID, public_id: COACH_PUBLIC, display_name: "Coach Casey", email: "coach@example.com" },
  { id: ATHLETE_ID, public_id: ATHLETE_PUBLIC, display_name: "Avery Stone", email: "athlete@example.com" },
  { id: CONTACT_ID, public_id: CONTACT_PUBLIC, display_name: "Maya Chen", name_is_public: true },
];

const ATHLETE_REF = { id: ATHLETE_ID, publicId: ATHLETE_PUBLIC, name: "Avery Stone" };

let mockSession: SessionPayload | null = null;

vi.mock("@/lib/session-server", () => ({
  readSessionFromCookies: vi.fn(async () => mockSession),
  requireSession: vi.fn(async () => mockSession),
}));

type FetchCall = {
  url: URL;
  method: string;
  body: unknown;
  headers: Record<string, string>;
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
      } else if (init?.headers) {
        for (const [key, value] of Object.entries(
          init.headers as Record<string, string>,
        )) {
          headers[key.toLowerCase()] = value;
        }
      }
      const bodyText = typeof init?.body === "string" ? init.body : null;
      const call: FetchCall = {
        url,
        method: (init?.method ?? "GET").toUpperCase(),
        body: bodyText ? JSON.parse(bodyText) : null,
        headers,
      };
      calls.push(call);
      return handler(call);
    },
  );
  vi.stubGlobal("fetch", fetchMock);
  return { fetchMock, calls };
}

function tableOf(url: URL): string {
  return url.pathname.split("/").pop() ?? "";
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

function accountsResponse(url: URL): Response {
  const publicId = url.searchParams.get("public_id");
  if (publicId?.startsWith("eq.")) {
    const wanted = publicId.slice(3).toUpperCase();
    return json(
      ACCOUNT_ROWS.filter((row) => row.public_id === wanted).slice(0, 1),
    );
  }
  const idParam = url.searchParams.get("id");
  if (idParam?.startsWith("in.(") && idParam.endsWith(")")) {
    const wanted = new Set(idParam.slice(4, -1).split(","));
    return json(ACCOUNT_ROWS.filter((row) => wanted.has(row.id)));
  }
  return json([]);
}

/** Stateful mock storage for groups, members, links, and settings. */
function installStore(options: {
  group?: Record<string, unknown> | null;
  members?: Record<string, unknown>[];
  links?: Record<string, unknown>[];
  settings?: Record<string, unknown>[];
  acceptedAthleteIds?: string[];
} = {}) {
  const group = options.group ?? null;
  const members = [...(options.members ?? [])];
  const links = [...(options.links ?? [])];
  const settingsRows = [...(options.settings ?? [])];
  let createdGroup: Record<string, unknown> | null = group;
  const acceptedAthleteIds = options.acceptedAthleteIds ?? [ATHLETE_ID];

  return installFetch(({ url, method, body }) => {
    const table = tableOf(url);
    if (table === "mytempo_accounts" && method === "GET") {
      return accountsResponse(url);
    }
    if (table === "mytempo_coach_groups") {
      if (method === "GET") return json(createdGroup ? [createdGroup] : []);
      if (method === "POST") {
        createdGroup = {
          id: GROUP_ID,
          owner_account_id: (body as Record<string, unknown>).owner_account_id,
          name: (body as Record<string, unknown>).name,
          default_coach_account_id:
            (body as Record<string, unknown>).default_coach_account_id ?? null,
          settings: (body as Record<string, unknown>).settings ?? {},
          created_at: NOW_ISO,
          updated_at: NOW_ISO,
        };
        return json([createdGroup], 201);
      }
      if (method === "PATCH") {
        if (!createdGroup) return json([]);
        const patch = body as Record<string, unknown>;
        createdGroup = {
          ...createdGroup,
          ...(patch.name !== undefined ? { name: patch.name } : {}),
          ...(patch.default_coach_account_id !== undefined
            ? { default_coach_account_id: patch.default_coach_account_id }
            : {}),
          ...(patch.settings !== undefined ? { settings: patch.settings } : {}),
          updated_at: NOW_ISO,
        };
        return json([createdGroup]);
      }
      if (method === "DELETE") {
        if (!createdGroup) return json([]);
        const removed = createdGroup;
        createdGroup = null;
        return json([removed]);
      }
    }
    if (table === "mytempo_coach_group_members") {
      if (method === "GET") return json(members);
      if (method === "POST") {
        const row = body as Record<string, unknown>;
        const exists = members.some(
          (member) =>
            member.group_id === row.group_id &&
            member.athlete_account_id === row.athlete_account_id,
        );
        if (exists) return json([]);
        const inserted = { ...row, added_at: NOW_ISO };
        members.push(inserted);
        return json([inserted], 201);
      }
      if (method === "DELETE") {
        return json(members.slice(0, 1));
      }
    }
    if (table === "mytempo_coach_athletes") {
      if (method === "GET") {
        if (url.searchParams.get("status") === "eq.accepted") {
          return json(
            acceptedAthleteIds.map((id) => ({ athlete_account_id: id })),
          );
        }
        return json(links);
      }
      if (method === "POST") {
        const row = body as Record<string, unknown>;
        const existing = links.find(
          (link) =>
            link.coach_account_id === row.coach_account_id &&
            link.athlete_account_id === row.athlete_account_id,
        );
        if (existing) return json([]);
        const inserted = { id: LINK_ID, status: "pending", ...row };
        links.push(inserted);
        return json([{ id: LINK_ID, status: "pending" }], 201);
      }
    }
    if (table === "mytempo_coach_athlete_settings") {
      if (method === "GET") return json(settingsRows);
      if (method === "POST") {
        const incoming = Array.isArray(body)
          ? (body as Record<string, unknown>[])
          : [];
        for (const row of incoming) {
          const index = settingsRows.findIndex(
            (existing) =>
              existing.coach_account_id === row.coach_account_id &&
              existing.athlete_account_id === row.athlete_account_id,
          );
          if (index >= 0) settingsRows[index] = row;
          else settingsRows.push(row);
        }
        return json(incoming, 201);
      }
    }
    throw new Error(`Unexpected request: ${method} ${url}`);
  });
}

async function signIn(account: AccountInfo | null) {
  mockSession = account
    ? await readSessionToken(await createSessionToken({ account }))
    : null;
}

beforeEach(() => {
  vi.stubEnv("SUPABASE_URL", SUPABASE_URL);
  vi.stubEnv("SUPABASE_SERVICE_ROLE_KEY", "service-role-test-key");
  mockSession = null;
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
  mockSession = null;
});

describe("group and bulk settings rules", () => {
  it("validates group create and update payloads", () => {
    const created = coachGroupCreateSchema.safeParse({
      name: "  Riverside   Run Club ",
      defaultCoach: "z2-cach2345",
      settings: { autoAssignCoach: true },
    });
    expect(created.success).toBe(true);
    if (created.success) {
      expect(created.data.name).toBe("Riverside Run Club");
      expect(created.data.defaultCoach).toBe(COACH_PUBLIC);
      expect(created.data.settings).toEqual({ autoAssignCoach: true });
    }
    expect(
      coachGroupCreateSchema.safeParse({
        name: "Club",
        settings: { unknownKey: true },
      }).success,
    ).toBe(false);
    expect(
      coachGroupCreateSchema.safeParse({ name: "   " }).success,
    ).toBe(false);
    expect(coachGroupUpdateSchema.safeParse({}).success).toBe(false);
    expect(
      coachGroupUpdateSchema.safeParse({ defaultCoach: null }).success,
    ).toBe(true);
    expect(
      normalizeCoachGroupSettings({ autoAssignCoach: true }),
    ).toEqual({
      autoAssignCoach: true,
      shareActivities: true,
      allowDirectMessages: true,
      requireAthleteApproval: true,
    });
    expect(normalizeCoachGroupSettings("bad")).toEqual({
      autoAssignCoach: false,
      shareActivities: true,
      allowDirectMessages: true,
      requireAthleteApproval: true,
    });
  });

  it("validates custom fields, zones, features, and bulk payloads", () => {
    expect(
      coachCustomFieldsSchema.safeParse([
        { key: "Squad", value: "A" },
        { key: "Category", value: "" },
      ]).success,
    ).toBe(true);
    expect(
      coachCustomFieldsSchema.safeParse([
        { key: "Squad", value: "A" },
        { key: "squad", value: "B" },
      ]).success,
    ).toBe(false);
    expect(
      coachCustomFieldsSchema.safeParse([{ key: "", value: "A" }]).success,
    ).toBe(false);

    expect(
      coachAthleteZonesSchema.safeParse({
        ftpWatts: 280,
        maxHeartRate: 190,
        restingHeartRate: null,
      }).success,
    ).toBe(true);
    expect(
      coachAthleteZonesSchema.safeParse({ ftpWatts: 10 }).success,
    ).toBe(false);
    expect(
      coachAthleteZonesSchema.safeParse({ maxHeartRate: 400 }).success,
    ).toBe(false);

    const bulk = coachAthleteBulkSettingsSchema.safeParse({
      athletes: [ATHLETE_PUBLIC, "z2-me234567", CONTACT_PUBLIC],
      settings: { features: { directMessages: false } },
    });
    expect(bulk.success).toBe(true);
    if (bulk.success) {
      expect(bulk.data.athletes).toEqual([ATHLETE_PUBLIC, CONTACT_PUBLIC]);
    }
    expect(
      coachAthleteBulkSettingsSchema.safeParse({
        athletes: [],
        settings: { features: { directMessages: false } },
      }).success,
    ).toBe(false);
    expect(
      coachAthleteBulkSettingsSchema.safeParse({
        athletes: [ATHLETE_PUBLIC],
        settings: { features: { unknown: true } },
      }).success,
    ).toBe(false);
    expect(
      coachAthleteBulkSettingsSchema.safeParse({
        athletes: [ATHLETE_PUBLIC],
        settings: {},
      }).success,
    ).toBe(false);
  });

  it("merges only the settings blocks that were provided", () => {
    const merged = mergeCoachAthleteSettings(
      {
        customFields: [{ key: "Squad", value: "A" }],
        zones: { ftpWatts: 250, maxHeartRate: 185 },
        features: { directMessages: true },
      },
      {
        zones: { ftpWatts: 275, restingHeartRate: null },
        features: { activityNotes: false },
      },
    );
    expect(merged).toEqual({
      customFields: [{ key: "Squad", value: "A" }],
      zones: { ftpWatts: 275, maxHeartRate: 185, restingHeartRate: null },
      features: { directMessages: true, activityNotes: false },
    });

    const replaced = mergeCoachAthleteSettings(merged, {
      customFields: [],
    });
    expect(replaced.customFields).toEqual([]);
    expect(replaced.zones.ftpWatts).toBe(275);
    expect(replaced.features.directMessages).toBe(true);
  });
});

describe("coach group storage", () => {
  it("creates a group with the owner as default coach and lists it", async () => {
    const { calls } = installStore();
    const result = await createCoachGroup({
      owner: { accountId: COACH_ID, publicId: COACH_PUBLIC, name: "Coach Casey" },
      name: "Riverside Run Club",
      defaultCoachPublicId: COACH_PUBLIC,
      settings: { autoAssignCoach: true, shareActivities: false },
    });
    expect(result.group.id).toBe(GROUP_ID);
    expect(result.group.name).toBe("Riverside Run Club");
    expect(result.group.defaultCoach).toEqual({
      publicId: COACH_PUBLIC,
      name: "Coach Casey",
    });
    expect(result.group.settings).toEqual({
      autoAssignCoach: true,
      shareActivities: false,
      allowDirectMessages: true,
      requireAthleteApproval: true,
    });
    const insert = calls.find(
      (call) => call.method === "POST" && tableOf(call.url) === "mytempo_coach_groups",
    );
    expect(insert?.body).toMatchObject({
      owner_account_id: COACH_ID,
      name: "Riverside Run Club",
      default_coach_account_id: COACH_ID,
    });
    const text = JSON.stringify(result);
    expect(text).not.toContain(COACH_ID);
    expect(text).not.toContain("coach@example.com");
  });

  it("rejects a default coach who is not the owner or an accepted coach", async () => {
    installFetch(({ url, method }) => {
      if (tableOf(url) === "mytempo_coach_athletes" && method === "GET") {
        return json([]);
      }
      throw new Error(`Unexpected request: ${method} ${url}`);
    });
    await expect(
      createCoachGroup({
        owner: { accountId: COACH_ID, publicId: COACH_PUBLIC, name: "Coach Casey" },
        name: "Squad",
        defaultCoachPublicId: CONTACT_PUBLIC,
      }),
    ).rejects.toMatchObject({
      status: 400,
      code: "validation_error",
      field: "defaultCoach",
    });
  });

  it("adds a member and sends an automatic coach request from the default coach", async () => {
    const { calls } = installStore({
      group: {
        id: GROUP_ID,
        owner_account_id: COACH_ID,
        name: "Riverside Run Club",
        default_coach_account_id: COACH_ID,
        settings: { autoAssignCoach: true },
        created_at: NOW_ISO,
        updated_at: NOW_ISO,
      },
    });
    const result = await addCoachGroupMember({
      ownerAccountId: COACH_ID,
      groupId: GROUP_ID,
      athleteText: ATHLETE_PUBLIC,
    });
    expect(result).toEqual({
      athlete: { publicId: ATHLETE_PUBLIC, name: "Avery Stone" },
      alreadyMember: false,
      assigned: true,
    });
    const linkPost = calls.find(
      (call) =>
        call.method === "POST" && tableOf(call.url) === "mytempo_coach_athletes",
    );
    expect(linkPost?.body).toEqual({
      coach_account_id: COACH_ID,
      athlete_account_id: ATHLETE_ID,
      status: "pending",
    });
  });

  it("does not send a coach request when auto-assign is off", async () => {
    const { calls } = installStore({
      group: {
        id: GROUP_ID,
        owner_account_id: COACH_ID,
        name: "Squad",
        default_coach_account_id: COACH_ID,
        settings: { autoAssignCoach: false },
        created_at: NOW_ISO,
        updated_at: NOW_ISO,
      },
    });
    const result = await addCoachGroupMember({
      ownerAccountId: COACH_ID,
      groupId: GROUP_ID,
      athleteText: ATHLETE_PUBLIC,
    });
    expect(result.assigned).toBe(false);
    expect(
      calls.some((call) => tableOf(call.url) === "mytempo_coach_athletes"),
    ).toBe(false);
  });

  it("assigns the default coach to existing members when auto-assign turns on", async () => {
    const { calls } = installStore({
      group: {
        id: GROUP_ID,
        owner_account_id: COACH_ID,
        name: "Squad",
        default_coach_account_id: null,
        settings: { autoAssignCoach: false },
        created_at: NOW_ISO,
        updated_at: NOW_ISO,
      },
      members: [{ group_id: GROUP_ID, athlete_account_id: ATHLETE_ID, added_at: NOW_ISO }],
    });
    const result = await updateCoachGroup({
      owner: { accountId: COACH_ID, publicId: COACH_PUBLIC, name: "Coach Casey" },
      groupId: GROUP_ID,
      defaultCoachPublicId: COACH_PUBLIC,
      settings: { autoAssignCoach: true },
    });
    expect(result.assigned).toBe(1);
    expect(result.group.defaultCoach?.publicId).toBe(COACH_PUBLIC);
    expect(result.group.members).toEqual([
      {
        publicId: ATHLETE_PUBLIC,
        name: "Avery Stone",
        addedAt: NOW_ISO,
        coachLinkStatus: "pending",
      },
    ]);
    const linkPost = calls.find(
      (call) =>
        call.method === "POST" && tableOf(call.url) === "mytempo_coach_athletes",
    );
    expect(linkPost?.body).toMatchObject({
      coach_account_id: COACH_ID,
      athlete_account_id: ATHLETE_ID,
    });
  });

  it("maps missing group tables to a migration message", async () => {
    installFetch(() => new Response("relation does not exist", { status: 404 }));
    await expect(listCoachGroups(COACH_ID)).rejects.toMatchObject({
      status: 503,
      code: "coach_not_ready",
      message: GROUPS_NOT_READY_MESSAGE,
    });
    expect(GROUPS_NOT_READY_MESSAGE).toContain(
      "20270105000000_coach_groups.sql",
    );
  });

  it("returns 404 when deleting a group that is not owned", async () => {
    installStore();
    await expect(
      deleteCoachGroup({ ownerAccountId: COACH_ID, groupId: GROUP_ID }),
    ).rejects.toBeInstanceOf(CoachStoreError);
  });
});

describe("bulk athlete settings storage", () => {
  it("merges a patch onto existing athlete settings and keeps other blocks", async () => {
    const { calls } = installStore({
      settings: [
        {
          coach_account_id: COACH_ID,
          athlete_account_id: ATHLETE_ID,
          custom_fields: [{ key: "Squad", value: "Track" }],
          zones: { ftpWatts: 250 },
          features: { directMessages: true },
          updated_at: "2026-12-20T09:00:00.000Z",
        },
      ],
    });
    const result = await saveCoachAthleteSettings({
      coachAccountId: COACH_ID,
      athletes: [ATHLETE_PUBLIC],
      settings: {
        zones: { ftpWatts: 285, maxHeartRate: 192 },
        features: { directMessages: false },
      },
    });
    expect(result[ATHLETE_PUBLIC]).toEqual({
      customFields: [{ key: "Squad", value: "Track" }],
      zones: { ftpWatts: 285, maxHeartRate: 192 },
      features: { directMessages: false },
      updatedAt: expect.any(String),
    });
    const post = calls.find(
      (call) =>
        call.method === "POST" &&
        tableOf(call.url) === "mytempo_coach_athlete_settings",
    );
    expect(post?.url.searchParams.get("on_conflict")).toBe(
      "coach_account_id,athlete_account_id",
    );
    expect(post?.body).toEqual([
      {
        coach_account_id: COACH_ID,
        athlete_account_id: ATHLETE_ID,
        custom_fields: [{ key: "Squad", value: "Track" }],
        zones: { ftpWatts: 285, maxHeartRate: 192 },
        features: { directMessages: false },
        updated_at: expect.any(String),
      },
    ]);
    const text = JSON.stringify(result);
    expect(text).not.toContain(ATHLETE_ID);
    expect(text).not.toContain("athlete@example.com");
  });

  it("rejects athletes who are not accepted by the coach", async () => {
    const { calls } = installStore({
      acceptedAthleteIds: [ATHLETE_ID],
    });
    await expect(
      saveCoachAthleteSettings({
        coachAccountId: COACH_ID,
        athletes: [ATHLETE_PUBLIC, CONTACT_PUBLIC],
        settings: { features: { directMessages: false } },
      }),
    ).rejects.toMatchObject({
      status: 400,
      code: "validation_error",
      field: "athletes",
    });
    expect(
      calls.some(
        (call) =>
          call.method === "POST" &&
          tableOf(call.url) === "mytempo_coach_athlete_settings",
      ),
    ).toBe(false);
    expect(ATHLETE_REF.publicId).toBe(ATHLETE_PUBLIC);
  });
});

describe("coach group API routes", () => {
  it("requires a zone2 account session for groups and bulk settings", async () => {
    const { fetchMock } = installFetch(() => {
      throw new Error("Storage should not be called");
    });
    expect((await getGroups()).status).toBe(401);
    expect((await getAthleteSettings()).status).toBe(401);
    mockSession = await readSessionToken(await createSessionToken({ demo: true }));
    expect((await getGroups()).status).toBe(401);
    expect((await getAthleteSettings()).status).toBe(401);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("reports storage as not configured when Supabase env is missing", async () => {
    vi.stubEnv("SUPABASE_URL", "");
    vi.stubEnv("SUPABASE_SERVICE_ROLE_KEY", "");
    await signIn(COACH_ACCOUNT);
    const { fetchMock } = installFetch(() => {
      throw new Error("Storage should not be called");
    });
    const groupsResponse = await getGroups();
    expect(groupsResponse.status).toBe(200);
    expect(await groupsResponse.json()).toEqual({
      ok: true,
      configured: false,
      groups: [],
    });
    const settingsResponse = await getAthleteSettings();
    expect(settingsResponse.status).toBe(200);
    expect(await settingsResponse.json()).toEqual({
      ok: true,
      configured: false,
      settings: {},
    });
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("guards group writes with same-origin and validation", async () => {
    await signIn(COACH_ACCOUNT);
    const { fetchMock } = installFetch(() => {
      throw new Error("Storage should not be called");
    });
    const crossSite = await postGroup(
      makeRequest("/api/coach/groups", {
        method: "POST",
        origin: "https://evil.example",
        body: { name: "Squad" },
      }),
    );
    expect(crossSite.status).toBe(403);
    const invalid = await postGroup(
      makeRequest("/api/coach/groups", {
        method: "POST",
        body: { name: "" },
      }),
    );
    expect(invalid.status).toBe(400);
    expect(await invalid.json()).toMatchObject({
      error: { code: "validation_error", field: "name" },
    });
    const badPatch = await patchGroup(
      makeRequest(`/api/coach/groups/${GROUP_ID}`, {
        method: "PATCH",
        body: {},
      }),
      { params: Promise.resolve({ groupId: GROUP_ID }) },
    );
    expect(badPatch.status).toBe(400);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("lists groups through the route without internal ids", async () => {
    await signIn(COACH_ACCOUNT);
    installStore({
      group: {
        id: GROUP_ID,
        owner_account_id: COACH_ID,
        name: "Riverside Run Club",
        default_coach_account_id: COACH_ID,
        settings: { autoAssignCoach: true },
        created_at: NOW_ISO,
        updated_at: NOW_ISO,
      },
      members: [{ group_id: GROUP_ID, athlete_account_id: ATHLETE_ID, added_at: NOW_ISO }],
      links: [
        { coach_account_id: COACH_ID, athlete_account_id: ATHLETE_ID, status: "accepted" },
      ],
    });
    const response = await getGroups();
    expect(response.status).toBe(200);
    expect(response.headers.get("cache-control")).toBe("no-store");
    const payload = await response.json();
    expect(payload).toEqual({
      ok: true,
      configured: true,
      groups: [
        {
          id: GROUP_ID,
          name: "Riverside Run Club",
          defaultCoach: { publicId: COACH_PUBLIC, name: "Coach Casey" },
          settings: {
            autoAssignCoach: true,
            shareActivities: true,
            allowDirectMessages: true,
            requireAthleteApproval: true,
          },
          members: [
            {
              publicId: ATHLETE_PUBLIC,
              name: "Avery Stone",
              addedAt: NOW_ISO,
              coachLinkStatus: "accepted",
            },
          ],
          createdAt: NOW_ISO,
          updatedAt: NOW_ISO,
        },
      ],
    });
    const text = JSON.stringify(payload);
    expect(text).not.toContain(COACH_ID);
    expect(text).not.toContain(ATHLETE_ID);
    expect(text).not.toContain("example.com");
  });

  it("adds and removes group members through the routes", async () => {
    await signIn(COACH_ACCOUNT);
    installStore({
      group: {
        id: GROUP_ID,
        owner_account_id: COACH_ID,
        name: "Squad",
        default_coach_account_id: null,
        settings: {},
        created_at: NOW_ISO,
        updated_at: NOW_ISO,
      },
      members: [{ group_id: GROUP_ID, athlete_account_id: CONTACT_ID, added_at: NOW_ISO }],
    });
    const added = await addGroupMember(
      makeRequest(`/api/coach/groups/${GROUP_ID}/athletes`, {
        method: "POST",
        body: { athlete: ATHLETE_PUBLIC },
      }),
      { params: Promise.resolve({ groupId: GROUP_ID }) },
    );
    expect(added.status).toBe(200);
    expect(await added.json()).toEqual({
      ok: true,
      athlete: { publicId: ATHLETE_PUBLIC, name: "Avery Stone" },
      alreadyMember: false,
      assigned: false,
    });

    const removed = await deleteGroupMember(
      makeRequest(
        `/api/coach/groups/${GROUP_ID}/athletes?athlete=${CONTACT_PUBLIC}`,
        { method: "DELETE" },
      ),
      { params: Promise.resolve({ groupId: GROUP_ID }) },
    );
    expect(removed.status).toBe(200);
    expect(await removed.json()).toEqual({ ok: true });

    const invalid = await deleteGroupMember(
      makeRequest(`/api/coach/groups/${GROUP_ID}/athletes?athlete=nope`, {
        method: "DELETE",
      }),
      { params: Promise.resolve({ groupId: GROUP_ID }) },
    );
    expect(invalid.status).toBe(400);
  });

  it("applies bulk athlete settings through the route", async () => {
    await signIn(COACH_ACCOUNT);
    installStore();
    const response = await putAthleteSettings(
      makeRequest("/api/coach/athletes/settings", {
        method: "PUT",
        body: {
          athletes: [ATHLETE_PUBLIC],
          settings: {
            customFields: [{ key: "Squad", value: "Track" }],
            zones: { ftpWatts: 280 },
            features: { calendarPlanning: true },
          },
        },
      }),
    );
    expect(response.status).toBe(200);
    const payload = await response.json();
    expect(payload).toEqual({
      ok: true,
      settings: {
        [ATHLETE_PUBLIC]: {
          customFields: [{ key: "Squad", value: "Track" }],
          zones: { ftpWatts: 280 },
          features: { calendarPlanning: true },
          updatedAt: expect.any(String),
        },
      },
    });
    expect(JSON.stringify(payload)).not.toContain(ATHLETE_ID);
  });
});

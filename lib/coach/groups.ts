import { normalizePublicId, PUBLIC_ID_PATTERN, publicDisplayName } from "@/lib/account/rules";
import { resolvePublicAccountByText } from "@/lib/account/supabase";
import {
  coachAthleteFeaturesSchema,
  coachAthleteZonesSchema,
  coachCustomFieldsSchema,
  mergeCoachAthleteSettings,
  normalizeCoachGroupSettings,
  type CoachAthleteFeatures,
  type CoachAthleteSettingsPatch,
  type CoachAthleteZones,
  type CoachGroupSettings,
} from "@/lib/coach/rules";
import {
  CoachStoreError,
  listAcceptedCoaches,
  requestCoachAthlete,
} from "@/lib/coach/supabase";
import type {
  CoachAthleteSettingsView,
  CoachGroup,
  CoachGroupLinkStatus,
  CoachGroupMember,
} from "@/lib/coach/types";

/**
 * Server-only storage for coach groups and bulk athlete settings.
 *
 * Tables live in `mytempo_coach_groups`, `mytempo_coach_group_members`, and
 * `mytempo_coach_athlete_settings` (RLS on, no public policies). Internal
 * account IDs never leave this module.
 */

const UUID_PATTERN =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const REQUEST_TIMEOUT_MS = 10_000;

const NOT_CONFIGURED_MESSAGE =
  "Coaching needs shared storage on this deployment. Add SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY, then run the coaching database migration.";

export const GROUPS_NOT_READY_MESSAGE =
  "Group storage is not ready. Run supabase/migrations/20270105000000_coach_groups.sql in the Supabase SQL editor, then try again.";

type StoreConfig = { url: string; key: string };

function storeConfig(): StoreConfig | null {
  const rawUrl = process.env.SUPABASE_URL?.trim();
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY?.trim();
  if (!rawUrl || !key) return null;
  let url: URL;
  try {
    url = new URL(rawUrl);
  } catch {
    return null;
  }
  if (url.protocol !== "https:" && url.protocol !== "http:") return null;
  return { url: rawUrl.replace(/\/+$/, ""), key };
}

export function isCoachGroupsConfigured(): boolean {
  return storeConfig() !== null;
}

type RestOptions = {
  method?: "GET" | "POST" | "PATCH" | "DELETE";
  query?: Record<string, string | undefined>;
  body?: unknown;
  prefer?: string;
};

async function rest<T>(path: string, options: RestOptions = {}): Promise<T> {
  const config = storeConfig();
  if (!config) {
    throw new CoachStoreError(503, "coach_not_configured", NOT_CONFIGURED_MESSAGE);
  }
  const params = new URLSearchParams();
  for (const [key, value] of Object.entries(options.query ?? {})) {
    if (value !== undefined) params.set(key, value);
  }
  const query = params.toString();
  const url = `${config.url}/rest/v1/${path}${query ? `?${query}` : ""}`;
  const headers: Record<string, string> = {
    apikey: config.key,
    Authorization: `Bearer ${config.key}`,
    Accept: "application/json",
  };
  if (options.body !== undefined) headers["Content-Type"] = "application/json";
  if (options.prefer) headers.Prefer = options.prefer;

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS);
  let response: Response;
  try {
    response = await fetch(url, {
      method: options.method ?? "GET",
      headers,
      body:
        options.body === undefined ? undefined : JSON.stringify(options.body),
      cache: "no-store",
      signal: controller.signal,
    });
  } catch {
    throw new CoachStoreError(
      502,
      "coach_store_unreachable",
      "Coaching storage could not be reached. Try again.",
    );
  } finally {
    clearTimeout(timer);
  }

  const text = await response.text().catch(() => "");
  if (!response.ok) {
    if (response.status === 404 || /PGRST205|42P01|does not exist/i.test(text)) {
      throw new CoachStoreError(503, "coach_not_ready", GROUPS_NOT_READY_MESSAGE);
    }
    if (response.status === 401 || response.status === 403) {
      throw new CoachStoreError(
        503,
        "coach_not_ready",
        "Coaching storage rejected the server key. Check the database settings.",
      );
    }
    if (response.status === 409) {
      throw new CoachStoreError(
        409,
        "conflict",
        "That change conflicted with another update. Try again.",
      );
    }
    throw new CoachStoreError(
      502,
      "coach_store_error",
      "Coaching storage returned an error. Try again.",
    );
  }
  if (!text) return null as T;
  try {
    return JSON.parse(text) as T;
  } catch {
    throw new CoachStoreError(
      502,
      "coach_store_error",
      "Coaching storage returned an unreadable answer. Try again.",
    );
  }
}

function asString(value: unknown, maxLength: number): string {
  return typeof value === "string" ? value.trim().slice(0, maxLength) : "";
}

function asTimestamp(value: unknown): string | null {
  const text = asString(value, 50);
  return text.length > 0 ? text : null;
}

function isUuid(value: string): boolean {
  return UUID_PATTERN.test(value);
}

/* -------------------------------------------------------------------------- */
/* Account references                                                         */
/* -------------------------------------------------------------------------- */

type AccountRefRow = {
  id?: unknown;
  public_id?: unknown;
  display_name?: unknown;
};

type AccountRef = { id: string; publicId: string; name: string };

function toAccountRef(row: AccountRefRow | null | undefined): AccountRef | null {
  if (!row) return null;
  const id = asString(row.id, 40);
  const publicId = asString(row.public_id, 20);
  if (!isUuid(id) || !PUBLIC_ID_PATTERN.test(publicId)) return null;
  return {
    id,
    publicId,
    name: publicDisplayName(asString(row.display_name, 200)),
  };
}

async function findAccountRefByPublicId(
  rawPublicId: string,
): Promise<AccountRef | null> {
  const publicId = normalizePublicId(rawPublicId);
  if (!PUBLIC_ID_PATTERN.test(publicId)) return null;
  const rows = await rest<AccountRefRow[]>("mytempo_accounts", {
    query: {
      select: "id,public_id,display_name",
      public_id: `eq.${publicId}`,
      limit: "1",
    },
  });
  return toAccountRef(Array.isArray(rows) ? rows[0] : null);
}

async function accountRefsByIds(
  ids: readonly string[],
): Promise<Map<string, AccountRef>> {
  const unique = Array.from(new Set(ids.filter(isUuid))).slice(0, 300);
  const refs = new Map<string, AccountRef>();
  if (unique.length === 0) return refs;
  const rows = await rest<AccountRefRow[]>("mytempo_accounts", {
    query: {
      select: "id,public_id,display_name",
      id: `in.(${unique.join(",")})`,
      limit: "300",
    },
  });
  for (const row of Array.isArray(rows) ? rows : []) {
    const ref = toAccountRef(row);
    if (ref) refs.set(ref.id, ref);
  }
  return refs;
}

/* -------------------------------------------------------------------------- */
/* Groups                                                                     */
/* -------------------------------------------------------------------------- */

type GroupRow = {
  id?: unknown;
  owner_account_id?: unknown;
  name?: unknown;
  default_coach_account_id?: unknown;
  settings?: unknown;
  created_at?: unknown;
  updated_at?: unknown;
};

type MemberRow = {
  group_id?: unknown;
  athlete_account_id?: unknown;
  added_at?: unknown;
};

type LinkStatusRow = {
  coach_account_id?: unknown;
  athlete_account_id?: unknown;
  status?: unknown;
};

const GROUP_COLUMNS =
  "id,owner_account_id,name,default_coach_account_id,settings,created_at,updated_at";

export type CoachOwnerRef = {
  accountId: string;
  publicId: string;
  name: string;
};

function linkStatusOf(value: unknown): CoachGroupLinkStatus {
  if (value === "accepted") return "accepted";
  if (value === "pending") return "pending";
  return "none";
}

async function loadLinkStatuses(
  coachIds: readonly string[],
  athleteIds: readonly string[],
): Promise<Map<string, Map<string, CoachGroupLinkStatus>>> {
  const coaches = Array.from(new Set(coachIds.filter(isUuid)));
  const athletes = Array.from(new Set(athleteIds.filter(isUuid)));
  const result = new Map<string, Map<string, CoachGroupLinkStatus>>();
  if (coaches.length === 0) return result;
  const rows = await rest<LinkStatusRow[]>("mytempo_coach_athletes", {
    query: {
      select: "coach_account_id,athlete_account_id,status",
      coach_account_id: `in.(${coaches.join(",")})`,
      ...(athletes.length > 0
        ? { athlete_account_id: `in.(${athletes.join(",")})` }
        : {}),
      limit: "5000",
    },
  });
  for (const row of Array.isArray(rows) ? rows : []) {
    const coachId = asString(row.coach_account_id, 40);
    const athleteId = asString(row.athlete_account_id, 40);
    if (!isUuid(coachId) || !isUuid(athleteId)) continue;
    let byAthlete = result.get(coachId);
    if (!byAthlete) {
      byAthlete = new Map();
      result.set(coachId, byAthlete);
    }
    byAthlete.set(athleteId, linkStatusOf(row.status));
  }
  return result;
}

async function listGroupRows(ownerAccountId: string): Promise<GroupRow[]> {
  const rows = await rest<GroupRow[]>("mytempo_coach_groups", {
    query: {
      select: GROUP_COLUMNS,
      owner_account_id: `eq.${ownerAccountId}`,
      order: "updated_at.desc",
      limit: "100",
    },
  });
  return (Array.isArray(rows) ? rows : []).filter((row) =>
    isUuid(asString(row.id, 40)),
  );
}

/** Groups owned by this coach, with members and default-coach link status. */
export async function listCoachGroups(
  ownerAccountId: string,
): Promise<CoachGroup[]> {
  const groupRows = await listGroupRows(ownerAccountId);
  if (groupRows.length === 0) return [];
  const groupIds = groupRows.map((row) => asString(row.id, 40));
  const memberRows = await rest<MemberRow[]>("mytempo_coach_group_members", {
    query: {
      select: "group_id,athlete_account_id,added_at",
      group_id: `in.(${groupIds.join(",")})`,
      order: "added_at.asc",
      limit: "2000",
    },
  });
  const members = (Array.isArray(memberRows) ? memberRows : []).filter((row) => {
    const groupId = asString(row.group_id, 40);
    const athleteId = asString(row.athlete_account_id, 40);
    return isUuid(groupId) && isUuid(athleteId);
  });
  const coachIds = groupRows
    .map((row) => asString(row.default_coach_account_id, 40))
    .filter(isUuid);
  const athleteIds = members.map((row) => asString(row.athlete_account_id, 40));
  const [refs, linkStatuses] = await Promise.all([
    accountRefsByIds([...coachIds, ...athleteIds]),
    loadLinkStatuses(coachIds, athleteIds),
  ]);

  return groupRows
    .map((row): CoachGroup | null => {
      const id = asString(row.id, 40);
      const coachId = asString(row.default_coach_account_id, 40);
      const coachRef = isUuid(coachId) ? refs.get(coachId) : undefined;
      const statuses = coachRef ? linkStatuses.get(coachRef.id) : undefined;
      const groupMembers: CoachGroupMember[] = [];
      for (const member of members) {
        if (asString(member.group_id, 40) !== id) continue;
        const athleteId = asString(member.athlete_account_id, 40);
        const ref = refs.get(athleteId);
        if (!ref) continue;
        groupMembers.push({
          publicId: ref.publicId,
          name: ref.name,
          addedAt: asTimestamp(member.added_at) ?? "",
          coachLinkStatus: statuses?.get(athleteId) ?? "none",
        });
      }
      groupMembers.sort(
        (a, b) =>
          a.name.localeCompare(b.name) || a.publicId.localeCompare(b.publicId),
      );
      return {
        id,
        name: asString(row.name, 80) || "Group",
        defaultCoach: coachRef
          ? { publicId: coachRef.publicId, name: coachRef.name }
          : null,
        settings: normalizeCoachGroupSettings(row.settings),
        members: groupMembers,
        createdAt: asTimestamp(row.created_at) ?? "",
        updatedAt: asTimestamp(row.updated_at) ?? "",
      };
    })
    .filter((group): group is CoachGroup => group !== null);
}

async function findOwnedGroupRow(
  ownerAccountId: string,
  groupId: string,
): Promise<GroupRow> {
  if (!isUuid(groupId)) {
    throw new CoachStoreError(404, "not_found", "That group was not found.", "groupId");
  }
  const rows = await rest<GroupRow[]>("mytempo_coach_groups", {
    query: {
      select: GROUP_COLUMNS,
      id: `eq.${groupId}`,
      owner_account_id: `eq.${ownerAccountId}`,
      limit: "1",
    },
  });
  const row = Array.isArray(rows) ? rows[0] : undefined;
  if (!row) {
    throw new CoachStoreError(404, "not_found", "That group was not found.", "groupId");
  }
  return row;
}

/**
 * A group's default coach must be the owner or a coach the owner accepted.
 * Returns the coach's account id and public reference.
 */
async function resolveDefaultCoach(
  owner: CoachOwnerRef,
  rawPublicId: string | null,
): Promise<AccountRef | null> {
  if (rawPublicId === null) return null;
  const publicId = normalizePublicId(rawPublicId);
  if (!PUBLIC_ID_PATTERN.test(publicId)) {
    throw new CoachStoreError(
      400,
      "validation_error",
      "Choose a coach from the list.",
      "defaultCoach",
    );
  }
  if (publicId === normalizePublicId(owner.publicId)) {
    return { id: owner.accountId, publicId: owner.publicId, name: owner.name };
  }
  const coaches = await listAcceptedCoaches(owner.accountId);
  const accepted = coaches.find(
    (coach) => normalizePublicId(coach.coachPublicId) === publicId,
  );
  if (!accepted) {
    throw new CoachStoreError(
      400,
      "validation_error",
      "Choose yourself or a coach you have accepted as the default coach.",
      "defaultCoach",
    );
  }
  const ref = await findAccountRefByPublicId(publicId);
  if (!ref) {
    throw new CoachStoreError(
      400,
      "validation_error",
      "No Zone2 account matches that coach public ID.",
      "defaultCoach",
    );
  }
  return ref;
}

async function groupMemberIds(groupId: string): Promise<string[]> {
  const rows = await rest<MemberRow[]>("mytempo_coach_group_members", {
    query: {
      select: "athlete_account_id",
      group_id: `eq.${groupId}`,
      limit: "500",
    },
  });
  return (Array.isArray(rows) ? rows : [])
    .map((row) => asString(row.athlete_account_id, 40))
    .filter(isUuid);
}

/**
 * Send coach requests from the group's default coach to members that do not
 * have a link yet. Existing links are kept as they are. Returns how many new
 * requests were created and how many could not be sent.
 */
async function assignDefaultCoach(
  coach: AccountRef,
  athleteIds: readonly string[],
): Promise<{ assigned: number; skipped: number }> {
  const targets = Array.from(new Set(athleteIds)).filter(
    (id) => isUuid(id) && id !== coach.id,
  );
  if (targets.length === 0) return { assigned: 0, skipped: 0 };
  const existing = await loadLinkStatuses([coach.id], targets);
  const statuses = existing.get(coach.id) ?? new Map<string, CoachGroupLinkStatus>();
  const refs = await accountRefsByIds(targets);
  let assigned = 0;
  let skipped = 0;
  for (const athleteId of targets) {
    const status = statuses.get(athleteId) ?? "none";
    const ref = refs.get(athleteId);
    if (status !== "none" || !ref) {
      skipped += 1;
      continue;
    }
    try {
      await requestCoachAthlete({
        coachAccountId: coach.id,
        athletePublicId: ref.publicId,
      });
      assigned += 1;
    } catch {
      skipped += 1;
    }
  }
  return { assigned, skipped };
}

export async function createCoachGroup(input: {
  owner: CoachOwnerRef;
  name: string;
  defaultCoachPublicId?: string | null;
  settings?: Partial<CoachGroupSettings>;
}): Promise<{ group: CoachGroup; assigned: number }> {
  const coachRef =
    input.defaultCoachPublicId !== undefined && input.defaultCoachPublicId !== null
      ? await resolveDefaultCoach(input.owner, input.defaultCoachPublicId)
      : null;
  const settings = normalizeCoachGroupSettings(input.settings ?? {});
  const inserted = await rest<GroupRow[]>("mytempo_coach_groups", {
    method: "POST",
    prefer: "return=representation",
    body: {
      owner_account_id: input.owner.accountId,
      name: input.name,
      default_coach_account_id: coachRef?.id ?? null,
      settings,
    },
  });
  const row = Array.isArray(inserted) ? inserted[0] : null;
  const id = asString(row?.id, 40);
  if (!isUuid(id)) {
    throw new CoachStoreError(
      502,
      "coach_store_error",
      "Coaching storage did not return the new group. Try again.",
    );
  }
  let assigned = 0;
  if (coachRef && settings.autoAssignCoach) {
    const memberIds = await groupMemberIds(id);
    assigned = (await assignDefaultCoach(coachRef, memberIds)).assigned;
  }
  const groups = await listCoachGroups(input.owner.accountId);
  const group = groups.find((entry) => entry.id === id);
  if (!group) {
    throw new CoachStoreError(
      500,
      "internal_error",
      "The group was saved but could not be loaded. Reload the page.",
    );
  }
  return { group, assigned };
}

export async function updateCoachGroup(input: {
  owner: CoachOwnerRef;
  groupId: string;
  name?: string;
  defaultCoachPublicId?: string | null;
  settings?: Partial<CoachGroupSettings>;
}): Promise<{ group: CoachGroup; assigned: number }> {
  const existing = await findOwnedGroupRow(input.owner.accountId, input.groupId);
  const existingCoachId = asString(existing.default_coach_account_id, 40);
  let nextCoachRef: AccountRef | null = null;
  if (input.defaultCoachPublicId !== undefined) {
    nextCoachRef = await resolveDefaultCoach(input.owner, input.defaultCoachPublicId);
  } else if (isUuid(existingCoachId)) {
    const refs = await accountRefsByIds([existingCoachId]);
    nextCoachRef = refs.get(existingCoachId) ?? null;
  }
  const mergedSettings: CoachGroupSettings = {
    ...normalizeCoachGroupSettings(existing.settings),
    ...(input.settings ?? {}),
  };
  const updated = await rest<GroupRow[]>("mytempo_coach_groups", {
    method: "PATCH",
    query: {
      id: `eq.${input.groupId}`,
      owner_account_id: `eq.${input.owner.accountId}`,
    },
    prefer: "return=representation",
    body: {
      name: input.name ?? asString(existing.name, 80),
      default_coach_account_id: nextCoachRef?.id ?? null,
      settings: mergedSettings,
      updated_at: new Date().toISOString(),
    },
  });
  if (!Array.isArray(updated) || updated.length === 0) {
    throw new CoachStoreError(404, "not_found", "That group was not found.", "groupId");
  }
  let assigned = 0;
  if (nextCoachRef && mergedSettings.autoAssignCoach) {
    const memberIds = await groupMemberIds(input.groupId);
    assigned = (await assignDefaultCoach(nextCoachRef, memberIds)).assigned;
  }
  const groups = await listCoachGroups(input.owner.accountId);
  const group = groups.find((entry) => entry.id === input.groupId);
  if (!group) {
    throw new CoachStoreError(
      404,
      "not_found",
      "That group was not found.",
      "groupId",
    );
  }
  return { group, assigned };
}

export async function deleteCoachGroup(input: {
  ownerAccountId: string;
  groupId: string;
}): Promise<void> {
  if (!isUuid(input.groupId)) {
    throw new CoachStoreError(404, "not_found", "That group was not found.", "groupId");
  }
  const deleted = await rest<GroupRow[]>("mytempo_coach_groups", {
    method: "DELETE",
    query: {
      id: `eq.${input.groupId}`,
      owner_account_id: `eq.${input.ownerAccountId}`,
    },
    prefer: "return=representation",
  });
  if (!Array.isArray(deleted) || deleted.length === 0) {
    throw new CoachStoreError(404, "not_found", "That group was not found.", "groupId");
  }
}

export async function addCoachGroupMember(input: {
  ownerAccountId: string;
  groupId: string;
  athleteText: string;
}): Promise<{
  athlete: { publicId: string; name: string };
  alreadyMember: boolean;
  assigned: boolean;
}> {
  const group = await findOwnedGroupRow(input.ownerAccountId, input.groupId);
  const resolved = await resolvePublicAccountByText(input.athleteText);
  if (!resolved.ok) {
    throw new CoachStoreError(
      400,
      "validation_error",
      resolved.reason === "ambiguous"
        ? "More than one Zone2 account uses this name. Use their public ID instead."
        : "No public Zone2 account matches that public ID or name. Check the ID, or ask them to make their name searchable.",
      "athlete",
    );
  }
  const athlete = await findAccountRefByPublicId(resolved.account.publicId);
  if (!athlete) {
    throw new CoachStoreError(
      400,
      "validation_error",
      "No public Zone2 account matches that public ID or name.",
      "athlete",
    );
  }
  if (athlete.id === input.ownerAccountId) {
    throw new CoachStoreError(
      400,
      "validation_error",
      "You cannot add your own account to a group.",
      "athlete",
    );
  }
  const inserted = await rest<MemberRow[]>("mytempo_coach_group_members", {
    method: "POST",
    query: { on_conflict: "group_id,athlete_account_id" },
    prefer: "resolution=ignore-duplicates,return=representation",
    body: {
      group_id: input.groupId,
      athlete_account_id: athlete.id,
    },
  });
  const alreadyMember = !Array.isArray(inserted) || inserted.length === 0;
  const settings = normalizeCoachGroupSettings(group.settings);
  const coachId = asString(group.default_coach_account_id, 40);
  let assigned = false;
  if (!alreadyMember && settings.autoAssignCoach && isUuid(coachId)) {
    const refs = await accountRefsByIds([coachId]);
    const coachRef = refs.get(coachId);
    if (coachRef && coachRef.id !== athlete.id) {
      const result = await assignDefaultCoach(coachRef, [athlete.id]);
      assigned = result.assigned > 0;
    }
  }
  return {
    athlete: { publicId: athlete.publicId, name: athlete.name },
    alreadyMember,
    assigned,
  };
}

export async function removeCoachGroupMember(input: {
  ownerAccountId: string;
  groupId: string;
  athletePublicId: string;
}): Promise<void> {
  await findOwnedGroupRow(input.ownerAccountId, input.groupId);
  const athlete = await findAccountRefByPublicId(input.athletePublicId);
  if (!athlete) {
    throw new CoachStoreError(
      404,
      "not_found",
      "That athlete is not in this group.",
      "athlete",
    );
  }
  const deleted = await rest<MemberRow[]>("mytempo_coach_group_members", {
    method: "DELETE",
    query: {
      group_id: `eq.${input.groupId}`,
      athlete_account_id: `eq.${athlete.id}`,
    },
    prefer: "return=representation",
  });
  if (!Array.isArray(deleted) || deleted.length === 0) {
    throw new CoachStoreError(
      404,
      "not_found",
      "That athlete is not in this group.",
      "athlete",
    );
  }
}

/* -------------------------------------------------------------------------- */
/* Bulk athlete settings                                                      */
/* -------------------------------------------------------------------------- */

type SettingsRow = {
  athlete_account_id?: unknown;
  custom_fields?: unknown;
  zones?: unknown;
  features?: unknown;
  updated_at?: unknown;
};

type SettingsBlocks = {
  customFields: { key: string; value: string }[];
  zones: CoachAthleteZones;
  features: CoachAthleteFeatures;
};

function emptyBlocks(): SettingsBlocks {
  return { customFields: [], zones: {}, features: {} };
}

function parseSettingsBlocks(row: SettingsRow | undefined | null): SettingsBlocks {
  if (!row) return emptyBlocks();
  const fields = coachCustomFieldsSchema.safeParse(row.custom_fields ?? []);
  const zones = coachAthleteZonesSchema.safeParse(row.zones ?? {});
  const features = coachAthleteFeaturesSchema.safeParse(row.features ?? {});
  return {
    customFields: fields.success ? fields.data : [],
    zones: zones.success ? zones.data : {},
    features: features.success ? features.data : {},
  };
}

function toSettingsView(
  blocks: SettingsBlocks,
  updatedAt: string | null,
): CoachAthleteSettingsView {
  return {
    customFields: blocks.customFields,
    zones: blocks.zones,
    features: blocks.features,
    updatedAt,
  };
}

async function acceptedAthleteIds(coachAccountId: string): Promise<string[]> {
  const rows = await rest<{ athlete_account_id?: unknown }[]>(
    "mytempo_coach_athletes",
    {
      query: {
        select: "athlete_account_id",
        coach_account_id: `eq.${coachAccountId}`,
        status: "eq.accepted",
        limit: "500",
      },
    },
  );
  return (Array.isArray(rows) ? rows : [])
    .map((row) => asString(row.athlete_account_id, 40))
    .filter(isUuid);
}

/** Saved settings for each accepted athlete of this coach, keyed by public ID. */
export async function listCoachAthleteSettings(
  coachAccountId: string,
): Promise<Record<string, CoachAthleteSettingsView>> {
  const athleteIds = await acceptedAthleteIds(coachAccountId);
  if (athleteIds.length === 0) return {};
  const [refs, rows] = await Promise.all([
    accountRefsByIds(athleteIds),
    rest<SettingsRow[]>("mytempo_coach_athlete_settings", {
      query: {
        select: "athlete_account_id,custom_fields,zones,features,updated_at",
        coach_account_id: `eq.${coachAccountId}`,
        athlete_account_id: `in.(${athleteIds.join(",")})`,
        limit: "500",
      },
    }),
  ]);
  const byAthlete = new Map<string, SettingsRow>();
  for (const row of Array.isArray(rows) ? rows : []) {
    const id = asString(row.athlete_account_id, 40);
    if (isUuid(id)) byAthlete.set(id, row);
  }
  const result: Record<string, CoachAthleteSettingsView> = {};
  for (const athleteId of athleteIds) {
    const ref = refs.get(athleteId);
    if (!ref) continue;
    const row = byAthlete.get(athleteId);
    result[ref.publicId] = toSettingsView(
      parseSettingsBlocks(row),
      row ? asTimestamp(row.updated_at) : null,
    );
  }
  return result;
}

/**
 * Apply the same settings patch to several accepted athletes at once. Blocks
 * that are not in the patch keep each athlete's own saved values.
 */
export async function saveCoachAthleteSettings(input: {
  coachAccountId: string;
  athletes: readonly string[];
  settings: CoachAthleteSettingsPatch;
}): Promise<Record<string, CoachAthleteSettingsView>> {
  const requested = Array.from(
    new Set(input.athletes.map((id) => normalizePublicId(id))),
  );
  const athleteIds = await acceptedAthleteIds(input.coachAccountId);
  const refs = await accountRefsByIds(athleteIds);
  const refByPublicId = new Map<string, AccountRef>();
  for (const ref of refs.values()) {
    refByPublicId.set(normalizePublicId(ref.publicId), ref);
  }
  const targets: AccountRef[] = [];
  for (const publicId of requested) {
    const ref = refByPublicId.get(publicId);
    if (!ref) {
      throw new CoachStoreError(
        400,
        "validation_error",
        "Choose athletes from your accepted athlete list.",
        "athletes",
      );
    }
    targets.push(ref);
  }
  const targetIds = targets.map((ref) => ref.id);
  const existingRows = await rest<SettingsRow[]>(
    "mytempo_coach_athlete_settings",
    {
      query: {
        select: "athlete_account_id,custom_fields,zones,features,updated_at",
        coach_account_id: `eq.${input.coachAccountId}`,
        athlete_account_id: `in.(${targetIds.join(",")})`,
        limit: "100",
      },
    },
  );
  const existingByAthlete = new Map<string, SettingsRow>();
  for (const row of Array.isArray(existingRows) ? existingRows : []) {
    const id = asString(row.athlete_account_id, 40);
    if (isUuid(id)) existingByAthlete.set(id, row);
  }
  const now = new Date().toISOString();
  const mergedByAthlete = new Map<string, SettingsBlocks>();
  const body = targets.map((ref) => {
    const merged = mergeCoachAthleteSettings(
      parseSettingsBlocks(existingByAthlete.get(ref.id)),
      input.settings,
    );
    mergedByAthlete.set(ref.id, merged);
    return {
      coach_account_id: input.coachAccountId,
      athlete_account_id: ref.id,
      custom_fields: merged.customFields,
      zones: merged.zones,
      features: merged.features,
      updated_at: now,
    };
  });
  await rest<SettingsRow[]>("mytempo_coach_athlete_settings", {
    method: "POST",
    query: {
      on_conflict: "coach_account_id,athlete_account_id",
    },
    prefer: "resolution=merge-duplicates,return=representation",
    body,
  });
  const result: Record<string, CoachAthleteSettingsView> = {};
  for (const ref of targets) {
    const merged = mergedByAthlete.get(ref.id) ?? emptyBlocks();
    result[ref.publicId] = toSettingsView(merged, now);
  }
  return result;
}

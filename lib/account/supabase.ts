import {
  parseActivityStatEdits,
  type ActivityStatEdits,
} from "@/lib/activity-stat-edits";
import {
  DISPLAY_NAME_MAX,
  normalizePublicId,
  PUBLIC_ID_PATTERN,
  publicDisplayName,
} from "@/lib/account/rules";
import type {
  ActivityNote,
  ActivityNoteVisibility,
} from "@/lib/activity-notes";
import {
  DEFAULT_ACTIVITY_VISIBILITY,
  SHARE_TOKEN_PATTERN,
  type ActivityShareSummary,
  type ActivityUnits,
  type ActivityVisibility,
  type PublicSharedActivity,
} from "@/lib/activity-visibility";
import type { CalendarEventSummary } from "@/lib/intervals/types";

/**
 * Server-only storage adapter for zone2 accounts.
 *
 * Accounts, synced app data and calendar event copies live in Supabase
 * Postgres tables reached through the REST API. The service role key stays on
 * the server and never reaches the browser. Tables have RLS enabled with no
 * public policies. Passwords are stored only as scrypt hashes.
 */

const REQUEST_TIMEOUT_MS = 10_000;

export class AccountStoreError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    message: string,
  ) {
    super(message);
    this.name = "AccountStoreError";
  }
}

const NOT_CONFIGURED_MESSAGE =
  "Accounts and backend sync need Supabase storage on this deployment. Add SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY, then run the accounts database migration.";

const NOT_READY_MESSAGE =
  "Account storage is not ready. Run the accounts database migration, then try again.";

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

export function isAccountStoreConfigured(): boolean {
  return storeConfig() !== null;
}

export type RestOptions = {
  method?: "GET" | "POST" | "PATCH" | "DELETE";
  query?: Record<string, string | undefined>;
  body?: unknown;
  prefer?: string;
};

async function rest<T>(path: string, options: RestOptions = {}): Promise<T> {
  const config = storeConfig();
  if (!config) {
    throw new AccountStoreError(503, "account_store_not_configured", NOT_CONFIGURED_MESSAGE);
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
    throw new AccountStoreError(
      502,
      "account_store_unreachable",
      "Account storage could not be reached. Try again.",
    );
  } finally {
    clearTimeout(timer);
  }

  const text = await response.text().catch(() => "");
  if (!response.ok) {
    if (
      response.status === 404 ||
      /PGRST205|42P01|does not exist/i.test(text)
    ) {
      throw new AccountStoreError(503, "account_store_not_ready", NOT_READY_MESSAGE);
    }
    if (response.status === 401 || response.status === 403) {
      throw new AccountStoreError(
        503,
        "account_store_not_ready",
        "Account storage rejected the server key. Check the database settings.",
      );
    }
    if (response.status === 409) {
      throw new AccountStoreError(
        409,
        "conflict",
        "That change conflicted with another update. Try again.",
      );
    }
    throw new AccountStoreError(
      502,
      "account_store_error",
      "Account storage returned an error. Try again.",
    );
  }
  if (!text) return null as T;
  try {
    return JSON.parse(text) as T;
  } catch {
    throw new AccountStoreError(
      502,
      "account_store_error",
      "Account storage returned an unreadable answer. Try again.",
    );
  }
}

/** Shared PostgREST helper for other server stores (billing). */
export { rest as accountStoreRest };

/* -------------------------------------------------------------------------- */
/* Accounts                                                                   */
/* -------------------------------------------------------------------------- */

type AccountRow = {
  id?: unknown;
  email?: unknown;
  password_hash?: unknown;
  public_id?: unknown;
  display_name?: unknown;
  name_is_public?: unknown;
  created_at?: unknown;
  updated_at?: unknown;
};

export type StoredAccount = {
  id: string;
  email: string;
  passwordHash: string;
  publicId: string;
  displayName: string;
  namePublic: boolean;
  createdAt: string;
  updatedAt: string;
};

export type PublicAccount = {
  publicId: string;
  displayName: string;
  namePublic: boolean;
};

const ACCOUNT_COLUMNS =
  "id,email,password_hash,public_id,display_name,name_is_public,created_at,updated_at";

function asString(value: unknown, maxLength: number): string {
  return typeof value === "string" ? value.slice(0, maxLength) : "";
}

function toStoredAccount(row: AccountRow | null | undefined): StoredAccount | null {
  if (!row || typeof row.id !== "string") return null;
  const email = asString(row.email, 254);
  const passwordHash = asString(row.password_hash, 400);
  const publicId = asString(row.public_id, 20);
  if (!email || !passwordHash || !PUBLIC_ID_PATTERN.test(publicId)) return null;
  return {
    id: row.id,
    email,
    passwordHash,
    publicId,
    displayName: asString(row.display_name, DISPLAY_NAME_MAX),
    namePublic: row.name_is_public === true,
    createdAt: typeof row.created_at === "string" ? row.created_at : "",
    updatedAt: typeof row.updated_at === "string" ? row.updated_at : "",
  };
}

/**
 * Profile-only lookup by account ID for server features that act for an
 * account without its browser session (the public API and OAuth). Selects
 * only public profile fields, never the password hash.
 */
export async function getAccountInfoById(
  id: string,
): Promise<{
  id: string;
  email: string;
  publicId: string;
  displayName: string;
  namePublic: boolean;
} | null> {
  const rows = await rest<AccountRow[]>("mytempo_accounts", {
    query: {
      select: "id,email,public_id,display_name,name_is_public",
      id: `eq.${id}`,
      limit: "1",
    },
  });
  const row = Array.isArray(rows) ? rows[0] : null;
  if (!row || typeof row.id !== "string") return null;
  const email = asString(row.email, 254);
  const publicId = asString(row.public_id, 20);
  if (!email || !PUBLIC_ID_PATTERN.test(publicId)) return null;
  return {
    id: row.id,
    email,
    publicId,
    displayName: asString(row.display_name, DISPLAY_NAME_MAX),
    namePublic: row.name_is_public === true,
  };
}

export function toPublicAccount(account: StoredAccount): PublicAccount {
  return {
    publicId: account.publicId,
    displayName: publicDisplayName(account.displayName),
    namePublic: account.namePublic,
  };
}

export async function findAccountByPublicId(
  publicIdRaw: string,
): Promise<PublicAccount | null> {
  const publicId = normalizePublicId(publicIdRaw);
  if (!PUBLIC_ID_PATTERN.test(publicId)) return null;
  // Only public columns are selected: never email or password data.
  const rows = await rest<AccountRow[]>("mytempo_accounts", {
    query: {
      select: "public_id,display_name,name_is_public",
      public_id: `eq.${publicId}`,
      limit: "1",
    },
  });
  return toPublicRow(Array.isArray(rows) ? rows[0] : null);
}

/**
 * Create the app profile row for a Better Auth user if it is missing. Used
 * after sign-up and as a repair step on profile saves. Existing rows are left
 * untouched (resolution=ignore-duplicates), so this is safe to repeat.
 */
export async function ensureStoredAccount(input: {
  id: string;
  email: string;
  passwordHash: string;
  publicId: string;
  displayName: string;
  namePublic: boolean;
}): Promise<void> {
  await rest<null>("mytempo_accounts", {
    method: "POST",
    query: { on_conflict: "id" },
    prefer: "resolution=ignore-duplicates,return=minimal",
    body: {
      id: input.id,
      email: input.email,
      password_hash: input.passwordHash,
      public_id: input.publicId,
      display_name: input.displayName,
      name_is_public: input.namePublic,
    },
  });
}

export async function updateAccountProfile(
  id: string,
  input: { displayName: string; namePublic: boolean },
): Promise<StoredAccount> {
  const rows = await rest<AccountRow[]>("mytempo_accounts", {
    method: "PATCH",
    query: {
      select: ACCOUNT_COLUMNS,
      id: `eq.${id}`,
    },
    prefer: "return=representation",
    body: {
      display_name: input.displayName,
      name_is_public: input.namePublic,
      updated_at: new Date().toISOString(),
    },
  });
  const account = toStoredAccount(Array.isArray(rows) ? rows[0] : null);
  if (!account) {
    throw new AccountStoreError(
      502,
      "account_store_error",
      "Account storage did not save the profile. Try again.",
    );
  }
  return account;
}

/* -------------------------------------------------------------------------- */
/* Public account lookup for Messages                                         */
/* -------------------------------------------------------------------------- */

const PUBLIC_COLUMNS = "public_id,display_name,name_is_public";

function toPublicRow(row: AccountRow | null | undefined): PublicAccount | null {
  if (!row) return null;
  const publicId = asString(row.public_id, 20);
  if (!PUBLIC_ID_PATTERN.test(publicId)) return null;
  return {
    publicId,
    displayName: publicDisplayName(asString(row.display_name, DISPLAY_NAME_MAX)),
    namePublic: row.name_is_public === true,
  };
}

function likeQuery(value: string): string {
  // PostgREST ilike uses * as its wildcard. Drop characters with special
  // meaning in the filter grammar instead of trying to escape them.
  return value.replace(/[*%_\\,()]/g, " ").replace(/\s+/g, " ").trim();
}

/**
 * Find accounts people can add in Zone2 Group. A public ID always works.
 * A display name works only when that account turned on name search. Only
 * public fields (never email or password data) are selected.
 */
export async function searchPublicAccounts(
  rawQuery: string,
  excludePublicId?: string,
): Promise<PublicAccount[]> {
  const query = rawQuery.trim().slice(0, 80);
  if (query.length === 0) return [];
  const exclude = excludePublicId ? normalizePublicId(excludePublicId) : null;
  const tasks: { requirePublicName: boolean; rows: Promise<AccountRow[]> }[] = [];

  const idQuery = normalizePublicId(query);
  if (/^[A-Z0-9-]{2,20}$/.test(idQuery)) {
    const prefix = idQuery.startsWith("Z2-") ? idQuery : `Z2-${idQuery}`;
    tasks.push({
      requirePublicName: false,
      rows: rest<AccountRow[]>("mytempo_accounts", {
        query: {
          select: PUBLIC_COLUMNS,
          public_id: `ilike.${prefix}*`,
          order: "public_id.asc",
          limit: "10",
        },
      }).catch(() => []),
    });
  }

  const safeName = likeQuery(query);
  if (safeName.length >= 2) {
    tasks.push({
      requirePublicName: true,
      rows: rest<AccountRow[]>("mytempo_accounts", {
        query: {
          select: PUBLIC_COLUMNS,
          name_is_public: "eq.true",
          display_name: `ilike.*${safeName}*`,
          order: "display_name.asc",
          limit: "20",
        },
      }).catch(() => []),
    });
  }

  const groups = await Promise.all(tasks.map((task) => task.rows));
  const seen = new Set<string>();
  const results: PublicAccount[] = [];
  const exactIdQuery = normalizePublicId(query);
  for (let index = 0; index < groups.length; index += 1) {
    const rows = groups[index];
    const requirePublicName = tasks[index]?.requirePublicName === true;
    for (const row of Array.isArray(rows) ? rows : []) {
      const account = toPublicRow(row);
      if (!account || seen.has(account.publicId)) continue;
      // Name search only returns accounts that turned name search on, even
      // if the storage filter ever fails to apply.
      if (requirePublicName && !account.namePublic) continue;
      if (exclude && account.publicId === exclude) continue;
      seen.add(account.publicId);
      // Public-ID search must not reveal a private display name through
      // prefix matching. A full exact public ID can still return the account.
      const hidePrivateName =
        !account.namePublic && account.publicId !== exactIdQuery;
      results.push(
        hidePrivateName ? { ...account, displayName: "" } : account,
      );
      if (results.length >= 20) break;
    }
    if (results.length >= 20) break;
  }
  const needle = query.toLowerCase();
  return results.sort((a, b) => {
    const aExact =
      a.publicId.toLowerCase() === needle ||
      a.displayName.toLowerCase() === needle;
    const bExact =
      b.publicId.toLowerCase() === needle ||
      b.displayName.toLowerCase() === needle;
    if (aExact !== bExact) return aExact ? -1 : 1;
    return a.displayName.localeCompare(b.displayName);
  });
}

export type AccountLookupResult =
  | { ok: true; account: PublicAccount }
  | { ok: false; reason: "not_found" | "ambiguous" };

/**
 * Resolve a Zone2 Group member typed as a public ID or a public name. Names
 * only match accounts that turned on name search.
 */
export async function resolvePublicAccountByText(
  rawText: string,
): Promise<AccountLookupResult> {
  const text = rawText.trim().slice(0, 80);
  if (!text) return { ok: false, reason: "not_found" };
  const normalizedId = normalizePublicId(text);
  if (PUBLIC_ID_PATTERN.test(normalizedId) || normalizedId.startsWith("Z2-")) {
    if (!PUBLIC_ID_PATTERN.test(normalizedId)) {
      return { ok: false, reason: "not_found" };
    }
    const account = await findAccountByPublicId(normalizedId);
    return account
      ? { ok: true, account }
      : { ok: false, reason: "not_found" };
  }

  const safeName = likeQuery(text);
  if (safeName.length < 2) return { ok: false, reason: "not_found" };
  const rows = await rest<AccountRow[]>("mytempo_accounts", {
    query: {
      select: PUBLIC_COLUMNS,
      name_is_public: "eq.true",
      display_name: `ilike.${safeName}`,
      limit: "5",
    },
  });
  const matches: PublicAccount[] = [];
  const seen = new Set<string>();
  for (const row of Array.isArray(rows) ? rows : []) {
    const account = toPublicRow(row);
    if (!account || !account.namePublic || seen.has(account.publicId)) continue;
    // Confirm exact name match in JS so wildcard characters never widen it.
    const stored = rows.find(
      (item) => asString(item.public_id, 20) === account.publicId,
    );
    if (
      asString(stored?.display_name, DISPLAY_NAME_MAX).toLowerCase() !==
      text.toLowerCase()
    ) {
      continue;
    }
    seen.add(account.publicId);
    matches.push(account);
  }
  if (matches.length === 0) return { ok: false, reason: "not_found" };
  if (matches.length > 1) return { ok: false, reason: "ambiguous" };
  return { ok: true, account: matches[0]! };
}

/* -------------------------------------------------------------------------- */
/* Synced account data                                                        */
/* -------------------------------------------------------------------------- */

export type AccountDataSection =
  | "settings"
  | "progress"
  | "brain"
  | "automation"
  | "customMetrics"
  | "gear"
  | "workoutLibrary"
  | "streamZones"
  | "savedActivities"
  | "dashboard"
  | "routeOverrides"
  | "annualPlan"
  | "eventLinks"
  | "customLaps"
  | "activityLayout"
  | "importedCalendar";

/** Column name for each synced section in mytempo_account_data. */
const ACCOUNT_DATA_COLUMNS: Record<AccountDataSection, string> = {
  settings: "settings",
  progress: "progress",
  brain: "brain",
  automation: "automation",
  customMetrics: "custom_metrics",
  gear: "gear",
  workoutLibrary: "workout_library",
  streamZones: "stream_zones",
  savedActivities: "saved_activities",
  dashboard: "dashboard",
  routeOverrides: "route_overrides",
  annualPlan: "annual_plan",
  eventLinks: "event_links",
  customLaps: "custom_laps",
  activityLayout: "activity_layout",
  importedCalendar: "imported_calendar",
};

const DATA_SELECT_COLUMNS = Object.values(ACCOUNT_DATA_COLUMNS).join(",");
const ACTIVITY_METRICS_SELECT_COLUMNS =
  "settings,progress,brain,automation,custom_metrics";
const BASE_SELECT_COLUMNS = "settings,progress,brain,automation";
const DATA_SELECT_VARIANTS = [
  `${DATA_SELECT_COLUMNS},section_updated_at,updated_at`,
  `${DATA_SELECT_COLUMNS},updated_at`,
  `${ACTIVITY_METRICS_SELECT_COLUMNS},updated_at`,
  `${BASE_SELECT_COLUMNS},updated_at`,
];

/** When each section last changed on the server, keyed by section. */
export type AccountSectionTimes = Partial<
  Record<AccountDataSection, string>
>;

/** True when a section has a saved value (null means cleared or unset). */
function parseSectionTimes(value: unknown): AccountSectionTimes {
  const times: AccountSectionTimes = {};
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    return times;
  }
  const record = value as Record<string, unknown>;
  for (const section of Object.keys(
    ACCOUNT_DATA_COLUMNS,
  ) as AccountDataSection[]) {
    const time = record[section];
    if (typeof time === "string" && time.length > 0 && time.length <= 64) {
      times[section] = time;
    }
  }
  return times;
}

type AccountDataRow = {
  settings?: unknown;
  progress?: unknown;
  brain?: unknown;
  automation?: unknown;
  custom_metrics?: unknown;
  gear?: unknown;
  workout_library?: unknown;
  stream_zones?: unknown;
  saved_activities?: unknown;
  dashboard?: unknown;
  route_overrides?: unknown;
  annual_plan?: unknown;
  event_links?: unknown;
  custom_laps?: unknown;
  activity_layout?: unknown;
  imported_calendar?: unknown;
  section_updated_at?: unknown;
  updated_at?: unknown;
};

export type StoredAccountData = {
  settings: unknown | null;
  progress: unknown | null;
  brain: unknown | null;
  automation: unknown | null;
  customMetrics: unknown | null;
  gear: unknown | null;
  workoutLibrary: unknown | null;
  streamZones: unknown | null;
  savedActivities: unknown | null;
  dashboard: unknown | null;
  routeOverrides: unknown | null;
  annualPlan: unknown | null;
  eventLinks: unknown | null;
  customLaps: unknown | null;
  activityLayout: unknown | null;
  importedCalendar: unknown | null;
  sectionUpdatedAt: AccountSectionTimes;
  updatedAt: string | null;
};

export async function getAccountData(
  accountId: string,
): Promise<StoredAccountData | null> {
  let rows: AccountDataRow[] | null = null;
  let lastError: unknown = null;
  for (const select of DATA_SELECT_VARIANTS) {
    try {
      rows = await rest<AccountDataRow[]>("mytempo_account_data", {
        query: {
          select,
          account_id: `eq.${accountId}`,
          limit: "1",
        },
      });
      lastError = null;
      break;
    } catch (error) {
      // Deployments that have not run the newer migrations yet keep loading
      // the sections whose columns exist instead of failing the whole sync.
      if (
        !(error instanceof AccountStoreError) ||
        error.code !== "account_store_not_ready"
      ) {
        throw error;
      }
      lastError = error;
    }
  }
  if (rows === null) throw lastError;
  const row = Array.isArray(rows) ? rows[0] : null;
  if (!row) return null;
  const updatedAt = typeof row.updated_at === "string" ? row.updated_at : null;
  const values: Record<AccountDataSection, unknown | null> = {
    settings: row.settings ?? null,
    progress: row.progress ?? null,
    brain: row.brain ?? null,
    automation: row.automation ?? null,
    customMetrics: row.custom_metrics ?? null,
    gear: row.gear ?? null,
    workoutLibrary: row.workout_library ?? null,
    streamZones: row.stream_zones ?? null,
    savedActivities: row.saved_activities ?? null,
    dashboard: row.dashboard ?? null,
    routeOverrides: row.route_overrides ?? null,
    annualPlan: row.annual_plan ?? null,
    eventLinks: row.event_links ?? null,
    customLaps: row.custom_laps ?? null,
    activityLayout: row.activity_layout ?? null,
    importedCalendar: row.imported_calendar ?? null,
  };
  const storedTimes = parseSectionTimes(row.section_updated_at);
  const sectionUpdatedAt: AccountSectionTimes = {};
  for (const section of Object.keys(
    ACCOUNT_DATA_COLUMNS,
  ) as AccountDataSection[]) {
    const time = storedTimes[section];
    if (time) {
      sectionUpdatedAt[section] = time;
    } else if (values[section] !== null && updatedAt) {
      // Rows saved before per-section times existed use the row time.
      sectionUpdatedAt[section] = updatedAt;
    }
  }
  return { ...values, sectionUpdatedAt, updatedAt };
}

/**
 * Create the default synced data row for a new account. Existing rows are
 * left untouched (resolution=ignore-duplicates), so this is safe to repeat.
 */
export async function ensureAccountData(
  accountId: string,
  data: Record<AccountDataSection, unknown>,
): Promise<void> {
  const body: Record<string, unknown> = { account_id: accountId };
  for (const section of Object.keys(ACCOUNT_DATA_COLUMNS) as AccountDataSection[]) {
    body[ACCOUNT_DATA_COLUMNS[section]] = data[section] ?? null;
  }
  await rest<null>("mytempo_account_data", {
    method: "POST",
    query: { on_conflict: "account_id" },
    prefer: "resolution=ignore-duplicates,return=minimal",
    body,
  });
}

export type SaveAccountSectionResult =
  | { ok: true; updatedAt: string }
  | { ok: false; conflict: true; updatedAt: string | null };

/**
 * Save one section and stamp its own change time. When the caller sends
 * `baseUpdatedAt` (the server time its edit was based on), a newer server
 * time for that section returns a conflict so the browser can merge instead
 * of overwriting another device's later change. Databases without the
 * section_updated_at migration keep saving without the check.
 */
export async function saveAccountDataSection(
  accountId: string,
  section: AccountDataSection,
  value: unknown,
  options: { baseUpdatedAt?: string | null } = {},
): Promise<SaveAccountSectionResult> {
  const column = ACCOUNT_DATA_COLUMNS[section];
  const now = new Date().toISOString();
  let sectionTimes: AccountSectionTimes | null = null;
  try {
    const rows = await rest<Record<string, unknown>[]>("mytempo_account_data", {
      query: {
        select: `section_updated_at,${column},updated_at`,
        account_id: `eq.${accountId}`,
        limit: "1",
      },
    });
    const row = Array.isArray(rows) ? rows[0] : null;
    sectionTimes = row ? parseSectionTimes(row.section_updated_at) : {};
    const rowUpdatedAt =
      typeof row?.updated_at === "string" ? row.updated_at : null;
    const currentValue = row ? (row[column] ?? null) : null;
    const storedTime = sectionTimes[section] ?? null;
    const currentTime =
      storedTime ??
      (currentValue !== null && rowUpdatedAt ? rowUpdatedAt : null);
    if (options.baseUpdatedAt !== undefined) {
      const base = options.baseUpdatedAt ?? null;
      if (base !== currentTime) {
        return { ok: false, conflict: true, updatedAt: currentTime };
      }
    }
    sectionTimes[section] = now;
  } catch (error) {
    if (
      !(error instanceof AccountStoreError) ||
      error.code !== "account_store_not_ready"
    ) {
      throw error;
    }
    sectionTimes = null;
  }

  // No row comes back: the saved section is already in the browser, so the
  // response only needs a status.
  await rest<null>("mytempo_account_data", {
    method: "POST",
    query: { on_conflict: "account_id" },
    prefer: "resolution=merge-duplicates,return=minimal",
    body: {
      account_id: accountId,
      [column]: value,
      ...(sectionTimes !== null ? { section_updated_at: sectionTimes } : {}),
      updated_at: now,
    },
  });
  return { ok: true, updatedAt: now };
}

/**
 * Profile icon saved on the account data row, or null when none is set.
 * The value is an image data URL checked by the avatar route before saving.
 */
export async function getAccountAvatar(
  accountId: string,
): Promise<string | null> {
  const rows = await rest<{ avatar?: unknown }[]>("mytempo_account_data", {
    query: {
      select: "avatar",
      account_id: `eq.${accountId}`,
      limit: "1",
    },
  });
  const avatar = Array.isArray(rows) ? rows[0]?.avatar : null;
  return typeof avatar === "string" && avatar.length > 0 ? avatar : null;
}

/** Save the profile icon on the account data row, creating the row if needed. */
export async function saveAccountAvatar(
  accountId: string,
  dataUrl: string,
): Promise<void> {
  await rest<null>("mytempo_account_data", {
    method: "POST",
    query: { on_conflict: "account_id" },
    prefer: "resolution=merge-duplicates,return=minimal",
    body: {
      account_id: accountId,
      avatar: dataUrl,
      updated_at: new Date().toISOString(),
    },
  });
}

/** Clear the saved profile icon without touching the other synced sections. */
export async function deleteAccountAvatar(accountId: string): Promise<void> {
  await rest<null>("mytempo_account_data", {
    method: "PATCH",
    query: { account_id: `eq.${accountId}` },
    prefer: "return=minimal",
    body: { avatar: null, updated_at: new Date().toISOString() },
  });
}

/* -------------------------------------------------------------------------- */
/* Added calendar events                                                      */
/* -------------------------------------------------------------------------- */

type AccountEventRow = {
  event_id?: unknown;
  payload?: unknown;
};

export async function saveAccountEvent(
  accountId: string,
  event: CalendarEventSummary,
): Promise<void> {
  const eventId = event.id.trim().slice(0, 80);
  if (!eventId) return;
  await rest<null>("mytempo_account_events", {
    method: "POST",
    query: { on_conflict: "account_id,event_id" },
    prefer: "resolution=merge-duplicates,return=minimal",
    body: {
      account_id: accountId,
      event_id: eventId,
      payload: event,
      updated_at: new Date().toISOString(),
    },
  });
}

export async function deleteAccountEvent(
  accountId: string,
  eventIdRaw: string,
): Promise<void> {
  const eventId = eventIdRaw.trim().slice(0, 80);
  if (!eventId) return;
  await rest<null>("mytempo_account_events", {
    method: "DELETE",
    query: {
      account_id: `eq.${accountId}`,
      event_id: `eq.${eventId}`,
    },
    prefer: "return=minimal",
  });
}

export async function listAccountEvents(
  accountId: string,
  limit = 500,
): Promise<CalendarEventSummary[]> {
  const rows = await rest<AccountEventRow[]>("mytempo_account_events", {
    query: {
      select: "event_id,payload",
      account_id: `eq.${accountId}`,
      order: "updated_at.desc",
      limit: String(Math.min(Math.max(limit, 1), 1_000)),
    },
  });
  const events: CalendarEventSummary[] = [];
  for (const row of Array.isArray(rows) ? rows : []) {
    const payload = row.payload;
    if (
      !payload ||
      typeof payload !== "object" ||
      Array.isArray(payload) ||
      typeof (payload as { id?: unknown }).id !== "string"
    ) {
      continue;
    }
    events.push(payload as CalendarEventSummary);
  }
  return events;
}


/* -------------------------------------------------------------------------- */
/* Activity notes and Garmin activity edits                                   */
/* -------------------------------------------------------------------------- */

type ActivityNoteRow = {
  activity_id?: unknown;
  note?: unknown;
  visibility?: unknown;
  activity_name?: unknown;
  activity_date?: unknown;
  title?: unknown;
  description?: unknown;
  rpe?: unknown;
  feel?: unknown;
  carbs_used_grams?: unknown;
  carbs_ingested_grams?: unknown;
  updated_at?: unknown;
};

export type ActivityMeta = {
  title: string | null;
  description: string | null;
  rpe: number | null;
  feel: number | null;
  carbsUsedGrams: number | null;
  carbsIngestedGrams: number | null;
};

const ACTIVITY_NOTE_COLUMNS =
  "activity_id,note,visibility,activity_name,activity_date,title,description,updated_at";

function toActivityNote(row: ActivityNoteRow | null | undefined): ActivityNote | null {
  if (!row) return null;
  const activityId = asString(row.activity_id, 80);
  if (!activityId) return null;
  return {
    activityId,
    note: typeof row.note === "string" ? row.note.slice(0, 4_000) : "",
    visibility: row.visibility === "coach" ? "coach" : "self",
    activityName: asString(row.activity_name, 160),
    activityDate: asString(row.activity_date, 40),
    updatedAt: typeof row.updated_at === "string" ? row.updated_at : "",
  };
}

/** Saved note and visibility for one activity, or null when none exist yet. */
export async function getActivityNote(
  accountId: string,
  activityId: string,
): Promise<ActivityNote | null> {
  const rows = await rest<ActivityNoteRow[]>("mytempo_activity_notes", {
    query: {
      select: ACTIVITY_NOTE_COLUMNS,
      account_id: `eq.${accountId}`,
      activity_id: `eq.${activityId}`,
      limit: "1",
    },
  });
  return toActivityNote(Array.isArray(rows) ? rows[0] : null);
}

/** Create or update the note for one activity without touching other fields. */
export async function saveActivityNote(input: {
  accountId: string;
  activityId: string;
  note: string;
  visibility: ActivityNoteVisibility;
  activityName: string;
  activityDate: string;
}): Promise<ActivityNote> {
  const now = new Date().toISOString();
  await rest<null>("mytempo_activity_notes", {
    method: "POST",
    query: { on_conflict: "account_id,activity_id" },
    prefer: "resolution=merge-duplicates,return=minimal",
    body: {
      account_id: input.accountId,
      activity_id: input.activityId,
      note: input.note,
      visibility: input.visibility,
      activity_name: input.activityName,
      activity_date: input.activityDate,
      updated_at: now,
    },
  });
  return {
    activityId: input.activityId,
    note: input.note,
    visibility: input.visibility,
    activityName: input.activityName,
    activityDate: input.activityDate,
    updatedAt: now,
  };
}

/**
 * Name, description, and effort edits for Garmin-only activities. Effort
 * columns are only sent when present so the save keeps working before the
 * activity effort migration has run.
 */
export async function saveActivityMeta(input: {
  accountId: string;
  activityId: string;
  title: string;
  description: string | null;
  rpe?: number | null;
  feel?: number | null;
  carbsUsedGrams?: number | null;
  carbsIngestedGrams?: number | null;
}): Promise<void> {
  await rest<null>("mytempo_activity_notes", {
    method: "POST",
    query: { on_conflict: "account_id,activity_id" },
    prefer: "resolution=merge-duplicates,return=minimal",
    body: {
      account_id: input.accountId,
      activity_id: input.activityId,
      title: input.title,
      description: input.description,
      ...(input.rpe !== undefined ? { rpe: input.rpe } : {}),
      ...(input.feel !== undefined ? { feel: input.feel } : {}),
      ...(input.carbsUsedGrams !== undefined
        ? { carbs_used_grams: input.carbsUsedGrams }
        : {}),
      ...(input.carbsIngestedGrams !== undefined
        ? { carbs_ingested_grams: input.carbsIngestedGrams }
        : {}),
      updated_at: new Date().toISOString(),
    },
  });
}

function metaScale(value: unknown, min: number, max: number): number | null {
  if (typeof value !== "number" || !Number.isInteger(value)) return null;
  return value >= min && value <= max ? value : null;
}

function metaGrams(value: unknown): number | null {
  if (typeof value !== "number" || !Number.isFinite(value) || value <= 0) {
    return null;
  }
  return Math.round(value);
}

/** Saved edits for a Garmin-only activity, or null when none exist yet. */
export async function getActivityMeta(
  accountId: string,
  activityId: string,
): Promise<ActivityMeta | null> {
  const queryBase = {
    account_id: `eq.${accountId}`,
    activity_id: `eq.${activityId}`,
    limit: "1",
  };
  let rows: ActivityNoteRow[];
  try {
    rows = await rest<ActivityNoteRow[]>("mytempo_activity_notes", {
      query: {
        select:
          "title,description,rpe,feel,carbs_used_grams,carbs_ingested_grams",
        ...queryBase,
      },
    });
  } catch {
    // Databases without the effort migration still load name edits.
    rows = await rest<ActivityNoteRow[]>("mytempo_activity_notes", {
      query: { select: "title,description", ...queryBase },
    });
  }
  const row = Array.isArray(rows) ? rows[0] : null;
  if (!row) return null;
  const title = typeof row.title === "string" && row.title.length > 0 ? row.title : null;
  const description =
    typeof row.description === "string" ? row.description : null;
  const rpe = metaScale(row.rpe, 1, 10);
  const feel = metaScale(row.feel, 1, 5);
  const carbsUsedGrams = metaGrams(row.carbs_used_grams);
  const carbsIngestedGrams = metaGrams(row.carbs_ingested_grams);
  if (
    title === null &&
    description === null &&
    rpe === null &&
    feel === null &&
    carbsUsedGrams === null &&
    carbsIngestedGrams === null
  ) {
    return null;
  }
  return {
    title,
    description,
    rpe,
    feel,
    carbsUsedGrams,
    carbsIngestedGrams,
  };
}

/**
 * Save hand-edited stats for one activity, replacing earlier edits. An empty
 * object clears them so the provider values show again.
 */
export async function saveActivityStatEdits(input: {
  accountId: string;
  activityId: string;
  edits: ActivityStatEdits;
}): Promise<void> {
  const edits = parseActivityStatEdits(input.edits);
  await rest<null>("mytempo_activity_notes", {
    method: "POST",
    query: { on_conflict: "account_id,activity_id" },
    prefer: "resolution=merge-duplicates,return=minimal",
    body: {
      account_id: input.accountId,
      activity_id: input.activityId,
      stat_edits: edits,
      updated_at: new Date().toISOString(),
    },
  });
}

/** Hand-edited stats for one activity, or null when there are none. */
export async function getActivityStatEdits(
  accountId: string,
  activityId: string,
): Promise<ActivityStatEdits | null> {
  const rows = await rest<{ stat_edits?: unknown }[]>("mytempo_activity_notes", {
    query: {
      select: "stat_edits",
      account_id: `eq.${accountId}`,
      activity_id: `eq.${activityId}`,
      limit: "1",
    },
  });
  return parseActivityStatEdits(Array.isArray(rows) ? rows[0]?.stat_edits : null);
}

/**
 * Every activity with hand-edited stats on this account, keyed by activity id.
 * Few activities have edits, so one small read covers a whole list.
 */
export async function listActivityStatEdits(
  accountId: string,
): Promise<Map<string, ActivityStatEdits>> {
  const rows = await rest<{ activity_id?: unknown; stat_edits?: unknown }[]>(
    "mytempo_activity_notes",
    {
      query: {
        select: "activity_id,stat_edits",
        account_id: `eq.${accountId}`,
        stat_edits: "not.is.null",
        limit: "1000",
      },
    },
  );
  const out = new Map<string, ActivityStatEdits>();
  for (const row of Array.isArray(rows) ? rows : []) {
    const id = asString(row.activity_id, 80);
    const edits = parseActivityStatEdits(row.stat_edits);
    if (id && edits) out.set(id, edits);
  }
  return out;
}

/* -------------------------------------------------------------------------- */
/* Activity visibility and public share links                                 */
/* -------------------------------------------------------------------------- */

type ActivityVisibilityRow = {
  account_id?: unknown;
  activity_id?: unknown;
  visibility?: unknown;
  share_token?: unknown;
  activity_name?: unknown;
  activity_date?: unknown;
  activity_type?: unknown;
  start_date_local?: unknown;
  distance_meters?: unknown;
  moving_time_seconds?: unknown;
  elevation_gain_meters?: unknown;
  average_heart_rate?: unknown;
  average_watts?: unknown;
  training_load?: unknown;
  units?: unknown;
  updated_at?: unknown;
};

export type ActivityVisibilityRecord = {
  activityId: string;
  visibility: ActivityVisibility;
  shareToken: string | null;
  updatedAt: string;
};

const VISIBILITY_RECORD_COLUMNS =
  "activity_id,visibility,share_token,updated_at";
const ACTIVITY_VISIBILITY_ID_PATTERN = /^[A-Za-z0-9][A-Za-z0-9_-]{0,79}$/;

export function isStoredActivityId(value: string): boolean {
  return ACTIVITY_VISIBILITY_ID_PATTERN.test(value);
}

function asNonNegative(value: unknown): number | null {
  return typeof value === "number" && Number.isFinite(value) && value >= 0
    ? value
    : null;
}

function toActivityVisibilityRecord(
  row: ActivityVisibilityRow | null | undefined,
): ActivityVisibilityRecord | null {
  if (!row) return null;
  const activityId = asString(row.activity_id, 80);
  if (!activityId) return null;
  const visibility: ActivityVisibility =
    row.visibility === "self" || row.visibility === "coach" || row.visibility === "link"
      ? row.visibility
      : DEFAULT_ACTIVITY_VISIBILITY;
  const token = typeof row.share_token === "string" && SHARE_TOKEN_PATTERN.test(row.share_token)
    ? row.share_token
    : null;
  return {
    activityId,
    visibility,
    shareToken: visibility === "link" ? token : null,
    updatedAt: typeof row.updated_at === "string" ? row.updated_at : "",
  };
}

function randomShareToken(): string {
  const bytes = new Uint8Array(16);
  crypto.getRandomValues(bytes);
  return Array.from(bytes, (byte) => byte.toString(16).padStart(2, "0")).join("");
}

/** Saved visibility for one activity, or null when it still follows the default. */
export async function getActivityVisibility(
  accountId: string,
  activityId: string,
): Promise<ActivityVisibilityRecord | null> {
  if (!isStoredActivityId(activityId)) return null;
  const rows = await rest<ActivityVisibilityRow[]>(
    "mytempo_activity_visibility",
    {
      query: {
        select: VISIBILITY_RECORD_COLUMNS,
        account_id: `eq.${accountId}`,
        activity_id: `eq.${activityId}`,
        limit: "1",
      },
    },
  );
  return toActivityVisibilityRecord(Array.isArray(rows) ? rows[0] : null);
}

/** Saved visibility for several activities, keyed by activity ID. */
export async function listActivityVisibilities(
  accountId: string,
  activityIds: readonly string[],
): Promise<Map<string, ActivityVisibilityRecord>> {
  const ids = Array.from(
    new Set(activityIds.filter((id) => isStoredActivityId(id))),
  ).slice(0, 200);
  const map = new Map<string, ActivityVisibilityRecord>();
  if (ids.length === 0) return map;
  const rows = await rest<ActivityVisibilityRow[]>(
    "mytempo_activity_visibility",
    {
      query: {
        select: VISIBILITY_RECORD_COLUMNS,
        account_id: `eq.${accountId}`,
        activity_id: `in.(${ids.join(",")})`,
        limit: "200",
      },
    },
  );
  for (const row of Array.isArray(rows) ? rows : []) {
    const record = toActivityVisibilityRecord(row);
    if (record) map.set(record.activityId, record);
  }
  return map;
}

/**
 * Save who can see one activity. When visibility is "link", the existing
 * share token is kept so a shared link keeps working; other choices clear
 * the token so the old link stops working.
 */
export async function saveActivityVisibility(input: {
  accountId: string;
  activityId: string;
  visibility: ActivityVisibility;
  activityName: string;
  activityDate: string;
  summary: ActivityShareSummary | null;
  units: ActivityUnits;
}): Promise<ActivityVisibilityRecord> {
  const now = new Date().toISOString();
  let shareToken: string | null = null;
  if (input.visibility === "link") {
    const existing = await getActivityVisibility(input.accountId, input.activityId);
    shareToken = existing?.shareToken ?? randomShareToken();
  }
  const summary = input.summary;
  await rest<null>("mytempo_activity_visibility", {
    method: "POST",
    query: { on_conflict: "account_id,activity_id" },
    prefer: "resolution=merge-duplicates,return=minimal",
    body: {
      account_id: input.accountId,
      activity_id: input.activityId,
      visibility: input.visibility,
      share_token: shareToken,
      activity_name: input.activityName,
      activity_date: input.activityDate,
      activity_type: summary?.type?.trim().slice(0, 80) ?? "",
      start_date_local: summary?.startDateLocal?.trim().slice(0, 40) ?? "",
      distance_meters: asNonNegative(summary?.distanceMeters),
      moving_time_seconds: asNonNegative(summary?.movingTimeSeconds),
      elevation_gain_meters: asNonNegative(summary?.elevationGainMeters),
      average_heart_rate: asNonNegative(summary?.averageHeartRate),
      average_watts: asNonNegative(summary?.averageWatts),
      training_load: asNonNegative(summary?.trainingLoad),
      units: input.units,
      updated_at: now,
    },
  });
  return {
    activityId: input.activityId,
    visibility: input.visibility,
    shareToken,
    updatedAt: now,
  };
}

/**
 * Public summary for a share link. Returns null for unknown tokens and for
 * activities that are no longer shared with "Anyone with link".
 */
export async function getSharedActivityByToken(
  token: string,
): Promise<PublicSharedActivity | null> {
  if (!SHARE_TOKEN_PATTERN.test(token)) return null;
  const rows = await rest<ActivityVisibilityRow[]>(
    "mytempo_activity_visibility",
    {
      query: {
        select:
          "account_id,activity_name,activity_date,activity_type,start_date_local,distance_meters,moving_time_seconds,elevation_gain_meters,average_heart_rate,average_watts,training_load,units",
        share_token: `eq.${token}`,
        visibility: "eq.link",
        limit: "1",
      },
    },
  );
  const row = Array.isArray(rows) ? rows[0] : null;
  const accountId = asString(row?.account_id, 40);
  if (!row || !accountId) return null;
  const name = asString(row.activity_name, 160).trim();
  if (!name) return null;

  let athleteName = "Zone2 athlete";
  try {
    const accounts = await rest<AccountRow[]>("mytempo_accounts", {
      query: {
        select: "display_name,name_is_public",
        id: `eq.${accountId}`,
        limit: "1",
      },
    });
    const account = Array.isArray(accounts) ? accounts[0] : null;
    if (account && account.name_is_public === true) {
      const publicName = publicDisplayName(asString(account.display_name, DISPLAY_NAME_MAX));
      if (publicName) athleteName = publicName;
    }
  } catch {
    // Keep the generic athlete name when the profile lookup fails.
  }

  return {
    name,
    type: asString(row.activity_type, 80).trim() || null,
    startDateLocal:
      asString(row.start_date_local, 40).trim() ||
      asString(row.activity_date, 40).trim(),
    distanceMeters: asNonNegative(row.distance_meters),
    movingTimeSeconds: asNonNegative(row.moving_time_seconds),
    elevationGainMeters: asNonNegative(row.elevation_gain_meters),
    averageHeartRate: asNonNegative(row.average_heart_rate),
    averageWatts: asNonNegative(row.average_watts),
    trainingLoad: asNonNegative(row.training_load),
    units: row.units === "imperial" ? "imperial" : "metric",
    athleteName,
  };
}

/* -------------------------------------------------------------------------- */
/* Connection keys and account deletion                                       */
/* -------------------------------------------------------------------------- */

/**
 * Encrypted connection keys saved to an account. The app encrypts the keys
 * before calling this, so the database stores ciphertext only. Only keys are
 * stored here, never activities, wellness, streams, or other fitness data.
 */
export async function getAccountConnections(
  accountId: string,
): Promise<string | null> {
  const rows = await rest<{ ciphertext?: unknown }[]>(
    "mytempo_account_connections",
    {
      query: {
        select: "ciphertext",
        account_id: `eq.${accountId}`,
        limit: "1",
      },
    },
  );
  const ciphertext = Array.isArray(rows) ? rows[0]?.ciphertext : null;
  return typeof ciphertext === "string" && ciphertext.length > 0
    ? ciphertext
    : null;
}

export async function saveAccountConnections(
  accountId: string,
  ciphertext: string,
): Promise<void> {
  await rest<null>("mytempo_account_connections", {
    method: "POST",
    query: { on_conflict: "account_id" },
    prefer: "resolution=merge-duplicates,return=minimal",
    body: {
      account_id: accountId,
      ciphertext,
      updated_at: new Date().toISOString(),
    },
  });
}

export async function deleteAccountConnections(
  accountId: string,
): Promise<void> {
  await rest<null>("mytempo_account_connections", {
    method: "DELETE",
    query: { account_id: `eq.${accountId}` },
    prefer: "return=minimal",
  });
}

/** Every saved encrypted key row, oldest first (for background jobs). */
export async function listAccountConnections(
  limit = 50,
): Promise<{ accountId: string; ciphertext: string }[]> {
  const rows = await rest<{ account_id?: unknown; ciphertext?: unknown }[]>(
    "mytempo_account_connections",
    {
      query: {
        select: "account_id,ciphertext",
        order: "updated_at.asc",
        limit: String(Math.min(Math.max(limit, 1), 200)),
      },
    },
  );
  if (!Array.isArray(rows)) return [];
  const result: { accountId: string; ciphertext: string }[] = [];
  for (const row of rows) {
    if (
      typeof row.account_id === "string" &&
      row.account_id.length > 0 &&
      typeof row.ciphertext === "string" &&
      row.ciphertext.length > 0
    ) {
      result.push({
        accountId: row.account_id,
        ciphertext: row.ciphertext,
      });
    }
  }
  return result;
}

/**
 * Delete the app profile row. Synced data and added calendar events cascade
 * through their foreign keys. Connection keys are removed separately (and by
 * the Better Auth user foreign key when the auth user is deleted).
 */
export async function deleteStoredAccount(accountId: string): Promise<void> {
  await rest<null>("mytempo_accounts", {
    method: "DELETE",
    query: { id: `eq.${accountId}` },
    prefer: "return=minimal",
  });
}

/**
 * Scopes and shared types for the zone2.fyi public API.
 *
 * Client-safe: imported by Settings, the developer docs, and server routes.
 */

export const API_SCOPES = [
  "profile:read",
  "activities:read",
  "wellness:read",
] as const;

export type ApiScope = (typeof API_SCOPES)[number];

export const API_SCOPE_META: Record<
  ApiScope,
  { label: string; description: string }
> = {
  "profile:read": {
    label: "Profile",
    description: "Public ID, display name, and which data sources are connected.",
  },
  "activities:read": {
    label: "Activities",
    description: "Completed activities with distance, time, heart rate, power, and training load.",
  },
  "wellness:read": {
    label: "Wellness",
    description: "Daily recovery, sleep, HRV, resting heart rate, and training load history.",
  },
};

export const DEFAULT_API_SCOPES: readonly ApiScope[] = [...API_SCOPES];

export function isApiScope(value: unknown): value is ApiScope {
  return (
    typeof value === "string" &&
    (API_SCOPES as readonly string[]).includes(value)
  );
}

/**
 * Read a scope list given as a space- or comma-separated string or an array.
 * Unknown values are dropped, duplicates are removed, and the result keeps
 * the canonical scope order. Never throws; use a separate check when an
 * unknown scope must be rejected (OAuth requests).
 */
export function parseScopeList(raw: unknown): ApiScope[] {
  const values: string[] =
    typeof raw === "string"
      ? raw.split(/[\s,]+/)
      : Array.isArray(raw)
        ? raw.filter((item): item is string => typeof item === "string")
        : [];
  const seen = new Set<ApiScope>();
  for (const value of values) {
    if (isApiScope(value)) seen.add(value);
  }
  return API_SCOPES.filter((scope) => seen.has(scope));
}

/** Canonical space-separated scope string for tokens and storage. */
export function formatScopes(scopes: readonly ApiScope[]): string {
  return parseScopeList([...scopes]).join(" ");
}

export function hasApiScope(
  granted: readonly ApiScope[],
  required: ApiScope,
): boolean {
  return granted.includes(required);
}

export const API_KEY_PREFIX = "z2k_";
export const OAUTH_ACCESS_TOKEN_PREFIX = "z2a_";

/** Summary shown in Settings. The secret itself is never returned again. */
export type ApiKeySummary = {
  id: string;
  name: string;
  keyPrefix: string;
  scopes: ApiScope[];
  createdAt: string;
  lastUsedAt: string | null;
};

/** A third-party app connection shown in Settings. */
export type OAuthConnectionSummary = {
  id: string;
  clientId: string;
  clientName: string;
  scopes: ApiScope[];
  createdAt: string;
  lastUsedAt: string | null;
};

export const API_DOCS_PATH = "/developers";

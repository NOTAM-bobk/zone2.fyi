import { accountStoreRest } from "@/lib/account/supabase";
import {
  API_SCOPES,
  formatScopes,
  parseScopeList,
  type ApiKeySummary,
  type ApiScope,
  type OAuthConnectionSummary,
} from "@/lib/public-api/scopes";

/**
 * Server-only storage for the public API: API keys, OAuth clients,
 * authorization codes, and OAuth tokens.
 *
 * Every secret column holds a SHA-256 hash. Queries select named columns only
 * so account lists never pull hashes into memory.
 */

const KEY_COLUMNS = "id,name,key_prefix,scopes,created_at,last_used_at";
const CLIENT_COLUMNS =
  "client_id,client_secret_hash,token_endpoint_auth_method,name,description,homepage_url,redirect_uris,created_at";

type ApiKeyRow = {
  id?: unknown;
  name?: unknown;
  key_prefix?: unknown;
  scopes?: unknown;
  created_at?: unknown;
  last_used_at?: unknown;
  revoked_at?: unknown;
};

type ApiKeySecretRow = ApiKeyRow & {
  account_id?: unknown;
  key_hash?: unknown;
};

type OAuthClientRow = {
  client_id?: unknown;
  client_secret_hash?: unknown;
  token_endpoint_auth_method?: unknown;
  name?: unknown;
  description?: unknown;
  homepage_url?: unknown;
  redirect_uris?: unknown;
  created_at?: unknown;
};

export type OAuthClientAuthMethod =
  | "client_secret_basic"
  | "client_secret_post"
  | "none";

export type StoredOAuthClient = {
  clientId: string;
  clientSecretHash: string | null;
  tokenEndpointAuthMethod: OAuthClientAuthMethod;
  name: string;
  description: string;
  homepageUrl: string;
  redirectUris: string[];
  createdAt: string;
};

export type StoredApiKeySecret = {
  id: string;
  accountId: string;
  name: string;
  keyPrefix: string;
  scopes: ApiScope[];
  revokedAt: string | null;
};

type OAuthCodeRow = {
  id?: unknown;
  client_id?: unknown;
  account_id?: unknown;
  redirect_uri?: unknown;
  scopes?: unknown;
  code_challenge?: unknown;
  expires_at?: unknown;
  used_at?: unknown;
};

export type StoredOAuthCode = {
  id: string;
  clientId: string;
  accountId: string;
  redirectUri: string;
  scopes: ApiScope[];
  codeChallenge: string;
  expiresAt: string;
  usedAt: string | null;
};

type OAuthTokenRow = {
  id?: unknown;
  client_id?: unknown;
  account_id?: unknown;
  scopes?: unknown;
  access_expires_at?: unknown;
  refresh_expires_at?: unknown;
  created_at?: unknown;
  last_used_at?: unknown;
  revoked_at?: unknown;
};

export type StoredOAuthToken = {
  id: string;
  clientId: string;
  accountId: string;
  scopes: ApiScope[];
  accessExpiresAt: string;
  refreshExpiresAt: string;
  createdAt: string;
  lastUsedAt: string | null;
  revokedAt: string | null;
};

function text(value: unknown, maxLength: number): string {
  return typeof value === "string" ? value.slice(0, maxLength) : "";
}

function toApiKeySummary(row: ApiKeyRow | null | undefined): ApiKeySummary | null {
  if (!row || typeof row.id !== "string") return null;
  const name = text(row.name, 60);
  if (!name) return null;
  return {
    id: row.id,
    name,
    keyPrefix: text(row.key_prefix, 16),
    scopes: parseScopeList(typeof row.scopes === "string" ? row.scopes : ""),
    createdAt: text(row.created_at, 40),
    lastUsedAt: typeof row.last_used_at === "string" ? row.last_used_at : null,
  };
}

function toOAuthClient(row: OAuthClientRow | null | undefined): StoredOAuthClient | null {
  if (!row || typeof row.client_id !== "string") return null;
  const method =
    row.token_endpoint_auth_method === "none" ||
    row.token_endpoint_auth_method === "client_secret_post"
      ? row.token_endpoint_auth_method
      : "client_secret_basic";
  const redirectUris = Array.isArray(row.redirect_uris)
    ? row.redirect_uris.filter(
        (item): item is string => typeof item === "string" && item.length > 0,
      )
    : [];
  return {
    clientId: row.client_id,
    clientSecretHash:
      typeof row.client_secret_hash === "string" && row.client_secret_hash.length > 0
        ? row.client_secret_hash
        : null,
    tokenEndpointAuthMethod: method,
    name: text(row.name, 80),
    description: text(row.description, 400),
    homepageUrl: text(row.homepage_url, 300),
    redirectUris: redirectUris.slice(0, 10),
    createdAt: text(row.created_at, 40),
  };
}

function toOAuthToken(row: OAuthTokenRow | null | undefined): StoredOAuthToken | null {
  if (!row || typeof row.id !== "string") return null;
  if (typeof row.client_id !== "string" || typeof row.account_id !== "string") {
    return null;
  }
  return {
    id: row.id,
    clientId: row.client_id,
    accountId: row.account_id,
    scopes: parseScopeList(typeof row.scopes === "string" ? row.scopes : ""),
    accessExpiresAt: text(row.access_expires_at, 40),
    refreshExpiresAt: text(row.refresh_expires_at, 40),
    createdAt: text(row.created_at, 40),
    lastUsedAt: typeof row.last_used_at === "string" ? row.last_used_at : null,
    revokedAt: typeof row.revoked_at === "string" ? row.revoked_at : null,
  };
}

/* -------------------------------------------------------------------------- */
/* Personal API keys                                                          */
/* -------------------------------------------------------------------------- */

export async function createApiKeyRecord(input: {
  accountId: string;
  name: string;
  keyPrefix: string;
  keyHash: string;
  scopes: readonly ApiScope[];
}): Promise<ApiKeySummary> {
  const rows = await accountStoreRest<ApiKeyRow[]>("mytempo_api_keys", {
    method: "POST",
    query: { select: KEY_COLUMNS },
    prefer: "return=representation",
    body: {
      account_id: input.accountId,
      name: input.name,
      key_prefix: input.keyPrefix,
      key_hash: input.keyHash,
      scopes: formatScopes(input.scopes),
    },
  });
  const created = toApiKeySummary(Array.isArray(rows) ? rows[0] : null);
  if (!created) {
    throw new Error("The API key was not saved. Try again.");
  }
  return created;
}

export async function listApiKeys(accountId: string): Promise<ApiKeySummary[]> {
  const rows = await accountStoreRest<ApiKeyRow[]>("mytempo_api_keys", {
    query: {
      select: KEY_COLUMNS,
      account_id: `eq.${accountId}`,
      revoked_at: "is.null",
      order: "created_at.desc",
      limit: "50",
    },
  });
  const keys: ApiKeySummary[] = [];
  for (const row of Array.isArray(rows) ? rows : []) {
    const key = toApiKeySummary(row);
    if (key) keys.push(key);
  }
  return keys;
}

export async function revokeApiKey(
  accountId: string,
  keyId: string,
): Promise<boolean> {
  const rows = await accountStoreRest<{ id?: unknown }[]>("mytempo_api_keys", {
    method: "PATCH",
    query: {
      select: "id",
      id: `eq.${keyId}`,
      account_id: `eq.${accountId}`,
      revoked_at: "is.null",
    },
    prefer: "return=representation",
    body: { revoked_at: new Date().toISOString() },
  });
  return Array.isArray(rows) && rows.length > 0;
}

export async function findApiKeyByHash(
  keyHash: string,
): Promise<StoredApiKeySecret | null> {
  const rows = await accountStoreRest<ApiKeySecretRow[]>("mytempo_api_keys", {
    query: {
      select: "id,account_id,name,key_prefix,scopes,revoked_at",
      key_hash: `eq.${keyHash}`,
      limit: "1",
    },
  });
  const row = Array.isArray(rows) ? rows[0] : null;
  if (!row || typeof row.id !== "string" || typeof row.account_id !== "string") {
    return null;
  }
  return {
    id: row.id,
    accountId: row.account_id,
    name: text(row.name, 60),
    keyPrefix: text(row.key_prefix, 16),
    scopes: parseScopeList(typeof row.scopes === "string" ? row.scopes : ""),
    revokedAt: typeof row.revoked_at === "string" ? row.revoked_at : null,
  };
}

export async function touchApiKey(keyId: string): Promise<void> {
  await accountStoreRest<null>("mytempo_api_keys", {
    method: "PATCH",
    query: { id: `eq.${keyId}` },
    prefer: "return=minimal",
    body: { last_used_at: new Date().toISOString() },
  });
}

/* -------------------------------------------------------------------------- */
/* OAuth clients                                                              */
/* -------------------------------------------------------------------------- */

export async function createOAuthClientRecord(input: {
  clientId: string;
  clientSecretHash: string | null;
  tokenEndpointAuthMethod: OAuthClientAuthMethod;
  name: string;
  description: string;
  homepageUrl: string;
  redirectUris: string[];
}): Promise<StoredOAuthClient> {
  const rows = await accountStoreRest<OAuthClientRow[]>("mytempo_oauth_clients", {
    method: "POST",
    query: { select: CLIENT_COLUMNS },
    prefer: "return=representation",
    body: {
      client_id: input.clientId,
      client_secret_hash: input.clientSecretHash,
      token_endpoint_auth_method: input.tokenEndpointAuthMethod,
      name: input.name,
      description: input.description,
      homepage_url: input.homepageUrl,
      redirect_uris: input.redirectUris,
    },
  });
  const client = toOAuthClient(Array.isArray(rows) ? rows[0] : null);
  if (!client) throw new Error("The OAuth app was not saved. Try again.");
  return client;
}

export async function findOAuthClient(
  clientId: string,
): Promise<StoredOAuthClient | null> {
  const rows = await accountStoreRest<OAuthClientRow[]>("mytempo_oauth_clients", {
    query: {
      select: CLIENT_COLUMNS,
      client_id: `eq.${clientId}`,
      limit: "1",
    },
  });
  return toOAuthClient(Array.isArray(rows) ? rows[0] : null);
}

/* -------------------------------------------------------------------------- */
/* OAuth authorization codes                                                  */
/* -------------------------------------------------------------------------- */

export async function createOAuthCodeRecord(input: {
  codeHash: string;
  clientId: string;
  accountId: string;
  redirectUri: string;
  scopes: readonly ApiScope[];
  codeChallenge: string;
  expiresAt: string;
}): Promise<void> {
  await accountStoreRest<null>("mytempo_oauth_codes", {
    method: "POST",
    prefer: "return=minimal",
    body: {
      code_hash: input.codeHash,
      client_id: input.clientId,
      account_id: input.accountId,
      redirect_uri: input.redirectUri,
      scopes: formatScopes(input.scopes),
      code_challenge: input.codeChallenge,
      expires_at: input.expiresAt,
    },
  });
}

export async function findOAuthCodeByHash(
  codeHash: string,
): Promise<StoredOAuthCode | null> {
  const rows = await accountStoreRest<OAuthCodeRow[]>("mytempo_oauth_codes", {
    query: {
      select:
        "id,client_id,account_id,redirect_uri,scopes,code_challenge,expires_at,used_at",
      code_hash: `eq.${codeHash}`,
      limit: "1",
    },
  });
  const row = Array.isArray(rows) ? rows[0] : null;
  if (
    !row ||
    typeof row.id !== "string" ||
    typeof row.client_id !== "string" ||
    typeof row.account_id !== "string"
  ) {
    return null;
  }
  return {
    id: row.id,
    clientId: row.client_id,
    accountId: row.account_id,
    redirectUri: text(row.redirect_uri, 1000),
    scopes: parseScopeList(typeof row.scopes === "string" ? row.scopes : ""),
    codeChallenge: text(row.code_challenge, 128),
    expiresAt: text(row.expires_at, 40),
    usedAt: typeof row.used_at === "string" ? row.used_at : null,
  };
}

/**
 * Mark one unused code as used. The conditional update makes redemption
 * atomic: when two requests race with the same code, only the request that
 * changes the row gets true.
 */
export async function consumeOAuthCode(codeId: string): Promise<boolean> {
  const rows = await accountStoreRest<{ id?: unknown }[]>(
    "mytempo_oauth_codes",
    {
      method: "PATCH",
      query: { select: "id", id: `eq.${codeId}`, used_at: "is.null" },
      prefer: "return=representation",
      body: { used_at: new Date().toISOString() },
    },
  );
  return Array.isArray(rows) && rows.length > 0;
}

/* -------------------------------------------------------------------------- */
/* OAuth tokens                                                               */
/* -------------------------------------------------------------------------- */

const TOKEN_COLUMNS =
  "id,client_id,account_id,scopes,access_expires_at,refresh_expires_at,created_at,last_used_at,revoked_at";

export async function createOAuthTokenRecord(input: {
  clientId: string;
  accountId: string;
  scopes: readonly ApiScope[];
  accessTokenHash: string;
  refreshTokenHash: string;
  accessExpiresAt: string;
  refreshExpiresAt: string;
}): Promise<StoredOAuthToken> {
  const rows = await accountStoreRest<OAuthTokenRow[]>("mytempo_oauth_tokens", {
    method: "POST",
    query: { select: TOKEN_COLUMNS },
    prefer: "return=representation",
    body: {
      client_id: input.clientId,
      account_id: input.accountId,
      scopes: formatScopes(input.scopes),
      access_token_hash: input.accessTokenHash,
      refresh_token_hash: input.refreshTokenHash,
      access_expires_at: input.accessExpiresAt,
      refresh_expires_at: input.refreshExpiresAt,
    },
  });
  const token = toOAuthToken(Array.isArray(rows) ? rows[0] : null);
  if (!token) throw new Error("The access token was not saved. Try again.");
  return token;
}

/** One active connection per app and account: revoke older tokens first. */
export async function revokeOAuthTokensForClient(
  accountId: string,
  clientId: string,
): Promise<void> {
  await accountStoreRest<null>("mytempo_oauth_tokens", {
    method: "PATCH",
    query: {
      account_id: `eq.${accountId}`,
      client_id: `eq.${clientId}`,
      revoked_at: "is.null",
    },
    prefer: "return=minimal",
    body: { revoked_at: new Date().toISOString() },
  });
}

export async function findOAuthTokenByAccessHash(
  accessHash: string,
): Promise<StoredOAuthToken | null> {
  const rows = await accountStoreRest<OAuthTokenRow[]>(
    "mytempo_oauth_tokens",
    {
      query: {
        select: TOKEN_COLUMNS,
        access_token_hash: `eq.${accessHash}`,
        limit: "1",
      },
    },
  );
  return toOAuthToken(Array.isArray(rows) ? rows[0] : null);
}

export async function findOAuthTokenByRefreshHash(
  refreshHash: string,
): Promise<StoredOAuthToken | null> {
  const rows = await accountStoreRest<OAuthTokenRow[]>(
    "mytempo_oauth_tokens",
    {
      query: {
        select: TOKEN_COLUMNS,
        refresh_token_hash: `eq.${refreshHash}`,
        limit: "1",
      },
    },
  );
  return toOAuthToken(Array.isArray(rows) ? rows[0] : null);
}

export async function touchOAuthToken(tokenId: string): Promise<void> {
  await accountStoreRest<null>("mytempo_oauth_tokens", {
    method: "PATCH",
    query: { id: `eq.${tokenId}` },
    prefer: "return=minimal",
    body: { last_used_at: new Date().toISOString() },
  });
}

export async function revokeOAuthTokenById(tokenId: string): Promise<void> {
  await accountStoreRest<null>("mytempo_oauth_tokens", {
    method: "PATCH",
    query: { id: `eq.${tokenId}`, revoked_at: "is.null" },
    prefer: "return=minimal",
    body: { revoked_at: new Date().toISOString() },
  });
}

/**
 * Rotate a token only while the presented refresh hash is still current and
 * the token is not revoked. Returns false when another request already used
 * the refresh token, so a replay cannot mint a second token pair.
 */
export async function rotateOAuthToken(
  tokenId: string,
  previousRefreshTokenHash: string,
  next: {
    scopes: readonly ApiScope[];
    accessTokenHash: string;
    refreshTokenHash: string;
    accessExpiresAt: string;
    refreshExpiresAt: string;
  },
): Promise<boolean> {
  const rows = await accountStoreRest<{ id?: unknown }[]>(
    "mytempo_oauth_tokens",
    {
      method: "PATCH",
      query: {
        select: "id",
        id: `eq.${tokenId}`,
        refresh_token_hash: `eq.${previousRefreshTokenHash}`,
        revoked_at: "is.null",
      },
      prefer: "return=representation",
      body: {
        scopes: formatScopes(next.scopes),
        access_token_hash: next.accessTokenHash,
        refresh_token_hash: next.refreshTokenHash,
        access_expires_at: next.accessExpiresAt,
        refresh_expires_at: next.refreshExpiresAt,
        last_used_at: new Date().toISOString(),
      },
    },
  );
  return Array.isArray(rows) && rows.length > 0;
}

export async function revokeOAuthConnectionForAccount(
  accountId: string,
  tokenId: string,
): Promise<boolean> {
  const rows = await accountStoreRest<{ id?: unknown }[]>(
    "mytempo_oauth_tokens",
    {
      method: "PATCH",
      query: {
        select: "id",
        id: `eq.${tokenId}`,
        account_id: `eq.${accountId}`,
        revoked_at: "is.null",
      },
      prefer: "return=representation",
      body: { revoked_at: new Date().toISOString() },
    },
  );
  return Array.isArray(rows) && rows.length > 0;
}

/** Active app connections for one account, newest first, with app names. */
export async function listAccountOAuthConnections(
  accountId: string,
): Promise<OAuthConnectionSummary[]> {
  const rows = await accountStoreRest<OAuthTokenRow[]>("mytempo_oauth_tokens", {
    query: {
      select: TOKEN_COLUMNS,
      account_id: `eq.${accountId}`,
      revoked_at: "is.null",
      order: "created_at.desc",
      limit: "50",
    },
  });
  const tokens: StoredOAuthToken[] = [];
  for (const row of Array.isArray(rows) ? rows : []) {
    const token = toOAuthToken(row);
    if (token) tokens.push(token);
  }
  if (tokens.length === 0) return [];

  const clientIds = Array.from(new Set(tokens.map((token) => token.clientId)));
  const nameByClient = new Map<string, string>();
  try {
    const clients = await accountStoreRest<OAuthClientRow[]>(
      "mytempo_oauth_clients",
      {
        query: {
          select: "client_id,name",
          client_id: `in.(${clientIds.join(",")})`,
          limit: "50",
        },
      },
    );
    for (const row of Array.isArray(clients) ? clients : []) {
      if (typeof row.client_id === "string") {
        nameByClient.set(row.client_id, text(row.name, 80));
      }
    }
  } catch {
    // Keep generic app names when the client lookup fails.
  }

  return tokens.map((token) => ({
    id: token.id,
    clientId: token.clientId,
    clientName: nameByClient.get(token.clientId) || "Third-party app",
    scopes: token.scopes,
    createdAt: token.createdAt,
    lastUsedAt: token.lastUsedAt,
  }));
}

/** All known scopes, re-exported for stores that validate stored values. */
export const KNOWN_API_SCOPES = API_SCOPES;

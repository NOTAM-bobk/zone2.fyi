/**
 * Secret generation and hashing for the zone2.fyi public API.
 *
 * Keys and tokens are shown once and stored as SHA-256 hashes only, so a
 * database read never reveals a usable credential.
 */

const encoder = new TextEncoder();

export function bytesToBase64Url(bytes: Uint8Array): string {
  let binary = "";
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary)
    .replace(/\+/g, "-")
    .replace(/\//g, "_")
    .replace(/=+$/, "");
}

export function randomToken(byteLength = 32): string {
  if (byteLength < 16) {
    throw new Error("Tokens need at least 16 random bytes.");
  }
  return bytesToBase64Url(crypto.getRandomValues(new Uint8Array(byteLength)));
}

export async function sha256Hex(value: string): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", encoder.encode(value));
  return Array.from(new Uint8Array(digest), (byte) =>
    byte.toString(16).padStart(2, "0"),
  ).join("");
}

/** Constant-time comparison for equal-length strings. */
export function safeEqual(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let index = 0; index < a.length; index += 1) {
    diff |= a.charCodeAt(index) ^ b.charCodeAt(index);
  }
  return diff === 0;
}

export type GeneratedApiKey = {
  /** Full secret, shown to the account owner once. */
  key: string;
  /** Public prefix for the Settings list, like "z2k_AbCdEfGh". */
  prefix: string;
  /** SHA-256 hash stored in the database. */
  hash: string;
};

/** Create a personal API key. Format: z2k_<43 base64url chars>. */
export async function generateApiKey(): Promise<GeneratedApiKey> {
  const key = `z2k_${randomToken(32)}`;
  return {
    key,
    prefix: key.slice(0, 12),
    hash: await sha256Hex(key),
  };
}

export type GeneratedOpaqueToken = {
  token: string;
  hash: string;
};

/** Create an OAuth client secret, authorization code, or access/refresh token. */
export async function generateOpaqueToken(
  prefix: "z2c" | "z2s" | "z2a" | "z2r",
  byteLength = 32,
): Promise<GeneratedOpaqueToken> {
  const token = `${prefix}_${randomToken(byteLength)}`;
  return { token, hash: await sha256Hex(token) };
}

/** SHA-256 base64url challenge for PKCE S256. */
export async function pkceS256Challenge(verifier: string): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", encoder.encode(verifier));
  return bytesToBase64Url(new Uint8Array(digest));
}

/** Check a PKCE verifier against the stored S256 challenge. */
export async function verifyPkceS256(
  verifier: string,
  challenge: string,
): Promise<boolean> {
  if (!/^[A-Za-z0-9._~-]{43,128}$/.test(verifier)) return false;
  const computed = await pkceS256Challenge(verifier);
  return safeEqual(computed, challenge);
}

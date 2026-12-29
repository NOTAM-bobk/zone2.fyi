import { z } from "zod";
import { getKeyMaterial } from "@/lib/session";

/**
 * Short-lived, encrypted cookie that holds the pending Wahoo OAuth state
 * between the start redirect and the callback.
 */

export const WAHOO_OAUTH_COOKIE = "splitline_wahoo_oauth";
export const WAHOO_OAUTH_COOKIE_PATH = "/api/wahoo/oauth";
export const WAHOO_OAUTH_TTL_SECONDS = 600;

const TOKEN_VERSION = "v1";
const encoder = new TextEncoder();
const decoder = new TextDecoder();
const HKDF_SALT = encoder.encode("splitline.wahooOAuth.salt.v1");
const HKDF_INFO = encoder.encode("splitline.wahooOAuth.key.v1");
const TOKEN_AAD = encoder.encode("splitline.wahooOAuth.state.v1");

export type WahooReturnTo = "/settings" | "/onboarding";

const oauthStateSchema = z
  .object({
    v: z.literal(1),
    state: z.string().regex(/^[A-Za-z0-9_-]{16,200}$/),
    returnTo: z.enum(["/settings", "/onboarding"]),
    iat: z.number().int().nonnegative(),
    exp: z.number().int().positive(),
  })
  .strict()
  .superRefine((value, ctx) => {
    if (value.exp <= value.iat || value.exp - value.iat > 900) {
      ctx.addIssue({ code: "custom", message: "OAuth state lifetime is invalid." });
    }
  });

export type WahooOAuthState = z.infer<typeof oauthStateSchema>;
export type WahooOAuthStateInput = Pick<WahooOAuthState, "state" | "returnTo">;

function bytesToBase64Url(bytes: Uint8Array): string {
  let binary = "";
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

function base64UrlToBytes(value: string): Uint8Array<ArrayBuffer> | null {
  if (!/^[A-Za-z0-9_-]+$/.test(value)) return null;
  const padded =
    value.replace(/-/g, "+").replace(/_/g, "/") +
    "=".repeat((4 - (value.length % 4)) % 4);
  try {
    const binary = atob(padded);
    const bytes = new Uint8Array(new ArrayBuffer(binary.length));
    for (let index = 0; index < binary.length; index += 1) {
      bytes[index] = binary.charCodeAt(index);
    }
    return bytes;
  } catch {
    return null;
  }
}

async function deriveKey(): Promise<CryptoKey> {
  const material = await crypto.subtle.importKey(
    "raw",
    encoder.encode(getKeyMaterial()),
    "HKDF",
    false,
    ["deriveKey"],
  );
  return crypto.subtle.deriveKey(
    { name: "HKDF", hash: "SHA-256", salt: HKDF_SALT, info: HKDF_INFO },
    material,
    { name: "AES-GCM", length: 256 },
    false,
    ["encrypt", "decrypt"],
  );
}

export async function createWahooOAuthStateToken(
  input: WahooOAuthStateInput,
  nowMs: number = Date.now(),
): Promise<string> {
  const issuedAt = Math.floor(nowMs / 1_000);
  const payload: WahooOAuthState = oauthStateSchema.parse({
    ...input,
    v: 1,
    iat: issuedAt,
    exp: issuedAt + WAHOO_OAUTH_TTL_SECONDS,
  });
  const key = await deriveKey();
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const ciphertext = await crypto.subtle.encrypt(
    { name: "AES-GCM", iv, additionalData: TOKEN_AAD },
    key,
    encoder.encode(JSON.stringify(payload)),
  );
  return `${TOKEN_VERSION}.${bytesToBase64Url(iv)}.${bytesToBase64Url(new Uint8Array(ciphertext))}`;
}

export async function readWahooOAuthStateToken(
  token: string | null | undefined,
  nowMs: number = Date.now(),
): Promise<WahooOAuthState | null> {
  if (!token) return null;
  const parts = token.split(".");
  if (parts.length !== 3) return null;
  const [version, ivPart, cipherPart] = parts;
  if (version !== TOKEN_VERSION || !ivPart || !cipherPart) return null;
  const iv = base64UrlToBytes(ivPart);
  const ciphertext = base64UrlToBytes(cipherPart);
  if (!iv || iv.length !== 12 || !ciphertext || ciphertext.length < 17) {
    return null;
  }
  try {
    const key = await deriveKey();
    const plaintext = await crypto.subtle.decrypt(
      { name: "AES-GCM", iv, additionalData: TOKEN_AAD },
      key,
      ciphertext,
    );
    const parsed = oauthStateSchema.safeParse(
      JSON.parse(decoder.decode(plaintext)) as unknown,
    );
    if (!parsed.success) return null;
    if (parsed.data.exp <= Math.floor(nowMs / 1_000)) return null;
    return parsed.data;
  } catch {
    return null;
  }
}

export function createWahooOAuthState(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(32));
  let binary = "";
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

export function wahooOAuthStateCookieOptions() {
  return {
    httpOnly: true,
    secure: process.env.NODE_ENV === "production",
    sameSite: "lax" as const,
    path: WAHOO_OAUTH_COOKIE_PATH,
    maxAge: WAHOO_OAUTH_TTL_SECONDS,
  };
}

export function clearWahooOAuthStateCookieOptions() {
  return {
    httpOnly: true,
    secure: process.env.NODE_ENV === "production",
    sameSite: "lax" as const,
    path: WAHOO_OAUTH_COOKIE_PATH,
    maxAge: 0,
    expires: new Date(0),
  };
}

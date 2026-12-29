import { z } from "zod";
import { getKeyMaterial } from "@/lib/session";
import { COROS_SCOPE } from "./config";

/**
 * Short-lived, encrypted cookie holding the pending COROS MCP OAuth state
 * between the start redirect and the callback: PKCE verifier, state value, the
 * discovered endpoints, and the dynamically registered client ID.
 */

export const COROS_OAUTH_COOKIE = "splitline_coros_oauth";
export const COROS_OAUTH_COOKIE_PATH = "/api/coros/oauth";
export const COROS_OAUTH_TTL_SECONDS = 600;

const TOKEN_VERSION = "v1";
const encoder = new TextEncoder();
const decoder = new TextDecoder();
const HKDF_SALT = encoder.encode("splitline.corosOAuth.salt.v1");
const HKDF_INFO = encoder.encode("splitline.corosOAuth.key.v1");
const TOKEN_AAD = encoder.encode("splitline.corosOAuth.state.v1");

export type CorosReturnTo = "/settings" | "/onboarding";

const oauthStateSchema = z
  .object({
    v: z.literal(1),
    state: z.string().regex(/^[A-Za-z0-9_-]{16,200}$/),
    verifier: z.string().regex(/^[A-Za-z0-9_-]{43,128}$/),
    returnTo: z.enum(["/settings", "/onboarding"]),
    clientId: z.string().regex(/^[A-Za-z0-9._~-]{4,200}$/),
    mcpUrl: z.string().url().max(400),
    resource: z.string().url().max(400),
    tokenEndpoint: z.string().url().max(400),
    revocationEndpoint: z.union([z.string().url().max(400), z.null()]),
    redirectUri: z.string().url().max(300),
    scope: z.string().min(1).max(200),
    iat: z.number().int().nonnegative(),
    exp: z.number().int().positive(),
  })
  .strict()
  .superRefine((value, ctx) => {
    if (value.exp <= value.iat || value.exp - value.iat > 900) {
      ctx.addIssue({ code: "custom", message: "OAuth state lifetime is invalid." });
    }
  });

export type CorosOAuthState = z.infer<typeof oauthStateSchema>;
export type CorosOAuthStateInput = Pick<
  CorosOAuthState,
  | "state"
  | "verifier"
  | "returnTo"
  | "clientId"
  | "mcpUrl"
  | "resource"
  | "tokenEndpoint"
  | "revocationEndpoint"
  | "redirectUri"
  | "scope"
>;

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

export async function createCorosOAuthStateToken(
  input: CorosOAuthStateInput,
  nowMs: number = Date.now(),
): Promise<string> {
  const issuedAt = Math.floor(nowMs / 1_000);
  const payload: CorosOAuthState = oauthStateSchema.parse({
    ...input,
    scope: input.scope || COROS_SCOPE,
    v: 1,
    iat: issuedAt,
    exp: issuedAt + COROS_OAUTH_TTL_SECONDS,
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

export async function readCorosOAuthStateToken(
  token: string | null | undefined,
  nowMs: number = Date.now(),
): Promise<CorosOAuthState | null> {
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

export function corosOAuthStateCookieOptions() {
  return {
    httpOnly: true,
    secure: process.env.NODE_ENV === "production",
    sameSite: "lax" as const,
    path: COROS_OAUTH_COOKIE_PATH,
    maxAge: COROS_OAUTH_TTL_SECONDS,
  };
}

export function clearCorosOAuthStateCookieOptions() {
  return {
    httpOnly: true,
    secure: process.env.NODE_ENV === "production",
    sameSite: "lax" as const,
    path: COROS_OAUTH_COOKIE_PATH,
    maxAge: 0,
    expires: new Date(0),
  };
}

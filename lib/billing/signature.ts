/**
 * Verify the `Stripe-Signature` header of a webhook request without the Stripe
 * SDK. Uses Web Crypto so the check runs the same on Node.js and Cloudflare
 * Workers. See https://docs.stripe.com/webhooks#verify-events
 */

export const STRIPE_SIGNATURE_TOLERANCE_SECONDS = 300;

export type StripeSignatureCheck =
  | { ok: true; timestamp: number }
  | { ok: false; reason: "malformed" | "expired" | "mismatch" };

function toHex(bytes: Uint8Array): string {
  let out = "";
  for (const byte of bytes) out += byte.toString(16).padStart(2, "0");
  return out;
}

function constantTimeEqual(first: string, second: string): boolean {
  if (first.length !== second.length) return false;
  let diff = 0;
  for (let index = 0; index < first.length; index += 1) {
    diff |= first.charCodeAt(index) ^ second.charCodeAt(index);
  }
  return diff === 0;
}

/** Read the timestamp and every v1 signature from a Stripe-Signature header. */
export function parseStripeSignatureHeader(
  header: string,
): { timestamp: number; signatures: string[] } | null {
  let timestamp: number | null = null;
  const signatures: string[] = [];
  for (const part of header.split(",")) {
    const trimmed = part.trim();
    const separator = trimmed.indexOf("=");
    if (separator <= 0) continue;
    const key = trimmed.slice(0, separator).trim();
    const value = trimmed.slice(separator + 1).trim();
    if (key === "t" && /^\d{1,12}$/.test(value)) {
      timestamp = Number(value);
    } else if (key === "v1" && /^[0-9a-f]{64}$/i.test(value)) {
      signatures.push(value.toLowerCase());
    }
  }
  if (timestamp === null || signatures.length === 0) return null;
  return { timestamp, signatures };
}

/** HMAC-SHA256 of `${timestamp}.${payload}` as lowercase hex. */
export async function computeStripeSignature(
  payload: string,
  timestamp: number | string,
  secret: string,
): Promise<string> {
  const encoder = new TextEncoder();
  const key = await crypto.subtle.importKey(
    "raw",
    encoder.encode(secret),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"],
  );
  const signature = await crypto.subtle.sign(
    "HMAC",
    key,
    encoder.encode(`${timestamp}.${payload}`),
  );
  return toHex(new Uint8Array(signature));
}

export async function verifyStripeSignature(input: {
  payload: string;
  header: string | null;
  secret: string;
  toleranceSeconds?: number;
  nowSeconds?: number;
}): Promise<StripeSignatureCheck> {
  if (!input.header || !input.secret) {
    return { ok: false, reason: "malformed" };
  }
  const parsed = parseStripeSignatureHeader(input.header);
  if (!parsed) return { ok: false, reason: "malformed" };

  const tolerance =
    input.toleranceSeconds ?? STRIPE_SIGNATURE_TOLERANCE_SECONDS;
  const now = input.nowSeconds ?? Math.floor(Date.now() / 1000);
  if (Math.abs(now - parsed.timestamp) > tolerance) {
    return { ok: false, reason: "expired" };
  }

  const expected = await computeStripeSignature(
    input.payload,
    parsed.timestamp,
    input.secret,
  );
  const matches = parsed.signatures.some((signature) =>
    constantTimeEqual(signature, expected),
  );
  if (!matches) return { ok: false, reason: "mismatch" };
  return { ok: true, timestamp: parsed.timestamp };
}

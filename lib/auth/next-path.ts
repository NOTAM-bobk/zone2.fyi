/**
 * Validate a `next` redirect target for sign-in and sign-up. Only same-site
 * paths are allowed, never full URLs or protocol-relative links.
 */
export function safeAuthNextPath(
  raw: string | string[] | undefined | null,
): string | null {
  const value = Array.isArray(raw) ? raw[0] : raw;
  if (typeof value !== "string") return null;
  if (value.length === 0 || value.length > 2000) return null;
  if (!value.startsWith("/") || value.startsWith("//")) return null;
  if (value.includes("\\") || /[\r\n\t]/.test(value)) return null;
  if (value.startsWith("/login") || value.startsWith("/signup")) return null;
  return value;
}

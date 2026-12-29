import type { WearableProviderId } from "./catalog";
import { WEARABLE_DEFINITIONS } from "./config";
import { WearableApiError } from "./errors";
import type { WearableFetchOptions } from "./types";

const DEFAULT_TIMEOUT_MS = 15_000;
const MAX_RESPONSE_CHARS = 8_000_000;

export type WearableHttpContext = WearableFetchOptions & {
  accessToken: string;
};

function parseRetryAfterMs(header: string | null): number | undefined {
  if (!header) return undefined;
  const seconds = Number(header.trim());
  if (Number.isFinite(seconds) && seconds > 0) {
    return Math.min(300_000, Math.max(1_000, Math.round(seconds * 1_000)));
  }
  const date = Date.parse(header);
  if (Number.isFinite(date)) {
    const delta = date - Date.now();
    if (delta > 0) return Math.min(300_000, delta);
  }
  return undefined;
}

function asRecord(value: unknown): Record<string, unknown> | null {
  return value !== null && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null;
}

/** Withings nests replies in { status, body }; a non-zero status is an error. */
function unwrapWithings(payload: unknown): unknown {
  const record = asRecord(payload);
  if (!record || record.status === undefined) return payload;
  const status = Number(record.status);
  if (status === 0) return record.body ?? null;
  if (status === 401) throw new WearableApiError("unauthorized", 401);
  if (status === 403) throw new WearableApiError("forbidden", 403);
  if (status === 601) throw new WearableApiError("rate_limited", 429, {
    retryAfterMs: 60_000,
  });
  if (status === 342 || status === 293) {
    throw new WearableApiError("forbidden", 403);
  }
  throw new WearableApiError("upstream", 502);
}

async function request(
  provider: WearableProviderId,
  context: WearableHttpContext,
  method: "GET" | "POST",
  path: string,
  options: {
    query?: Record<string, string | undefined>;
    body?: unknown;
  } = {},
): Promise<unknown> {
  if (!path.startsWith("/") || path.includes("..")) {
    throw new WearableApiError("upstream");
  }
  const definition = WEARABLE_DEFINITIONS[provider];
  const url = new URL(`${definition.apiBase}${path}`);
  for (const [key, value] of Object.entries(options.query ?? {})) {
    if (value !== undefined) url.searchParams.set(key, value);
  }

  const fetchImpl = context.fetchImpl ?? fetch;
  const controller = new AbortController();
  let timedOut = false;
  const timer = setTimeout(() => {
    timedOut = true;
    controller.abort();
  }, context.timeoutMs ?? DEFAULT_TIMEOUT_MS);
  const onAbort = () => controller.abort();
  if (context.signal) {
    if (context.signal.aborted) controller.abort();
    else context.signal.addEventListener("abort", onAbort, { once: true });
  }

  try {
    let response: Response;
    try {
      response = await fetchImpl(url.toString(), {
        method,
        headers: {
          Authorization: `Bearer ${context.accessToken}`,
          Accept: "application/json",
          ...(options.body !== undefined
            ? { "Content-Type": "application/json" }
            : {}),
        },
        body: options.body !== undefined ? JSON.stringify(options.body) : undefined,
        cache: "no-store",
        // Never follow redirects with a bearer token attached.
        redirect: "manual",
        signal: controller.signal,
      });
    } catch {
      if (context.signal?.aborted && !timedOut) {
        throw new WearableApiError("network");
      }
      throw new WearableApiError(timedOut ? "timeout" : "network");
    }
    if (
      response.type === "opaqueredirect" ||
      (response.status >= 300 && response.status < 400)
    ) {
      await response.body?.cancel().catch(() => undefined);
      throw new WearableApiError("upstream", response.status);
    }
    const text = await response.text().catch(() => "");
    if (text.length > MAX_RESPONSE_CHARS) {
      throw new WearableApiError("invalid_response", response.status);
    }
    if (!response.ok) {
      if (response.status === 401) {
        throw new WearableApiError("unauthorized", 401);
      }
      if (response.status === 403) {
        throw new WearableApiError("forbidden", 403);
      }
      if (response.status === 404) {
        throw new WearableApiError("not_found", 404);
      }
      if (response.status === 429) {
        throw new WearableApiError("rate_limited", 429, {
          retryAfterMs: parseRetryAfterMs(response.headers.get("retry-after")),
        });
      }
      let errorPayload: unknown = undefined;
      try {
        errorPayload = text ? (JSON.parse(text) as unknown) : undefined;
      } catch {
        errorPayload = undefined;
      }
      throw new WearableApiError("upstream", response.status, {
        payload: errorPayload,
      });
    }
    if (!text) return null;
    let parsed: unknown;
    try {
      parsed = JSON.parse(text) as unknown;
    } catch {
      throw new WearableApiError("invalid_response", response.status);
    }
    return definition.withingsEnvelope ? unwrapWithings(parsed) : parsed;
  } finally {
    clearTimeout(timer);
    context.signal?.removeEventListener("abort", onAbort);
  }
}

export function wearableGet(
  provider: WearableProviderId,
  context: WearableHttpContext,
  path: string,
  query?: Record<string, string | undefined>,
): Promise<unknown> {
  return request(provider, context, "GET", path, { query });
}

export function wearablePost(
  provider: WearableProviderId,
  context: WearableHttpContext,
  path: string,
  body?: unknown,
): Promise<unknown> {
  return request(provider, context, "POST", path, { body });
}

/** Array from a list reply, accepting `items`, a named key, or a bare array. */
export function listFrom(
  payload: unknown,
  keys: readonly string[],
): Record<string, unknown>[] {
  let current: unknown = payload;
  if (Array.isArray(current)) {
    return current
      .map(asRecord)
      .filter((item): item is Record<string, unknown> => item !== null);
  }
  for (let depth = 0; depth < 2; depth += 1) {
    const record = asRecord(current);
    if (!record) break;
    let next: unknown = undefined;
    for (const key of keys) {
      const candidate = record[key];
      if (Array.isArray(candidate)) return listFrom(candidate, keys);
      if (asRecord(candidate)) {
        next = candidate;
        break;
      }
    }
    current = next;
  }
  return [];
}

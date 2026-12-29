import type { WearableProviderId } from "./catalog";
import { WEARABLE_NAME } from "./catalog";

export type WearableErrorKind =
  | "unauthorized"
  | "forbidden"
  | "not_found"
  | "rate_limited"
  | "upstream"
  | "network"
  | "timeout"
  | "config"
  | "invalid_response"
  | "storage";

export class WearableTokenError extends Error {
  readonly kind: WearableErrorKind;
  readonly status?: number;

  constructor(kind: WearableErrorKind, status?: number) {
    super(`Wearable token request failed: ${kind}`);
    this.name = "WearableTokenError";
    this.kind = kind;
    this.status = status;
  }
}

export class WearableApiError extends Error {
  readonly kind: WearableErrorKind;
  readonly status?: number;
  readonly retryAfterMs?: number;
  /** Parsed error body when the provider sent one (for example a 409 link). */
  readonly payload?: unknown;

  constructor(
    kind: WearableErrorKind,
    status?: number,
    options: { retryAfterMs?: number; payload?: unknown } = {},
  ) {
    super(`Wearable API request failed: ${kind}`);
    this.name = "WearableApiError";
    this.kind = kind;
    this.status = status;
    this.retryAfterMs = options.retryAfterMs;
    this.payload = options.payload;
  }
}

export type WearableFailure = {
  status: number;
  code: string;
  message: string;
  retryAfterSeconds?: number;
};

/** Map a wearable error to a safe, user-facing API response shape. */
export function wearableFailure(
  provider: WearableProviderId,
  error: unknown,
): WearableFailure {
  const name = WEARABLE_NAME[provider];
  const kind =
    error instanceof WearableApiError || error instanceof WearableTokenError
      ? error.kind
      : "upstream";
  const retryAfterMs =
    error instanceof WearableApiError ? error.retryAfterMs : undefined;
  switch (kind) {
    case "config":
      return {
        status: 503,
        code: "wearable_not_configured",
        message: `${name} isn't set up on this server yet.`,
      };
    case "unauthorized":
      return {
        status: 401,
        code: `${provider}_reauth_required`,
        message: `Your ${name} connection has expired. Connect ${name} again in Settings.`,
      };
    case "forbidden":
      return {
        status: 403,
        code: `${provider}_forbidden`,
        message: `Your ${name} connection is missing a permission. Connect ${name} again in Settings.`,
      };
    case "not_found":
      return {
        status: 404,
        code: "not_found",
        message: `${name} has no data for this item.`,
      };
    case "rate_limited":
      return {
        status: 429,
        code: "rate_limited",
        message: `${name} is getting too many requests. Wait a minute, then try again.`,
        retryAfterSeconds:
          retryAfterMs !== undefined
            ? Math.max(1, Math.ceil(retryAfterMs / 1_000))
            : 60,
      };
    case "network":
      return {
        status: 503,
        code: `${provider}_unreachable`,
        message: `Could not reach ${name}. Try again in a moment.`,
      };
    case "timeout":
      return {
        status: 504,
        code: `${provider}_timeout`,
        message: `${name} took too long to answer. Try again in a moment.`,
      };
    case "storage":
      return {
        status: 503,
        code: "wearable_storage_error",
        message: "Something's not right. Try again.",
      };
    case "invalid_response":
    case "upstream":
    default:
      return {
        status: 502,
        code: `${provider}_upstream_error`,
        message: `${name} did not answer as expected. Try again in a moment.`,
      };
  }
}

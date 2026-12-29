/**
 * Error types for the COROS MCP connection: OAuth flow failures, token
 * failures, and tool call failures. Each carries a kind so routes can refresh,
 * map HTTP statuses, and pick a safe client message.
 */

export type CorosOAuthErrorKind =
  | "discovery"
  | "registration"
  | "token"
  | "config"
  | "scope"
  | "rate_limited"
  | "network"
  | "upstream";

export class CorosOAuthError extends Error {
  readonly kind: CorosOAuthErrorKind;

  constructor(kind: CorosOAuthErrorKind, message?: string) {
    super(message ?? `COROS OAuth failed: ${kind}`);
    this.name = "CorosOAuthError";
    this.kind = kind;
  }
}

export type CorosTokenErrorKind =
  | "config"
  | "unauthorized"
  | "rate_limited"
  | "network"
  | "upstream";

export class CorosTokenError extends Error {
  readonly kind: CorosTokenErrorKind;
  readonly retryAfterMs?: number;

  constructor(kind: CorosTokenErrorKind, message?: string) {
    super(message ?? `COROS token request failed: ${kind}`);
    this.name = "CorosTokenError";
    this.kind = kind;
  }
}

export type CorosMcpErrorKind =
  | "unauthorized"
  | "forbidden"
  | "not_found"
  | "rate_limited"
  | "write_disabled"
  | "network"
  | "timeout"
  | "upstream"
  | "invalid_response"
  | "protocol"
  | "rpc";

export class CorosMcpError extends Error {
  readonly kind: CorosMcpErrorKind;
  readonly retryAfterMs?: number;
  /** Server-provided detail, already trimmed. Never show raw to the client. */
  readonly detail: string | null;

  constructor(kind: CorosMcpErrorKind, message?: string, detail?: string | null) {
    super(message ?? `COROS MCP failed: ${kind}`);
    this.name = "CorosMcpError";
    this.kind = kind;
    this.detail = detail ? detail.slice(0, 500) : null;
  }
}

export type CorosFailure = {
  status: number;
  code: string;
  message: string;
  retryAfterSeconds?: number;
};

/** Map any COROS error to a safe client response. */
export function corosFailure(error: unknown): CorosFailure {
  if (error instanceof CorosMcpError || error instanceof CorosTokenError) {
    switch (error.kind) {
      case "unauthorized":
      case "forbidden":
        return {
          status: 401,
          code: "coros_reauth_required",
          message:
            "Your COROS connection is no longer valid. Connect COROS again in Settings.",
        };
      case "write_disabled":
        return {
          status: 403,
          code: "coros_write_disabled",
          message:
            "COROS did not allow workouts to be added on this connection. Connect COROS again in Settings.",
        };
      case "not_found":
        return {
          status: 404,
          code: "not_found",
          message: "COROS has no data for this item.",
        };
      case "rate_limited":
        return {
          status: 429,
          code: "rate_limited",
          message:
            "COROS is getting too many requests. Wait a minute, then try again.",
          retryAfterSeconds: 60,
        };
      case "timeout":
        return {
          status: 504,
          code: "coros_timeout",
          message:
            "COROS took too long to answer. Check the COROS app before you try again.",
        };
      case "network":
        return {
          status: 502,
          code: "network",
          message:
            "Could not reach COROS. Check your connection, then try again.",
        };
      case "upstream":
      case "invalid_response":
      case "protocol":
      case "rpc":
      case "config":
        return {
          status: 502,
          code: "upstream_error",
          message: "COROS returned an error. Try again in a moment.",
        };
    }
  }
  return {
    status: 500,
    code: "internal_error",
    message: "Something's not right. Try again.",
  };
}

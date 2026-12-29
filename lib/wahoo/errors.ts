export type WahooErrorKind =
  | "unauthorized"
  | "forbidden"
  | "not_found"
  | "rate_limited"
  | "upstream"
  | "network"
  | "timeout"
  | "config"
  | "invalid_response"
  | "invalid_payload";

export class WahooApiError extends Error {
  readonly kind: WahooErrorKind;
  readonly status?: number;

  constructor(kind: WahooErrorKind, message?: string, status?: number) {
    super(message ?? `Wahoo API error: ${kind}`);
    this.name = "WahooApiError";
    this.kind = kind;
    this.status = status;
  }
}

export type WahooTokenErrorKind =
  | "unauthorized"
  | "rate_limited"
  | "network"
  | "timeout"
  | "config"
  | "upstream"
  | "invalid_response";

export class WahooTokenError extends Error {
  readonly kind: WahooTokenErrorKind;
  readonly status?: number;

  constructor(kind: WahooTokenErrorKind, status?: number) {
    super(`Wahoo token error: ${kind}`);
    this.name = "WahooTokenError";
    this.kind = kind;
    this.status = status;
  }
}

export type WahooFailure = {
  status: number;
  code: string;
  message: string;
  retryAfterSeconds?: number;
};

function failureForKind(kind: WahooErrorKind): WahooFailure {
  switch (kind) {
    case "unauthorized":
      return {
        status: 401,
        code: "wahoo_reauth_required",
        message:
          "Wahoo did not accept this connection. Reconnect Wahoo in Settings.",
      };
    case "forbidden":
      return {
        status: 403,
        code: "wahoo_forbidden",
        message:
          "Wahoo did not allow this action. Reconnect Wahoo in Settings and allow workout and plan access.",
      };
    case "not_found":
      return {
        status: 404,
        code: "wahoo_not_found",
        message: "Wahoo could not find that item.",
      };
    case "rate_limited":
      return {
        status: 429,
        code: "rate_limited",
        message: "Wahoo is getting too many requests. Wait a minute, then try again.",
        retryAfterSeconds: 60,
      };
    case "network":
      return {
        status: 503,
        code: "wahoo_unreachable",
        message: "Could not reach Wahoo. Try again in a moment.",
      };
    case "timeout":
      return {
        status: 504,
        code: "wahoo_timeout",
        message:
          "Wahoo took too long to answer. Check the Wahoo app before you try again; the workout may already be there.",
      };
    case "config":
      return {
        status: 503,
        code: "wahoo_not_configured",
        message: "Wahoo isn't set up on this server yet.",
      };
    case "invalid_payload":
      return {
        status: 422,
        code: "wahoo_workout_rejected",
        message: "Wahoo could not accept this workout. Check the steps and try again.",
      };
    case "invalid_response":
    case "upstream":
      return {
        status: 502,
        code: "wahoo_upstream_error",
        message: "Wahoo did not answer as expected. Try again in a moment.",
      };
  }
}

/** Map any Wahoo error to a safe API response shape. */
export function wahooFailure(error: unknown): WahooFailure {
  if (error instanceof WahooApiError || error instanceof WahooTokenError) {
    switch (error.kind) {
      case "unauthorized":
        return failureForKind("unauthorized");
      case "forbidden":
        return failureForKind("forbidden");
      case "not_found":
        return failureForKind("not_found");
      case "rate_limited":
        return failureForKind("rate_limited");
      case "network":
        return failureForKind("network");
      case "timeout":
        return failureForKind("timeout");
      case "config":
        return failureForKind("config");
      case "invalid_payload":
        return failureForKind("invalid_payload");
      case "invalid_response":
        return failureForKind("invalid_response");
      default:
        return failureForKind("upstream");
    }
  }
  return failureForKind("upstream");
}

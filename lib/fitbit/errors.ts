export type FitbitTokenFailureKind =
  | "unauthorized"
  | "rate_limited"
  | "upstream"
  | "network"
  | "invalid_response"
  | "config";

export class FitbitTokenError extends Error {
  readonly kind: FitbitTokenFailureKind;
  readonly status?: number;

  constructor(kind: FitbitTokenFailureKind, status?: number) {
    super(`Fitbit token request failed: ${kind}`);
    this.name = "FitbitTokenError";
    this.kind = kind;
    this.status = status;
  }
}

export type FitbitHealthFailureKind =
  | "unauthorized"
  | "forbidden"
  | "account_not_linked"
  | "not_found"
  | "rate_limited"
  | "api_disabled"
  | "upstream"
  | "network"
  | "invalid_response";

export class FitbitHealthError extends Error {
  readonly kind: FitbitHealthFailureKind;
  readonly status?: number;
  readonly retryAfterMs?: number;
  /** Link from ACCOUNT_NOT_LINKED metadata, or the default Google Health signup URL. */
  readonly signupUrl?: string;

  constructor(
    kind: FitbitHealthFailureKind,
    status?: number,
    options: { retryAfterMs?: number; signupUrl?: string } = {},
  ) {
    super(`Google Health API request failed: ${kind}`);
    this.name = "FitbitHealthError";
    this.kind = kind;
    this.status = status;
    this.retryAfterMs = options.retryAfterMs;
    this.signupUrl = options.signupUrl;
  }
}

export type FitbitFailure = {
  status: number;
  code: string;
  message: string;
  retryAfterSeconds?: number;
  signupUrl?: string;
};

/** Plain, actionable message for a Google Account without a Google Health profile. */
export const FITBIT_ACCOUNT_NOT_LINKED_MESSAGE =
  "Your Google Account is not linked to Google Health yet. Sign in to the Google Health app with Google, or move your existing Fitbit account to your Google Account. Then connect Fitbit again.";

/** Map Fitbit/Google Health errors to safe user-facing JSON error bodies. */
export function fitbitFailure(error: unknown): FitbitFailure {
  if (error instanceof FitbitTokenError) {
    switch (error.kind) {
      case "config":
        return {
          status: 503,
          code: "config_error",
          message:
            "Fitbit is not set up on this server yet. Add FITBIT_CLIENT_ID and FITBIT_CLIENT_SECRET.",
        };
      case "unauthorized":
        return {
          status: 401,
          code: "fitbit_reauth_required",
          message:
            "Your Fitbit connection has expired. Connect Fitbit again in Settings.",
        };
      case "rate_limited":
        return {
          status: 429,
          code: "rate_limited",
          message:
            "Google is getting too many sign-in requests. Wait a minute, then try again.",
          retryAfterSeconds: 60,
        };
      case "network":
        return {
          status: 502,
          code: "network",
          message:
            "Could not reach Google to check your Fitbit connection. Try again in a moment.",
        };
      case "invalid_response":
      case "upstream":
        return {
          status: 502,
          code: "upstream_error",
          message: "Google did not accept the Fitbit sign-in. Try again in a moment.",
        };
    }
  }

  if (error instanceof FitbitHealthError) {
    switch (error.kind) {
      case "account_not_linked":
        return {
          status: 409,
          code: "account_not_linked",
          message: FITBIT_ACCOUNT_NOT_LINKED_MESSAGE,
          signupUrl: error.signupUrl,
        };
      case "unauthorized":
        return {
          status: 401,
          code: "fitbit_reauth_required",
          message:
            "Your Fitbit connection is no longer valid. Connect Fitbit again in Settings.",
        };
      case "forbidden":
        return {
          status: 401,
          code: "fitbit_reauth_required",
          message:
            "Your Fitbit connection is missing a permission it needs. Connect Fitbit again in Settings.",
        };
      case "not_found":
        return {
          status: 404,
          code: "not_found",
          message: "Fitbit has no data for this item.",
        };
      case "rate_limited":
        return {
          status: 429,
          code: "rate_limited",
          message:
            "Google Health is getting too many requests. Wait a minute, then try again.",
          retryAfterSeconds:
            error.retryAfterMs !== undefined
              ? Math.max(1, Math.ceil(error.retryAfterMs / 1_000))
              : 60,
        };
      case "api_disabled":
        return {
          status: 503,
          code: "api_disabled",
          message:
            "The Google Health API is not switched on for this project yet. Try again later.",
        };
      case "network":
        return {
          status: 502,
          code: "network",
          message:
            "Could not reach Google Health. Check your connection, then try again.",
        };
      case "invalid_response":
      case "upstream":
        return {
          status: 502,
          code: "upstream_error",
          message: "Google Health returned an error. Try again in a moment.",
        };
    }
  }

  return {
    status: 500,
    code: "internal_error",
    message: "Something went wrong on the server. Try again.",
  };
}

/** True for errors that mean the saved Fitbit tokens should be renewed. */
export function isFitbitReauthError(error: unknown): boolean {
  return (
    (error instanceof FitbitTokenError && error.kind === "unauthorized") ||
    (error instanceof FitbitHealthError &&
      (error.kind === "unauthorized" || error.kind === "forbidden"))
  );
}

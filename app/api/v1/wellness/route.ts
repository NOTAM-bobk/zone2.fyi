import type { NextRequest } from "next/server";
import { AccountStoreError } from "@/lib/account/supabase";
import {
  authenticatePublicApi,
  loadPublicApiSession,
  requirePublicApiScope,
} from "@/lib/public-api/auth";
import {
  PublicApiDataError,
  fetchPublicWellness,
  parsePublicApiRange,
} from "@/lib/public-api/data";
import {
  publicApiError,
  publicApiJson,
  publicApiPreflight,
} from "@/lib/public-api/http";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

/**
 * GET /api/v1/wellness?oldest=YYYY-MM-DD&newest=YYYY-MM-DD
 * Daily wellness and recovery records for the account, oldest first.
 */
export async function GET(request: NextRequest) {
  const auth = await authenticatePublicApi(request);
  if (!auth.ok) return auth.response;
  const { principal } = auth;
  const scopeError = requirePublicApiScope(principal, "wellness:read");
  if (scopeError) return scopeError;

  const parsedRange = parsePublicApiRange(request.nextUrl.searchParams);
  if (!parsedRange.ok) {
    return publicApiError(400, "validation_error", parsedRange.message);
  }

  let session;
  try {
    session = await loadPublicApiSession(principal);
  } catch (error) {
    if (error instanceof AccountStoreError) {
      return publicApiError(
        502,
        "storage_error",
        "The API could not load this account. Try again in a moment.",
      );
    }
    return publicApiError(
      500,
      "internal_error",
      "Something went wrong on the server. Try again.",
    );
  }
  if (!session) {
    return publicApiError(
      404,
      "account_not_found",
      "This zone2.fyi account no longer exists.",
    );
  }

  try {
    const result = await fetchPublicWellness(
      session,
      parsedRange.range,
      request.signal,
    );
    return publicApiJson({
      ok: true,
      source: result.source,
      range: parsedRange.range,
      count: result.wellness.length,
      wellness: result.wellness,
    });
  } catch (error) {
    if (error instanceof PublicApiDataError) {
      return publicApiError(error.status, error.code, error.message, {
        headers: error.retryAfterSeconds
          ? { "Retry-After": String(error.retryAfterSeconds) }
          : {},
      });
    }
    return publicApiError(
      500,
      "internal_error",
      "Something went wrong on the server. Try again.",
    );
  }
}

export async function OPTIONS() {
  return publicApiPreflight();
}

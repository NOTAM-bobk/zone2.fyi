import type { NextRequest } from "next/server";
import {
  authenticatePublicApi,
  loadPublicApiSession,
} from "@/lib/public-api/auth";
import { publicApiError, publicApiJson, publicApiPreflight } from "@/lib/public-api/http";

export const dynamic = "force-dynamic";

/**
 * GET /api/v1/me
 * Account profile, connected data sources, and the scopes of the token used.
 */
export async function GET(request: NextRequest) {
  const auth = await authenticatePublicApi(request);
  if (!auth.ok) return auth.response;
  const { principal } = auth;

  let session;
  try {
    session = await loadPublicApiSession(principal);
  } catch {
    return publicApiError(
      502,
      "storage_error",
      "The API could not load this account. Try again in a moment.",
    );
  }
  if (!session) {
    return publicApiError(
      404,
      "account_not_found",
      "This zone2.fyi account no longer exists.",
    );
  }

  const account = session.account;
  return publicApiJson({
    ok: true,
    account: {
      publicId: account?.publicId ?? null,
      displayName: account?.displayName ?? "",
      namePublic: account?.namePublic ?? false,
    },
    connections: {
      intervals: Boolean(session.apiKey && session.athleteId),
      garmin: Boolean(session.garminApiKey),
      fitbit: Boolean(
        session.fitbitAccessToken &&
          session.fitbitRefreshToken &&
          session.fitbitExpiresAt &&
          session.fitbitConnectedAt,
      ),
      coros: Boolean(
        session.corosAccessToken &&
          session.corosRefreshToken &&
          session.corosExpiresAt &&
          session.corosConnectedAt &&
          session.corosMcpUrl,
      ),
      strava: Boolean(session.stravaRefreshToken),
    },
    token: {
      kind: principal.kind,
      name: principal.keyName ?? null,
      clientId: principal.clientId ?? null,
    },
    scopes: principal.scopes,
  });
}

export async function OPTIONS() {
  return publicApiPreflight();
}

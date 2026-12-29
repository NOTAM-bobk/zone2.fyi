import type { NextRequest } from "next/server";
import { z } from "zod";
import {
  noStoreJson,
  rateLimitResponse,
  readAccountSession,
} from "@/lib/account/route-helpers";
import { isValidDateKey } from "@/lib/date-keys";
import { jsonError } from "@/lib/http";
import {
  PEER_AGE_BANDS,
  PEER_GENDERS,
  PEER_HEIGHT_BANDS,
  PEER_SEASONS,
  PEER_SPORTS,
  isPeerDistanceId,
  peerSeasonKey,
  peerSeasonKeyFloor,
  summarizePeerTimes,
} from "@/lib/peer/compare";
import { peerErrorResponse } from "@/lib/peer/http";
import {
  PEER_NOT_CONFIGURED_MESSAGE,
  isPeerStoreConfigured,
  listPeerTimes,
} from "@/lib/peer/store";
import { peerReadRateLimiter } from "@/lib/security/rate-limit";

const querySchema = z
  .object({
    sport: z.enum(PEER_SPORTS),
    distanceId: z.string().min(1).max(40),
    season: z.enum(PEER_SEASONS),
    ageBand: z.enum(PEER_AGE_BANDS),
    gender: z.enum(PEER_GENDERS),
    /** Optional height band filter. Omit to compare with every height. */
    heightBand: z.enum(PEER_HEIGHT_BANDS).optional(),
    /** Local date of the viewer, so "this year" and "last 90 days" follow their clock. */
    today: z
      .string()
      .refine((value) => isValidDateKey(value), "Send a valid date."),
  })
  .strict()
  .refine(
    (value) => isPeerDistanceId(value.sport, value.distanceId),
    { message: "Choose a standard distance.", path: ["distanceId"] },
  );

const QUERY_KEYS = [
  "sport",
  "distanceId",
  "season",
  "ageBand",
  "gender",
  "heightBand",
  "today",
] as const;

/**
 * Fixed group numbers for one age band, gender, optional height band, sport,
 * distance, and timeframe: whether the group is large enough, the group size,
 * and the group median. The answer does not depend on any viewer-supplied
 * time, so the endpoint cannot be queried to recover other athletes'
 * individual times. Identities and individual times never leave the server.
 */
export async function GET(request: NextRequest) {
  const session = await readAccountSession();
  if (!session) {
    return jsonError(
      401,
      "account_required",
      "Sign in to your zone2 account to compare with other athletes.",
    );
  }
  const limit = peerReadRateLimiter.check(session.account.id);
  if (!limit.allowed) return rateLimitResponse(limit.retryAfterSeconds);

  const params = request.nextUrl.searchParams;
  const raw: Record<string, string> = {};
  for (const key of QUERY_KEYS) {
    const value = params.get(key);
    if (value !== null && value !== "") raw[key] = value;
  }
  const parsed = querySchema.safeParse(raw);
  if (!parsed.success) {
    return jsonError(
      400,
      "validation_error",
      parsed.error.issues[0]?.message ?? "Check the comparison group and try again.",
    );
  }
  if (!isPeerStoreConfigured()) {
    return jsonError(503, "peer_store_not_configured", PEER_NOT_CONFIGURED_MESSAGE);
  }

  try {
    const times = await listPeerTimes({
      sport: parsed.data.sport,
      distanceId: parsed.data.distanceId,
      season: parsed.data.season,
      ageBand: parsed.data.ageBand,
      gender: parsed.data.gender,
      heightBand: parsed.data.heightBand ?? null,
      seasonKey: peerSeasonKey(parsed.data.season, parsed.data.today),
      seasonKeyFloor: peerSeasonKeyFloor(parsed.data.season, parsed.data.today),
    });
    const summary = summarizePeerTimes(times);
    return noStoreJson({ ok: true, summary });
  } catch (error) {
    return peerErrorResponse(error);
  }
}

import type { NextRequest } from "next/server";
import { z } from "zod";
import {
  noStoreJson,
  rateLimitResponse,
  readAccountSession,
  readJsonBody,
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
} from "@/lib/peer/compare";
import { peerErrorResponse } from "@/lib/peer/http";
import {
  PEER_NOT_CONFIGURED_MESSAGE,
  PeerStoreError,
  deletePeerBests,
  isPeerStoreConfigured,
  replacePeerBests,
  type PeerBestRow,
} from "@/lib/peer/store";
import { accountSyncLimiter } from "@/lib/security/rate-limit";
import { isSameOriginRequest } from "@/lib/security/same-origin";

const MAX_BODY_BYTES = 16_384;

const peerBestSchema = z
  .object({
    sport: z.enum(PEER_SPORTS),
    distanceId: z.string().min(1).max(40),
    season: z.enum(PEER_SEASONS),
    timeSeconds: z.number().finite().min(1).max(172_800),
  })
  .strict();

const putBodySchema = z
  .object({
    ageBand: z.enum(PEER_AGE_BANDS),
    gender: z.enum(PEER_GENDERS),
    /** Optional height band. Older clients omit it. */
    heightBand: z.enum(PEER_HEIGHT_BANDS).nullable().optional(),
    today: z
      .string()
      .refine((value) => isValidDateKey(value), "Send a valid date."),
    bests: z.array(peerBestSchema).max(120),
  })
  .strict()
  .superRefine((value, ctx) => {
    for (const [index, best] of value.bests.entries()) {
      if (!isPeerDistanceId(best.sport, best.distanceId)) {
        ctx.addIssue({
          code: "custom",
          path: ["bests", index, "distanceId"],
          message: "Choose a standard distance.",
        });
        return;
      }
    }
  });

type PutBody = z.infer<typeof putBodySchema>;

/** Keep one rounded time per sport, distance, and season: the fastest. */
function toRows(data: PutBody): PeerBestRow[] {
  const byKey = new Map<string, PeerBestRow>();
  for (const best of data.bests) {
    const key = `${best.sport}|${best.distanceId}|${best.season}`;
    const timeSeconds = Math.max(1, Math.round(best.timeSeconds));
    const existing = byKey.get(key);
    if (!existing || timeSeconds < existing.timeSeconds) {
      byKey.set(key, {
        sport: best.sport,
        distanceId: best.distanceId,
        season: best.season,
        seasonKey: peerSeasonKey(best.season, data.today),
        timeSeconds,
      });
    }
  }
  return [...byKey.values()].sort(
    (a, b) =>
      a.sport.localeCompare(b.sport) ||
      a.distanceId.localeCompare(b.distanceId) ||
      a.season.localeCompare(b.season),
  );
}

/**
 * Save the signed-in athlete's best times and group, replacing the previous
 * set. This is how an athlete joins peer comparison or refreshes their times.
 * Only the best time per standard distance and season is stored; activity
 * names, dates, and streams are never sent.
 */
export async function PUT(request: NextRequest) {
  if (!isSameOriginRequest(request)) {
    return jsonError(403, "forbidden", "This request came from another site.");
  }
  const session = await readAccountSession();
  if (!session) {
    return jsonError(
      401,
      "account_required",
      "Sign in to your zone2 account to join peer comparison.",
    );
  }
  const limit = accountSyncLimiter.check(session.account.id);
  if (!limit.allowed) return rateLimitResponse(limit.retryAfterSeconds);

  const parsedBody = await readJsonBody(request, MAX_BODY_BYTES);
  if (!parsedBody.ok) return parsedBody.response;
  const parsed = putBodySchema.safeParse(parsedBody.body);
  if (!parsed.success) {
    const issue = parsed.error.issues[0];
    const field =
      typeof issue?.path[0] === "string" ? issue.path[0] : undefined;
    return jsonError(
      400,
      "validation_error",
      issue?.message ?? "Check your best times and try again.",
      field ? { field } : undefined,
    );
  }
  if (!isPeerStoreConfigured()) {
    return jsonError(503, "peer_store_not_configured", PEER_NOT_CONFIGURED_MESSAGE);
  }

  try {
    const saved = await replacePeerBests({
      accountId: session.account.id,
      ageBand: parsed.data.ageBand,
      gender: parsed.data.gender,
      heightBand: parsed.data.heightBand ?? null,
      bests: toRows(parsed.data),
    });
    return noStoreJson({ ok: true, saved });
  } catch (error) {
    return peerErrorResponse(error);
  }
}

/**
 * Leave peer comparison: delete every best time saved for this account.
 * Clearing an empty set succeeds, so opting out works even when the peer
 * table has not been set up yet.
 */
export async function DELETE(request: NextRequest) {
  if (!isSameOriginRequest(request)) {
    return jsonError(403, "forbidden", "This request came from another site.");
  }
  const session = await readAccountSession();
  if (!session) {
    return jsonError(
      401,
      "account_required",
      "Sign in to your zone2 account to manage peer comparison.",
    );
  }
  const limit = accountSyncLimiter.check(session.account.id);
  if (!limit.allowed) return rateLimitResponse(limit.retryAfterSeconds);

  try {
    await deletePeerBests(session.account.id);
    return noStoreJson({ ok: true });
  } catch (error) {
    if (
      error instanceof PeerStoreError &&
      (error.code === "peer_store_not_configured" ||
        error.code === "peer_store_not_ready")
    ) {
      return noStoreJson({ ok: true });
    }
    return peerErrorResponse(error);
  }
}

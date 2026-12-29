import { NextResponse, type NextRequest } from "next/server";
import { z } from "zod";
import { jsonError } from "@/lib/http";
import { wahooActivityId } from "@/lib/wahoo/proxy";
import {
  findWahooAccountId,
  importWahooActivity,
} from "@/lib/wahoo/store";
import {
  isWahooWebhookTokenValid,
  parseWahooWorkoutSummary,
  WAHOO_WEBHOOK_EVENT_TYPE,
} from "@/lib/wahoo/webhook";

export const dynamic = "force-dynamic";

const MAX_BODY_LENGTH = 262_144;

const userEnvelopeSchema = z.object({
  user: z.object({
    id: z
      .union([z.number().int().positive(), z.string().trim().regex(/^[0-9]{1,32}$/)])
      .transform((value) => String(value)),
  }),
});

function noStoreJson(payload: unknown, status = 200): NextResponse {
  const response = NextResponse.json(payload, { status });
  response.headers.set("Cache-Control", "no-store");
  return response;
}

/**
 * Wahoo webhook receiver. Rejects payloads whose webhook_token does not match
 * WAHOO_WEBHOOK_TOKEN. workout_summary events are imported into the matching
 * zone2 account's activities; duplicates are skipped.
 */
export async function POST(request: NextRequest) {
  const expected = process.env.WAHOO_WEBHOOK_TOKEN?.trim() ?? "";
  const declaredLength = Number(request.headers.get("content-length") ?? "0");
  if (Number.isFinite(declaredLength) && declaredLength > MAX_BODY_LENGTH) {
    return jsonError(413, "validation_error", "The request is too large.");
  }
  let raw: string;
  try {
    raw = await request.text();
  } catch {
    return jsonError(400, "validation_error", "Could not read the request.");
  }
  if (raw.length > MAX_BODY_LENGTH) {
    return jsonError(413, "validation_error", "The request is too large.");
  }

  let payload: unknown;
  try {
    payload = JSON.parse(raw) as unknown;
  } catch {
    return jsonError(400, "validation_error", "Send a valid JSON body.");
  }
  if (!payload || typeof payload !== "object" || Array.isArray(payload)) {
    return jsonError(400, "validation_error", "Send a valid JSON body.");
  }
  const record = payload as Record<string, unknown>;

  if (!expected) {
    return jsonError(
      503,
      "wahoo_webhook_not_configured",
      "Wahoo webhook is not configured on this server.",
    );
  }
  if (!isWahooWebhookTokenValid(record.webhook_token, expected)) {
    return jsonError(401, "invalid_webhook_token", "Webhook token does not match.");
  }

  if (record.event_type !== WAHOO_WEBHOOK_EVENT_TYPE) {
    return noStoreJson({ ok: true, ignored: true });
  }

  const envelope = userEnvelopeSchema.safeParse(record);
  if (!envelope.success) {
    return jsonError(
      400,
      "validation_error",
      "The webhook payload is missing the Wahoo user.",
    );
  }
  const parsedSummary = parseWahooWorkoutSummary(record.workout_summary);
  if (!parsedSummary.ok) {
    return jsonError(
      400,
      "validation_error",
      "The webhook payload is missing workout summary details.",
    );
  }

  const summary = parsedSummary.summary;
  const activityId = wahooActivityId(summary.wahooWorkoutId);
  try {
    const accountId = await findWahooAccountId(envelope.data.user.id);
    if (!accountId) {
      return noStoreJson({ ok: true, imported: false, skipped: "no_account" });
    }
    const { inserted } = await importWahooActivity({ accountId, ...summary });
    return noStoreJson({
      ok: true,
      imported: inserted,
      duplicate: !inserted,
      activityId,
    });
  } catch {
    // A non-200 reply makes Wahoo retry the delivery later.
    return jsonError(
      503,
      "account_store_error",
      "Could not save the Wahoo workout right now. Try again.",
      { headers: { "Retry-After": "60" } },
    );
  }
}

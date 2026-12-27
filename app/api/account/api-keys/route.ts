import type { NextRequest } from "next/server";
import { z } from "zod";
import {
  accountErrorResponse,
  noStoreJson,
  rateLimitResponse,
  readAccountSession,
  readJsonBody,
} from "@/lib/account/route-helpers";
import { AccountStoreError } from "@/lib/account/supabase";
import { jsonError } from "@/lib/http";
import { API_SCOPES } from "@/lib/public-api/scopes";
import {
  createApiKeyRecord,
  listAccountOAuthConnections,
  listApiKeys,
} from "@/lib/public-api/store";
import { generateApiKey } from "@/lib/public-api/tokens";
import { apiKeyManageLimiter } from "@/lib/security/rate-limit";
import { isSameOriginRequest } from "@/lib/security/same-origin";

const createKeySchema = z
  .object({
    name: z
      .string()
      .trim()
      .min(1, "Give the key a name.")
      .max(60, "Keep the name to 60 characters or fewer."),
    scopes: z
      .array(z.enum(API_SCOPES))
      .min(1, "Choose at least one scope.")
      .max(API_SCOPES.length),
  })
  .strict();

/** GET /api/account/api-keys: personal keys and connected OAuth apps. */
export async function GET() {
  const session = await readAccountSession();
  if (!session) {
    return jsonError(
      401,
      "account_required",
      "Sign in to your zone2 account to manage API keys.",
    );
  }
  const limit = apiKeyManageLimiter.check(`read:${session.account.id}`);
  if (!limit.allowed) return rateLimitResponse(limit.retryAfterSeconds);

  try {
    const [keys, apps] = await Promise.all([
      listApiKeys(session.account.id),
      listAccountOAuthConnections(session.account.id),
    ]);
    return noStoreJson({ ok: true, keys, apps });
  } catch (error) {
    if (
      error instanceof AccountStoreError &&
      (error.code === "account_store_not_configured" ||
        error.code === "account_store_not_ready")
    ) {
      return jsonError(
        503,
        "api_keys_not_ready",
        "API keys need the public API database migration. Run the latest Supabase migration, then try again.",
      );
    }
    return accountErrorResponse(error);
  }
}

/** POST /api/account/api-keys: create one key and show the secret once. */
export async function POST(request: NextRequest) {
  if (!isSameOriginRequest(request)) {
    return jsonError(403, "forbidden", "This request came from another site.");
  }
  const session = await readAccountSession();
  if (!session) {
    return jsonError(
      401,
      "account_required",
      "Sign in to your zone2 account to create an API key.",
    );
  }
  const limit = apiKeyManageLimiter.check(`write:${session.account.id}`);
  if (!limit.allowed) return rateLimitResponse(limit.retryAfterSeconds);

  const parsedBody = await readJsonBody(request, 4_096);
  if (!parsedBody.ok) return parsedBody.response;
  const parsed = createKeySchema.safeParse(parsedBody.body);
  if (!parsed.success) {
    const issue = parsed.error.issues[0];
    const field = typeof issue?.path[0] === "string" ? issue.path[0] : undefined;
    return jsonError(
      400,
      "validation_error",
      issue?.message ?? "Check the key name and scopes.",
      field ? { field } : undefined,
    );
  }

  try {
    const key = await generateApiKey();
    const scopes = Array.from(new Set(parsed.data.scopes));
    const record = await createApiKeyRecord({
      accountId: session.account.id,
      name: parsed.data.name,
      keyPrefix: key.prefix,
      keyHash: key.hash,
      scopes,
    });
    return noStoreJson({
      ok: true,
      key: record,
      secret: key.key,
    });
  } catch (error) {
    if (
      error instanceof AccountStoreError &&
      (error.code === "account_store_not_configured" ||
        error.code === "account_store_not_ready")
    ) {
      return jsonError(
        503,
        "api_keys_not_ready",
        "API keys need the public API database migration. Run the latest Supabase migration, then try again.",
      );
    }
    return accountErrorResponse(error);
  }
}

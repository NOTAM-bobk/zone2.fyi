import type { NextResponse } from "next/server";
import type { ZodError } from "zod";
import { jsonError } from "@/lib/http";
import {
  CommunityPlanStoreError,
  COMMUNITY_PLAN_NOT_CONFIGURED_MESSAGE,
} from "@/lib/community-plans/supabase";

export function communityPlanErrorResponse(error: unknown): NextResponse {
  if (error instanceof CommunityPlanStoreError) {
    return jsonError(
      error.status,
      error.code,
      error.message,
      error.field ? { field: error.field } : undefined,
    );
  }
  return jsonError(
    500,
    "internal_error",
    "Something went wrong on the server. Try again.",
  );
}

export function communityPlanValidationFailure(error: ZodError): NextResponse {
  const issue = error.issues[0];
  const field =
    typeof issue?.path[0] === "string" ? issue.path[0] : undefined;
  return jsonError(
    400,
    "validation_error",
    issue?.message ?? "Check the plan details and try again.",
    field ? { field } : undefined,
  );
}

export const COMMUNITY_PLAN_READ_ONLY_MESSAGE =
  "Demo mode is read-only. Create an account to publish, copy, or manage plans.";

export const COMMUNITY_PLAN_STORE_MESSAGE = COMMUNITY_PLAN_NOT_CONFIGURED_MESSAGE;

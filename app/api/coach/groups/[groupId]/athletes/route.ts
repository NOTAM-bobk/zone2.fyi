import type { NextRequest } from "next/server";
import { noStoreJson, readJsonBody } from "@/lib/account/route-helpers";
import {
  COACH_NOT_CONFIGURED_MESSAGE,
  authorizeCoachRequest,
  coachErrorResponse,
  coachValidationFailure,
} from "@/lib/coach/route-helpers";
import {
  addCoachGroupMember,
  isCoachGroupsConfigured,
  removeCoachGroupMember,
} from "@/lib/coach/groups";
import {
  coachGroupMemberAddSchema,
  coachPublicIdSchema,
} from "@/lib/coach/rules";
import { jsonError } from "@/lib/http";

export const dynamic = "force-dynamic";

type RouteContext = {
  params: Promise<{ groupId: string }>;
};

/** Add an athlete to a group by public ID or public name. */
export async function POST(request: NextRequest, context: RouteContext) {
  const auth = await authorizeCoachRequest(request, { write: true });
  if (!auth.ok) return auth.response;

  const { groupId } = await context.params;
  const parsedBody = await readJsonBody(request, 4_096);
  if (!parsedBody.ok) return parsedBody.response;
  const parsed = coachGroupMemberAddSchema.safeParse(parsedBody.body);
  if (!parsed.success) return coachValidationFailure(parsed.error);
  if (!isCoachGroupsConfigured()) {
    return jsonError(503, "coach_not_configured", COACH_NOT_CONFIGURED_MESSAGE);
  }

  try {
    const result = await addCoachGroupMember({
      ownerAccountId: auth.session.account.id,
      groupId,
      athleteText: parsed.data.athlete,
    });
    return noStoreJson({ ok: true, ...result });
  } catch (error) {
    return coachErrorResponse(error);
  }
}

/** Remove an athlete from a group. */
export async function DELETE(request: NextRequest, context: RouteContext) {
  const auth = await authorizeCoachRequest(request, { write: true });
  if (!auth.ok) return auth.response;

  const { groupId } = await context.params;
  const parsed = coachPublicIdSchema.safeParse(
    request.nextUrl.searchParams.get("athlete") ?? "",
  );
  if (!parsed.success) return coachValidationFailure(parsed.error);
  if (!isCoachGroupsConfigured()) {
    return jsonError(503, "coach_not_configured", COACH_NOT_CONFIGURED_MESSAGE);
  }

  try {
    await removeCoachGroupMember({
      ownerAccountId: auth.session.account.id,
      groupId,
      athletePublicId: parsed.data,
    });
    return noStoreJson({ ok: true });
  } catch (error) {
    return coachErrorResponse(error);
  }
}

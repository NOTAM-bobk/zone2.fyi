import type { NextRequest } from "next/server";
import { noStoreJson, readJsonBody } from "@/lib/account/route-helpers";
import { publicDisplayName } from "@/lib/account/rules";
import {
  COACH_NOT_CONFIGURED_MESSAGE,
  authorizeCoachRequest,
  coachErrorResponse,
  coachValidationFailure,
} from "@/lib/coach/route-helpers";
import {
  deleteCoachGroup,
  isCoachGroupsConfigured,
  updateCoachGroup,
} from "@/lib/coach/groups";
import { coachGroupUpdateSchema } from "@/lib/coach/rules";
import { jsonError } from "@/lib/http";

export const dynamic = "force-dynamic";

type RouteContext = {
  params: Promise<{ groupId: string }>;
};

/** Update a group's name, default coach, or settings. */
export async function PATCH(request: NextRequest, context: RouteContext) {
  const auth = await authorizeCoachRequest(request, { write: true });
  if (!auth.ok) return auth.response;

  const { groupId } = await context.params;
  const parsedBody = await readJsonBody(request, 4_096);
  if (!parsedBody.ok) return parsedBody.response;
  const parsed = coachGroupUpdateSchema.safeParse(parsedBody.body);
  if (!parsed.success) return coachValidationFailure(parsed.error);
  if (!isCoachGroupsConfigured()) {
    return jsonError(503, "coach_not_configured", COACH_NOT_CONFIGURED_MESSAGE);
  }

  const account = auth.session.account;
  try {
    const result = await updateCoachGroup({
      owner: {
        accountId: account.id,
        publicId: account.publicId,
        name: publicDisplayName(account.displayName),
      },
      groupId,
      name: parsed.data.name,
      ...(parsed.data.defaultCoach !== undefined
        ? { defaultCoachPublicId: parsed.data.defaultCoach }
        : {}),
      settings: parsed.data.settings,
    });
    return noStoreJson({ ok: true, group: result.group, assigned: result.assigned });
  } catch (error) {
    return coachErrorResponse(error);
  }
}

/** Delete a group and its member list. */
export async function DELETE(request: NextRequest, context: RouteContext) {
  const auth = await authorizeCoachRequest(request, { write: true });
  if (!auth.ok) return auth.response;

  const { groupId } = await context.params;
  if (!isCoachGroupsConfigured()) {
    return jsonError(503, "coach_not_configured", COACH_NOT_CONFIGURED_MESSAGE);
  }

  try {
    await deleteCoachGroup({
      ownerAccountId: auth.session.account.id,
      groupId,
    });
    return noStoreJson({ ok: true });
  } catch (error) {
    return coachErrorResponse(error);
  }
}

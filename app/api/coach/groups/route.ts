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
  createCoachGroup,
  isCoachGroupsConfigured,
  listCoachGroups,
} from "@/lib/coach/groups";
import { coachGroupCreateSchema } from "@/lib/coach/rules";
import type { CoachGroupsResponse } from "@/lib/coach/types";
import { jsonError } from "@/lib/http";

export const dynamic = "force-dynamic";

/** Groups owned by the signed-in coach, with members and link status. */
export async function GET() {
  const auth = await authorizeCoachRequest(null);
  if (!auth.ok) return auth.response;

  if (!isCoachGroupsConfigured()) {
    const payload: CoachGroupsResponse = {
      ok: true,
      configured: false,
      groups: [],
    };
    return noStoreJson(payload);
  }

  try {
    const groups = await listCoachGroups(auth.session.account.id);
    const payload: CoachGroupsResponse = { ok: true, configured: true, groups };
    return noStoreJson(payload);
  } catch (error) {
    return coachErrorResponse(error);
  }
}

/** Create a group, optionally with a default coach and auto-assignment. */
export async function POST(request: NextRequest) {
  const auth = await authorizeCoachRequest(request, { write: true });
  if (!auth.ok) return auth.response;

  const parsedBody = await readJsonBody(request, 4_096);
  if (!parsedBody.ok) return parsedBody.response;
  const parsed = coachGroupCreateSchema.safeParse(parsedBody.body);
  if (!parsed.success) return coachValidationFailure(parsed.error);
  if (!isCoachGroupsConfigured()) {
    return jsonError(503, "coach_not_configured", COACH_NOT_CONFIGURED_MESSAGE);
  }

  const account = auth.session.account;
  try {
    const result = await createCoachGroup({
      owner: {
        accountId: account.id,
        publicId: account.publicId,
        name: publicDisplayName(account.displayName),
      },
      name: parsed.data.name,
      defaultCoachPublicId: parsed.data.defaultCoach ?? null,
      settings: parsed.data.settings,
    });
    return noStoreJson({ ok: true, group: result.group, assigned: result.assigned });
  } catch (error) {
    return coachErrorResponse(error);
  }
}

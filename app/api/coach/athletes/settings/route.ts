import type { NextRequest } from "next/server";
import { noStoreJson, readJsonBody } from "@/lib/account/route-helpers";
import {
  COACH_NOT_CONFIGURED_MESSAGE,
  authorizeCoachRequest,
  coachErrorResponse,
  coachValidationFailure,
} from "@/lib/coach/route-helpers";
import {
  isCoachGroupsConfigured,
  listCoachAthleteSettings,
  saveCoachAthleteSettings,
} from "@/lib/coach/groups";
import { coachAthleteBulkSettingsSchema } from "@/lib/coach/rules";
import type { CoachAthleteSettingsResponse } from "@/lib/coach/types";
import { jsonError } from "@/lib/http";

export const dynamic = "force-dynamic";

/** Saved custom fields, zones, and feature switches for accepted athletes. */
export async function GET() {
  const auth = await authorizeCoachRequest(null);
  if (!auth.ok) return auth.response;

  if (!isCoachGroupsConfigured()) {
    const payload: CoachAthleteSettingsResponse = {
      ok: true,
      configured: false,
      settings: {},
    };
    return noStoreJson(payload);
  }

  try {
    const settings = await listCoachAthleteSettings(auth.session.account.id);
    const payload: CoachAthleteSettingsResponse = {
      ok: true,
      configured: true,
      settings,
    };
    return noStoreJson(payload);
  } catch (error) {
    return coachErrorResponse(error);
  }
}

/** Apply custom fields, zones, and feature switches to several athletes. */
export async function PUT(request: NextRequest) {
  const auth = await authorizeCoachRequest(request, { write: true });
  if (!auth.ok) return auth.response;

  const parsedBody = await readJsonBody(request, 16_384);
  if (!parsedBody.ok) return parsedBody.response;
  const parsed = coachAthleteBulkSettingsSchema.safeParse(parsedBody.body);
  if (!parsed.success) return coachValidationFailure(parsed.error);
  if (!isCoachGroupsConfigured()) {
    return jsonError(503, "coach_not_configured", COACH_NOT_CONFIGURED_MESSAGE);
  }

  try {
    const settings = await saveCoachAthleteSettings({
      coachAccountId: auth.session.account.id,
      athletes: parsed.data.athletes,
      settings: parsed.data.settings,
    });
    return noStoreJson({ ok: true, settings });
  } catch (error) {
    return coachErrorResponse(error);
  }
}

import { NextResponse, type NextRequest } from "next/server";
import {
  workoutPlanSchema,
  type GarminWorkoutPlan,
} from "@/lib/garmin-mcp/workout-spec";
import { jsonError } from "@/lib/http";
import { workoutWriteRateLimiter } from "@/lib/security/rate-limit";
import { isSameOriginRequest } from "@/lib/security/same-origin";
import { readSessionFromCookies } from "@/lib/session-server";
import { WahooApiError } from "@/lib/wahoo/errors";
import {
  createWahooPlan,
  createWahooWorkout,
  findWahooPlanByExternalId,
  listWahooWorkouts,
} from "@/lib/wahoo/server";
import {
  ensureWahooTokens,
  getWahooConnection,
  setRefreshedWahooSession,
  wahooErrorResponse,
  wahooNoStoreJson,
} from "@/lib/wahoo/session";
import {
  buildWahooPlanFile,
  buildWahooWorkoutSchedule,
  validateWahooScheduleDate,
  wahooPlanExternalId,
} from "@/lib/wahoo/workout";

export const maxDuration = 60;

const MAX_BODY_LENGTH = 16_384;

function cleanText(text: string, fallback: string): string {
  const cleaned = text.replace(/\s+/g, " ").trim();
  return cleaned ? cleaned.slice(0, 300) : fallback;
}

async function readJsonBody(
  request: NextRequest,
): Promise<{ ok: true; body: unknown } | { ok: false; response: NextResponse }> {
  const contentType = request.headers.get("content-type")?.toLowerCase() ?? "";
  if (!contentType.startsWith("application/json")) {
    return {
      ok: false,
      response: jsonError(415, "validation_error", "Send this request as JSON."),
    };
  }
  const declaredLength = Number(request.headers.get("content-length") ?? "0");
  if (Number.isFinite(declaredLength) && declaredLength > MAX_BODY_LENGTH) {
    return {
      ok: false,
      response: jsonError(413, "validation_error", "The request is too large."),
    };
  }
  let raw: string;
  try {
    raw = await request.text();
  } catch {
    return {
      ok: false,
      response: jsonError(400, "validation_error", "Could not read the request."),
    };
  }
  if (raw.length > MAX_BODY_LENGTH) {
    return {
      ok: false,
      response: jsonError(413, "validation_error", "The request is too large."),
    };
  }
  try {
    return { ok: true, body: JSON.parse(raw) as unknown };
  } catch {
    return {
      ok: false,
      response: jsonError(400, "validation_error", "Send a valid JSON body."),
    };
  }
}

function noteSentence(notes: readonly string[]): string {
  if (notes.length === 0) return "";
  const text = ` Note: ${notes.join(". ")}.`;
  return text.length > 320 ? `${text.slice(0, 317)}...` : text;
}

function rethrowFatalWahooError(error: unknown): void {
  if (
    error instanceof WahooApiError &&
    (error.kind === "unauthorized" ||
      error.kind === "forbidden" ||
      error.kind === "rate_limited" ||
      error.kind === "network" ||
      error.kind === "timeout")
  ) {
    throw error;
  }
}

export async function POST(request: NextRequest) {
  if (!isSameOriginRequest(request)) {
    return jsonError(403, "forbidden", "This request came from another site.");
  }

  const session = await readSessionFromCookies();
  if (!session) {
    return jsonError(401, "reauth_required", "Connect an account to continue.");
  }
  if (session.demo) {
    return jsonError(
      403,
      "demo_read_only",
      "Demo mode is read-only. Connect your account to send workouts to Wahoo.",
    );
  }
  const connection = getWahooConnection(session);
  if (!connection) {
    return jsonError(
      409,
      "wahoo_not_connected",
      "Connect Wahoo in Settings to send workouts to your ELEMNT or KICKR.",
    );
  }

  const parsedBody = await readJsonBody(request);
  if (!parsedBody.ok) return parsedBody.response;

  const parsed = workoutPlanSchema.safeParse(parsedBody.body);
  if (!parsed.success) {
    const issue = parsed.error.issues[0];
    const field = typeof issue?.path[0] === "string" ? issue.path[0] : undefined;
    return jsonError(
      400,
      "validation_error",
      issue?.message ?? "Check the workout details and try again.",
      field ? { field } : undefined,
    );
  }

  const rawDate = parsed.data.scheduleDate?.trim() ?? "";
  if (!rawDate) {
    return jsonError(
      400,
      "validation_error",
      "Choose a date to schedule this workout in Wahoo.",
      { field: "scheduleDate" },
    );
  }
  const checkedDate = validateWahooScheduleDate(rawDate);
  if (!checkedDate.ok) {
    return jsonError(400, "validation_error", checkedDate.message, {
      field: "scheduleDate",
    });
  }
  const plan = {
    ...(parsed.data as GarminWorkoutPlan),
    scheduleDate: checkedDate.date,
  };

  const built = buildWahooPlanFile(plan);
  if (!built.ok) {
    return jsonError(422, "wahoo_unsupported_workout", built.message);
  }
  const schedule = buildWahooWorkoutSchedule(plan, checkedDate.date);
  if (!schedule.ok) {
    return jsonError(422, "wahoo_unsupported_workout", schedule.message);
  }

  const limit = workoutWriteRateLimiter.check(session.sid);
  if (!limit.allowed) {
    return jsonError(
      429,
      "rate_limited",
      "Too many workout changes. Wait a minute, then try again.",
      { headers: { "Retry-After": String(limit.retryAfterSeconds) } },
    );
  }

  try {
    const { accessToken, refreshed } = await ensureWahooTokens(connection, {
      signal: request.signal,
    });
    const context = { accessToken, signal: request.signal };
    const externalId = await wahooPlanExternalId(built.planFile);

    // Reuse the plan this app uploaded before when the content is identical.
    let planId: string | null = null;
    try {
      const existing = await findWahooPlanByExternalId(context, externalId);
      planId = existing?.id ?? null;
    } catch (error) {
      rethrowFatalWahooError(error);
    }
    if (!planId) {
      planId = await createWahooPlan(context, {
        planFile: built.planFile,
        externalId,
        providerUpdatedAt: new Date().toISOString(),
      });
    }

    const workoutToken = `${externalId}-${checkedDate.date}`;
    let existingWorkoutId: string | null = null;
    try {
      const recent = await listWahooWorkouts(context, 30);
      existingWorkoutId =
        recent.find((workout) => workout.workoutToken === workoutToken)?.id ??
        null;
    } catch (error) {
      rethrowFatalWahooError(error);
    }

    const workoutId =
      existingWorkoutId ??
      (await createWahooWorkout(context, {
        workout: schedule.workout,
        planId,
        workoutToken,
      }));

    const notes = built.notes;
    const noteText = noteSentence(notes);
    const message = existingWorkoutId
      ? `"${schedule.workout.name}" is already scheduled in Wahoo for ${checkedDate.date}.${noteText}`
      : `Scheduled "${schedule.workout.name}" in Wahoo for ${checkedDate.date}.${noteText} It appears in the Wahoo app and syncs to your ELEMNT or KICKR within 6 days of the workout date.`;
    const response = wahooNoStoreJson({
      ok: true,
      alreadyScheduled: Boolean(existingWorkoutId),
      scheduled: true,
      scheduledDate: checkedDate.date,
      name: schedule.workout.name,
      planId,
      workoutId,
      notes,
      message,
    });
    if (refreshed) {
      await setRefreshedWahooSession(response, session, refreshed);
    }
    return response;
  } catch (error) {
    if (
      error instanceof WahooApiError &&
      error.kind === "invalid_payload"
    ) {
      return jsonError(
        422,
        "wahoo_workout_rejected",
        cleanText(
          "Wahoo could not accept this workout. Check the steps and try again.",
          "Wahoo could not accept this workout.",
        ),
      );
    }
    return wahooErrorResponse(error);
  }
}

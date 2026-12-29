import { NextResponse, type NextRequest } from "next/server";
import {
  callCorosTool,
  type CorosMcpConfig,
  type CorosToolResult,
} from "@/lib/coros/client";
import { CorosMcpError } from "@/lib/coros/errors";
import { extractCorosIdInPlan, findCorosScheduledWorkout } from "@/lib/coros/parse";
import {
  corosErrorResponse,
  corosNoStoreJson,
  ensureCorosTokens,
  getCorosConnection,
  setRefreshedCorosSession,
} from "@/lib/coros/session";
import {
  buildCorosCourse,
  validateCorosScheduleDate,
  type CorosCourse,
} from "@/lib/coros/workout";
import {
  workoutPlanSchema,
  type GarminWorkoutPlan,
} from "@/lib/garmin-mcp/workout-spec";
import { jsonError } from "@/lib/http";
import { workoutWriteRateLimiter } from "@/lib/security/rate-limit";
import { isSameOriginRequest } from "@/lib/security/same-origin";
import { readSessionFromCookies } from "@/lib/session-server";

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
  if (
    Number.isFinite(declaredLength) &&
    declaredLength > MAX_BODY_LENGTH
  ) {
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

function alreadyScheduledResponse(
  name: string,
  scheduleDateLabel: string,
  workoutId: string | null,
  notes: readonly string[],
): NextResponse {
  return corosNoStoreJson({
    ok: true,
    alreadyScheduled: true,
    scheduled: true,
    scheduledDate: scheduleDateLabel,
    name,
    workoutId,
    notes,
    message: `"${name}" is already scheduled in COROS for ${scheduleDateLabel}.`,
  });
}

async function createCorosWorkout(
  config: CorosMcpConfig,
  course: CorosCourse,
  notes: string[],
  plan: GarminWorkoutPlan,
  scheduleDate: string | null,
): Promise<NextResponse> {
  if (scheduleDate && plan.scheduleDate) {
    // Do not add a second copy when the same workout name is already on that
    // day. The check is best effort; COROS still rejects clear duplicates.
    let scheduleText: string | null = null;
    try {
      const checked = await callCorosTool(
        config,
        "queryTrainingSchedule",
        { startDate: scheduleDate, endDate: scheduleDate },
        { timeoutMs: 20_000 },
      );
      if (!checked.isError) scheduleText = checked.text;
    } catch (error) {
      if (
        error instanceof CorosMcpError &&
        (error.kind === "unauthorized" ||
          error.kind === "forbidden" ||
          error.kind === "rate_limited")
      ) {
        throw error;
      }
      scheduleText = null;
    }
    if (scheduleText) {
      const existing = findCorosScheduledWorkout(scheduleText, course.courseName);
      if (existing.found) {
        return alreadyScheduledResponse(
          plan.name,
          plan.scheduleDate,
          existing.id,
          notes,
        );
      }
    }
  }

  let result: CorosToolResult;
  try {
    // A timed-out write is never retried automatically: COROS may have saved
    // the workout even when the reply did not arrive.
    result = await callCorosTool(
      config,
      scheduleDate ? "createScheduledWorkout" : "createSingleWorkout",
      scheduleDate ? { date: scheduleDate, course } : { course },
      { timeoutMs: 30_000 },
    );
  } catch (error) {
    if (error instanceof CorosMcpError && error.kind === "timeout") {
      return jsonError(
        504,
        "coros_timeout",
        scheduleDate
          ? "COROS took too long to answer. Check the COROS app before you try again; the workout may already be on your calendar."
          : "COROS took too long to answer. Check your COROS workout library before you try again; the workout may already be saved.",
      );
    }
    throw error;
  }

  if (result.isError) {
    const detail = result.text.replace(/\s+/g, " ").trim();
    if (
      /permission|not allowed|not permitted|read[- ]?only|forbidden|not authori[sz]ed|unauthori[sz]ed|insufficient scope/i.test(
        detail,
      )
    ) {
      return jsonError(
        403,
        "coros_write_disabled",
        "COROS did not allow workouts to be added on this connection. Connect COROS again in Settings, or add the workout in the COROS app.",
      );
    }
    if (scheduleDate && /already|duplicate|exists/i.test(detail)) {
      return alreadyScheduledResponse(plan.name, plan.scheduleDate ?? "", null, notes);
    }
    return jsonError(
      422,
      "coros_tool_error",
      cleanText(
        result.text,
        "COROS could not save this workout. Check the details and try again.",
      ),
    );
  }

  const workoutId =
    extractCorosIdInPlan(result.text) ??
    (result.structured !== undefined
      ? extractCorosIdInPlan(JSON.stringify(result.structured))
      : null);
  const quoted = `"${plan.name}"`;
  const noteText = noteSentence(notes);
  const message = scheduleDate
    ? `Scheduled ${quoted} in COROS for ${plan.scheduleDate}.${noteText} It syncs to your COROS watch with the COROS app.`
    : `Saved ${quoted} to your COROS workout library.${noteText} Schedule it in the COROS app to send it to your watch.`;

  return corosNoStoreJson({
    ok: true,
    alreadyScheduled: false,
    scheduled: scheduleDate !== null,
    ...(scheduleDate ? { scheduledDate: plan.scheduleDate } : {}),
    name: plan.name,
    workoutId,
    notes,
    message,
  });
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
      "Demo mode is read-only. Connect your account to send workouts to COROS.",
    );
  }
  const connection = getCorosConnection(session);
  if (!connection) {
    return jsonError(
      409,
      "coros_not_connected",
      "Connect COROS in Settings to send workouts to your watch.",
    );
  }

  const parsedBody = await readJsonBody(request);
  if (!parsedBody.ok) return parsedBody.response;

  const parsed = workoutPlanSchema.safeParse(parsedBody.body);
  if (!parsed.success) {
    const issue = parsed.error.issues[0];
    const field =
      typeof issue?.path[0] === "string" ? issue.path[0] : undefined;
    return jsonError(
      400,
      "validation_error",
      issue?.message ?? "Check the workout details and try again.",
      field ? { field } : undefined,
    );
  }
  const plan = parsed.data as GarminWorkoutPlan;

  const built = buildCorosCourse(plan);
  if (!built.ok) {
    return jsonError(422, "coros_unsupported_workout", built.message);
  }

  let scheduleDate: string | null = null;
  if (plan.scheduleDate) {
    const checked = validateCorosScheduleDate(plan.scheduleDate);
    if (!checked.ok) {
      return jsonError(400, "validation_error", checked.message, {
        field: "scheduleDate",
      });
    }
    scheduleDate = checked.date;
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
    const { accessToken, refreshed } = await ensureCorosTokens(connection);
    const response = await createCorosWorkout(
      { mcpUrl: connection.mcpUrl, accessToken },
      built.course,
      built.notes,
      plan,
      scheduleDate,
    );
    if (refreshed) {
      await setRefreshedCorosSession(response, session, refreshed);
    }
    return response;
  } catch (error) {
    return corosErrorResponse(error);
  }
}

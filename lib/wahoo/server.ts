import { z } from "zod";
import { WAHOO_API_BASE } from "./config";
import { WahooApiError } from "./errors";
import {
  buildWahooPlanUploadBody,
  type WahooPlanFile,
  type WahooWorkoutSchedule,
} from "./workout";

export type WahooClientContext = {
  accessToken: string;
  fetchImpl?: typeof fetch;
  timeoutMs?: number;
  signal?: AbortSignal;
};

type HttpMethod = "GET" | "POST" | "PUT" | "DELETE";

const idSchema = z
  .union([z.number().int().positive(), z.string().trim().regex(/^[0-9]{1,32}$/)])
  .transform((value) => String(value));

const userSchema = z.object({
  id: idSchema,
  email: z.string().max(320).optional().nullable(),
});

const planSchema = z.object({
  id: idSchema,
  provider_updated_at: z.string().max(64).optional().nullable(),
});

const planArraySchema = z.array(planSchema);
const workoutSchema = z.object({
  id: idSchema,
  workout_token: z.string().max(200).optional().nullable(),
  plan_id: z.union([z.number(), z.string(), z.null()]).optional().nullable(),
  starts: z.string().max(64).optional().nullable(),
});
const workoutArraySchema = z.array(workoutSchema);

async function wahooRequest(
  context: WahooClientContext,
  method: HttpMethod,
  path: string,
  options: { body?: string; contentType?: string } = {},
): Promise<unknown> {
  const fetchImpl = context.fetchImpl ?? fetch;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), context.timeoutMs ?? 20_000);
  const onAbort = () => controller.abort();
  if (context.signal) {
    if (context.signal.aborted) controller.abort();
    else context.signal.addEventListener("abort", onAbort, { once: true });
  }
  const headers: Record<string, string> = {
    Authorization: `Bearer ${context.accessToken}`,
    Accept: "application/json",
  };
  if (options.body !== undefined) {
    headers["Content-Type"] = options.contentType ?? "application/x-www-form-urlencoded";
  }

  let response: Response;
  try {
    response = await fetchImpl(`${WAHOO_API_BASE}${path}`, {
      method,
      headers,
      body: options.body,
      cache: "no-store",
      redirect: "manual",
      signal: controller.signal,
    });
  } catch (error) {
    if (error instanceof Error && error.name === "AbortError") {
      // A caller abort still means the request did not finish.
      throw new WahooApiError("timeout");
    }
    throw new WahooApiError("network");
  } finally {
    clearTimeout(timer);
    context.signal?.removeEventListener("abort", onAbort);
  }

  const text = await response.text().catch(() => "");
  if (!response.ok) {
    if (response.status === 401) throw new WahooApiError("unauthorized", undefined, 401);
    if (response.status === 403) throw new WahooApiError("forbidden", undefined, 403);
    if (response.status === 404) throw new WahooApiError("not_found", undefined, 404);
    if (response.status === 429) throw new WahooApiError("rate_limited", undefined, 429);
    if (response.status === 400 || response.status === 422) {
      throw new WahooApiError("invalid_payload", undefined, response.status);
    }
    throw new WahooApiError("upstream", undefined, response.status);
  }
  if (!text) return null;
  try {
    return JSON.parse(text) as unknown;
  } catch {
    throw new WahooApiError("invalid_response", undefined, response.status);
  }
}

/** Current Wahoo user (requires user_read). */
export async function getWahooUser(
  context: WahooClientContext,
): Promise<{ id: string; email: string | null }> {
  const payload = await wahooRequest(context, "GET", "/v1/user");
  const parsed = userSchema.safeParse(payload);
  if (!parsed.success) throw new WahooApiError("invalid_response");
  return { id: parsed.data.id, email: parsed.data.email ?? null };
}

function planItems(payload: unknown): unknown[] {
  if (Array.isArray(payload)) return payload;
  if (payload && typeof payload === "object") {
    const record = payload as Record<string, unknown>;
    if (Array.isArray(record.plans)) return record.plans;
    if (record.id !== undefined) return [record];
  }
  return [];
}

/** Find a plan this app created earlier, using its external_id. */
export async function findWahooPlanByExternalId(
  context: WahooClientContext,
  externalId: string,
): Promise<{ id: string; providerUpdatedAt: string | null } | null> {
  const payload = await wahooRequest(
    context,
    "GET",
    `/v1/plans?external_id=${encodeURIComponent(externalId)}`,
  );
  const items = planItems(payload);
  if (items.length === 0) return null;
  const parsed = planArraySchema.safeParse(items);
  if (!parsed.success) throw new WahooApiError("invalid_response");
  const plan = parsed.data[0];
  if (!plan) return null;
  return { id: plan.id, providerUpdatedAt: plan.provider_updated_at ?? null };
}

/** Upload a plan.json file to Wahoo and return its plan id. */
export async function createWahooPlan(
  context: WahooClientContext,
  input: {
    planFile: WahooPlanFile;
    externalId: string;
    providerUpdatedAt: string;
  },
): Promise<string> {
  const payload = await wahooRequest(context, "POST", "/v1/plans", {
    body: buildWahooPlanUploadBody(input),
    contentType: "application/x-www-form-urlencoded",
  });
  const parsed = planSchema.safeParse(payload);
  if (!parsed.success) throw new WahooApiError("invalid_response");
  return parsed.data.id;
}

/** Schedule a workout on the athlete's Wahoo calendar and return its id. */
export async function createWahooWorkout(
  context: WahooClientContext,
  input: {
    workout: WahooWorkoutSchedule;
    planId: string;
    workoutToken: string;
  },
): Promise<string> {
  const body = new URLSearchParams();
  body.set("workout[name]", input.workout.name);
  body.set("workout[workout_token]", input.workoutToken);
  body.set("workout[workout_type_id]", String(input.workout.workoutTypeId));
  body.set("workout[starts]", input.workout.starts);
  body.set("workout[day_code]", String(input.workout.dayCode));
  body.set("workout[minutes]", String(input.workout.minutes));
  body.set("workout[plan_id]", input.planId);
  const payload = await wahooRequest(context, "POST", "/v1/workouts", {
    body: body.toString(),
    contentType: "application/x-www-form-urlencoded",
  });
  const parsed = workoutSchema.safeParse(payload);
  if (!parsed.success) throw new WahooApiError("invalid_response");
  return parsed.data.id;
}

export type WahooWorkoutListItem = {
  id: string;
  workoutToken: string | null;
  planId: string | null;
  starts: string | null;
};

/** Recent Wahoo workouts, used for a best-effort duplicate check. */
export async function listWahooWorkouts(
  context: WahooClientContext,
  perPage = 30,
): Promise<WahooWorkoutListItem[]> {
  const payload = await wahooRequest(
    context,
    "GET",
    `/v1/workouts?per_page=${Math.max(1, Math.min(100, perPage))}`,
  );
  if (!payload || typeof payload !== "object") {
    throw new WahooApiError("invalid_response");
  }
  const record = payload as Record<string, unknown>;
  const items = Array.isArray(record.workouts) ? record.workouts : [];
  const parsed = workoutArraySchema.safeParse(items);
  if (!parsed.success) throw new WahooApiError("invalid_response");
  return parsed.data.map((workout) => ({
    id: workout.id,
    workoutToken: workout.workout_token ?? null,
    planId:
      workout.plan_id === null || workout.plan_id === undefined
        ? null
        : String(workout.plan_id),
    starts: workout.starts ?? null,
  }));
}

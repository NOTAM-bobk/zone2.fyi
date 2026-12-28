import { z } from "zod";

/** Most activities one route-rule request can change. */
export const ROUTE_RULES_MAX_ACTIVITIES = 30;
/** Longest activity name accepted from route rules. */
export const ROUTE_RULES_NAME_MAX = 120;

export const routeRulesApplySchema = z
  .object({
    activityIds: z
      .array(z.string().min(1).max(128))
      .min(1)
      .max(ROUTE_RULES_MAX_ACTIVITIES),
    name: z.string().trim().min(1).max(ROUTE_RULES_NAME_MAX).optional(),
    commute: z.boolean().optional(),
  })
  .strict()
  .refine((value) => value.name !== undefined || value.commute === true, {
    message: "Ask for a new name or a commute flag.",
    path: ["name"],
  });

export type RouteRulesApplyInput = z.infer<typeof routeRulesApplySchema>;

export type RouteRulesFailure = {
  activityId: string;
  message: string;
};

export type RouteRulesApplyResponse = {
  ok: true;
  updated: string[];
  failed: RouteRulesFailure[];
};

export type RouteRulePatch = {
  name?: string;
  commute?: true;
};

/** Build the partial activity update sent to intervals.icu. */
export function buildRouteRulePatch(
  input: Pick<RouteRulesApplyInput, "name" | "commute">,
): RouteRulePatch {
  const patch: RouteRulePatch = {};
  const name = input.name?.trim();
  if (name) patch.name = name;
  if (input.commute === true) patch.commute = true;
  return patch;
}

export function hasRouteRuleChange(patch: RouteRulePatch): boolean {
  return patch.name !== undefined || patch.commute === true;
}

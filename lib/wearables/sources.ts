import type { WearableProviderId } from "./catalog";
import type { WearableHttpContext } from "./http";
import { checkConcept2, pullConcept2 } from "./providers/concept2";
import { checkOura, pullOura } from "./providers/oura";
import { checkPolar, pullPolar } from "./providers/polar";
import { checkSuunto, pullSuunto } from "./providers/suunto";
import { checkWhoop, pullWhoop } from "./providers/whoop";
import { checkWithings, pullWithings } from "./providers/withings";
import type { WearablePullResult, WearableRange } from "./types";

export type WearablePullContext = WearableHttpContext & {
  userId: string | null;
};

/** Pull recent workouts and wellness data for one provider. */
export function pullWearableData(
  provider: WearableProviderId,
  context: WearablePullContext,
  range: WearableRange,
): Promise<WearablePullResult> {
  switch (provider) {
    case "polar":
      return pullPolar(context, range);
    case "suunto":
      return pullSuunto(context, range);
    case "withings":
      return pullWithings(context, range);
    case "oura":
      return pullOura(context, range);
    case "whoop":
      return pullWhoop(context, range);
    case "concept2":
      return pullConcept2(context, range);
  }
}

/** Small read that confirms the provider still accepts the access token. */
export function checkWearableConnection(
  provider: WearableProviderId,
  context: WearablePullContext,
): Promise<void> {
  switch (provider) {
    case "polar":
      return checkPolar(context);
    case "suunto":
      return checkSuunto(context);
    case "withings":
      return checkWithings(context);
    case "oura":
      return checkOura(context);
    case "whoop":
      return checkWhoop(context);
    case "concept2":
      return checkConcept2(context);
  }
}

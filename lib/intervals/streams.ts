import { REQUESTED_ACTIVITY_STREAM_TYPES } from "./proxy-policy";
import {
  IntervalsRequestError,
  intervalsGet,
  type IntervalsGetOptions,
} from "./server";

const INVALID_STREAM_TYPE = /Invalid stream type \[([^\]]+)\]/gi;

/**
 * Stream names an intervals.icu 422 message rejects. The API answers
 * {"status":422,"error":"Invalid stream type [name]"} for an unknown type,
 * and one rejected name fails the whole streams request.
 */
export function invalidStreamTypes(message: string | undefined): string[] {
  if (!message) return [];
  const names: string[] = [];
  for (const match of message.matchAll(INVALID_STREAM_TYPE)) {
    for (const part of (match[1] ?? "").split(/[,\s]+/)) {
      if (part) names.push(part);
    }
  }
  return names;
}

/**
 * Read activity streams from intervals.icu, including recorded torque and CORE
 * sensor streams. A stream type intervals.icu rejects is dropped and the
 * request is retried, so one unsupported name never hides the other streams.
 * Stream types the activity does not have are simply left out of the response.
 */
export async function fetchIntervalsActivityStreams(
  upstreamPath: string,
  apiKey: string,
  options: Pick<IntervalsGetOptions, "signal" | "fetchImpl" | "timeoutMs"> = {},
): Promise<unknown> {
  let types: string[] = [...REQUESTED_ACTIVITY_STREAM_TYPES];
  for (;;) {
    try {
      return await intervalsGet(upstreamPath, apiKey, {
        ...options,
        query: { types: types.join(",") },
      });
    } catch (error) {
      if (!(error instanceof IntervalsRequestError) || error.status !== 422) {
        throw error;
      }
      const rejected = new Set(invalidStreamTypes(error.upstreamMessage));
      const kept = types.filter((type) => !rejected.has(type));
      if (kept.length === types.length) throw error;
      if (kept.length === 0) return [];
      types = kept;
    }
  }
}

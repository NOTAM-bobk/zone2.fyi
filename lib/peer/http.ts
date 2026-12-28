import { NextResponse } from "next/server";
import { jsonError } from "@/lib/http";
import { PeerStoreError } from "@/lib/peer/store";

/** Map a peer store failure to the shared JSON error shape. */
export function peerErrorResponse(error: unknown): NextResponse {
  if (error instanceof PeerStoreError) {
    return jsonError(error.status, error.code, error.message, {
      headers:
        error.code === "rate_limited" ? { "Retry-After": "60" } : undefined,
    });
  }
  return jsonError(
    500,
    "internal_error",
    "Something went wrong on the server. Try again.",
  );
}

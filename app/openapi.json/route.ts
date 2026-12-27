import { openApiDocument } from "@/lib/public-api/openapi";

export const dynamic = "force-static";

/** OpenAPI 3.1 document for the public API v1. */
export function GET() {
  const response = new Response(JSON.stringify(openApiDocument(), null, 2), {
    headers: {
      "Content-Type": "application/json; charset=utf-8",
      "Cache-Control": "public, max-age=3600",
      "Access-Control-Allow-Origin": "*",
    },
  });
  return response;
}

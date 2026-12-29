import { API_SCOPES, API_SCOPE_META } from "@/lib/public-api/scopes";
import { SITE_URL } from "@/lib/content/site";

/** OpenAPI 3.1 description of the public API v1, served at /openapi.json. */
export function openApiDocument() {
  return {
    openapi: "3.1.0",
    info: {
      title: "zone2.fyi Public API",
      version: "1.0.0",
      description:
        "Read your zone2.fyi profile, activities, and wellness data with a personal API key or an OAuth 2.0 access token.",
      contact: { email: "train@zone2.fyi", url: `${SITE_URL}/developers` },
    },
    servers: [{ url: `${SITE_URL}/api/v1` }],
    security: [{ bearerAuth: [] }],
    tags: [
      { name: "Account" },
      { name: "Activities" },
      { name: "Wellness" },
    ],
    components: {
      securitySchemes: {
        bearerAuth: {
          type: "http",
          scheme: "bearer",
          description:
            "Personal API key (z2k_...) from Settings or an OAuth 2.0 access token (z2a_...).",
        },
        oauth2: {
          type: "oauth2",
          flows: {
            authorizationCode: {
              authorizationUrl: `${SITE_URL}/oauth/authorize`,
              tokenUrl: `${SITE_URL}/api/oauth/token`,
              refreshUrl: `${SITE_URL}/api/oauth/token`,
              scopes: Object.fromEntries(
                API_SCOPES.map((scope) => [
                  scope,
                  API_SCOPE_META[scope].description,
                ]),
              ),
            },
          },
        },
      },
      parameters: {
        Oldest: {
          name: "oldest",
          in: "query",
          description:
            "First local date to include (YYYY-MM-DD). Defaults to 29 days before newest.",
          schema: { type: "string", format: "date", example: "2026-12-01" },
        },
        Newest: {
          name: "newest",
          in: "query",
          description:
            "Last local date to include (YYYY-MM-DD). Defaults to today (UTC). The range can be at most 366 days.",
          schema: { type: "string", format: "date", example: "2026-12-27" },
        },
      },
      schemas: {
        Error: {
          type: "object",
          required: ["error"],
          properties: {
            error: {
              type: "object",
              required: ["code", "message"],
              properties: {
                code: { type: "string", example: "insufficient_scope" },
                message: { type: "string" },
              },
            },
          },
        },
        Activity: {
          type: "object",
          properties: {
            id: { type: "string" },
            name: { type: "string" },
            type: { type: ["string", "null"] },
            startDateLocal: { type: ["string", "null"] },
            startDate: { type: ["string", "null"] },
            distanceMeters: { type: ["number", "null"] },
            movingTimeSeconds: { type: ["number", "null"] },
            elevationGainMeters: { type: ["number", "null"] },
            averageSpeedMps: { type: ["number", "null"] },
            averageHeartRate: { type: ["number", "null"] },
            averageWatts: { type: ["number", "null"] },
            trainingLoad: { type: ["number", "null"] },
            limited: { type: "boolean" },
          },
        },
        WellnessDay: {
          type: "object",
          properties: {
            date: { type: "string", example: "2026-12-27" },
            restingHeartRate: { type: ["number", "null"] },
            hrv: { type: ["number", "null"] },
            sleepSeconds: { type: ["number", "null"] },
            sleepScore: { type: ["number", "null"] },
            steps: { type: ["number", "null"] },
            weightKg: { type: ["number", "null"] },
            ctl: { type: ["number", "null"] },
            atl: { type: ["number", "null"] },
            rampRate: { type: ["number", "null"] },
            readiness: { type: ["number", "null"] },
          },
        },
      },
    },
    paths: {
      "/me": {
        get: {
          tags: ["Account"],
          summary: "Current account",
          description:
            "Profile, connected data sources, token scopes, and token type.",
          responses: {
            "200": {
              description: "Account profile",
              content: {
                "application/json": {
                  schema: {
                    type: "object",
                    properties: {
                      ok: { const: true },
                      account: {
                        type: "object",
                        properties: {
                          publicId: { type: "string" },
                          displayName: { type: "string" },
                          namePublic: { type: "boolean" },
                        },
                      },
                      connections: {
                        type: "object",
                        properties: {
                          intervals: { type: "boolean" },
                          garmin: { type: "boolean" },
                          fitbit: { type: "boolean" },
                          coros: { type: "boolean" },
                          strava: { type: "boolean" },
                        },
                      },
                      token: {
                        type: "object",
                        properties: {
                          kind: { enum: ["api_key", "oauth"] },
                          name: { type: ["string", "null"] },
                          clientId: { type: ["string", "null"] },
                        },
                      },
                      scopes: {
                        type: "array",
                        items: { type: "string", enum: [...API_SCOPES] },
                      },
                    },
                  },
                },
              },
            },
            "401": { description: "Missing or invalid token" },
          },
        },
      },
      "/activities": {
        get: {
          tags: ["Activities"],
          summary: "List activities",
          description:
            "Completed activities newest first from the connected source (intervals.icu, Garmin Connect, Fitbit, or COROS). Needs the activities:read scope.",
          parameters: [
            { $ref: "#/components/parameters/Oldest" },
            { $ref: "#/components/parameters/Newest" },
            {
              name: "limit",
              in: "query",
              description: "Maximum number of activities to return (1-500). Defaults to 100.",
              schema: { type: "integer", minimum: 1, maximum: 500, default: 100 },
            },
          ],
          responses: {
            "200": {
              description: "Activities",
              content: {
                "application/json": {
                  schema: {
                    type: "object",
                    properties: {
                      ok: { const: true },
                      source: { enum: ["intervals", "garmin", "fitbit", "coros"] },
                      range: {
                        type: "object",
                        properties: {
                          oldest: { type: "string" },
                          newest: { type: "string" },
                        },
                      },
                      total: { type: "integer" },
                      count: { type: "integer" },
                      activities: {
                        type: "array",
                        items: { $ref: "#/components/schemas/Activity" },
                      },
                    },
                  },
                },
              },
            },
            "403": { description: "Token lacks activities:read" },
            "409": { description: "No data source is connected" },
          },
        },
      },
      "/wellness": {
        get: {
          tags: ["Wellness"],
          summary: "List daily wellness records",
          description:
            "Daily recovery, sleep, HRV, resting heart rate, and training load oldest first from the connected source (intervals.icu, Garmin Connect, Fitbit, or COROS). Needs the wellness:read scope.",
          parameters: [
            { $ref: "#/components/parameters/Oldest" },
            { $ref: "#/components/parameters/Newest" },
          ],
          responses: {
            "200": {
              description: "Wellness days",
              content: {
                "application/json": {
                  schema: {
                    type: "object",
                    properties: {
                      ok: { const: true },
                      source: { enum: ["intervals", "garmin", "fitbit", "coros"] },
                      range: {
                        type: "object",
                        properties: {
                          oldest: { type: "string" },
                          newest: { type: "string" },
                        },
                      },
                      count: { type: "integer" },
                      wellness: {
                        type: "array",
                        items: { $ref: "#/components/schemas/WellnessDay" },
                      },
                    },
                  },
                },
              },
            },
            "403": { description: "Token lacks wellness:read" },
            "409": { description: "No data source is connected" },
          },
        },
      },
    },
  } as const;
}

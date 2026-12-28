import { type NextRequest } from "next/server";
import { z } from "zod";
import {
  ACCOUNT_DATA_SECTIONS,
  ACCOUNT_SECTION_MAX_BYTES,
  isAccountDataSection,
  type AccountDataSnapshot,
} from "@/lib/account/data";
import {
  accountErrorResponse,
  noStoreJson,
  rateLimitResponse,
  readAccountSession,
  readJsonBody,
} from "@/lib/account/route-helpers";
import {
  AccountDataValidationError,
  emptyAccountDataSnapshot,
  normalizeAccountSection,
  normalizeStoredSection,
} from "@/lib/account/server-data";
import {
  getAccountData,
  saveAccountDataSection,
} from "@/lib/account/supabase";
import { jsonError } from "@/lib/http";
import { accountSyncLimiter } from "@/lib/security/rate-limit";
import { isSameOriginRequest } from "@/lib/security/same-origin";

const MAX_BODY_BYTES = 320 * 1024;

const saveBodySchema = z
  .object({
    section: z.enum(ACCOUNT_DATA_SECTIONS),
    data: z.unknown(),
    /** Server time of the copy this edit is based on (null for none). */
    baseUpdatedAt: z.string().trim().min(1).max(64).nullable().optional(),
  })
  .strict();

/** Everything saved on the backend for this account. */
export async function GET() {
  const session = await readAccountSession();
  if (!session) {
    return jsonError(
      401,
      "account_required",
      "Sign in to your zone2 account to continue.",
    );
  }
  try {
    const row = await getAccountData(session.account.id);
    const snapshot: AccountDataSnapshot = row
      ? {
          settings: normalizeStoredSection("settings", row.settings),
          progress: normalizeStoredSection("progress", row.progress),
          brain: normalizeStoredSection("brain", row.brain),
          automation: normalizeStoredSection("automation", row.automation),
          customMetrics: normalizeStoredSection(
            "customMetrics",
            row.customMetrics,
          ),
          gear: normalizeStoredSection("gear", row.gear),
          workoutLibrary: normalizeStoredSection(
            "workoutLibrary",
            row.workoutLibrary,
          ),
          streamZones: normalizeStoredSection("streamZones", row.streamZones),
          savedActivities: normalizeStoredSection(
            "savedActivities",
            row.savedActivities,
          ),
          dashboard: normalizeStoredSection("dashboard", row.dashboard),
          routeOverrides: normalizeStoredSection(
            "routeOverrides",
            row.routeOverrides,
          ),
          annualPlan: normalizeStoredSection("annualPlan", row.annualPlan),
          eventLinks: normalizeStoredSection("eventLinks", row.eventLinks),
          customLaps: normalizeStoredSection("customLaps", row.customLaps),
          activityLayout: normalizeStoredSection(
            "activityLayout",
            row.activityLayout,
          ),
          importedCalendar: normalizeStoredSection(
            "importedCalendar",
            row.importedCalendar,
          ),
          sectionUpdatedAt: row.sectionUpdatedAt,
          updatedAt: row.updatedAt,
        }
      : emptyAccountDataSnapshot();
    return noStoreJson({ ok: true, data: snapshot });
  } catch (error) {
    return accountErrorResponse(error);
  }
}

/** Save one synced section: settings, progress, brain, automation, custom metrics, gear, and the other athlete data sections. */
export async function PUT(request: NextRequest) {
  if (!isSameOriginRequest(request)) {
    return jsonError(403, "forbidden", "This request came from another site.");
  }
  const session = await readAccountSession();
  if (!session) {
    return jsonError(
      401,
      "account_required",
      "Sign in to your zone2 account to continue.",
    );
  }
  const limit = accountSyncLimiter.check(session.account.id);
  if (!limit.allowed) return rateLimitResponse(limit.retryAfterSeconds);

  const parsedBody = await readJsonBody(request, MAX_BODY_BYTES);
  if (!parsedBody.ok) return parsedBody.response;
  const parsed = saveBodySchema.safeParse(parsedBody.body);
  if (!parsed.success) {
    return jsonError(
      400,
      "validation_error",
      "Choose a data section to save.",
      { field: "section" },
    );
  }
  const section = parsed.data.section;
  if (!isAccountDataSection(section)) {
    return jsonError(400, "validation_error", "Choose a data section to save.", {
      field: "section",
    });
  }

  let serialized: string;
  try {
    serialized = JSON.stringify(parsed.data.data);
  } catch {
    return jsonError(400, "validation_error", "Send valid data to save.", {
      field: "data",
    });
  }
  if (serialized === undefined || serialized.length > ACCOUNT_SECTION_MAX_BYTES[section]) {
    return jsonError(413, "validation_error", "This data is too large to sync.", {
      field: "data",
    });
  }

  let normalized: unknown;
  try {
    normalized = normalizeAccountSection(section, parsed.data.data);
  } catch (error) {
    if (error instanceof AccountDataValidationError) {
      return jsonError(400, "validation_error", error.message, {
        field: "data",
      });
    }
    throw error;
  }

  try {
    const saved = await saveAccountDataSection(
      session.account.id,
      section,
      normalized,
      { baseUpdatedAt: parsed.data.baseUpdatedAt },
    );
    if (!saved.ok) {
      // Another device saved this section first. The browser pulls the latest
      // account copy and keeps the later edit.
      return jsonError(
        409,
        "conflict",
        "This section changed on another device. Syncing the latest copy.",
      );
    }
    return noStoreJson({
      ok: true,
      section,
      updatedAt: saved.updatedAt,
    });
  } catch (error) {
    return accountErrorResponse(error);
  }
}

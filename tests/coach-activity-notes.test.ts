import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  CoachStoreError,
  saveCoachActivityNote,
} from "@/lib/coach/supabase";

const SUPABASE_URL = "https://db.example.test";
const SERVICE_KEY = "service-role-test-key";
const COACH_ID = "11111111-1111-4111-8111-111111111111";
const ATHLETE_ID = "22222222-2222-4222-8222-222222222222";
const ATHLETE_PUBLIC = "Z2-ME234567";
const ACTIVITY_ID = "a12345";

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

type MockData = {
  visibility: Record<string, unknown>[];
  shared: Record<string, unknown>[];
  notes: Record<string, unknown>[];
};

function installFetch(data: MockData) {
  const writes: Record<string, unknown>[] = [];
  const fetchMock = vi.fn(
    async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = new URL(String(input));
      const table = url.pathname.replace(/^\/rest\/v1\//, "");
      const method = (init?.method ?? "GET").toUpperCase();
      if (table === "mytempo_accounts") {
        return json([
          {
            id: ATHLETE_ID,
            public_id: ATHLETE_PUBLIC,
            display_name: "Avery Stone",
          },
        ]);
      }
      if (table === "mytempo_coach_athletes") {
        return json([{ id: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa" }]);
      }
      if (table === "mytempo_activity_visibility") {
        return json(data.visibility);
      }
      if (table === "mytempo_coach_athlete_activities") {
        return json(data.shared);
      }
      if (table === "mytempo_activity_notes") {
        return json(data.notes);
      }
      if (table === "mytempo_activity_coach_notes" && method === "POST") {
        const body = JSON.parse(String(init?.body)) as Record<string, unknown>;
        writes.push(body);
        return json([
          {
            ...body,
            created_at: "2026-12-28T10:00:00.000Z",
            updated_at: body.updated_at,
          },
        ]);
      }
      throw new Error(`Unexpected request: ${method} ${String(input)}`);
    },
  );
  vi.stubGlobal("fetch", fetchMock);
  return { fetchMock, writes };
}

const NOTE_INPUT = {
  coachAccountId: COACH_ID,
  athletePublicId: ATHLETE_PUBLIC,
  activityId: ACTIVITY_ID,
  note: "  Strong final interval.  ",
  activityName: "Client name",
  activityDate: "2026-12-27",
};

beforeEach(() => {
  vi.stubEnv("SUPABASE_URL", SUPABASE_URL);
  vi.stubEnv("SUPABASE_SERVICE_ROLE_KEY", SERVICE_KEY);
});

afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

describe("saveCoachActivityNote sharing check", () => {
  it("refuses to note an activity that is not shared with the coach", async () => {
    const { writes } = installFetch({ visibility: [], shared: [], notes: [] });
    await expect(saveCoachActivityNote(NOTE_INPUT)).rejects.toMatchObject({
      name: "CoachStoreError",
      status: 403,
      code: "forbidden",
      message: "This activity is not shared with you, so you cannot add a note.",
    });
    expect(writes).toHaveLength(0);
  });

  it("refuses an activity the athlete set to Just me, even with a stale share row", async () => {
    const { writes } = installFetch({
      visibility: [{ visibility: "self" }],
      shared: [{ activity_name: "Morning run", day: "2026-12-27" }],
      notes: [],
    });
    await expect(saveCoachActivityNote(NOTE_INPUT)).rejects.toBeInstanceOf(
      CoachStoreError,
    );
    expect(writes).toHaveLength(0);
  });

  it("saves a note on a shared activity with the stored name and date", async () => {
    const { writes } = installFetch({
      visibility: [],
      shared: [{ activity_name: "Morning run", day: "2026-12-27" }],
      notes: [],
    });
    const saved = await saveCoachActivityNote(NOTE_INPUT);
    expect(saved).toMatchObject({
      activityId: ACTIVITY_ID,
      note: "Strong final interval.",
    });
    expect(writes).toHaveLength(1);
    expect(writes[0]).toMatchObject({
      athlete_account_id: ATHLETE_ID,
      coach_account_id: COACH_ID,
      activity_id: ACTIVITY_ID,
      activity_name: "Morning run",
      activity_date: "2026-12-27",
      note: "Strong final interval.",
      read_at: null,
    });
  });

  it("allows a note when the athlete shared an activity note with coaches", async () => {
    const { writes } = installFetch({
      visibility: [],
      shared: [],
      notes: [{ activity_name: "Long ride", activity_date: "2026-12-26" }],
    });
    await saveCoachActivityNote(NOTE_INPUT);
    expect(writes[0]).toMatchObject({
      activity_name: "Long ride",
      activity_date: "2026-12-26",
    });
  });
});

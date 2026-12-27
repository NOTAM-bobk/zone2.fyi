import { describe, expect, it } from "vitest";
import {
  clearEventDraft,
  EVENT_DRAFT_STORAGE_KEY,
  loadEventDraft,
  saveEventDraft,
  type EventDraft,
} from "@/lib/event-draft";
import { defaultEventForm } from "@/lib/planning";

function makeStorage(): Storage {
  const data = new Map<string, string>();
  return {
    get length() {
      return data.size;
    },
    clear: () => data.clear(),
    getItem: (key) => data.get(key) ?? null,
    key: (index) => Array.from(data.keys())[index] ?? null,
    removeItem: (key) => {
      data.delete(key);
    },
    setItem: (key, value) => {
      data.set(key, String(value));
    },
  };
}

function draft(): EventDraft {
  return {
    values: {
      ...defaultEventForm("2026-12-28", "WORKOUT"),
      name: "Tempo",
      description: "3 x 10 minutes",
      startTime: "06:30",
      durationMinutes: "50",
      distance: "10",
      load: "70",
      repeat: "weekly",
      repeatUntil: "2027-01-25",
    },
    syncEnabled: { googleCalendar: true, intervals: false },
  };
}

describe("event draft storage", () => {
  it("round-trips form values and sync toggles", () => {
    const storage = makeStorage();
    const saved = draft();
    saveEventDraft(saved, storage);

    const raw = storage.getItem(EVENT_DRAFT_STORAGE_KEY);
    expect(raw).not.toBeNull();
    expect(JSON.parse(raw!).version).toBe(1);
    expect(loadEventDraft(storage)).toEqual(saved);
  });

  it("clears the draft", () => {
    const storage = makeStorage();
    saveEventDraft(draft(), storage);
    clearEventDraft(storage);
    expect(storage.getItem(EVENT_DRAFT_STORAGE_KEY)).toBeNull();
    expect(loadEventDraft(storage)).toBeNull();
  });

  it("removes malformed or outdated drafts instead of restoring them", () => {
    const storage = makeStorage();
    storage.setItem(EVENT_DRAFT_STORAGE_KEY, "{not json");
    expect(loadEventDraft(storage)).toBeNull();

    storage.setItem(
      EVENT_DRAFT_STORAGE_KEY,
      JSON.stringify({ version: 2, ...draft() }),
    );
    expect(loadEventDraft(storage)).toBeNull();
    expect(storage.getItem(EVENT_DRAFT_STORAGE_KEY)).toBeNull();

    storage.setItem(
      EVENT_DRAFT_STORAGE_KEY,
      JSON.stringify({
        version: 1,
        ...draft(),
        values: { ...draft().values, startDate: "2026-02-31", category: "NOPE" },
      }),
    );
    expect(loadEventDraft(storage)).toBeNull();
    expect(storage.getItem(EVENT_DRAFT_STORAGE_KEY)).toBeNull();
  });

  it("ignores missing or unavailable storage", () => {
    const throwing: Storage = {
      ...makeStorage(),
      getItem: () => {
        throw new Error("blocked");
      },
      setItem: () => {
        throw new Error("quota");
      },
      removeItem: () => {
        throw new Error("blocked");
      },
    };
    expect(loadEventDraft(null)).toBeNull();
    expect(() => saveEventDraft(draft(), null)).not.toThrow();
    expect(() => clearEventDraft(null)).not.toThrow();
    expect(loadEventDraft(throwing)).toBeNull();
    expect(() => saveEventDraft(draft(), throwing)).not.toThrow();
    expect(() => clearEventDraft(throwing)).not.toThrow();
  });
});

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  ACCOUNT_DATA_SECTIONS,
  type AccountDataSection,
  type AccountDataSnapshot,
} from "@/lib/account/data";
import {
  ACCOUNT_SYNC_STORAGE_KEYS,
  mergeSyncedSettings,
} from "@/lib/account/local";
import {
  defaultSectionValue,
  serializeSectionValue,
} from "@/lib/account/section-codec";
import {
  ACCOUNT_SYNC_META_STORAGE_KEY,
  cleanSectionMeta,
  editedSectionMeta,
  localEditIsNewer,
  parseAccountSyncMeta,
  planSectionSync,
  serializeAccountSyncMeta,
  type SectionSyncMeta,
} from "@/lib/account/sync";
import {
  AccountSyncEngine,
  type AccountSyncEnvironment,
  type AccountSyncState,
  type PutAccountSectionInput,
} from "@/lib/account/sync-engine";
import { ApiClientError } from "@/lib/api-client";
import { DEFAULT_PREFERENCES } from "@/lib/prefs";

const ACCOUNT_ID = "11111111-1111-4111-8111-111111111111";
const T0 = "2026-12-28T10:00:00.000Z";
const T1 = "2026-12-28T11:00:00.000Z";
const T2 = "2026-12-28T12:05:00.000Z";
const NOW = "2026-12-28T12:00:00.000Z";

const SAVED_A = {
  id: "a1",
  name: "Morning run",
  startDateLocal: "2026-12-20T07:00:00",
  startDate: "2026-12-20T07:00:00Z",
  type: "Run",
  distanceMeters: 10_000,
  movingTimeSeconds: 2_400,
  elevationGainMeters: 50,
  averageSpeedMps: 4.1,
  averageHeartRate: 150,
  averageWatts: null,
  trainingLoad: 60,
  limited: false,
  savedAt: T0,
};

const SAVED_B = { ...SAVED_A, id: "a2", name: "Tempo run" };
const SAVED_C = { ...SAVED_A, id: "a3", name: "Long run" };

const PLAN_DRAFT = {
  input: {
    seasonStart: "2026-01-05",
    events: [
      {
        id: "a",
        name: "Spring half",
        date: "2026-04-26",
        priority: "A",
        sport: "run",
        distanceMeters: 21_097,
        targetTimeSeconds: 5_400,
        targetLoad: null,
      },
    ],
    level: "intermediate",
    weeklyHours: 7,
    trainingDays: [1, 3, 5, 6],
    longDay: 6,
  },
  moves: [],
};

function defaultsSnapshot(
  overrides: Partial<AccountDataSnapshot> = {},
  times: Partial<Record<AccountDataSection, string>> = {},
): AccountDataSnapshot {
  const values: Record<AccountDataSection, unknown> = {} as Record<
    AccountDataSection,
    unknown
  >;
  for (const section of ACCOUNT_DATA_SECTIONS) {
    values[section] = defaultSectionValue(section);
  }
  const snapshot: Record<AccountDataSection, unknown> = {
    ...values,
    ...overrides,
  };
  const sectionUpdatedAt: Partial<Record<AccountDataSection, string>> = {};
  for (const section of ACCOUNT_DATA_SECTIONS) {
    const time = times[section];
    if (time) sectionUpdatedAt[section] = time;
    else if (snapshot[section] !== null && snapshot[section] !== undefined) {
      sectionUpdatedAt[section] = T0;
    }
  }
  const latest = Object.values(sectionUpdatedAt)
    .filter((time): time is string => typeof time === "string")
    .sort()
    .at(-1);
  return {
    ...(snapshot as unknown as AccountDataSnapshot),
    sectionUpdatedAt,
    updatedAt: latest ?? T0,
  };
}

describe("section merge rules", () => {
  function plan(overrides: Record<string, unknown> = {}) {
    return planSectionSync({
      serverPresent: true,
      serverUpdatedAt: T0,
      sameContent: false,
      localRaw: JSON.stringify(SAVED_B),
      meta: null,
      allowLocalDelete: false,
      now: NOW,
      ...overrides,
    });
  }

  it("takes the server copy when nothing changed locally", () => {
    expect(plan({ localRaw: null })).toEqual({
      kind: "adopt-server",
      meta: cleanSectionMeta(T0),
    });
    // A browser with no sync record yet also starts from the server copy.
    expect(plan({ meta: cleanSectionMeta(T1) })).toEqual({
      kind: "adopt-server",
      meta: cleanSectionMeta(T0),
    });
    // Same text on both sides needs no write and no save.
    expect(
      plan({ sameContent: true, localRaw: JSON.stringify(SAVED_A) }),
    ).toEqual({ kind: "none", meta: cleanSectionMeta(T0) });
  });

  it("saves a local edit when the server did not change", () => {
    const meta = editedSectionMeta(cleanSectionMeta(T0), T1, false);
    expect(plan({ meta, localRaw: JSON.stringify(SAVED_B) })).toEqual({
      kind: "push-local",
      meta,
      deleted: false,
    });
  });

  it("keeps the later edit when both sides changed", () => {
    const serverTime = "2026-12-28T12:05:00.000Z";
    const localMeta = editedSectionMeta(cleanSectionMeta(T0), NOW, false);
    // Server edit is later than the local edit: the server copy wins.
    expect(
      plan({
        serverUpdatedAt: serverTime,
        meta: localMeta,
        localRaw: JSON.stringify(SAVED_B),
      }),
    ).toEqual({ kind: "adopt-server", meta: cleanSectionMeta(serverTime) });
    // Local edit is later than the server edit: the local copy is saved on
    // top of the server's new change time.
    expect(
      plan({
        serverUpdatedAt: T1,
        meta: localMeta,
        localRaw: JSON.stringify(SAVED_B),
      }),
    ).toEqual({
      kind: "push-local",
      meta: { ...localMeta, serverUpdatedAt: T1 },
      deleted: false,
    });
  });

  it("sends a local clear as a tombstone and honors a later server clear", () => {
    const tombstone = editedSectionMeta(cleanSectionMeta(T0), T1, true);
    expect(
      plan({
        localRaw: null,
        meta: tombstone,
        allowLocalDelete: true,
      }),
    ).toEqual({ kind: "push-local", meta: tombstone, deleted: true });

    // The server was cleared later than the local clear began.
    const serverClearedLater = "2026-12-28T11:30:00.000Z";
    expect(
      plan({
        serverUpdatedAt: serverClearedLater,
        localRaw: null,
        meta: tombstone,
        allowLocalDelete: true,
      }),
    ).toEqual({
      kind: "adopt-server",
      meta: cleanSectionMeta(serverClearedLater),
    });

    // A local clear made after the server copy keeps its place.
    const laterTombstone = editedSectionMeta(
      cleanSectionMeta(T0),
      "2026-12-28T12:00:00.000Z",
      true,
    );
    expect(
      plan({
        serverUpdatedAt: T1,
        localRaw: null,
        meta: laterTombstone,
        allowLocalDelete: true,
      }),
    ).toEqual({
      kind: "push-local",
      meta: { ...laterTombstone, serverUpdatedAt: T1 },
      deleted: true,
    });
  });

  it("does not let a section that cannot be cleared wipe the server copy", () => {
    const meta = editedSectionMeta(cleanSectionMeta(T0), T1, false);
    expect(
      plan({ localRaw: null, meta, allowLocalDelete: false }),
    ).toEqual({ kind: "adopt-server", meta: cleanSectionMeta(T0) });
  });

  it("removes a local copy when the server copy was cleared later", () => {
    expect(
      plan({
        serverPresent: false,
        serverUpdatedAt: T1,
        localRaw: JSON.stringify(SAVED_A),
        meta: cleanSectionMeta(T0),
        allowLocalDelete: true,
      }),
    ).toEqual({ kind: "remove-local", meta: cleanSectionMeta(T1, true) });

    // A clean local copy with no sync record follows the server tombstone too.
    expect(
      plan({
        serverPresent: false,
        serverUpdatedAt: T1,
        localRaw: JSON.stringify(SAVED_A),
        meta: null,
        allowLocalDelete: true,
      }),
    ).toEqual({ kind: "remove-local", meta: cleanSectionMeta(T1, true) });

    // A local edit made after the server clear is saved instead.
    const localLater = editedSectionMeta(
      cleanSectionMeta(T0),
      "2026-12-28T12:00:00.000Z",
      false,
    );
    expect(
      plan({
        serverPresent: false,
        serverUpdatedAt: T1,
        localRaw: JSON.stringify(SAVED_B),
        meta: localLater,
        allowLocalDelete: true,
      }),
    ).toEqual({
      kind: "push-local",
      meta: { ...localLater, serverUpdatedAt: T1 },
      deleted: false,
    });

    // An older local edit loses to the server clear.
    const localEarlier = editedSectionMeta(
      cleanSectionMeta(T0),
      "2026-12-28T10:30:00.000Z",
      false,
    );
    expect(
      plan({
        serverPresent: false,
        serverUpdatedAt: T1,
        localRaw: JSON.stringify(SAVED_B),
        meta: localEarlier,
        allowLocalDelete: true,
      }),
    ).toEqual({ kind: "remove-local", meta: cleanSectionMeta(T1, true) });
  });

  it("seeds the server when it has never saved the section", () => {
    expect(
      plan({
        serverPresent: false,
        serverUpdatedAt: null,
        localRaw: JSON.stringify(SAVED_A),
        meta: null,
        allowLocalDelete: true,
      }),
    ).toEqual({
      kind: "push-local",
      meta: editedSectionMeta(null, NOW, false),
      deleted: false,
    });
    // A non-nullable section starts from its default.
    expect(
      plan({
        serverPresent: false,
        serverUpdatedAt: null,
        localRaw: null,
        meta: null,
        allowLocalDelete: false,
      }),
    ).toEqual({
      kind: "push-local",
      meta: editedSectionMeta(null, NOW, false),
      deleted: false,
    });
    // A nullable section stays unset until the athlete saves something.
    expect(
      plan({
        serverPresent: false,
        serverUpdatedAt: null,
        localRaw: null,
        meta: null,
        allowLocalDelete: true,
      }),
    ).toEqual({ kind: "none", meta: null });
  });

  it("agrees when both sides are empty", () => {
    const meta = editedSectionMeta(null, T1, true);
    expect(
      plan({
        serverPresent: false,
        serverUpdatedAt: null,
        localRaw: null,
        meta,
        allowLocalDelete: true,
      }),
    ).toEqual({
      kind: "none",
      meta: {
        editedAt: T1,
        serverUpdatedAt: null,
        deleted: true,
        dirty: false,
      },
    });
    expect(
      plan({
        serverPresent: false,
        serverUpdatedAt: T1,
        localRaw: null,
        meta: cleanSectionMeta(T0, true),
        allowLocalDelete: true,
      }),
    ).toEqual({ kind: "none", meta: cleanSectionMeta(T1, true) });
  });

  it("re-seeds content that came back after a delete mark", () => {
    const cleared = editedSectionMeta(cleanSectionMeta(T1), T2, true);
    expect(
      plan({
        serverPresent: false,
        serverUpdatedAt: T1,
        localRaw: JSON.stringify(SAVED_B),
        meta: cleared,
        allowLocalDelete: true,
      }),
    ).toEqual({
      kind: "push-local",
      meta: editedSectionMeta(cleared, NOW, false),
      deleted: false,
    });
    expect(
      plan({
        serverPresent: true,
        serverUpdatedAt: T1,
        localRaw: JSON.stringify(SAVED_B),
        meta: cleared,
        allowLocalDelete: true,
      }),
    ).toEqual({
      kind: "push-local",
      meta: { ...cleared, deleted: false },
      deleted: false,
    });
  });

  it("compares edit times safely", () => {
    expect(localEditIsNewer(T1, T0)).toBe(true);
    expect(localEditIsNewer(T0, T1)).toBe(false);
    expect(localEditIsNewer(T0, T0)).toBe(false);
    expect(localEditIsNewer(T0, null)).toBe(true);
    expect(localEditIsNewer(null, T0)).toBe(false);
    expect(localEditIsNewer("not-a-time", T0)).toBe(false);
  });

  it("keeps the sync record for one account only and rejects bad records", () => {
    const meta = {
      accountId: ACCOUNT_ID,
      sections: {
        savedActivities: editedSectionMeta(cleanSectionMeta(T0), T1, false),
        annualPlan: editedSectionMeta(cleanSectionMeta(T0), T1, true),
      },
    };
    const raw = serializeAccountSyncMeta(meta);
    expect(parseAccountSyncMeta(raw, ACCOUNT_ID)).toEqual(meta);
    expect(parseAccountSyncMeta(raw, "another-account")).toEqual({
      accountId: "another-account",
      sections: {},
    });
    expect(parseAccountSyncMeta("not json", ACCOUNT_ID).sections).toEqual({});
    expect(parseAccountSyncMeta(null, ACCOUNT_ID).sections).toEqual({});
    const partial = parseAccountSyncMeta(
      JSON.stringify({
        accountId: ACCOUNT_ID,
        sections: {
          savedActivities: {
            editedAt: T1,
            serverUpdatedAt: T0,
            deleted: "yes",
            dirty: 1,
          },
          unknownSection: { dirty: true },
        },
      }),
      ACCOUNT_ID,
    );
    expect(partial.sections.savedActivities).toEqual({
      editedAt: T1,
      serverUpdatedAt: T0,
      deleted: false,
      dirty: false,
    });
    expect(
      (partial.sections as Record<string, unknown>).unknownSection,
    ).toBeUndefined();
  });
});

function createHarness(
  options: {
    server?: AccountDataSnapshot;
    initialSnapshot?: AccountDataSnapshot | null;
    useInitial?: boolean;
    storage?: Record<string, string>;
    now?: string;
  } = {},
) {
  const storage = new Map<string, string>(Object.entries(options.storage ?? {}));
  let server = options.server ?? defaultsSnapshot();
  const listeners = new Set<(section: AccountDataSection) => void>();
  const events: AccountDataSection[] = [];
  const states: AccountSyncState[] = [];
  const puts: PutAccountSectionInput[] = [];
  let suspended = false;
  let fetchError: unknown = null;
  let putError: unknown = null;
  let failOnce: unknown = null;
  const savedAtQueue: string[] = [];
  let putGate: { promise: Promise<void>; release: () => void } | null = null;
  let nextSavedAt = T1;
  let clock = options.now ?? NOW;
  let fetchCount = 0;

  const env: AccountSyncEnvironment = {
    accountId: ACCOUNT_ID,
    initialSnapshot: options.useInitial ? options.initialSnapshot : undefined,
    now: () => clock,
    readLocal: (key) => storage.get(key) ?? null,
    writeLocal: (key, raw) => {
      if (raw === null) storage.delete(key);
      else storage.set(key, raw);
    },
    dispatchLocalChange: (section) => {
      events.push(section);
      for (const listener of [...listeners]) listener(section);
    },
    subscribeLocalChanges: (handler) => {
      listeners.add(handler);
      return () => {
        listeners.delete(handler);
      };
    },
    isSuspended: () => suspended,
    fetchSnapshot: async () => {
      fetchCount += 1;
      if (fetchError) throw fetchError;
      return structuredClone(server);
    },
    putSection: async (input) => {
      puts.push(input);
      const gate = putGate;
      if (gate) await gate.promise;
      if (failOnce) {
        const error = failOnce;
        failOnce = null;
        throw error;
      }
      if (putError) throw putError;
      return { updatedAt: savedAtQueue.shift() ?? nextSavedAt };
    },
    setTimer: (handler, delayMs) => setTimeout(handler, delayMs),
    clearTimer: (handle) => clearTimeout(handle as ReturnType<typeof setTimeout>),
    onState: (state) => {
      states.push(state);
    },
    pushDelayMs: 1_200,
  };

  const engine = new AccountSyncEngine(env);

  const readStored = (section: AccountDataSection): string | null =>
    storage.get(ACCOUNT_SYNC_STORAGE_KEYS[section]) ?? null;
  const readSection = (section: AccountDataSection): unknown =>
    readStored(section) === null
      ? null
      : JSON.parse(readStored(section) as string);
  const readMeta = () =>
    parseAccountSyncMeta(
      storage.get(ACCOUNT_SYNC_META_STORAGE_KEY) ?? null,
      ACCOUNT_ID,
    );
  const notify = (section: AccountDataSection) => {
    for (const listener of [...listeners]) listener(section);
  };
  const changeSection = (section: AccountDataSection, value: unknown | null) => {
    const key = ACCOUNT_SYNC_STORAGE_KEYS[section];
    if (value === null) storage.delete(key);
    else storage.set(key, serializeSectionValue(section, value));
    notify(section);
  };
  const flush = async (ms = 0) => {
    await vi.advanceTimersByTimeAsync(ms);
  };

  return {
    engine,
    env,
    storage,
    events,
    states,
    puts,
    readStored,
    readSection,
    readMeta,
    notify,
    changeSection,
    flush,
    start: async () => {
      engine.start();
      await flush(0);
    },
    setServer: (snapshot: AccountDataSnapshot) => {
      server = snapshot;
    },
    setClock: (iso: string) => {
      clock = iso;
    },
    setNextSavedAt: (iso: string) => {
      nextSavedAt = iso;
    },
    queueSavedAt: (...times: string[]) => {
      savedAtQueue.push(...times);
    },
    setFetchError: (error: unknown) => {
      fetchError = error;
    },
    setPutError: (error: unknown) => {
      putError = error;
    },
    failNextPut: (error: unknown) => {
      failOnce = error;
    },
    setSuspended: (value: boolean) => {
      suspended = value;
    },
    fetchCount: () => fetchCount,
    holdPuts: () => {
      let release!: () => void;
      const promise = new Promise<void>((resolve) => {
        release = resolve;
      });
      putGate = { promise, release };
      return {
        release: () => {
          putGate = null;
          release();
        },
      };
    },
  };
}

beforeEach(() => {
  vi.useFakeTimers();
});

afterEach(() => {
  vi.useRealTimers();
});

describe("account sync engine", () => {
  it("loads the server copy on first load and writes it to local storage", async () => {
    const server = defaultsSnapshot({ savedActivities: [SAVED_A] });
    const harness = createHarness({ server });
    await harness.start();

    expect(harness.fetchCount()).toBe(1);
    expect(harness.engine.getState()).toMatchObject({
      hydrated: true,
      loading: false,
      loadFailed: false,
      status: "saved",
      lastSyncedAt: T0,
      error: null,
    });
    expect(harness.readSection("savedActivities")).toEqual([SAVED_A]);
    expect(harness.readSection("settings")).toEqual(DEFAULT_PREFERENCES);
    expect(harness.events).toContain("savedActivities");
    expect(harness.puts).toEqual([]);
    expect(harness.readMeta().sections.savedActivities).toEqual({
      editedAt: T0,
      serverUpdatedAt: T0,
      deleted: false,
      dirty: false,
    });
  });

  it("uses a preloaded server copy without fetching it again", async () => {
    const initial = defaultsSnapshot({ savedActivities: [SAVED_A] });
    const harness = createHarness({ useInitial: true, initialSnapshot: initial });
    await harness.start();

    expect(harness.fetchCount()).toBe(0);
    expect(harness.engine.getState()).toMatchObject({
      hydrated: true,
      loading: false,
      status: "saved",
    });
    expect(harness.readSection("savedActivities")).toEqual([SAVED_A]);
  });

  it("keeps this device's account mode when server settings load", async () => {
    const server = defaultsSnapshot({
      settings: { ...DEFAULT_PREFERENCES, theme: "light" },
    });
    const localSettings = {
      ...DEFAULT_PREFERENCES,
      theme: "dark",
      accountMode: "coach",
    };
    const harness = createHarness({
      server,
      storage: {
        [ACCOUNT_SYNC_STORAGE_KEYS.settings]: JSON.stringify(localSettings),
      },
    });
    await harness.start();

    const stored = harness.readSection("settings") as typeof localSettings;
    expect(stored.theme).toBe("light");
    expect(stored.accountMode).toBe("coach");
    expect(stored).toEqual(
      mergeSyncedSettings(server.settings, JSON.stringify(localSettings)),
    );
    expect(harness.puts).toEqual([]);
  });

  it("seeds local data that the server has never saved", async () => {
    const server = defaultsSnapshot({ savedActivities: null });
    const harness = createHarness({
      server,
      storage: {
        [ACCOUNT_SYNC_STORAGE_KEYS.savedActivities]: JSON.stringify([SAVED_A]),
      },
    });
    await harness.start();

    expect(harness.puts).toEqual([
      {
        section: "savedActivities",
        value: [SAVED_A],
        baseUpdatedAt: null,
      },
    ]);
    expect(harness.engine.getState()).toMatchObject({
      status: "saved",
      lastSyncedAt: T1,
    });
    expect(harness.readMeta().sections.savedActivities).toEqual(
      cleanSectionMeta(T1),
    );
  });

  it("debounces local edits and saves the latest value with its base time", async () => {
    const server = defaultsSnapshot({ savedActivities: [SAVED_A] });
    const harness = createHarness({ server });
    await harness.start();

    harness.changeSection("savedActivities", [SAVED_B]);
    await harness.flush(600);
    expect(harness.puts).toEqual([]);
    expect(harness.readMeta().sections.savedActivities?.dirty).toBe(true);

    harness.changeSection("savedActivities", [SAVED_C]);
    await harness.flush(1_199);
    expect(harness.puts).toEqual([]);
    await harness.flush(1);

    expect(harness.puts).toEqual([
      {
        section: "savedActivities",
        value: [SAVED_C],
        baseUpdatedAt: T0,
      },
    ]);
    expect(harness.readSection("savedActivities")).toEqual([SAVED_C]);
    expect(harness.engine.getState()).toMatchObject({
      status: "saved",
      error: null,
      lastSyncedAt: T1,
    });
    expect(harness.readMeta().sections.savedActivities).toEqual(
      cleanSectionMeta(T1),
    );
  });

  it("drops a pending save when the athlete undoes the edit", async () => {
    const server = defaultsSnapshot({ savedActivities: [SAVED_A] });
    const harness = createHarness({ server });
    await harness.start();

    harness.changeSection("savedActivities", [SAVED_B]);
    harness.changeSection("savedActivities", [SAVED_A]);
    await harness.flush(5_000);

    expect(harness.puts).toEqual([]);
    expect(harness.readMeta().sections.savedActivities).toEqual(
      cleanSectionMeta(T0),
    );
  });

  it("ignores events that do not change the synced copy", async () => {
    const server = defaultsSnapshot({ savedActivities: [SAVED_A] });
    const harness = createHarness({ server });
    await harness.start();
    harness.events.length = 0;

    harness.notify("savedActivities");
    harness.notify("annualPlan");
    await harness.flush(5_000);

    expect(harness.puts).toEqual([]);
    expect(harness.events).toEqual([]);
  });

  it("takes the server copy when it changed later than the local edit", async () => {
    const server = defaultsSnapshot({ savedActivities: [SAVED_A] });
    const harness = createHarness({ server });
    await harness.start();

    harness.changeSection("savedActivities", [SAVED_B]);
    harness.failNextPut(new ApiClientError(409, "conflict", "Changed elsewhere."));
    harness.setServer(
      defaultsSnapshot(
        { savedActivities: [SAVED_C] },
        { savedActivities: T2 },
      ),
    );
    await harness.flush(1_200);

    expect(harness.puts).toHaveLength(1);
    expect(harness.puts[0]?.baseUpdatedAt).toBe(T0);
    expect(harness.fetchCount()).toBe(2);
    expect(harness.readSection("savedActivities")).toEqual([SAVED_C]);
    expect(harness.readMeta().sections.savedActivities).toEqual(
      cleanSectionMeta(T2),
    );
    expect(harness.engine.getState()).toMatchObject({
      status: "saved",
      error: null,
      lastSyncedAt: T2,
    });
  });

  it("saves the local copy again when the local edit is later than the server's", async () => {
    const server = defaultsSnapshot({ savedActivities: [SAVED_A] });
    const harness = createHarness({ server });
    await harness.start();

    harness.changeSection("savedActivities", [SAVED_B]);
    harness.failNextPut(new ApiClientError(409, "conflict", "Changed elsewhere."));
    harness.setServer(
      defaultsSnapshot(
        { savedActivities: [SAVED_C] },
        { savedActivities: T1 },
      ),
    );
    harness.setNextSavedAt(T2);
    await harness.flush(1_200);
    await harness.flush(10);

    expect(harness.puts).toHaveLength(2);
    expect(harness.puts[1]).toEqual({
      section: "savedActivities",
      value: [SAVED_B],
      baseUpdatedAt: T1,
    });
    expect(harness.readSection("savedActivities")).toEqual([SAVED_B]);
    expect(harness.readMeta().sections.savedActivities).toEqual(
      cleanSectionMeta(T2),
    );
    expect(harness.engine.getState()).toMatchObject({
      status: "saved",
      lastSyncedAt: T2,
    });
  });

  it("sends a local clear as a tombstone and keeps it cleared", async () => {
    const server = defaultsSnapshot(
      { annualPlan: PLAN_DRAFT },
      { annualPlan: T0 },
    );
    const harness = createHarness({ server });
    await harness.start();
    expect(harness.readSection("annualPlan")).toEqual(PLAN_DRAFT);

    harness.changeSection("annualPlan", null);
    await harness.flush(1_200);

    expect(harness.puts).toEqual([
      { section: "annualPlan", value: null, baseUpdatedAt: T0 },
    ]);
    expect(harness.readStored("annualPlan")).toBeNull();
    expect(harness.readMeta().sections.annualPlan).toEqual(
      cleanSectionMeta(T1, true),
    );
    expect(harness.engine.getState().status).toBe("saved");

    // No second save goes out for the cleared section.
    await harness.flush(5_000);
    expect(harness.puts).toHaveLength(1);
  });

  it("sends a clear saved before the page closed on the next load", async () => {
    const server = defaultsSnapshot(
      { annualPlan: PLAN_DRAFT },
      { annualPlan: T0 },
    );
    const meta = {
      accountId: ACCOUNT_ID,
      sections: {
        annualPlan: editedSectionMeta(cleanSectionMeta(T0), T1, true),
      },
    };
    const harness = createHarness({
      server,
      storage: {
        [ACCOUNT_SYNC_META_STORAGE_KEY]: serializeAccountSyncMeta(meta),
      },
    });
    await harness.start();

    expect(harness.puts).toEqual([
      { section: "annualPlan", value: null, baseUpdatedAt: T0 },
    ]);
    expect(harness.readStored("annualPlan")).toBeNull();
  });

  it("removes the local copy when another device cleared the section later", async () => {
    const server = defaultsSnapshot(
      { annualPlan: PLAN_DRAFT },
      { annualPlan: T0 },
    );
    const harness = createHarness({ server });
    await harness.start();
    harness.events.length = 0;

    harness.setServer(
      defaultsSnapshot({ annualPlan: null }, { annualPlan: T2 }),
    );
    harness.engine.retry();
    await harness.flush(0);

    expect(harness.readStored("annualPlan")).toBeNull();
    expect(harness.events).toContain("annualPlan");
    expect(harness.readMeta().sections.annualPlan).toEqual(
      cleanSectionMeta(T2, true),
    );
    expect(harness.puts).toEqual([]);
    expect(harness.engine.getState()).toMatchObject({
      status: "saved",
      lastSyncedAt: T2,
    });
  });

  it("accepts a server clear that is newer than an unsynced local clear", async () => {
    const server = defaultsSnapshot(
      { annualPlan: null },
      { annualPlan: T2 },
    );
    const meta = {
      accountId: ACCOUNT_ID,
      sections: {
        annualPlan: editedSectionMeta(cleanSectionMeta(T0), T1, true),
      },
    };
    const harness = createHarness({
      server,
      storage: {
        [ACCOUNT_SYNC_META_STORAGE_KEY]: serializeAccountSyncMeta(meta),
      },
    });
    await harness.start();

    expect(harness.puts).toEqual([]);
    expect(harness.readStored("annualPlan")).toBeNull();
    expect(harness.readMeta().sections.annualPlan).toEqual({
      editedAt: T1,
      serverUpdatedAt: T2,
      deleted: true,
      dirty: false,
    });
  });

  it("reports a save error, keeps the edit, and saves it on retry", async () => {
    const server = defaultsSnapshot({ savedActivities: [SAVED_A] });
    const harness = createHarness({ server });
    await harness.start();

    harness.changeSection("savedActivities", [SAVED_B]);
    harness.setPutError(new ApiClientError(0, "network", "No connection."));
    await harness.flush(1_200);

    expect(harness.engine.getState()).toMatchObject({
      status: "error",
      error: "No connection.",
    });
    expect(harness.readMeta().sections.savedActivities?.dirty).toBe(true);
    expect(harness.readSection("savedActivities")).toEqual([SAVED_B]);

    harness.setPutError(null);
    harness.engine.retry();
    await harness.flush(0);
    await harness.flush(0);

    expect(harness.puts).toHaveLength(2);
    expect(harness.puts[1]).toEqual({
      section: "savedActivities",
      value: [SAVED_B],
      baseUpdatedAt: T0,
    });
    expect(harness.engine.getState()).toMatchObject({
      status: "saved",
      error: null,
      lastSyncedAt: T1,
    });
    expect(harness.readMeta().sections.savedActivities).toEqual(
      cleanSectionMeta(T1),
    );
  });

  it("retries a failed first load", async () => {
    const harness = createHarness({
      server: defaultsSnapshot({ savedActivities: [SAVED_A] }),
    });
    harness.setFetchError(new Error("offline"));
    await harness.start();

    expect(harness.engine.getState()).toMatchObject({
      loading: false,
      loadFailed: true,
      hydrated: false,
    });
    expect(harness.puts).toEqual([]);
    expect(harness.readSection("savedActivities")).toBeNull();

    harness.setFetchError(null);
    harness.engine.retry();
    await harness.flush(0);

    expect(harness.engine.getState()).toMatchObject({
      loading: false,
      loadFailed: false,
      hydrated: true,
      status: "saved",
    });
    expect(harness.readSection("savedActivities")).toEqual([SAVED_A]);
  });

  it("does not save anything while sync is suspended for sign out", async () => {
    const server = defaultsSnapshot({ savedActivities: [SAVED_A] });
    const harness = createHarness({ server });
    await harness.start();
    const before = harness.readStored("savedActivities");

    harness.setSuspended(true);
    for (const section of ACCOUNT_DATA_SECTIONS) {
      harness.storage.delete(ACCOUNT_SYNC_STORAGE_KEYS[section]);
      harness.notify(section);
    }
    await harness.flush(5_000);

    expect(harness.puts).toEqual([]);
    expect(harness.states.some((state) => state.status === "saving")).toBe(false);
    expect(before).not.toBeNull();
  });

  it("keeps a newer edit that arrives during a save", async () => {
    const server = defaultsSnapshot({ savedActivities: [SAVED_A] });
    const harness = createHarness({ server });
    await harness.start();
    const afterFirstSave = "2026-12-28T12:03:00.000Z";
    const afterSecondSave = "2026-12-28T12:06:00.000Z";
    harness.queueSavedAt(T2, afterSecondSave);

    const gate = harness.holdPuts();
    harness.changeSection("savedActivities", [SAVED_B]);
    await harness.flush(1_200);
    expect(harness.puts).toHaveLength(1);
    expect(harness.engine.getState().status).toBe("saving");

    // The athlete edits again while the first save is still in flight.
    harness.setClock(afterFirstSave);
    harness.changeSection("savedActivities", [SAVED_C]);
    gate.release();
    await harness.flush(0);
    await harness.flush(0);

    expect(harness.puts).toHaveLength(2);
    expect(harness.puts[0]).toEqual({
      section: "savedActivities",
      value: [SAVED_B],
      baseUpdatedAt: T0,
    });
    expect(harness.puts[1]).toEqual({
      section: "savedActivities",
      value: [SAVED_C],
      baseUpdatedAt: T2,
    });
    expect(harness.readSection("savedActivities")).toEqual([SAVED_C]);
    expect(harness.readMeta().sections.savedActivities).toEqual(
      cleanSectionMeta(afterSecondSave),
    );
    expect(harness.engine.getState()).toMatchObject({
      status: "saved",
      lastSyncedAt: afterSecondSave,
    });
  });

  it("sends nothing on a reload when local copies match the server", async () => {
    const server = defaultsSnapshot({ savedActivities: [SAVED_A] });
    const first = createHarness({ server });
    await first.start();
    first.engine.stop();

    const second = createHarness({
      server,
      storage: Object.fromEntries(first.storage.entries()),
    });
    await second.start();

    expect(second.puts).toEqual([]);
    expect(second.events).toEqual([]);
    expect(second.engine.getState().status).toBe("saved");
  });

  it("saves an offline edit from a previous session when it is still the latest", async () => {
    const server = defaultsSnapshot({ savedActivities: [SAVED_A] });
    const meta = {
      accountId: ACCOUNT_ID,
      sections: {
        savedActivities: editedSectionMeta(cleanSectionMeta(T0), T1, false),
      },
    };
    const harness = createHarness({
      server,
      storage: {
        [ACCOUNT_SYNC_STORAGE_KEYS.savedActivities]: JSON.stringify([SAVED_B]),
        [ACCOUNT_SYNC_META_STORAGE_KEY]: serializeAccountSyncMeta(meta),
      },
    });
    await harness.start();

    expect(harness.puts).toEqual([
      {
        section: "savedActivities",
        value: [SAVED_B],
        baseUpdatedAt: T0,
      },
    ]);
    expect(harness.readSection("savedActivities")).toEqual([SAVED_B]);
    expect(harness.readMeta().sections.savedActivities).toEqual(
      cleanSectionMeta(T1),
    );
  });

  it("adopts the server copy over an older offline edit from a previous session", async () => {
    const server = defaultsSnapshot(
      { savedActivities: [SAVED_C] },
      { savedActivities: T2 },
    );
    const meta = {
      accountId: ACCOUNT_ID,
      sections: {
        savedActivities: editedSectionMeta(cleanSectionMeta(T0), T1, false),
      },
    };
    const harness = createHarness({
      server,
      storage: {
        [ACCOUNT_SYNC_STORAGE_KEYS.savedActivities]: JSON.stringify([SAVED_B]),
        [ACCOUNT_SYNC_META_STORAGE_KEY]: serializeAccountSyncMeta(meta),
      },
    });
    await harness.start();

    expect(harness.puts).toEqual([]);
    expect(harness.readSection("savedActivities")).toEqual([SAVED_C]);
    expect(harness.readMeta().sections.savedActivities).toEqual(
      cleanSectionMeta(T2),
    );
  });

  it("ignores local events after stop", async () => {
    const server = defaultsSnapshot({ savedActivities: [SAVED_A] });
    const harness = createHarness({ server });
    await harness.start();
    harness.engine.stop();

    harness.changeSection("savedActivities", [SAVED_B]);
    await harness.flush(5_000);

    expect(harness.puts).toEqual([]);
  });
});

describe("section meta helpers used by the engine", () => {
  it("builds clean and edited records with the right base time", () => {
    const meta: SectionSyncMeta = editedSectionMeta(
      cleanSectionMeta(T0),
      T1,
      false,
    );
    expect(meta).toEqual({
      editedAt: T1,
      serverUpdatedAt: T0,
      deleted: false,
      dirty: true,
    });
    expect(editedSectionMeta(null, T1, true)).toEqual({
      editedAt: T1,
      serverUpdatedAt: null,
      deleted: true,
      dirty: true,
    });
    expect(cleanSectionMeta(null, true)).toEqual({
      editedAt: null,
      serverUpdatedAt: null,
      deleted: true,
      dirty: false,
    });
  });
});

import {
  ACCOUNT_DATA_SECTIONS,
  sectionAllowsDelete,
  type AccountDataSection,
  type AccountDataSnapshot,
} from "@/lib/account/data";
import { ACCOUNT_SYNC_STORAGE_KEYS, mergeSyncedSettings } from "@/lib/account/local";
import {
  defaultSectionValue,
  readSectionValue,
  serializeSectionValue,
} from "@/lib/account/section-codec";
import {
  ACCOUNT_SYNC_META_STORAGE_KEY,
  cleanSectionMeta,
  editedSectionMeta,
  parseAccountSyncMeta,
  planSectionSync,
  serializeAccountSyncMeta,
  type AccountSyncMeta,
  type SectionSyncMeta,
} from "@/lib/account/sync";
import { ApiClientError } from "@/lib/api-client";

export type AccountSyncStatus = "idle" | "saving" | "saved" | "error";

export type AccountSyncState = {
  status: AccountSyncStatus;
  error: string | null;
  /** Server time of the last section this browser saved or loaded. */
  lastSyncedAt: string | null;
  loading: boolean;
  loadFailed: boolean;
  /** True once the account copy has been merged with this device. */
  hydrated: boolean;
};

export const INITIAL_ACCOUNT_SYNC_STATE: AccountSyncState = {
  status: "idle",
  error: null,
  lastSyncedAt: null,
  loading: false,
  loadFailed: false,
  hydrated: false,
};

const SAVE_ERROR_MESSAGE = "Could not save to your account. Try again.";
const SYNC_ERROR_MESSAGE = "Could not sync your account data. Try again.";

export type PutAccountSectionInput = {
  section: AccountDataSection;
  value: unknown;
  /** Server time of the copy this change is based on, or null for none. */
  baseUpdatedAt: string | null;
};

/**
 * Everything the sync engine needs from the browser and the network. Tests
 * pass small fakes; the provider wires it to localStorage, window events, and
 * `/api/account/data`.
 */
export type AccountSyncEnvironment = {
  accountId: string;
  /**
   * Server copy rendered with the page. Undefined means fetch it in start().
   * Null means the page has nothing to sync (demo or no store).
   */
  initialSnapshot?: AccountDataSnapshot | null;
  now: () => string;
  readLocal: (key: string) => string | null;
  /** Save text to local storage, or remove the key when raw is null. */
  writeLocal: (key: string, raw: string | null) => void;
  /** Tell this tab that a section changed, so hooks read it again. */
  dispatchLocalChange: (section: AccountDataSection) => void;
  /** Calls the handler when a section changes on this device or another tab. */
  subscribeLocalChanges: (handler: (section: AccountDataSection) => void) => () => void;
  isSuspended: () => boolean;
  fetchSnapshot: () => Promise<AccountDataSnapshot>;
  putSection: (input: PutAccountSectionInput) => Promise<{ updatedAt: string }>;
  setTimer: (handler: () => void, delayMs: number) => unknown;
  clearTimer: (handle: unknown) => void;
  onState: (state: AccountSyncState) => void;
  /** Pause before saving one section after it changes. */
  pushDelayMs?: number;
};

function sameState(a: AccountSyncState, b: AccountSyncState): boolean {
  return (
    a.status === b.status &&
    a.error === b.error &&
    a.lastSyncedAt === b.lastSyncedAt &&
    a.loading === b.loading &&
    a.loadFailed === b.loadFailed &&
    a.hydrated === b.hydrated
  );
}

/**
 * Keeps every synced section in step with the signed-in account.
 *
 * On load or refresh each section is merged on its own using its server
 * change time and this device's unsynced change time. Local edits save after
 * a short pause and carry the server time they were based on; if another
 * device saved first, the server answers with a conflict, this engine pulls
 * the latest copy, and the later edit wins. Cleared sections are sent as null
 * and kept as clean tombstones so older copies cannot restore them.
 */
export class AccountSyncEngine {
  private readonly env: AccountSyncEnvironment;
  private readonly pushDelayMs: number;
  private meta: AccountSyncMeta;
  private state: AccountSyncState;
  /** Sections whose local storage is being written from the server copy. */
  private readonly applying = new Set<AccountDataSection>();
  /** Sections with a save in flight, and edits that arrived during the save. */
  private readonly pushing = new Set<AccountDataSection>();
  private readonly pushAgain = new Set<AccountDataSection>();
  /** Last local text that matched the server copy, for skipping no-op events. */
  private readonly knownLocal = new Map<AccountDataSection, string | null>();
  private readonly timers = new Map<AccountDataSection, unknown>();
  private unsubscribe: (() => void) | null = null;
  private hydrated = false;
  private started = false;
  private stopped = false;
  private pending = 0;

  constructor(env: AccountSyncEnvironment) {
    this.env = env;
    this.pushDelayMs = env.pushDelayMs ?? 1_200;
    this.meta = parseAccountSyncMeta(
      env.readLocal(ACCOUNT_SYNC_META_STORAGE_KEY),
      env.accountId,
    );
    const fetchOnStart = env.initialSnapshot === undefined;
    this.state = {
      ...INITIAL_ACCOUNT_SYNC_STATE,
      loading: fetchOnStart,
      lastSyncedAt: env.initialSnapshot?.updatedAt ?? null,
    };
  }

  getState(): AccountSyncState {
    return this.state;
  }

  start(): void {
    if (this.started || this.stopped) return;
    this.started = true;
    this.unsubscribe = this.env.subscribeLocalChanges((section) => {
      this.handleLocalChange(section);
    });
    const initial = this.env.initialSnapshot;
    if (initial === undefined) {
      this.load();
      return;
    }
    if (initial === null) {
      this.updateState({ loading: false });
      return;
    }
    this.hydrate(initial);
  }

  stop(): void {
    this.stopped = true;
    this.unsubscribe?.();
    this.unsubscribe = null;
    for (const timer of this.timers.values()) this.env.clearTimer(timer);
    this.timers.clear();
  }

  /** Pull the latest account copy, merge every section, and save local changes. */
  retry(): void {
    if (this.stopped) return;
    if (!this.hydrated) {
      if (this.state.loading) return;
      this.load();
      return;
    }
    void this.refresh();
  }

  private updateState(patch: Partial<AccountSyncState>): void {
    if (this.stopped) return;
    const next = { ...this.state, ...patch };
    if (sameState(this.state, next)) return;
    this.state = next;
    this.env.onState(next);
  }

  private load(): void {
    this.updateState({ loading: true, loadFailed: false });
    void (async () => {
      try {
        const snapshot = await this.env.fetchSnapshot();
        if (this.stopped || this.env.isSuspended()) return;
        this.hydrate(snapshot);
      } catch {
        if (this.stopped || this.env.isSuspended()) return;
        this.updateState({ loading: false, loadFailed: true, hydrated: false });
      }
    })();
  }

  private hydrate(snapshot: AccountDataSnapshot): void {
    this.hydrated = true;
    const pushes = this.applySnapshot(snapshot);
    this.updateState({
      status: pushes.length > 0 ? "saving" : "saved",
      error: null,
      loading: false,
      loadFailed: false,
      hydrated: true,
      lastSyncedAt: snapshot.updatedAt ?? this.state.lastSyncedAt,
    });
    for (const section of pushes) this.schedulePush(section, 0);
  }

  private async refresh(failureMessage?: string): Promise<void> {
    if (this.stopped) return;
    let snapshot: AccountDataSnapshot;
    try {
      snapshot = await this.env.fetchSnapshot();
    } catch {
      if (this.stopped || this.env.isSuspended()) return;
      this.updateState({
        status: "error",
        error: failureMessage ?? SYNC_ERROR_MESSAGE,
      });
      return;
    }
    if (this.stopped || this.env.isSuspended()) return;
    this.hydrated = true;
    const pushes = this.applySnapshot(snapshot);
    this.updateState({
      status: pushes.length > 0 || this.pending > 0 ? "saving" : "saved",
      error: null,
      loading: false,
      loadFailed: false,
      hydrated: true,
      lastSyncedAt: snapshot.updatedAt ?? this.state.lastSyncedAt,
    });
    for (const section of pushes) this.schedulePush(section, 0);
  }

  private persistMeta(): void {
    this.env.writeLocal(
      ACCOUNT_SYNC_META_STORAGE_KEY,
      serializeAccountSyncMeta(this.meta),
    );
  }

  private setSectionMeta(
    section: AccountDataSection,
    meta: SectionSyncMeta | null,
  ): void {
    const existing = this.meta.sections[section];
    if (!meta) {
      if (!existing) return;
      delete this.meta.sections[section];
    } else {
      if (
        existing &&
        existing.editedAt === meta.editedAt &&
        existing.serverUpdatedAt === meta.serverUpdatedAt &&
        existing.deleted === meta.deleted &&
        existing.dirty === meta.dirty
      ) {
        return;
      }
      this.meta.sections[section] = meta;
    }
    this.persistMeta();
  }

  /** Write a server or default value into local storage without echoing it as a local edit. */
  private applyLocal(section: AccountDataSection, raw: string | null): void {
    this.applying.add(section);
    try {
      this.env.writeLocal(ACCOUNT_SYNC_STORAGE_KEYS[section], raw);
      this.env.dispatchLocalChange(section);
    } finally {
      this.applying.delete(section);
    }
  }

  private applySnapshot(snapshot: AccountDataSnapshot): AccountDataSection[] {
    const pushes: AccountDataSection[] = [];
    const now = this.env.now();
    const times = snapshot.sectionUpdatedAt ?? {};
    for (const section of ACCOUNT_DATA_SECTIONS) {
      // A save that is still in flight settles this section on its own.
      if (this.pushing.has(section)) continue;
      const key = ACCOUNT_SYNC_STORAGE_KEYS[section];
      const serverValue = snapshot[section];
      const serverPresent = serverValue !== null && serverValue !== undefined;
      const serverRaw = serverPresent
        ? serializeSectionValue(section, serverValue)
        : null;
      const serverUpdatedAt =
        times[section] ?? (serverPresent ? (snapshot.updatedAt ?? null) : null);
      const localRaw = this.env.readLocal(key);
      const currentMeta = this.meta.sections[section] ?? null;
      // The account mode is picked per device, so it stays with this browser
      // while the other settings follow the account.
      const mergedSettingsRaw =
        section === "settings" && serverPresent && localRaw !== null
          ? serializeSectionValue(
              section,
              mergeSyncedSettings(serverValue, localRaw),
            )
          : serverRaw;
      const sameContent =
        localRaw !== null &&
        mergedSettingsRaw !== null &&
        localRaw === mergedSettingsRaw;
      const plan = planSectionSync({
        serverPresent,
        serverUpdatedAt,
        sameContent,
        localRaw,
        meta: currentMeta,
        allowLocalDelete: sectionAllowsDelete(section),
        now,
      });
      switch (plan.kind) {
        case "none":
          this.setSectionMeta(section, plan.meta);
          this.knownLocal.set(section, localRaw);
          break;
        case "adopt-server": {
          const rawToWrite =
            section === "settings" && serverPresent
              ? mergedSettingsRaw
              : serverRaw;
          this.setSectionMeta(section, plan.meta);
          this.knownLocal.set(section, rawToWrite);
          if (rawToWrite !== null && localRaw !== rawToWrite) {
            this.applyLocal(section, rawToWrite);
          }
          break;
        }
        case "remove-local":
          this.setSectionMeta(section, plan.meta);
          this.knownLocal.set(section, null);
          if (localRaw !== null) this.applyLocal(section, null);
          break;
        case "push-local": {
          this.setSectionMeta(section, plan.meta);
          let nextLocal = localRaw;
          if (plan.deleted) {
            nextLocal = null;
            if (localRaw !== null) this.applyLocal(section, null);
          } else if (localRaw === null) {
            nextLocal = serializeSectionValue(
              section,
              defaultSectionValue(section),
            );
            this.applyLocal(section, nextLocal);
          }
          this.knownLocal.set(section, nextLocal);
          pushes.push(section);
          break;
        }
      }
    }
    return pushes;
  }

  private handleLocalChange(section: AccountDataSection): void {
    if (this.stopped || !this.hydrated) return;
    if (this.applying.has(section)) return;
    if (this.env.isSuspended()) return;
    const raw = this.env.readLocal(ACCOUNT_SYNC_STORAGE_KEYS[section]);
    const currentMeta = this.meta.sections[section] ?? null;
    if (this.knownLocal.has(section) && this.knownLocal.get(section) === raw) {
      // Back to the synced copy: drop any pending save.
      if (currentMeta?.dirty) {
        this.cancelTimer(section);
        this.setSectionMeta(
          section,
          cleanSectionMeta(
            currentMeta.serverUpdatedAt,
            raw === null && sectionAllowsDelete(section),
          ),
        );
      }
      return;
    }
    if (raw === null) {
      if (!sectionAllowsDelete(section)) return;
      if (currentMeta && !currentMeta.dirty && currentMeta.deleted) return;
      this.setSectionMeta(
        section,
        editedSectionMeta(currentMeta, this.env.now(), true),
      );
      this.schedulePush(section, this.pushDelayMs);
      return;
    }
    this.setSectionMeta(
      section,
      editedSectionMeta(currentMeta, this.env.now(), false),
    );
    this.schedulePush(section, this.pushDelayMs);
  }

  private cancelTimer(section: AccountDataSection): void {
    const existing = this.timers.get(section);
    if (existing !== undefined) {
      this.env.clearTimer(existing);
      this.timers.delete(section);
    }
  }

  private schedulePush(section: AccountDataSection, delayMs: number): void {
    this.cancelTimer(section);
    const handle = this.env.setTimer(() => {
      this.timers.delete(section);
      void this.pushSection(section);
    }, delayMs);
    this.timers.set(section, handle);
  }

  private async pushSection(section: AccountDataSection): Promise<void> {
    if (this.stopped || !this.hydrated || this.env.isSuspended()) return;
    if (this.pushing.has(section)) {
      this.pushAgain.add(section);
      return;
    }
    const meta = this.meta.sections[section];
    if (!meta?.dirty) return;

    const allowDelete = sectionAllowsDelete(section);
    const localRaw = this.env.readLocal(ACCOUNT_SYNC_STORAGE_KEYS[section]);
    let value: unknown;
    let deleted = false;
    if (meta.deleted || localRaw === null) {
      if (allowDelete) {
        // A cleared section is saved as null (tombstone with a newer time).
        value = null;
        deleted = true;
      } else {
        // This section cannot be empty; put its default back.
        value = defaultSectionValue(section);
      }
    } else {
      value = readSectionValue(section, localRaw);
    }
    const sentLocalRaw = deleted ? null : localRaw;
    const sentEditedAt = meta.editedAt;
    const baseUpdatedAt = meta.serverUpdatedAt;

    this.pushing.add(section);
    this.pending += 1;
    this.updateState({ status: "saving", error: null });
    try {
      const result = await this.env.putSection({
        section,
        value,
        baseUpdatedAt,
      });
      if (this.stopped || this.env.isSuspended()) return;
      this.pending = Math.max(0, this.pending - 1);
      const current = this.meta.sections[section];
      if (current && current.editedAt === sentEditedAt && current.dirty) {
        // No newer edit during the save: the local copy is now clean.
        this.setSectionMeta(section, {
          editedAt: result.updatedAt,
          serverUpdatedAt: result.updatedAt,
          deleted,
          dirty: false,
        });
      } else if (current) {
        // A newer local edit arrived during the save: keep it dirty on the
        // new server time so it saves next.
        this.setSectionMeta(section, {
          ...current,
          serverUpdatedAt: result.updatedAt,
        });
        if (!this.pushAgain.has(section)) {
          this.schedulePush(section, 0);
        }
      } else {
        this.setSectionMeta(section, {
          editedAt: result.updatedAt,
          serverUpdatedAt: result.updatedAt,
          deleted,
          dirty: false,
        });
      }
      this.knownLocal.set(section, sentLocalRaw);
      this.updateState({
        lastSyncedAt: result.updatedAt,
        ...(this.pending === 0 ? { status: "saved", error: null } : {}),
      });
    } catch (caught) {
      if (this.stopped || this.env.isSuspended()) return;
      this.pending = Math.max(0, this.pending - 1);
      if (caught instanceof ApiClientError && caught.code === "conflict") {
        // Another device saved first. Pull the latest copy and merge again;
        // the later edit wins. Release the section first so the merge runs.
        this.pushing.delete(section);
        await this.refresh();
        return;
      }
      this.updateState({
        status: "error",
        error:
          caught instanceof ApiClientError ? caught.message : SAVE_ERROR_MESSAGE,
      });
    } finally {
      this.pushing.delete(section);
      if (!this.stopped && this.pushAgain.delete(section)) {
        this.schedulePush(section, 0);
      }
    }
  }
}


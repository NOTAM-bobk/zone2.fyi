import {
  ACCOUNT_DATA_SECTIONS,
  type AccountDataSection,
} from "@/lib/account/data";

/**
 * Client-safe merge rules for account sync.
 *
 * Every synced section carries the time it last changed on this device and
 * the server time of the copy it was based on. When a browser loads the
 * account, each section is compared on its own:
 *
 * - No local change: the server copy is taken (and replaces the device copy).
 * - Local change, server unchanged: the local copy is saved.
 * - Both changed: the later edit wins. Ties go to the server.
 * - A clear (delete) is stored as null with a newer time, which acts as a
 *   tombstone so an older copy on another device cannot bring the data back.
 */

export const ACCOUNT_SYNC_META_STORAGE_KEY = "mytempo:account-sync-meta:v1";

export type SectionSyncMeta = {
  /** When the local content last changed on this device. */
  editedAt: string | null;
  /** Server change time of the version this browser last synced. */
  serverUpdatedAt: string | null;
  /** Local content is cleared and may still need a delete sent to the server. */
  deleted: boolean;
  /** True while local changes wait to reach the server. */
  dirty: boolean;
};

export type AccountSyncMeta = {
  accountId: string;
  sections: Partial<Record<AccountDataSection, SectionSyncMeta>>;
};

export function emptyAccountSyncMeta(accountId: string): AccountSyncMeta {
  return { accountId, sections: {} };
}

function isTimeText(value: unknown): value is string {
  return typeof value === "string" && value.length > 0 && value.length <= 64;
}

/** Read the sync record for one account. Other accounts' records are ignored. */
export function parseAccountSyncMeta(
  raw: string | null,
  accountId: string,
): AccountSyncMeta {
  const empty = emptyAccountSyncMeta(accountId);
  if (!raw || !accountId) return empty;
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return empty;
  }
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
    return empty;
  }
  const record = parsed as { accountId?: unknown; sections?: unknown };
  if (record.accountId !== accountId) return empty;
  if (
    !record.sections ||
    typeof record.sections !== "object" ||
    Array.isArray(record.sections)
  ) {
    return empty;
  }
  const source = record.sections as Record<string, unknown>;
  const sections: Partial<Record<AccountDataSection, SectionSyncMeta>> = {};
  for (const section of ACCOUNT_DATA_SECTIONS) {
    const item = source[section];
    if (!item || typeof item !== "object" || Array.isArray(item)) continue;
    const value = item as Record<string, unknown>;
    sections[section] = {
      editedAt: isTimeText(value.editedAt) ? value.editedAt : null,
      serverUpdatedAt: isTimeText(value.serverUpdatedAt)
        ? value.serverUpdatedAt
        : null,
      deleted: value.deleted === true,
      dirty: value.dirty === true,
    };
  }
  return { accountId, sections };
}

export function serializeAccountSyncMeta(meta: AccountSyncMeta): string {
  const sections: Partial<Record<AccountDataSection, SectionSyncMeta>> = {};
  for (const section of ACCOUNT_DATA_SECTIONS) {
    const item = meta.sections[section];
    if (item) sections[section] = item;
  }
  return JSON.stringify({ accountId: meta.accountId, sections });
}

function toMs(value: string | null | undefined): number | null {
  if (!value) return null;
  const ms = Date.parse(value);
  return Number.isFinite(ms) ? ms : null;
}

/** True when a local edit happened after the server's copy changed. */
export function localEditIsNewer(
  editedAt: string | null,
  serverUpdatedAt: string | null,
): boolean {
  const local = toMs(editedAt);
  const server = toMs(serverUpdatedAt);
  if (local === null) return false;
  if (server === null) return true;
  return local > server;
}

/** A clean record: local and server hold the same version. */
export function cleanSectionMeta(
  serverUpdatedAt: string | null,
  deleted = false,
): SectionSyncMeta {
  return {
    editedAt: serverUpdatedAt,
    serverUpdatedAt,
    deleted,
    dirty: false,
  };
}

/** A record for content the athlete just changed on this device. */
export function editedSectionMeta(
  previous: SectionSyncMeta | null | undefined,
  editedAt: string,
  deleted: boolean,
): SectionSyncMeta {
  return {
    editedAt,
    serverUpdatedAt: previous?.serverUpdatedAt ?? null,
    deleted,
    dirty: true,
  };
}

export type SectionSyncInput = {
  /** True when the server has a saved value for this section. */
  serverPresent: boolean;
  /** When the section last changed on the server, or null if never saved. */
  serverUpdatedAt: string | null;
  /** True when local content already matches the server value. */
  sameContent: boolean;
  /** Local storage text, or null when the key is missing. */
  localRaw: string | null;
  /** This device's sync record for the section, if any. */
  meta: SectionSyncMeta | null;
  /** True for sections that can be cleared (saved as null). */
  allowLocalDelete: boolean;
  /** Current time used to mark a local copy that needs to be saved. */
  now: string;
};

export type SectionSyncPlan =
  /** Nothing to write or send. */
  | { kind: "none"; meta: SectionSyncMeta | null }
  /** Replace the local copy with the server copy. */
  | { kind: "adopt-server"; meta: SectionSyncMeta }
  /** Remove the local copy because the server copy was cleared later. */
  | { kind: "remove-local"; meta: SectionSyncMeta }
  /** Save the local copy (or its clear) to the server. */
  | { kind: "push-local"; meta: SectionSyncMeta; deleted: boolean };

/**
 * Decide what to do with one section when the account copy loads or refreshes.
 * The rules are symmetric across devices, so two devices converge on the same
 * value without a delete coming back from the dead.
 */
export function planSectionSync(input: SectionSyncInput): SectionSyncPlan {
  const {
    serverPresent,
    serverUpdatedAt,
    sameContent,
    localRaw,
    meta,
    allowLocalDelete,
    now,
  } = input;
  const localExists = localRaw !== null;

  if (serverPresent) {
    if (sameContent) {
      return { kind: "none", meta: cleanSectionMeta(serverUpdatedAt, false) };
    }
    if (meta?.dirty) {
      const serverChanged = meta.serverUpdatedAt !== serverUpdatedAt;
      // A newer local edit rebases on the server's latest change time so the
      // next save is accepted instead of conflicting again.
      const rebased = (pending: SectionSyncMeta): SectionSyncMeta =>
        serverChanged ? { ...pending, serverUpdatedAt } : pending;
      if (localExists) {
        // Content exists locally. A delete mark here means the content came back.
        const pending = meta.deleted ? { ...meta, deleted: false } : meta;
        if (!serverChanged || localEditIsNewer(pending.editedAt, serverUpdatedAt)) {
          return { kind: "push-local", meta: rebased(pending), deleted: false };
        }
        return { kind: "adopt-server", meta: cleanSectionMeta(serverUpdatedAt) };
      }
      if (allowLocalDelete) {
        // The section was cleared on this device. Send the clear (tombstone)
        // unless another device saved a later change.
        const pending = meta.deleted ? meta : { ...meta, deleted: true };
        if (!serverChanged || localEditIsNewer(pending.editedAt, serverUpdatedAt)) {
          return { kind: "push-local", meta: rebased(pending), deleted: true };
        }
        return { kind: "adopt-server", meta: cleanSectionMeta(serverUpdatedAt) };
      }
      // Local content vanished for a section that cannot be cleared. Keep the
      // server copy instead of wiping it.
      return { kind: "adopt-server", meta: cleanSectionMeta(serverUpdatedAt) };
    }
    // No unsynced local change: the server copy wins.
    return { kind: "adopt-server", meta: cleanSectionMeta(serverUpdatedAt) };
  }

  // The server has no value: the section was never saved, or it was cleared.
  const serverCleared = serverUpdatedAt !== null;
  if (localExists) {
    if (meta?.dirty) {
      if (meta.deleted) {
        // Content exists again after a delete mark.
        return {
          kind: "push-local",
          meta: editedSectionMeta(meta, now, false),
          deleted: false,
        };
      }
      if (!serverCleared || meta.serverUpdatedAt === serverUpdatedAt) {
        return { kind: "push-local", meta, deleted: false };
      }
      if (localEditIsNewer(meta.editedAt, serverUpdatedAt)) {
        // Keep the local copy and rebase it on the server's latest clear.
        return {
          kind: "push-local",
          meta: { ...meta, serverUpdatedAt },
          deleted: false,
        };
      }
      // The server copy was cleared after this local edit began.
      return { kind: "remove-local", meta: cleanSectionMeta(serverUpdatedAt, true) };
    }
    if (!serverCleared) {
      // First sync of this section: upload what is already on this device.
      return {
        kind: "push-local",
        meta: editedSectionMeta(meta, now, false),
        deleted: false,
      };
    }
    if (meta?.deleted) {
      // The clear was already synced; content came back without an edit event.
      return {
        kind: "push-local",
        meta: editedSectionMeta(meta, now, false),
        deleted: false,
      };
    }
    // Another device cleared this section after this copy was synced.
    return { kind: "remove-local", meta: cleanSectionMeta(serverUpdatedAt, true) };
  }

  // No local content.
  if (meta?.dirty) {
    if (allowLocalDelete) {
      // Delete mark locally and an empty server copy: both sides agree.
      return {
        kind: "none",
        meta: {
          editedAt: meta.editedAt,
          serverUpdatedAt,
          deleted: true,
          dirty: false,
        },
      };
    }
    // This section cannot be cleared; restore its default on the server.
    return {
      kind: "push-local",
      meta: editedSectionMeta(meta, now, false),
      deleted: false,
    };
  }
  if (serverCleared) {
    // Both sides are empty.
    return { kind: "none", meta: cleanSectionMeta(serverUpdatedAt, true) };
  }
  if (allowLocalDelete) {
    // A section that starts empty needs nothing on the server yet.
    return { kind: "none", meta: meta ?? null };
  }
  // A section with a default value starts from that default on the server.
  return {
    kind: "push-local",
    meta: editedSectionMeta(meta, now, false),
    deleted: false,
  };
}

"use client";

import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import {
  ACCOUNT_DATA_SECTIONS,
  type AccountDataSection,
  type AccountDataSnapshot,
} from "@/lib/account/data";
import {
  ACCOUNT_SYNC_EVENTS,
  ACCOUNT_SYNC_STORAGE_KEYS,
  isAccountSyncSuspended,
  resumeAccountSync,
} from "@/lib/account/local";
import type { AccountInfo } from "@/lib/account/rules";
import {
  AccountSyncEngine,
  INITIAL_ACCOUNT_SYNC_STATE,
  type AccountSyncState,
  type AccountSyncStatus as EngineSyncStatus,
} from "@/lib/account/sync-engine";
import { apiJson } from "@/lib/api-client";

export type AccountSyncStatus = EngineSyncStatus | "unavailable";

export type AccountSyncValue = {
  status: AccountSyncStatus;
  error: string | null;
  lastSyncedAt: string | null;
  enabled: boolean;
  loading: boolean;
  loadFailed: boolean;
  /** Pull the latest account copy, merge it, and try pending saves again. */
  retry: () => void;
};

const DEFAULT_SYNC_VALUE: AccountSyncValue = {
  status: "idle",
  error: null,
  lastSyncedAt: null,
  enabled: false,
  loading: false,
  loadFailed: false,
  retry: () => {},
};

const AccountSyncContext = createContext<AccountSyncValue | null>(null);

function subscribeToSections(
  handler: (section: AccountDataSection) => void,
): () => void {
  const detach = ACCOUNT_DATA_SECTIONS.map((section) => {
    const listener = () => handler(section);
    window.addEventListener(ACCOUNT_SYNC_EVENTS[section], listener);
    return () => window.removeEventListener(ACCOUNT_SYNC_EVENTS[section], listener);
  });
  const onStorage = (event: StorageEvent) => {
    if (event.key === null) return;
    for (const section of ACCOUNT_DATA_SECTIONS) {
      if (ACCOUNT_SYNC_STORAGE_KEYS[section] === event.key) {
        handler(section);
        return;
      }
    }
  };
  window.addEventListener("storage", onStorage);
  return () => {
    for (const off of detach) off();
    window.removeEventListener("storage", onStorage);
  };
}

/** State before the engine reports its first update. */
function initialEngineState(
  accountId: string | null,
  initialData: AccountDataSnapshot | null | undefined,
): AccountSyncState {
  if (!accountId || initialData === null) {
    return { ...INITIAL_ACCOUNT_SYNC_STATE };
  }
  if (initialData !== undefined) {
    return {
      ...INITIAL_ACCOUNT_SYNC_STATE,
      status: "saved",
      hydrated: true,
      lastSyncedAt: initialData.updatedAt ?? null,
    };
  }
  return { ...INITIAL_ACCOUNT_SYNC_STATE, loading: true };
}

/**
 * Keeps settings, Progress, Athlete Brain, Automation rules, custom metric
 * formulas, gear, zones, and the other saved training sections in step with
 * the signed-in account's backend copy.
 *
 * Each section merges on its own when the account loads: a local edit that
 * has not reached the server yet is compared with the server change time,
 * and the later edit wins. Cleared sections stay cleared through a newer
 * server time (a tombstone), so an older copy on another device cannot bring
 * them back. Each later local change saves after a short pause.
 */
export function AccountSyncProvider({
  account,
  initialData,
  children,
}: {
  account: AccountInfo | null;
  /**
   * Saved account data from the server. Undefined means it was not preloaded
   * and should load after first paint; null means there is nothing to sync.
   */
  initialData?: AccountDataSnapshot | null;
  children: React.ReactNode;
}) {
  const accountId = account?.id ?? null;
  const [engineSnapshot, setEngineSnapshot] = useState<{
    accountId: string;
    state: AccountSyncState;
  } | null>(null);
  const engineRef = useRef<AccountSyncEngine | null>(null);

  useEffect(() => {
    if (!accountId || initialData === null) return;
    resumeAccountSync();
    const engine = new AccountSyncEngine({
      accountId,
      initialSnapshot: initialData,
      now: () => new Date().toISOString(),
      readLocal: (key) => {
        try {
          return window.localStorage.getItem(key);
        } catch {
          return null;
        }
      },
      writeLocal: (key, raw) => {
        try {
          if (raw === null) window.localStorage.removeItem(key);
          else window.localStorage.setItem(key, raw);
        } catch {
          // Storage can be blocked; the app still runs in memory.
        }
      },
      dispatchLocalChange: (section) => {
        window.dispatchEvent(new Event(ACCOUNT_SYNC_EVENTS[section]));
      },
      subscribeLocalChanges: subscribeToSections,
      isSuspended: isAccountSyncSuspended,
      fetchSnapshot: async () => {
        const response = await apiJson<{
          ok: true;
          data: AccountDataSnapshot;
        }>("/api/account/data");
        return response.data;
      },
      putSection: ({ section, value, baseUpdatedAt }) =>
        apiJson<{ ok: true; updatedAt: string }>("/api/account/data", {
          method: "PUT",
          body: JSON.stringify({ section, data: value, baseUpdatedAt }),
        }),
      setTimer: (handler, delayMs) => window.setTimeout(handler, delayMs),
      clearTimer: (handle) => window.clearTimeout(handle as number),
      onState: (state) => setEngineSnapshot({ accountId, state }),
    });
    engineRef.current = engine;
    engine.start();
    return () => {
      engine.stop();
      if (engineRef.current === engine) engineRef.current = null;
    };
  }, [accountId, initialData]);

  const retry = useCallback(() => {
    engineRef.current?.retry();
  }, []);

  const state =
    engineSnapshot && engineSnapshot.accountId === accountId
      ? engineSnapshot.state
      : initialEngineState(accountId, initialData);
  const loading = Boolean(accountId) && state.loading;
  const available = Boolean(account) && state.hydrated;

  const value = useMemo<AccountSyncValue>(
    () => ({
      status: available
        ? state.status
        : account
          ? loading
            ? "idle"
            : "unavailable"
          : "idle",
      error: state.error,
      lastSyncedAt: state.lastSyncedAt,
      enabled: available,
      loading,
      loadFailed: state.loadFailed,
      retry,
    }),
    [
      account,
      available,
      loading,
      retry,
      state.error,
      state.lastSyncedAt,
      state.loadFailed,
      state.status,
    ],
  );

  return (
    <AccountSyncContext.Provider value={value}>
      {children}
    </AccountSyncContext.Provider>
  );
}

export function useAccountSync(): AccountSyncValue {
  return useContext(AccountSyncContext) ?? DEFAULT_SYNC_VALUE;
}

"use client";

import { useCallback, useSyncExternalStore } from "react";
import type { ActivityStreams } from "@/lib/intervals/types";
import {
  STREAM_OVERRIDE_EVENT,
  STREAM_OVERRIDES_STORAGE_KEY,
  parseStreamOverrides,
  removeStreamOverride,
  resolveEffectiveStreams,
  serializeStreamOverrides,
  upsertStreamOverride,
  type CsvStreamKey,
  type StreamOverride,
} from "@/lib/stream-csv";

const EMPTY_ENTRIES: StreamOverride[] = [];
let cachedRaw: string | null | undefined;
let cachedEntries: StreamOverride[] = EMPTY_ENTRIES;
let storageAvailable = true;
const listeners = new Set<() => void>();

function notify() {
  for (const listener of [...listeners]) listener();
}

function getSnapshot(): StreamOverride[] {
  if (typeof window === "undefined") return EMPTY_ENTRIES;
  let raw: string | null;
  try {
    raw = window.localStorage.getItem(STREAM_OVERRIDES_STORAGE_KEY);
  } catch {
    storageAvailable = false;
    return cachedEntries;
  }
  if (raw !== cachedRaw) {
    cachedRaw = raw;
    cachedEntries = parseStreamOverrides(raw);
  }
  return cachedEntries;
}

function getServerSnapshot(): StreamOverride[] {
  return EMPTY_ENTRIES;
}

function invalidate() {
  cachedRaw = undefined;
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  const onStorage = (event: StorageEvent) => {
    if (event.key !== null && event.key !== STREAM_OVERRIDES_STORAGE_KEY) {
      return;
    }
    invalidate();
    notify();
  };
  const onCustom = () => {
    invalidate();
    notify();
  };
  window.addEventListener("storage", onStorage);
  window.addEventListener(STREAM_OVERRIDE_EVENT, onCustom);
  return () => {
    listeners.delete(listener);
    window.removeEventListener("storage", onStorage);
    window.removeEventListener(STREAM_OVERRIDE_EVENT, onCustom);
  };
}

function write(next: StreamOverride[]): boolean {
  try {
    window.localStorage.setItem(
      STREAM_OVERRIDES_STORAGE_KEY,
      serializeStreamOverrides(next),
    );
    storageAvailable = true;
    cachedRaw = undefined;
    cachedEntries = next;
  } catch {
    storageAvailable = false;
    return false;
  }
  window.dispatchEvent(new Event(STREAM_OVERRIDE_EVENT));
  notify();
  return true;
}

/**
 * Local stream overrides for one activity. Edits stay on this device in
 * localStorage and apply over the provider's stream data when the activity is
 * open. Every hook instance stays in step through one shared store.
 */
export function useStreamOverrides(activityId: string) {
  const entries = useSyncExternalStore(
    subscribe,
    getSnapshot,
    getServerSnapshot,
  );

  const override =
    entries.find((entry) => entry.activityId === activityId) ?? null;

  const saveOverride = useCallback(
    (streams: ActivityStreams, fields: CsvStreamKey[]): boolean => {
      const next: StreamOverride = {
        activityId,
        fields,
        streams,
        updatedAt: new Date().toISOString(),
      };
      return write(upsertStreamOverride(getSnapshot(), next));
    },
    [activityId],
  );

  const clearOverride = useCallback((): boolean => {
    const current = getSnapshot();
    const next = removeStreamOverride(current, activityId);
    if (next.length === current.length) return true;
    return write(next);
  }, [activityId]);

  const effectiveStreams = useCallback(
    (baseStreams: ActivityStreams | null): ActivityStreams | null => {
      const current =
        getSnapshot().find((entry) => entry.activityId === activityId) ?? null;
      return resolveEffectiveStreams(baseStreams, current);
    },
    [activityId],
  );

  return {
    override,
    effectiveStreams,
    saveOverride,
    clearOverride,
    isAvailable: storageAvailable,
  };
}

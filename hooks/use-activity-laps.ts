"use client";

import { useCallback, useSyncExternalStore } from "react";
import {
  ACTIVITY_LAPS_CHANGE_EVENT,
  ACTIVITY_LAPS_STORAGE_KEY,
  acceptDetectedSegment,
  addCustomLap,
  createCustomLapId,
  createEmptyLapsState,
  parseActivityLapsStore,
  removeCustomLap,
  removeDetectedSegment,
  restoreDetectedSegments,
  serializeActivityLapsStore,
  type ActivityLapsState,
  type CustomLap,
} from "@/lib/custom-laps";

let cachedRaw: string | null | undefined;
let cachedStore: Record<string, ActivityLapsState> = {};
let storageUnavailable = false;
const listeners = new Set<() => void>();

function notify() {
  for (const listener of [...listeners]) listener();
}

function getSnapshot(): Record<string, ActivityLapsState> {
  if (storageUnavailable) return cachedStore;
  let raw: string | null;
  try {
    raw = window.localStorage.getItem(ACTIVITY_LAPS_STORAGE_KEY);
  } catch {
    storageUnavailable = true;
    return cachedStore;
  }
  if (raw !== cachedRaw) {
    cachedRaw = raw;
    cachedStore = parseActivityLapsStore(raw);
  }
  return cachedStore;
}

function getServerSnapshot(): Record<string, ActivityLapsState> {
  return cachedStore;
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  const onStorage = (event: StorageEvent) => {
    if (event.key !== null && event.key !== ACTIVITY_LAPS_STORAGE_KEY) return;
    cachedRaw = undefined;
    for (const item of [...listeners]) item();
  };
  const onLocalChange = () => {
    cachedRaw = undefined;
    for (const item of [...listeners]) item();
  };
  window.addEventListener("storage", onStorage);
  window.addEventListener(ACTIVITY_LAPS_CHANGE_EVENT, onLocalChange);
  return () => {
    listeners.delete(listener);
    window.removeEventListener("storage", onStorage);
    window.removeEventListener(ACTIVITY_LAPS_CHANGE_EVENT, onLocalChange);
  };
}

function write(next: Record<string, ActivityLapsState>): void {
  const raw = serializeActivityLapsStore(next);
  cachedStore = next;
  cachedRaw = raw;
  try {
    window.localStorage.setItem(ACTIVITY_LAPS_STORAGE_KEY, raw);
    storageUnavailable = false;
  } catch {
    storageUnavailable = true;
  }
  window.dispatchEvent(new Event(ACTIVITY_LAPS_CHANGE_EVENT));
  notify();
}

function stateFor(store: Record<string, ActivityLapsState>, activityId: string) {
  return store[activityId] ?? createEmptyLapsState();
}

/**
 * Accepted segments, removed segments, and custom laps for one activity.
 * Stored per activity in this browser only.
 */
export function useActivityLaps(activityId: string) {
  const store = useSyncExternalStore(
    subscribe,
    getSnapshot,
    getServerSnapshot,
  );
  const state = stateFor(store, activityId);

  const update = useCallback(
    (change: (current: ActivityLapsState) => ActivityLapsState) => {
      const currentStore = getSnapshot();
      const current = stateFor(currentStore, activityId);
      const next = change(current);
      if (next === current) return false;
      write({ ...currentStore, [activityId]: next });
      return true;
    },
    [activityId],
  );

  const acceptSegment = useCallback(
    (id: string) => {
      update((current) => acceptDetectedSegment(current, id));
    },
    [update],
  );

  const removeSegment = useCallback(
    (id: string) => {
      update((current) => removeDetectedSegment(current, id));
    },
    [update],
  );

  const restoreSegments = useCallback(() => {
    update((current) => restoreDetectedSegments(current));
  }, [update]);

  const addLap = useCallback(
    (lap: { label: string; startIndex: number; endIndex: number }) => {
      return update((current) => {
        const id = createCustomLapId(current.custom.map((item) => item.id));
        return addCustomLap(current, { ...lap, id } satisfies CustomLap);
      });
    },
    [update],
  );

  const removeLap = useCallback(
    (id: string) => {
      update((current) => removeCustomLap(current, id));
    },
    [update],
  );

  const resetLaps = useCallback(() => {
    update(() => createEmptyLapsState());
  }, [update]);

  return {
    state,
    acceptSegment,
    removeSegment,
    restoreSegments,
    addLap,
    removeLap,
    resetLaps,
  };
}

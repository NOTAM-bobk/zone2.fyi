"use client";

import { useCallback, useSyncExternalStore } from "react";
import {
  STREAM_ZONE_EVENT,
  STREAM_ZONE_STORAGE_KEY,
  createStreamZoneId,
  parseStreamZones,
  removeStreamZone,
  serializeStreamZones,
  upsertStreamZone,
  validateZoneSetInput,
  type StreamZoneSet,
  type ZoneInput,
  type ZoneInputErrors,
} from "@/lib/stream-zones";

type StreamZoneSnapshot = {
  sets: StreamZoneSet[];
  /** False during server rendering, before this device's saved sets are read. */
  loaded: boolean;
};

export type StreamZoneSaveResult =
  | { ok: true; set: StreamZoneSet }
  | { ok: false; errors: ZoneInputErrors };

let cachedRaw: string | null | undefined;
let cachedSnapshot: StreamZoneSnapshot = { sets: [], loaded: true };
let storageUnavailable = false;
const listeners = new Set<() => void>();
const SERVER_SNAPSHOT: StreamZoneSnapshot = { sets: [], loaded: false };

function notify() {
  for (const listener of [...listeners]) listener();
}

function getSnapshot(): StreamZoneSnapshot {
  if (storageUnavailable) return cachedSnapshot;
  let raw: string | null;
  try {
    raw = window.localStorage.getItem(STREAM_ZONE_STORAGE_KEY);
  } catch {
    storageUnavailable = true;
    return cachedSnapshot;
  }
  if (raw !== cachedRaw) {
    cachedRaw = raw;
    cachedSnapshot = { sets: parseStreamZones(raw), loaded: true };
  }
  return cachedSnapshot;
}

function getServerSnapshot(): StreamZoneSnapshot {
  return SERVER_SNAPSHOT;
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  const onStorage = (event: StorageEvent) => {
    if (event.key !== null && event.key !== STREAM_ZONE_STORAGE_KEY) return;
    cachedRaw = undefined;
    notify();
  };
  const onLocalChange = () => {
    cachedRaw = undefined;
    notify();
  };
  window.addEventListener("storage", onStorage);
  window.addEventListener(STREAM_ZONE_EVENT, onLocalChange);
  return () => {
    listeners.delete(listener);
    window.removeEventListener("storage", onStorage);
    window.removeEventListener(STREAM_ZONE_EVENT, onLocalChange);
  };
}

function write(next: StreamZoneSet[]): void {
  const raw = serializeStreamZones(next);
  cachedSnapshot = { sets: next, loaded: true };
  cachedRaw = raw;
  try {
    window.localStorage.setItem(STREAM_ZONE_STORAGE_KEY, raw);
    storageUnavailable = false;
  } catch {
    storageUnavailable = true;
  }
  window.dispatchEvent(new Event(STREAM_ZONE_EVENT));
  notify();
}

/**
 * Saved custom zone sets in this browser. The hook stays in sync across
 * components and tabs, so a zone saved in Tools appears on an activity page
 * right away.
 */
export function useStreamZones() {
  const snapshot = useSyncExternalStore(
    subscribe,
    getSnapshot,
    getServerSnapshot,
  );

  const createZoneSet = useCallback((input: ZoneInput): StreamZoneSaveResult => {
    const checked = validateZoneSetInput(input);
    if (!checked.ok) return checked;
    const now = new Date();
    const set: StreamZoneSet = {
      id: createStreamZoneId(now),
      ...checked.value,
      updatedAt: now.toISOString(),
    };
    write(upsertStreamZone(getSnapshot().sets, set));
    return { ok: true, set };
  }, []);

  const updateZoneSet = useCallback(
    (id: string, input: ZoneInput): StreamZoneSaveResult => {
      const existing = getSnapshot().sets.find((set) => set.id === id);
      if (!existing) {
        return {
          ok: false,
          errors: { name: "This zone set no longer exists. Reload and try again." },
        };
      }
      const checked = validateZoneSetInput(input);
      if (!checked.ok) return checked;
      const set: StreamZoneSet = {
        id,
        ...checked.value,
        updatedAt: new Date().toISOString(),
      };
      write(upsertStreamZone(getSnapshot().sets, set));
      return { ok: true, set };
    },
    [],
  );

  const removeZoneSet = useCallback((id: string) => {
    write(removeStreamZone(getSnapshot().sets, id));
  }, []);

  return {
    sets: snapshot.sets,
    loaded: snapshot.loaded,
    createZoneSet,
    updateZoneSet,
    removeZoneSet,
  };
}

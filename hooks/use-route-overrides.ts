"use client";

import { useCallback, useSyncExternalStore } from "react";
import {
  DEFAULT_ROUTE_OVERRIDES,
  ROUTE_OVERRIDES_CHANGE_EVENT,
  ROUTE_OVERRIDES_STORAGE_KEY,
  mergeRoutesInOverrides,
  parseRouteOverrides,
  removeActivityFromOverrides,
  renameActivitiesInOverrides,
  renameRouteInOverrides,
  setRouteCommuteInOverrides,
  type RouteOverrides,
} from "@/lib/route-overrides";

let cachedRaw: string | null | undefined;
let cachedState: RouteOverrides = DEFAULT_ROUTE_OVERRIDES;
let storageUnavailable = false;
const listeners = new Set<() => void>();

function notify() {
  for (const listener of [...listeners]) listener();
}

function getSnapshot(): RouteOverrides {
  if (storageUnavailable) return cachedState;
  let raw: string | null;
  try {
    raw = window.localStorage.getItem(ROUTE_OVERRIDES_STORAGE_KEY);
  } catch {
    storageUnavailable = true;
    return cachedState;
  }
  if (raw !== cachedRaw) {
    cachedRaw = raw;
    cachedState = parseRouteOverrides(raw);
  }
  return cachedState;
}

function getServerSnapshot(): RouteOverrides {
  return DEFAULT_ROUTE_OVERRIDES;
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  const onStorage = (event: StorageEvent) => {
    if (event.key !== null && event.key !== ROUTE_OVERRIDES_STORAGE_KEY) {
      return;
    }
    cachedRaw = undefined;
    notify();
  };
  const onLocalChange = () => {
    cachedRaw = undefined;
    notify();
  };
  window.addEventListener("storage", onStorage);
  window.addEventListener(ROUTE_OVERRIDES_CHANGE_EVENT, onLocalChange);
  return () => {
    listeners.delete(listener);
    window.removeEventListener("storage", onStorage);
    window.removeEventListener(ROUTE_OVERRIDES_CHANGE_EVENT, onLocalChange);
  };
}

function write(next: RouteOverrides): void {
  const raw = JSON.stringify(next);
  cachedState = next;
  cachedRaw = raw;
  try {
    window.localStorage.setItem(ROUTE_OVERRIDES_STORAGE_KEY, raw);
    storageUnavailable = false;
  } catch {
    storageUnavailable = true;
  }
  window.dispatchEvent(new Event(ROUTE_OVERRIDES_CHANGE_EVENT));
  notify();
}

/** Rename routes, merge routes, and remove wrong matches. Stored in this browser. */
export function useRouteOverrides() {
  const overrides = useSyncExternalStore(
    subscribe,
    getSnapshot,
    getServerSnapshot,
  );

  const renameRoute = useCallback((routeId: string, name: string) => {
    write(renameRouteInOverrides(getSnapshot(), routeId, name));
  }, []);

  const mergeRoutes = useCallback((fromId: string, intoId: string) => {
    write(mergeRoutesInOverrides(getSnapshot(), fromId, intoId));
  }, []);

  const removeActivity = useCallback((activityId: string) => {
    write(removeActivityFromOverrides(getSnapshot(), activityId));
  }, []);

  const setRouteCommute = useCallback((routeId: string, commute: boolean) => {
    write(setRouteCommuteInOverrides(getSnapshot(), routeId, commute));
  }, []);

  const renameActivities = useCallback(
    (activityIds: readonly string[], name: string) => {
      write(renameActivitiesInOverrides(getSnapshot(), activityIds, name));
    },
    [],
  );

  return {
    overrides,
    renameRoute,
    mergeRoutes,
    removeActivity,
    setRouteCommute,
    renameActivities,
  };
}

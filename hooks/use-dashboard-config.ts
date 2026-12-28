"use client";

import { useCallback, useSyncExternalStore } from "react";
import {
  addDashboardChart,
  createDefaultDashboardConfig,
  DASHBOARD_CHANGE_EVENT,
  DASHBOARD_STORAGE_KEY,
  moveDashboardChart,
  parseDashboardConfig,
  removeDashboardChart,
  serializeDashboardConfig,
  setDashboardChartSize,
  type DashboardChartSize,
  type DashboardChartType,
  type DashboardConfig,
} from "@/lib/dashboard";

let cachedRaw: string | null | undefined;
let cachedConfig: DashboardConfig = createDefaultDashboardConfig();
let storageUnavailable = false;
const listeners = new Set<() => void>();

function notify() {
  for (const listener of [...listeners]) listener();
}

function getSnapshot(): DashboardConfig {
  if (storageUnavailable) return cachedConfig;
  let raw: string | null;
  try {
    raw = window.localStorage.getItem(DASHBOARD_STORAGE_KEY);
  } catch {
    storageUnavailable = true;
    return cachedConfig;
  }
  if (raw !== cachedRaw) {
    cachedRaw = raw;
    cachedConfig = parseDashboardConfig(raw);
  }
  return cachedConfig;
}

function getServerSnapshot(): DashboardConfig {
  return cachedConfig;
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  const onStorage = (event: StorageEvent) => {
    if (event.key !== null && event.key !== DASHBOARD_STORAGE_KEY) return;
    cachedRaw = undefined;
    for (const item of [...listeners]) item();
  };
  const onLocalChange = () => {
    cachedRaw = undefined;
    for (const item of [...listeners]) item();
  };
  window.addEventListener("storage", onStorage);
  window.addEventListener(DASHBOARD_CHANGE_EVENT, onLocalChange);
  return () => {
    listeners.delete(listener);
    window.removeEventListener("storage", onStorage);
    window.removeEventListener(DASHBOARD_CHANGE_EVENT, onLocalChange);
  };
}

function write(next: DashboardConfig): void {
  const raw = serializeDashboardConfig(next);
  cachedConfig = next;
  cachedRaw = raw;
  try {
    window.localStorage.setItem(DASHBOARD_STORAGE_KEY, raw);
    storageUnavailable = false;
  } catch {
    storageUnavailable = true;
  }
  window.dispatchEvent(new Event(DASHBOARD_CHANGE_EVENT));
  notify();
}

/** Dashboard chart selection, order, and sizes for this browser. */
export function useDashboardConfig() {
  const config = useSyncExternalStore(
    subscribe,
    getSnapshot,
    getServerSnapshot,
  );

  const addChart = useCallback((type: DashboardChartType) => {
    const current = getSnapshot();
    const next = addDashboardChart(current, type);
    if (next !== current) write(next);
  }, []);

  const removeChart = useCallback((id: string) => {
    write(removeDashboardChart(getSnapshot(), id));
  }, []);

  const moveChart = useCallback((id: string, direction: -1 | 1) => {
    const current = getSnapshot();
    const next = moveDashboardChart(current, id, direction);
    if (next !== current) write(next);
  }, []);

  const resizeChart = useCallback((id: string, size: DashboardChartSize) => {
    write(setDashboardChartSize(getSnapshot(), id, size));
  }, []);

  const resetDashboard = useCallback(() => {
    write(createDefaultDashboardConfig());
  }, []);

  return {
    config,
    addChart,
    removeChart,
    moveChart,
    resizeChart,
    resetDashboard,
  };
}

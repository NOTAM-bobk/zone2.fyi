"use client";

import { useCallback, useSyncExternalStore } from "react";
import {
  ACTIVITY_LAYOUT_CHANGE_EVENT,
  ACTIVITY_LAYOUT_STORAGE_KEY,
  createDefaultActivityLayout,
  moveChartPanelInLayout,
  moveStatInOrder,
  parseActivityLayout,
  removePanelFromLayout,
  resetSportChartLayout,
  serializeActivityLayout,
  setChartLayoutHeightInLayout,
  toggleChartPanelHiddenInLayout,
  toggleStatHiddenInLayout,
  upsertPanelInLayout,
  type ActivityLayout,
  type ChartLayoutHeight,
  type ChartLayoutSport,
  type ChartPanelId,
  type CustomPanel,
  type SummaryLayoutStyle,
} from "@/lib/activity-layout";

let cachedRaw: string | null | undefined;
let cachedState: ActivityLayout = createDefaultActivityLayout();
let storageUnavailable = false;
const listeners = new Set<() => void>();

function notify() {
  for (const listener of [...listeners]) listener();
}

function getSnapshot(): ActivityLayout {
  if (storageUnavailable) return cachedState;
  let raw: string | null;
  try {
    raw = window.localStorage.getItem(ACTIVITY_LAYOUT_STORAGE_KEY);
  } catch {
    storageUnavailable = true;
    return cachedState;
  }
  if (raw !== cachedRaw) {
    cachedRaw = raw;
    cachedState = parseActivityLayout(raw);
  }
  return cachedState;
}

function getServerSnapshot(): ActivityLayout {
  return cachedState;
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  const onStorage = (event: StorageEvent) => {
    if (event.key !== null && event.key !== ACTIVITY_LAYOUT_STORAGE_KEY) {
      return;
    }
    cachedRaw = undefined;
    for (const item of [...listeners]) item();
  };
  const onLocalChange = () => {
    cachedRaw = undefined;
    for (const item of [...listeners]) item();
  };
  window.addEventListener("storage", onStorage);
  window.addEventListener(ACTIVITY_LAYOUT_CHANGE_EVENT, onLocalChange);
  return () => {
    listeners.delete(listener);
    window.removeEventListener("storage", onStorage);
    window.removeEventListener(ACTIVITY_LAYOUT_CHANGE_EVENT, onLocalChange);
  };
}

function write(next: ActivityLayout): void {
  const raw = serializeActivityLayout(next);
  cachedState = next;
  cachedRaw = raw;
  try {
    window.localStorage.setItem(ACTIVITY_LAYOUT_STORAGE_KEY, raw);
    storageUnavailable = false;
  } catch {
    storageUnavailable = true;
  }
  window.dispatchEvent(new Event(ACTIVITY_LAYOUT_CHANGE_EVENT));
  notify();
}

/** Activity summary layout, visible fields, and custom panels on this device. */
export function useActivityLayout() {
  const layout = useSyncExternalStore(
    subscribe,
    getSnapshot,
    getServerSnapshot,
  );

  const setSummaryStyle = useCallback((style: SummaryLayoutStyle) => {
    write({ ...getSnapshot(), summaryStyle: style });
  }, []);

  const toggleStatHidden = useCallback((label: string) => {
    write(toggleStatHiddenInLayout(getSnapshot(), label));
  }, []);

  const moveStat = useCallback(
    (label: string, direction: -1 | 1, labels: readonly string[]) => {
      const current = getSnapshot();
      const order = moveStatInOrder(
        labels,
        current.statOrder,
        label,
        direction,
      );
      write({ ...current, statOrder: order });
    },
    [],
  );

  const savePanel = useCallback((panel: CustomPanel, existingId?: string) => {
    const current = getSnapshot();
    const next = upsertPanelInLayout(current, panel, existingId);
    if (next !== current) write(next);
    return next !== current;
  }, []);

  const removePanel = useCallback((panelId: string) => {
    write(removePanelFromLayout(getSnapshot(), panelId));
  }, []);

  const resetLayout = useCallback(() => {
    write(createDefaultActivityLayout());
  }, []);

  const moveChartPanel = useCallback(
    (sport: ChartLayoutSport, panelId: ChartPanelId, direction: -1 | 1) => {
      write(moveChartPanelInLayout(getSnapshot(), sport, panelId, direction));
    },
    [],
  );

  const toggleChartHidden = useCallback(
    (sport: ChartLayoutSport, panelId: ChartPanelId) => {
      write(toggleChartPanelHiddenInLayout(getSnapshot(), sport, panelId));
    },
    [],
  );

  const setChartHeight = useCallback(
    (sport: ChartLayoutSport, height: ChartLayoutHeight) => {
      write(setChartLayoutHeightInLayout(getSnapshot(), sport, height));
    },
    [],
  );

  const resetCharts = useCallback((sport: ChartLayoutSport) => {
    const current = getSnapshot();
    const next = resetSportChartLayout(current, sport);
    if (next !== current) write(next);
  }, []);

  return {
    layout,
    setSummaryStyle,
    toggleStatHidden,
    moveStat,
    savePanel,
    removePanel,
    resetLayout,
    moveChartPanel,
    toggleChartHidden,
    setChartHeight,
    resetCharts,
  };
}

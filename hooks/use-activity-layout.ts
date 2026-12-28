"use client";

import { useCallback, useSyncExternalStore } from "react";
import {
  ACTIVITY_LAYOUT_STORAGE_KEY,
  createDefaultActivityLayout,
  moveStatInOrder,
  parseActivityLayout,
  removePanelFromLayout,
  serializeActivityLayout,
  toggleStatHiddenInLayout,
  upsertPanelInLayout,
  type ActivityLayout,
  type CustomPanel,
  type SummaryLayoutStyle,
} from "@/lib/activity-layout";

let cachedRaw: string | null | undefined;
let cachedState: ActivityLayout = createDefaultActivityLayout();
let storageUnavailable = false;
const listeners = new Set<() => void>();

function notify() {
  for (const listener of [...listeners]) listener();
  try {
    window.dispatchEvent(new Event("splitline:activity-layout-changed"));
  } catch {
    // Custom events are only a hint for listeners; storage still updates.
  }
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
  window.addEventListener("storage", onStorage);
  return () => {
    listeners.delete(listener);
    window.removeEventListener("storage", onStorage);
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

  return {
    layout,
    setSummaryStyle,
    toggleStatHidden,
    moveStat,
    savePanel,
    removePanel,
    resetLayout,
  };
}

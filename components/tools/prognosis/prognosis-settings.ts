"use client";

import { useSyncExternalStore } from "react";
import {
  CORRECTION_FACTOR_MAX,
  CORRECTION_FACTOR_MIN,
} from "@/lib/prognosis";
import { parseDecimalInput } from "@/lib/tools";

export const MAX_HR_MIN = 100;
export const MAX_HR_MAX = 250;
export const PROGNOSIS_LOOKBACK_DAYS = 200;

const SETTINGS_STORAGE_KEY = "splitline:prognosis:v1";
const SETTINGS_EVENT = "splitline:prognosis-settings-changed";

export type StoredPrognosisSettings = {
  maxHeartRate: number | null;
  correctionFactor: number | null;
};

const EMPTY_SETTINGS: StoredPrognosisSettings = {
  maxHeartRate: null,
  correctionFactor: null,
};
const settingsListeners = new Set<() => void>();
let cachedSettingsRaw: string | null | undefined;
let cachedSettings: StoredPrognosisSettings = EMPTY_SETTINGS;

function readSettingsSnapshot(): StoredPrognosisSettings {
  let raw: string | null;
  try {
    raw = window.localStorage.getItem(SETTINGS_STORAGE_KEY);
  } catch {
    return EMPTY_SETTINGS;
  }
  if (raw === cachedSettingsRaw) return cachedSettings;
  cachedSettingsRaw = raw;
  let next: StoredPrognosisSettings = EMPTY_SETTINGS;
  if (raw) {
    try {
      const parsed = JSON.parse(raw) as {
        maxHeartRate?: unknown;
        correctionFactor?: unknown;
      };
      const maxHr =
        typeof parsed.maxHeartRate === "number" &&
        Number.isFinite(parsed.maxHeartRate)
          ? Math.round(parsed.maxHeartRate)
          : null;
      const correction =
        typeof parsed.correctionFactor === "number" &&
        parsed.correctionFactor >= CORRECTION_FACTOR_MIN &&
        parsed.correctionFactor <= CORRECTION_FACTOR_MAX
          ? parsed.correctionFactor
          : null;
      next = {
        maxHeartRate: maxHr !== null && maxHr >= MAX_HR_MIN && maxHr <= MAX_HR_MAX ? maxHr : null,
        correctionFactor: correction,
      };
    } catch {
      next = EMPTY_SETTINGS;
    }
  }
  cachedSettings = next;
  return next;
}

function getServerSettingsSnapshot(): StoredPrognosisSettings {
  return EMPTY_SETTINGS;
}

function subscribeSettings(listener: () => void): () => void {
  settingsListeners.add(listener);
  const onStorage = (event: StorageEvent) => {
    if (event.key !== null && event.key !== SETTINGS_STORAGE_KEY) return;
    cachedSettingsRaw = undefined;
    listener();
  };
  const onLocalChange = () => listener();
  window.addEventListener("storage", onStorage);
  window.addEventListener(SETTINGS_EVENT, onLocalChange);
  return () => {
    settingsListeners.delete(listener);
    window.removeEventListener("storage", onStorage);
    window.removeEventListener(SETTINGS_EVENT, onLocalChange);
  };
}

function clearSettingsCache(): void {
  cachedSettingsRaw = undefined;
  for (const listener of settingsListeners) listener();
}

export function useStoredPrognosisSettings(): StoredPrognosisSettings {
  return useSyncExternalStore(
    subscribeSettings,
    readSettingsSnapshot,
    getServerSettingsSnapshot,
  );
}

export function persistPrognosisSettings(
  maxHrText: string,
  correctionText: string,
): void {
  if (typeof window === "undefined") return;
  try {
    const payload: { maxHeartRate?: number; correctionFactor?: number } = {};
    const maxHr = parseDecimalInput(maxHrText);
    if (maxHr !== null && maxHr >= MAX_HR_MIN && maxHr <= MAX_HR_MAX) {
      payload.maxHeartRate = Math.round(maxHr);
    }
    const correction = parseDecimalInput(correctionText);
    if (
      correction !== null &&
      correction >= CORRECTION_FACTOR_MIN &&
      correction <= CORRECTION_FACTOR_MAX
    ) {
      payload.correctionFactor = correction;
    }
    if (Object.keys(payload).length === 0) {
      window.localStorage.removeItem(SETTINGS_STORAGE_KEY);
    } else {
      window.localStorage.setItem(SETTINGS_STORAGE_KEY, JSON.stringify(payload));
    }
  } catch {
    // Private mode or full storage: settings simply stay in memory.
  }
  clearSettingsCache();
}

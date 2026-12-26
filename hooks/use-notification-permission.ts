"use client";

import { useSyncExternalStore } from "react";
import {
  getBrowserNotificationPermission,
  subscribeBrowserNotificationPermission,
  type BrowserNotificationPermission,
} from "@/lib/browser-notifications";

/** Browser notification permission, kept in sync after the prompt closes. */
export function useNotificationPermission(): BrowserNotificationPermission {
  return useSyncExternalStore(
    subscribeBrowserNotificationPermission,
    getBrowserNotificationPermission,
    () => "unknown",
  );
}

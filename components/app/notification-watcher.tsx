"use client";

import { useEffect, useMemo, useRef } from "react";
import { useQuery } from "@tanstack/react-query";
import { useRouter } from "next/navigation";
import { usePreferences } from "@/components/providers/preferences-provider";
import { useNotificationPermission } from "@/hooks/use-notification-permission";
import { fetchCalendarData } from "@/hooks/use-calendar-data";
import { useImportedCalendar } from "@/hooks/use-imported-calendar";
import { useTodayKey } from "@/hooks/use-today-key";
import { useUnitSystem } from "@/hooks/use-unit-system";
import { showBrowserNotification } from "@/lib/browser-notifications";
import { toImportedCalendarEvent } from "@/lib/calendar-import";
import { addDays } from "@/lib/date-keys";
import {
  collectNotifications,
  NOTIFIED_STORAGE_KEY,
  parseNotifiedMap,
  serializeNotifiedMap,
} from "@/lib/notifications";

/**
 * Sends browser notifications on this device when notifications are on in
 * Settings and the browser has given permission. Checks calendar data when
 * the app loads, when the tab regains focus, and every minute while open.
 *
 * This watcher never asks the browser for permission: the native prompt
 * opens only when the athlete turns notifications on in Settings or in the
 * Notifications panel.
 */
export function NotificationWatcher({ enabled }: { enabled: boolean }) {
  const { preferences } = usePreferences();
  const todayKey = useTodayKey();
  const unitSystem = useUnitSystem();
  const router = useRouter();
  const { calendar } = useImportedCalendar();
  const permission = useNotificationPermission();
  const notificationsOn = enabled && preferences.notificationsEnabled;

  const active =
    notificationsOn && permission === "granted" && todayKey !== null;
  const range = useMemo(
    () =>
      todayKey
        ? { from: addDays(todayKey, -7), to: addDays(todayKey, 1) }
        : null,
    [todayKey],
  );

  const query = useQuery({
    queryKey: range
      ? (["notifications", "calendar", range.from, range.to] as const)
      : (["notifications", "idle"] as const),
    queryFn: () => {
      if (!range) throw new Error("No notification range selected.");
      return fetchCalendarData(range);
    },
    enabled: active && range !== null,
    staleTime: 60 * 1_000,
    refetchInterval: active ? 60 * 1_000 : false,
    refetchOnWindowFocus: active,
    retry: false,
  });

  const data = query.data;
  const dataUpdatedAt = query.dataUpdatedAt;
  const lastRunRef = useRef<string | null>(null);

  useEffect(() => {
    if (!active || !todayKey || !data) return;
    const runKey = [
      todayKey,
      dataUpdatedAt,
      preferences.notifyActivities,
      preferences.notifyPlanned,
      preferences.notifyReminders,
      preferences.notifyNotes,
      calendar?.importedAt ?? "none",
    ].join(":");
    if (lastRunRef.current === runKey) return;
    lastRunRef.current = runKey;

    let seenRaw: string | null = null;
    try {
      seenRaw = window.localStorage.getItem(NOTIFIED_STORAGE_KEY);
    } catch {
      seenRaw = null;
    }
    const now = new Date();
    const seen = parseNotifiedMap(seenRaw, now.getTime());
    const events = [
      ...data.events,
      ...(calendar?.events.map(toImportedCalendarEvent) ?? []),
    ];
    const result = collectNotifications({
      todayKey,
      now,
      activities: data.activities,
      events,
      unitSystem,
      preferences,
      seen,
      baseline: seenRaw === null,
    });

    if (result.changed) {
      try {
        window.localStorage.setItem(
          NOTIFIED_STORAGE_KEY,
          serializeNotifiedMap(result.seen),
        );
      } catch {
        // The seen list is best effort; notifications still work this session.
      }
    }

    if (result.notifications.length === 0) return;

    for (const item of result.notifications) {
      void showBrowserNotification(item.title, {
        body: item.body,
        tag: item.key,
        data: { url: item.url },
        onClick: () => {
          window.focus();
          router.push(item.url);
        },
      });
    }
  }, [
    active,
    todayKey,
    data,
    dataUpdatedAt,
    preferences,
    calendar,
    unitSystem,
    router,
  ]);

  return null;
}

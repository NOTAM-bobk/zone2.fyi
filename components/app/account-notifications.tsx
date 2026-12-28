"use client";

import Link from "next/link";
import { useMemo, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import {
  ArrowLeft,
  Bell,
  ChevronRight,
  Clock,
  Footprints,
  LoaderCircle,
  MessageCircle,
  RefreshCw,
  Send,
  UsersRound,
} from "lucide-react";
import { usePreferences } from "@/components/providers/preferences-provider";
import { Button } from "@/components/ui/button";
import { Mascot } from "@/components/ui/mascot";
import { useNotificationPermission } from "@/hooks/use-notification-permission";
import {
  getBrowserNotificationPermission,
  requestBrowserNotificationPermission,
  showBrowserNotification,
} from "@/lib/browser-notifications";
import { useActivitiesRange } from "@/hooks/use-activities";
import {
  useCoachOverview,
  useCoachRemoveAthlete,
  useCoachRemoveCoach,
  useCoachRespondRequest,
} from "@/hooks/use-coach";
import { useTodayKey } from "@/hooks/use-today-key";
import { useUnitSystem } from "@/hooks/use-unit-system";
import {
  INTERVALS_OVERVIEW_KEY,
  MYTEMPO_OVERVIEW_KEY,
} from "@/hooks/use-unread";
import { apiJson } from "@/lib/api-client";
import type { AppUpdateStatus } from "@/lib/app-updates";
import { getActivityDateKey } from "@/lib/calendar";
import { formatDayShort } from "@/lib/calendar-format";
import { addDays } from "@/lib/date-keys";
import type { ActivitySummary } from "@/lib/intervals/types";
import type { IntervalsOverview, MyTempoOverview } from "@/lib/messages/types";
import { getSportLabel } from "@/lib/sports";
import { formatDistanceShort, formatDurationShort } from "@/lib/units";
import { cn } from "@/lib/utils";

type UpdateCheckResponse = AppUpdateStatus & { ok: boolean };

type UnreadItem = {
  key: string;
  name: string;
  count: number;
  source: string;
  href: string;
  updatedAt: string | null;
};

const ROW_CLASS =
  "flex items-center gap-2.5 rounded-lg px-2 py-2 transition-colors duration-150 hover:bg-surface-muted focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring";
const SECTION_LINK_CLASS =
  "shrink-0 rounded text-[0.7rem] font-medium text-muted underline-offset-2 transition-colors duration-150 hover:text-on-surface hover:underline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring";
const ICON_BOX_CLASS =
  "grid size-8 shrink-0 place-items-center rounded-lg bg-surface-container text-muted";

function activityLine(
  activity: ActivitySummary,
  units: "metric" | "imperial",
): string {
  const parts: string[] = [];
  const day = getActivityDateKey(activity);
  if (day) parts.push(formatDayShort(day));
  parts.push(getSportLabel(activity.type));
  if (
    typeof activity.distanceMeters === "number" &&
    activity.distanceMeters > 0
  ) {
    parts.push(formatDistanceShort(activity.distanceMeters, units));
  } else if (
    typeof activity.movingTimeSeconds === "number" &&
    activity.movingTimeSeconds > 0
  ) {
    parts.push(formatDurationShort(activity.movingTimeSeconds));
  }
  return parts.join(" · ");
}

/**
 * The notifications view inside the account menu. One list that changes with
 * what is new: app updates, coach requests, unread messages, and recent
 * activity. When nothing is new it shows a short empty state, with browser
 * notification controls below.
 */
export function AccountNotifications({
  intervalsConnected,
  coachEnabled = false,
  onBack,
  onNavigate,
}: {
  intervalsConnected: boolean;
  /** True for signed-in zone2 accounts: show coach requests and coaches. */
  coachEnabled?: boolean;
  onBack: () => void;
  onNavigate: () => void;
}) {
  const today = useTodayKey();
  const unitSystem = useUnitSystem(intervalsConnected);
  const { preferences, setPreference } = usePreferences();
  const permission = useNotificationPermission();
  const [notifBusy, setNotifBusy] = useState(false);
  const [notifNotice, setNotifNotice] = useState<{
    tone: "success" | "error";
    text: string;
  } | null>(null);
  const browserNotificationsOn =
    preferences.notificationsEnabled && permission === "granted";

  const range = useMemo(
    () => (today ? { from: addDays(today, -14), to: today } : null),
    [today],
  );
  const activitiesQuery = useActivitiesRange(range);
  const recentActivities = useMemo(() => {
    const list = activitiesQuery.data ?? [];
    return [...list]
      .sort((a, b) =>
        (b.startDateLocal ?? b.startDate ?? "").localeCompare(
          a.startDateLocal ?? a.startDate ?? "",
        ),
      )
      .slice(0, 3);
  }, [activitiesQuery.data]);

  const mytempoQuery = useQuery<MyTempoOverview, Error>({
    queryKey: MYTEMPO_OVERVIEW_KEY,
    queryFn: () => apiJson<MyTempoOverview>("/api/messages/mytempo"),
    staleTime: 30_000,
    retry: false,
  });
  const intervalsQuery = useQuery<IntervalsOverview, Error>({
    queryKey: INTERVALS_OVERVIEW_KEY,
    queryFn: () => apiJson<IntervalsOverview>("/api/messages/intervals"),
    enabled: intervalsConnected,
    staleTime: 30_000,
    retry: false,
  });

  const unreadTotal =
    (mytempoQuery.data?.groups.reduce(
      (sum, group) => sum + Math.max(0, group.unreadCount),
      0,
    ) ?? 0) +
    (intervalsQuery.data?.chats.reduce(
      (sum, chat) => sum + Math.max(0, chat.unreadCount),
      0,
    ) ?? 0);
  const unreadItems = useMemo<UnreadItem[]>(() => {
    const items: UnreadItem[] = [];
    for (const group of mytempoQuery.data?.groups ?? []) {
      if (group.unreadCount > 0) {
        items.push({
          key: `mytempo-${group.id}`,
          name: group.name,
          count: group.unreadCount,
          source: "Zone2 Group",
          href: "/messages?source=mytempo",
          updatedAt: group.updatedAt,
        });
      }
    }
    for (const chat of intervalsQuery.data?.chats ?? []) {
      if (chat.unreadCount > 0) {
        items.push({
          key: `intervals-${chat.id}`,
          name: chat.name,
          count: chat.unreadCount,
          source: "intervals.icu",
          href: "/messages?source=intervals",
          updatedAt: chat.updatedAt,
        });
      }
    }
    return items
      .sort((a, b) => (b.updatedAt ?? "").localeCompare(a.updatedAt ?? ""))
      .slice(0, 3);
  }, [mytempoQuery.data, intervalsQuery.data]);

  const messagesLoading =
    (mytempoQuery.isPending && !mytempoQuery.data) ||
    (intervalsConnected && intervalsQuery.isPending && !intervalsQuery.data);
  const messagesUnavailable =
    !messagesLoading &&
    !mytempoQuery.data &&
    !intervalsQuery.data &&
    (mytempoQuery.isError || intervalsQuery.isError);

  const updateQuery = useQuery<UpdateCheckResponse, Error>({
    queryKey: ["app-update"],
    queryFn: () => apiJson<UpdateCheckResponse>("/api/app-update"),
    staleTime: 60_000,
    retry: false,
  });
  const updateStatus = updateQuery.data;

  const coachQuery = useCoachOverview(coachEnabled);
  const respondCoach = useCoachRespondRequest();
  const removeCoach = useCoachRemoveCoach();
  const cancelCoachRequest = useCoachRemoveAthlete();
  const [coachError, setCoachError] = useState<string | null>(null);
  const [coachConfirmKey, setCoachConfirmKey] = useState<string | null>(null);
  const coachOverview = coachEnabled ? (coachQuery.data ?? null) : null;
  const pendingCoachRequests = coachOverview?.incomingRequests ?? [];
  const myCoaches = coachOverview?.coaches ?? [];
  const sentCoachRequests = (coachOverview?.athletes ?? []).filter(
    (athlete) => athlete.status === "pending",
  );
  const coachBusy =
    respondCoach.isPending ||
    removeCoach.isPending ||
    cancelCoachRequest.isPending;
  const coachLoading = coachEnabled && coachQuery.isPending && !coachQuery.data;
  const coachFailed = coachEnabled && coachQuery.isError && !coachQuery.data;

  const activitiesLoading =
    activitiesQuery.isPending && !activitiesQuery.data;
  const activitiesFailed =
    activitiesQuery.isError && !activitiesQuery.data;
  const updateLoading = updateQuery.isPending && !updateStatus;
  const updateFailed = updateQuery.isError && !updateStatus;
  const updateAvailable = updateStatus?.updateAvailable === true;

  const hasItems =
    updateAvailable ||
    pendingCoachRequests.length > 0 ||
    sentCoachRequests.length > 0 ||
    myCoaches.length > 0 ||
    unreadItems.length > 0 ||
    recentActivities.length > 0;
  const initialLoading =
    !hasItems &&
    (activitiesLoading ||
      messagesLoading ||
      coachLoading ||
      updateLoading);
  const loadFailed =
    activitiesFailed || messagesUnavailable || coachFailed || updateFailed;

  function retryFailed() {
    if (activitiesFailed) void activitiesQuery.refetch();
    if (mytempoQuery.isError) void mytempoQuery.refetch();
    if (intervalsConnected && intervalsQuery.isError) {
      void intervalsQuery.refetch();
    }
    if (coachFailed) void coachQuery.refetch();
    if (updateFailed) void updateQuery.refetch();
  }

  async function handleCoachRespond(id: string, action: "accept" | "decline") {
    if (coachBusy) return;
    setCoachError(null);
    setCoachConfirmKey(null);
    try {
      await respondCoach.mutateAsync({ id, action });
    } catch (caught) {
      setCoachError(
        caught instanceof Error
          ? caught.message
          : "Could not answer the coach request. Try again.",
      );
    }
  }

  async function handleRemoveCoach(id: string) {
    if (coachBusy) return;
    setCoachError(null);
    try {
      await removeCoach.mutateAsync({ id });
      setCoachConfirmKey(null);
    } catch (caught) {
      setCoachError(
        caught instanceof Error
          ? caught.message
          : "Could not remove the coach. Try again.",
      );
    }
  }

  async function handleCancelCoachRequest(id: string) {
    if (coachBusy) return;
    setCoachError(null);
    try {
      await cancelCoachRequest.mutateAsync({ id });
      setCoachConfirmKey(null);
    } catch (caught) {
      setCoachError(
        caught instanceof Error
          ? caught.message
          : "Could not cancel the coach request. Try again.",
      );
    }
  }

  // The native browser prompt opens only from this click, never on load.
  async function enableBrowserNotifications() {
    if (notifBusy) return;
    setNotifNotice(null);
    const current = getBrowserNotificationPermission();
    if (current === "unsupported") {
      setNotifNotice({
        tone: "error",
        text: "This browser does not support notifications.",
      });
      return;
    }
    if (current === "denied") {
      setNotifNotice({
        tone: "error",
        text: "Notifications are blocked for this site. Allow them in your browser settings, then try again.",
      });
      return;
    }
    setNotifBusy(true);
    try {
      const result = await requestBrowserNotificationPermission();
      if (result === "granted") {
        setPreference({ notificationsEnabled: true });
        setNotifNotice({
          tone: "success",
          text: "Browser notifications are on for this device.",
        });
      } else if (result === "denied") {
        setPreference({ notificationsEnabled: false });
        setNotifNotice({
          tone: "error",
          text: "Notifications are blocked. Allow them in your browser settings, then try again.",
        });
      } else if (result === "unsupported") {
        setNotifNotice({
          tone: "error",
          text: "This browser does not support notifications.",
        });
      } else {
        setPreference({ notificationsEnabled: false });
        setNotifNotice({
          tone: "error",
          text: "Permission was not given. Try again and choose Allow.",
        });
      }
    } catch {
      setNotifNotice({
        tone: "error",
        text: "Could not ask the browser for permission. Try again.",
      });
    } finally {
      setNotifBusy(false);
    }
  }

  async function sendTestBrowserNotification() {
    if (notifBusy) return;
    setNotifNotice(null);
    setNotifBusy(true);
    try {
      const shown = await showBrowserNotification(
        "zone2.fyi notifications are on",
        {
          body: "You will get updates for activities, reminders, notes, and planned sessions.",
          tag: "mytempo-test",
        },
      );
      setNotifNotice(
        shown
          ? {
              tone: "success",
              text: "Test notification sent. Check your device notifications.",
            }
          : {
              tone: "error",
              text: "The browser did not show the test notification.",
            },
      );
    } finally {
      setNotifBusy(false);
    }
  }

  const browserText =
    permission === "unsupported"
      ? "This browser does not support notifications. Try a newer browser, or add zone2.fyi to your home screen on a phone."
      : permission === "denied"
        ? "Notifications are blocked for this site. Allow them in your browser settings, then try again."
        : browserNotificationsOn
          ? "On for this device. Updates arrive while zone2.fyi is open."
          : "Get updates for activities, reminders, notes, and planned sessions. Your browser asks for permission first.";

  return (
    <div>
      <div className="flex items-center gap-2 border-b border-outline px-3.5 py-3">
        <button
          type="button"
          onClick={onBack}
          autoFocus
          aria-label="Back to account menu"
          className="grid size-8 shrink-0 place-items-center rounded-lg text-muted transition-colors duration-150 hover:bg-surface-muted hover:text-on-surface focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
        >
          <ArrowLeft aria-hidden="true" className="size-4" strokeWidth={1.9} />
        </button>
        <h2 className="min-w-0 flex-1 truncate text-sm font-semibold text-on-surface">
          Notifications
        </h2>
        <Link
          href="/settings"
          onClick={onNavigate}
          className={SECTION_LINK_CLASS}
        >
          Notification settings
        </Link>
      </div>

      <section aria-label="Notifications" className="px-2 py-3">
        {initialLoading ? (
          <div aria-hidden="true" className="space-y-2.5 px-2 py-2">
            <div className="flex items-center gap-2.5">
              <span className="skeleton block size-8 shrink-0 rounded-lg" />
              <div className="min-w-0 flex-1">
                <span className="skeleton block h-3.5 w-3/4 rounded-full" />
                <span className="skeleton mt-1.5 block h-2.5 w-1/2 rounded-full" />
              </div>
            </div>
            <div className="flex items-center gap-2.5">
              <span className="skeleton block size-8 shrink-0 rounded-lg" />
              <div className="min-w-0 flex-1">
                <span className="skeleton block h-3.5 w-2/3 rounded-full" />
                <span className="skeleton mt-1.5 block h-2.5 w-2/5 rounded-full" />
              </div>
            </div>
          </div>
        ) : hasItems ? (
          <ul aria-label="New notifications" className="space-y-0.5">
            {updateAvailable ? (
              <li>
                <Link href="/settings" onClick={onNavigate} className={ROW_CLASS}>
                  <span aria-hidden="true" className={ICON_BOX_CLASS}>
                    <RefreshCw className="size-4" strokeWidth={1.8} />
                  </span>
                  <span className="min-w-0 flex-1">
                    <span className="block truncate text-[0.8125rem] font-medium text-on-surface">
                      New version available
                    </span>
                    <span className="mt-0.5 block truncate text-[0.7rem] text-muted">
                      Open Settings to update zone2.fyi.
                    </span>
                  </span>
                  <ChevronRight
                    aria-hidden="true"
                    className="size-3.5 shrink-0 text-muted"
                    strokeWidth={1.75}
                  />
                </Link>
              </li>
            ) : null}

            {pendingCoachRequests.map((request) => (
              <li
                key={request.id}
                className="rounded-xl bg-surface-muted/45 px-2.5 py-2.5"
              >
                <div className="flex items-start gap-2.5">
                  <span aria-hidden="true" className={ICON_BOX_CLASS}>
                    <UsersRound className="size-4" strokeWidth={1.8} />
                  </span>
                  <div className="min-w-0 flex-1">
                    <p className="text-[0.8125rem] font-medium text-on-surface">
                      <span className="break-words">{request.coachName}</span>{" "}
                      <span className="font-normal text-muted">
                        wants to be your coach
                      </span>
                    </p>
                    <p className="mt-0.5 text-[0.7rem] leading-relaxed text-muted">
                      Accept to get planned activities and direct messages.
                    </p>
                    <div className="mt-2 flex flex-wrap items-center gap-1.5">
                      <Button
                        type="button"
                        size="sm"
                        disabled={coachBusy}
                        onClick={() =>
                          void handleCoachRespond(request.id, "accept")
                        }
                      >
                        Accept
                      </Button>
                      <Button
                        type="button"
                        variant="outline"
                        size="sm"
                        disabled={coachBusy}
                        onClick={() =>
                          void handleCoachRespond(request.id, "decline")
                        }
                      >
                        Decline
                      </Button>
                    </div>
                  </div>
                </div>
              </li>
            ))}

            {sentCoachRequests.map((athlete) => {
              const key = `request:${athlete.id}`;
              const confirming = coachConfirmKey === key;
              return (
                <li key={athlete.id}>
                  <div className={ROW_CLASS}>
                    <span aria-hidden="true" className={ICON_BOX_CLASS}>
                      <Clock className="size-4" strokeWidth={1.8} />
                    </span>
                    <span className="min-w-0 flex-1">
                      <span className="block truncate text-[0.8125rem] font-medium text-on-surface">
                        {athlete.name}
                      </span>
                      <span className="mt-0.5 block truncate text-[0.7rem] text-muted">
                        Coach request sent. Waiting to accept.
                      </span>
                    </span>
                    {confirming ? (
                      <span className="flex shrink-0 items-center gap-1">
                        <Button
                          type="button"
                          variant="danger"
                          size="sm"
                          disabled={coachBusy}
                          onClick={() => void handleCancelCoachRequest(athlete.id)}
                        >
                          Cancel
                        </Button>
                        <Button
                          type="button"
                          variant="ghost"
                          size="sm"
                          disabled={coachBusy}
                          onClick={() => setCoachConfirmKey(null)}
                        >
                          Keep
                        </Button>
                      </span>
                    ) : (
                      <Button
                        type="button"
                        variant="outline"
                        size="sm"
                        className="h-8 shrink-0"
                        onClick={() => {
                          setCoachError(null);
                          setCoachConfirmKey(key);
                        }}
                      >
                        Cancel
                      </Button>
                    )}
                  </div>
                  {confirming ? (
                    <p
                      role="status"
                      className="mx-2 mb-1.5 rounded-lg border border-outline bg-surface-muted/50 px-2.5 py-2 text-[0.7rem] leading-relaxed text-muted"
                    >
                      Cancel the coach request to {athlete.name}? They will no
                      longer see it.
                    </p>
                  ) : null}
                </li>
              );
            })}

            {myCoaches.map((coach) => {
              const key = `coach:${coach.id}`;
              const confirming = coachConfirmKey === key;
              return (
                <li key={coach.id}>
                  <div className={ROW_CLASS}>
                    <span aria-hidden="true" className={ICON_BOX_CLASS}>
                      <UsersRound className="size-4" strokeWidth={1.8} />
                    </span>
                    <span className="min-w-0 flex-1">
                      <span className="block truncate text-[0.8125rem] font-medium text-on-surface">
                        {coach.coachName}
                      </span>
                      <span className="mt-0.5 block truncate text-[0.7rem] text-muted">
                        Your coach
                      </span>
                    </span>
                    {confirming ? (
                      <span className="flex shrink-0 items-center gap-1">
                        <Button
                          type="button"
                          variant="danger"
                          size="sm"
                          disabled={coachBusy}
                          onClick={() => void handleRemoveCoach(coach.id)}
                        >
                          Remove
                        </Button>
                        <Button
                          type="button"
                          variant="ghost"
                          size="sm"
                          disabled={coachBusy}
                          onClick={() => setCoachConfirmKey(null)}
                        >
                          Keep
                        </Button>
                      </span>
                    ) : (
                      <Button
                        type="button"
                        variant="outline"
                        size="sm"
                        className="h-8 shrink-0"
                        onClick={() => {
                          setCoachError(null);
                          setCoachConfirmKey(key);
                        }}
                      >
                        Remove
                      </Button>
                    )}
                  </div>
                  {confirming ? (
                    <p
                      role="status"
                      className="mx-2 mb-1.5 rounded-lg border border-outline bg-surface-muted/50 px-2.5 py-2 text-[0.7rem] leading-relaxed text-muted"
                    >
                      Remove {coach.coachName}? Planned activities they added
                      leave your calendar.
                    </p>
                  ) : null}
                </li>
              );
            })}

            {unreadItems.map((item) => (
              <li key={item.key}>
                <Link href={item.href} onClick={onNavigate} className={ROW_CLASS}>
                  <span aria-hidden="true" className={ICON_BOX_CLASS}>
                    <MessageCircle className="size-4" strokeWidth={1.8} />
                  </span>
                  <span className="min-w-0 flex-1">
                    <span className="block truncate text-[0.8125rem] font-medium text-on-surface">
                      {item.name}
                    </span>
                    <span className="mt-0.5 block truncate text-[0.7rem] text-muted">
                      {item.count} unread{" "}
                      {item.count === 1 ? "message" : "messages"} · {item.source}
                    </span>
                  </span>
                  <span className="tnum rounded-full bg-primary px-1.5 py-0.5 text-[0.62rem] font-semibold leading-none text-on-primary">
                    {item.count}
                    <span className="sr-only">
                      {" "}
                      unread {item.count === 1 ? "message" : "messages"}
                    </span>
                  </span>
                </Link>
              </li>
            ))}

            {recentActivities.map((activity) => (
              <li key={activity.id}>
                <Link
                  href={`/activities/${encodeURIComponent(activity.id)}`}
                  onClick={onNavigate}
                  className={ROW_CLASS}
                >
                  <span aria-hidden="true" className={ICON_BOX_CLASS}>
                    <Footprints className="size-4" strokeWidth={1.8} />
                  </span>
                  <span className="min-w-0 flex-1">
                    <span className="block truncate text-[0.8125rem] font-medium text-on-surface">
                      {activity.name || getSportLabel(activity.type)}
                    </span>
                    <span className="tnum mt-0.5 block truncate text-[0.7rem] text-muted">
                      {activityLine(activity, unitSystem)}
                    </span>
                  </span>
                  <ChevronRight
                    aria-hidden="true"
                    className="size-3.5 shrink-0 text-muted"
                    strokeWidth={1.75}
                  />
                </Link>
              </li>
            ))}
          </ul>
        ) : (
          <div className="flex flex-col items-center px-4 py-5 text-center">
            <Mascot pose="rest" size={72} bare />
            <p className="mt-2 text-sm font-medium text-on-surface">
              No new notifications
            </p>
            <p className="mt-1 max-w-[16rem] text-xs leading-relaxed text-muted">
              {loadFailed
                ? "Some sources could not be checked. New activities, unread messages, coach requests, and app updates show up here."
                : "New activities, unread messages, coach requests, and app updates show up here."}
            </p>
            {loadFailed ? (
              <button
                type="button"
                onClick={retryFailed}
                className="mt-2 rounded text-xs font-medium text-on-surface underline decoration-outline-strong underline-offset-4 transition-colors duration-150 hover:decoration-primary focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
              >
                Try again
              </button>
            ) : null}
          </div>
        )}

        {loadFailed && hasItems ? (
          <div className="mt-1 flex items-center justify-between gap-2 px-2 py-1.5">
            <p className="text-[0.7rem] leading-relaxed text-muted">
              Some notifications could not load.
            </p>
            <button
              type="button"
              onClick={retryFailed}
              className="shrink-0 rounded text-xs font-medium text-on-surface underline decoration-outline-strong underline-offset-4 transition-colors duration-150 hover:decoration-primary focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
            >
              Try again
            </button>
          </div>
        ) : null}

        {coachError ? (
          <p
            role="alert"
            className="mx-2 mt-1.5 rounded-lg border border-outline bg-surface-muted/50 px-2.5 py-2 text-xs leading-relaxed text-error"
          >
            {coachError}
          </p>
        ) : null}

        {unreadTotal > 0 ? (
          <p className="sr-only">{unreadTotal} unread messages in total.</p>
        ) : null}

        {permission !== "unknown" ? (
          <div className="mt-3 rounded-xl bg-surface-muted/45 px-3 py-3">
            <div className="flex items-start justify-between gap-3">
              <div className="flex min-w-0 items-start gap-2.5">
                <Bell
                  aria-hidden="true"
                  className="mt-0.5 size-4 shrink-0 text-muted"
                  strokeWidth={1.8}
                />
                <div className="min-w-0">
                  <p className="text-[0.8125rem] font-medium text-on-surface">
                    Browser notifications
                  </p>
                  <p className="mt-0.5 text-xs leading-relaxed text-muted">
                    {browserText}
                  </p>
                </div>
              </div>
              {browserNotificationsOn ? (
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  className="h-8 shrink-0"
                  disabled={notifBusy}
                  onClick={() => void sendTestBrowserNotification()}
                >
                  <Send aria-hidden="true" className="size-3.5" />
                  Send test
                </Button>
              ) : permission === "unsupported" || permission === "denied" ? null : (
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  className="h-8 shrink-0"
                  disabled={notifBusy}
                  onClick={() => void enableBrowserNotifications()}
                >
                  {notifBusy ? (
                    <LoaderCircle
                      aria-hidden="true"
                      className="size-3.5 animate-spin motion-reduce:animate-none"
                    />
                  ) : (
                    <Bell aria-hidden="true" className="size-3.5" />
                  )}
                  Turn on
                </Button>
              )}
            </div>
            {notifNotice ? (
              <p
                role="status"
                className={cn(
                  "mt-2 rounded-lg border border-outline bg-surface px-2.5 py-2 text-[0.7rem] leading-relaxed",
                  notifNotice.tone === "error" ? "text-error" : "text-muted",
                )}
              >
                {notifNotice.text}
              </p>
            ) : null}
          </div>
        ) : null}
      </section>
    </div>
  );
}

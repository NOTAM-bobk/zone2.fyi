"use client";

import { useState } from "react";
import { LoaderCircle, Send } from "lucide-react";
import { CollapsibleSection } from "@/components/settings/collapsible-section";
import { SettingRow } from "@/components/settings/setting-row";
import { usePreferences } from "@/components/providers/preferences-provider";
import { buttonClassName } from "@/components/ui/button";
import { InlineAlert } from "@/components/ui/inline-alert";
import { ToggleSwitch } from "@/components/ui/toggle-switch";
import { useNotificationPermission } from "@/hooks/use-notification-permission";
import {
  getBrowserNotificationPermission,
  requestBrowserNotificationPermission,
  showBrowserNotification,
} from "@/lib/browser-notifications";

type Notice = { tone: "success" | "error" | "info"; text: string };

export function NotificationSettings() {
  const { preferences, setPreference } = usePreferences();
  const permission = useNotificationPermission();
  const [requesting, setRequesting] = useState(false);
  const [notice, setNotice] = useState<Notice | null>(null);

  // The native browser prompt opens only from this user click, never on load.
  async function requestAndEnable() {
    setNotice(null);
    if (getBrowserNotificationPermission() === "unsupported") {
      setNotice({
        tone: "error",
        text: "This browser does not support notifications.",
      });
      return;
    }
    setRequesting(true);
    try {
      const result = await requestBrowserNotificationPermission();
      if (result === "granted") {
        setPreference({ notificationsEnabled: true });
        setNotice({
          tone: "success",
          text: "Notifications are on for this device.",
        });
      } else if (result === "denied") {
        setPreference({ notificationsEnabled: false });
        setNotice({
          tone: "error",
          text: "Notifications are blocked. Allow notifications for this site in your browser settings, then turn them on again.",
        });
      } else if (result === "unsupported") {
        setNotice({
          tone: "error",
          text: "This browser does not support notifications.",
        });
      } else {
        setPreference({ notificationsEnabled: false });
        setNotice({
          tone: "error",
          text: "Permission was not given. Turn notifications on again and choose Allow.",
        });
      }
    } catch {
      setNotice({
        tone: "error",
        text: "Could not ask the browser for permission. Try again.",
      });
    } finally {
      setRequesting(false);
    }
  }

  function handleMasterToggle(next: boolean) {
    if (!next) {
      setNotice(null);
      setPreference({ notificationsEnabled: false });
      return;
    }
    void requestAndEnable();
  }

  async function sendTestNotification() {
    setNotice(null);
    const shown = await showBrowserNotification(
      "zone2.fyi notifications are on",
      {
        body: "You will get updates for activities, reminders, notes, and planned sessions.",
        tag: "mytempo-test",
      },
    );
    setNotice(
      shown
        ? {
            tone: "success",
            text: "Test notification sent. Check your device notifications.",
          }
        : {
            tone: "error",
            text: "The browser did not show the test notification. Allow notifications for this site, then try again.",
          },
    );
  }

  const enabled = preferences.notificationsEnabled;
  const subDisabled = !enabled;
  const permissionKnown = permission !== "unknown";
  const showStatus =
    permission === "unsupported" ||
    enabled ||
    permission === "denied" ||
    requesting ||
    notice !== null;

  return (
    <CollapsibleSection
      title="Browser notifications"
      description="Get browser notifications on this device for new activities, planned sessions, notes, and reminders. Notifications arrive while zone2.fyi is open in a tab. Your browser asks for permission only when you turn notifications on."
    >
      <div className="divide-y divide-outline">
        <SettingRow
          labelId="notifications-enabled-label"
          title="Send notifications"
          description="Master switch for browser notifications on this device."
          control={
            <ToggleSwitch
              labelledBy="notifications-enabled-label"
              checked={enabled}
              disabled={permission === "unsupported" || requesting}
              onChange={handleMasterToggle}
            />
          }
        />

        {showStatus ? (
          <div className="space-y-3 px-5 py-4 sm:px-6">
          {permissionKnown && permission === "unsupported" ? (
            <InlineAlert tone="info">
              This browser does not support notifications. Try a newer browser,
              or add zone2.fyi to your home screen on a phone.
            </InlineAlert>
          ) : null}

          {permission === "denied" ? (
            <InlineAlert tone="error">
              Notifications are blocked for this site. Allow notifications in
              your browser settings, then turn Send notifications off and on
              again.
            </InlineAlert>
          ) : null}

          {enabled && permission === "default" ? (
            <div className="flex flex-wrap items-center justify-between gap-3">
              <p className="text-sm text-muted">
                Your browser has not given permission yet.
              </p>
              <button
                type="button"
                onClick={() => void requestAndEnable()}
                disabled={requesting}
                className={buttonClassName({ variant: "outline", size: "sm" })}
              >
                Allow notifications
              </button>
            </div>
          ) : null}

          {enabled && permission === "granted" ? (
            <div className="flex flex-wrap items-center justify-between gap-3">
              <p className="text-xs font-medium text-secondary">
                Browser notifications are allowed on this device.
              </p>
              <button
                type="button"
                onClick={() => void sendTestNotification()}
                className={buttonClassName({ variant: "outline", size: "sm" })}
              >
                <Send aria-hidden="true" className="size-3.5" />
                Send test notification
              </button>
            </div>
          ) : null}

          {requesting ? (
            <p
              role="status"
              className="inline-flex items-center gap-1.5 text-xs text-muted"
            >
              <LoaderCircle
                aria-hidden="true"
                className="size-3.5 animate-spin"
              />
              Asking your browser for permission...
            </p>
          ) : null}

          {notice ? (
            <InlineAlert tone={notice.tone}>{notice.text}</InlineAlert>
          ) : null}
          </div>
        ) : null}

        <SettingRow
          labelId="notify-activities-label"
          title="New activities"
          description="When a new activity is ready to view."
          control={
            <ToggleSwitch
              labelledBy="notify-activities-label"
              checked={preferences.notifyActivities}
              disabled={subDisabled}
              onChange={(value) => setPreference({ notifyActivities: value })}
            />
          }
        />

        <SettingRow
          labelId="notify-planned-label"
          title="Planned sessions"
          description="On the day of a planned workout or race."
          control={
            <ToggleSwitch
              labelledBy="notify-planned-label"
              checked={preferences.notifyPlanned}
              disabled={subDisabled}
              onChange={(value) => setPreference({ notifyPlanned: value })}
            />
          }
        />

        <SettingRow
          labelId="notify-reminders-label"
          title="Reminders"
          description="Up to one hour before a timed session starts."
          control={
            <ToggleSwitch
              labelledBy="notify-reminders-label"
              checked={preferences.notifyReminders}
              disabled={subDisabled}
              onChange={(value) => setPreference({ notifyReminders: value })}
            />
          }
        />

        <SettingRow
          labelId="notify-notes-label"
          title="Notes"
          description="Calendar notes for today."
          control={
            <ToggleSwitch
              labelledBy="notify-notes-label"
              checked={preferences.notifyNotes}
              disabled={subDisabled}
              onChange={(value) => setPreference({ notifyNotes: value })}
            />
          }
        />
      </div>
    </CollapsibleSection>
  );
}

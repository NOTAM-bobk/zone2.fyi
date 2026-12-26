/**
 * Browser notification helpers shared by Settings, the Notifications panel,
 * the notification watcher, and tests.
 *
 * The browser permission prompt is requested only from explicit clicks on
 * "Turn on notifications" in Settings or the Notifications panel. Nothing in
 * this module asks for permission on page load.
 */

export type BrowserNotificationPermission =
  | NotificationPermission
  | "unsupported"
  | "unknown";

/** Fired after the permission prompt closes so listeners re-read the status. */
export const NOTIFICATION_PERMISSION_EVENT = "zone2:notification-permission";

const ICON_PATH = "/icons/icon-192.png";

export function notificationSupported(): boolean {
  return typeof window !== "undefined" && "Notification" in window;
}

/**
 * Current browser permission. "unknown" is the server snapshot, "unsupported"
 * means the browser has no Notification API.
 */
export function getBrowserNotificationPermission(): BrowserNotificationPermission {
  if (typeof window === "undefined") return "unknown";
  if (!("Notification" in window)) return "unsupported";
  return Notification.permission;
}

export function notifyPermissionChanged(): void {
  if (typeof window === "undefined") return;
  window.dispatchEvent(new Event(NOTIFICATION_PERMISSION_EVENT));
}

/** Re-read the permission when the tab regains focus or the prompt closes. */
export function subscribeBrowserNotificationPermission(
  onChange: () => void,
): () => void {
  if (typeof window === "undefined") return () => {};
  window.addEventListener(NOTIFICATION_PERMISSION_EVENT, onChange);
  window.addEventListener("focus", onChange);
  document.addEventListener("visibilitychange", onChange);
  return () => {
    window.removeEventListener(NOTIFICATION_PERMISSION_EVENT, onChange);
    window.removeEventListener("focus", onChange);
    document.removeEventListener("visibilitychange", onChange);
  };
}

/**
 * Ask the browser for notification permission. Call this only from a click or
 * tap handler. Browsers show the native prompt here, and only here.
 */
export async function requestBrowserNotificationPermission(): Promise<BrowserNotificationPermission> {
  if (!notificationSupported()) return "unsupported";
  if (Notification.permission !== "default") return Notification.permission;
  try {
    // Older Safari only supports the callback form of requestPermission.
    const result = await new Promise<NotificationPermission>((resolve) => {
      let settled = false;
      const finish = (value: NotificationPermission) => {
        if (settled) return;
        settled = true;
        resolve(value);
      };
      try {
        const maybePromise = Notification.requestPermission(finish);
        if (maybePromise && typeof maybePromise.then === "function") {
          maybePromise.then(finish).catch(() => finish(Notification.permission));
        }
      } catch {
        finish(Notification.permission);
      }
    });
    return result;
  } finally {
    notifyPermissionChanged();
  }
}

export type BrowserNotificationOptions = NotificationOptions & {
  /** In-app navigation for the fallback Notification (no service worker). */
  onClick?: () => void;
};

/**
 * Show one browser notification. Uses the service worker when one is
 * registered so taps open the right page on phones, and falls back to the
 * plain Notification constructor.
 */
export async function showBrowserNotification(
  title: string,
  options: BrowserNotificationOptions = {},
): Promise<boolean> {
  if (!notificationSupported() || Notification.permission !== "granted") {
    return false;
  }
  const { onClick, ...rest } = options;
  const payload: NotificationOptions = {
    icon: ICON_PATH,
    ...rest,
  };
  if (typeof navigator !== "undefined" && "serviceWorker" in navigator) {
    try {
      const registration = await navigator.serviceWorker.getRegistration();
      if (registration) {
        await registration.showNotification(title, payload);
        return true;
      }
    } catch {
      // Fall back to the Notification constructor below.
    }
  }
  try {
    const notification = new Notification(title, payload);
    if (onClick) {
      notification.onclick = () => {
        onClick();
        notification.close();
      };
    }
    return true;
  } catch {
    return false;
  }
}

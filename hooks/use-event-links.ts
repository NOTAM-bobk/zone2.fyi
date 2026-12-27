"use client";

import { useCallback, useMemo, useSyncExternalStore } from "react";
import {
  EVENT_ACTIVITY_LINKS_CHANGE_EVENT,
  EVENT_ACTIVITY_LINKS_STORAGE_KEY,
  MAX_EVENT_ACTIVITY_LINKS,
  parseEventActivityLinks,
  serializeEventActivityLinks,
  type EventActivityLink,
} from "@/lib/event-links";

function subscribeEventLinks(onChange: () => void): () => void {
  window.addEventListener("storage", onChange);
  window.addEventListener(EVENT_ACTIVITY_LINKS_CHANGE_EVENT, onChange);
  return () => {
    window.removeEventListener("storage", onChange);
    window.removeEventListener(EVENT_ACTIVITY_LINKS_CHANGE_EVENT, onChange);
  };
}

function readStoredLinksRaw(): string {
  try {
    return localStorage.getItem(EVENT_ACTIVITY_LINKS_STORAGE_KEY) ?? "";
  } catch {
    return "";
  }
}

function writeEventLinks(next: readonly EventActivityLink[]): boolean {
  try {
    localStorage.setItem(
      EVENT_ACTIVITY_LINKS_STORAGE_KEY,
      serializeEventActivityLinks(next),
    );
    window.dispatchEvent(new Event(EVENT_ACTIVITY_LINKS_CHANGE_EVENT));
    return true;
  } catch {
    return false;
  }
}

/**
 * Manual event-to-activity links from this browser's localStorage. An event
 * and an activity can each have only one link.
 */
export function useEventActivityLinks() {
  const raw = useSyncExternalStore(
    subscribeEventLinks,
    readStoredLinksRaw,
    () => "",
  );
  const links = useMemo<EventActivityLink[]>(
    () => parseEventActivityLinks(raw || null),
    [raw],
  );

  const setLink = useCallback((eventId: string, activityId: string) => {
    const current = parseEventActivityLinks(readStoredLinksRaw() || null);
    const next: EventActivityLink[] = [
      { eventId, activityId },
      ...current.filter(
        (link) => link.eventId !== eventId && link.activityId !== activityId,
      ),
    ].slice(0, MAX_EVENT_ACTIVITY_LINKS);
    return writeEventLinks(next);
  }, []);

  const clearLink = useCallback((eventId: string) => {
    const current = parseEventActivityLinks(readStoredLinksRaw() || null);
    return writeEventLinks(
      current.filter((link) => link.eventId !== eventId),
    );
  }, []);

  return { links, setLink, clearLink };
}

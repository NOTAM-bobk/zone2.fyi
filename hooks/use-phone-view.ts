"use client";

import { useSyncExternalStore } from "react";

// Matches the app shell breakpoint: below md the sidebar is hidden and the
// phone tab bar is shown.
const QUERY = "(max-width: 767px)";

function subscribe(onChange: () => void): () => void {
  const media = window.matchMedia(QUERY);
  media.addEventListener("change", onChange);
  return () => media.removeEventListener("change", onChange);
}

function getSnapshot(): boolean {
  return window.matchMedia(QUERY).matches;
}

/** False on the server so the first render is stable, then the real match. */
function getServerSnapshot(): boolean {
  return false;
}

/** True while the viewport is phone width (same breakpoint as the tab bar). */
export function usePhoneView(): boolean {
  return useSyncExternalStore(subscribe, getSnapshot, getServerSnapshot);
}

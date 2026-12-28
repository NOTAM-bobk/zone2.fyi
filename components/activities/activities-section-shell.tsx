"use client";

import type { ReactNode } from "react";
import { usePathname } from "next/navigation";
import { ActivityFilesTabs } from "@/components/activities/activity-files-tabs";

const TAB_PATHS = new Set([
  "/activities",
  "/activities/saved",
  "/activities/files",
  "/activities/archive",
  "/activities/overlay",
  "/activities/metrics",
]);

/**
 * Keeps the activity view tabs mounted across /activities routes. The route
 * loading skeleton replaces only `children` below the tabs.
 */
export function ActivitiesSectionShell({ children }: { children: ReactNode }) {
  const pathname = usePathname();
  const path =
    pathname.length > 1 && pathname.endsWith("/")
      ? pathname.slice(0, -1)
      : pathname;
  if (!TAB_PATHS.has(path)) return <>{children}</>;
  return (
    <>
      <ActivityFilesTabs />
      {children}
    </>
  );
}

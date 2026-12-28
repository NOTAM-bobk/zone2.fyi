"use client";

import type { ReactNode } from "react";
import Link from "next/link";
import { ChevronRight, FlaskConical } from "lucide-react";
import { usePreferences } from "@/components/providers/preferences-provider";
import { cn } from "@/lib/utils";

/**
 * Shows a feature only when Lab features are on. Otherwise it explains what
 * the feature does and links to the switch in Settings. Lab features can be
 * half finished, so they stay off until the athlete turns them on.
 */
export function LabGate({
  feature,
  children,
  className,
}: {
  feature: string;
  children: ReactNode;
  className?: string;
}) {
  const { preferences } = usePreferences();
  if (preferences.betaFeatures) return <>{children}</>;

  return (
    <section
      aria-label={`${feature} is a Lab feature`}
      className={cn(
        "flex flex-wrap items-start justify-between gap-x-6 gap-y-3 rounded-2xl border border-dashed border-outline bg-surface-muted/40 p-5 sm:p-6",
        className,
      )}
    >
      <div className="flex min-w-0 flex-1 basis-64 items-start gap-3">
        <span
          aria-hidden="true"
          className="grid size-9 shrink-0 place-items-center rounded-lg bg-surface-container text-muted"
        >
          <FlaskConical className="size-4" strokeWidth={1.8} />
        </span>
        <div className="min-w-0">
          <h2 className="text-sm font-semibold text-on-surface">
            {feature} is a Lab feature
          </h2>
          <p className="mt-1 max-w-2xl text-sm leading-relaxed text-muted">
            Lab features are new and may be half finished or buggy. Turn on
            Lab features in Settings to use {feature.toLowerCase()}.
          </p>
        </div>
      </div>
      <Link
        href="/settings#lab"
        className="inline-flex h-9 shrink-0 items-center gap-1.5 rounded-full border border-input bg-background px-3 text-xs font-medium text-on-surface shadow-xs transition-colors duration-150 hover:bg-surface-container focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
      >
        Open Lab features
        <ChevronRight aria-hidden="true" className="size-3.5" strokeWidth={1.9} />
      </Link>
    </section>
  );
}

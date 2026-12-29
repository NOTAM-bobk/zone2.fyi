"use client";

import Link from "next/link";
import { EmptyStage } from "@/components/app/empty-stage";
import { FatigueTestsView } from "@/components/fitness/fatigue-tests-view";
import { buttonClassName } from "@/components/ui/button";

/**
 * Fatigue tests inside the Tools page. Without a training data connection,
 * show what the tool needs instead of an empty chart.
 */
export function FatigueTestsTool({ filesOnly = false }: { filesOnly?: boolean }) {
  if (filesOnly) {
    return (
      <EmptyStage
        label="Not connected yet"
        title="Connect a wearable to run fatigue tests"
        body="Fatigue tests compare steady efforts over time from your activity history. Connect intervals.icu, Garmin Connect, Fitbit, or COROS in Settings to fill this tool."
      >
        <Link href="/settings#connections-heading" className={buttonClassName()}>
          Open Settings
        </Link>
      </EmptyStage>
    );
  }
  return <FatigueTestsView />;
}

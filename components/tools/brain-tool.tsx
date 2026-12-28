"use client";

import { AthleteBrainView } from "@/components/brain/athlete-brain-view";

/**
 * Athlete Brain inside the Tools page. The particle canvas fills its parent,
 * so it sits in a fixed-height rounded viewport within the tool panel.
 */
export function BrainTool({
  intervalsConnected,
}: {
  intervalsConnected: boolean;
}) {
  return (
    <div className="relative h-[min(70dvh,42rem)] min-h-[26rem] overflow-hidden rounded-2xl border border-outline bg-black shadow-panel">
      <AthleteBrainView intervalsConnected={intervalsConnected} />
    </div>
  );
}

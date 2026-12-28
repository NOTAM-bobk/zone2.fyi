"use client";

import { StreamZonesPanel } from "@/components/tools/stream-zones-panel";
import { LabGate } from "@/components/ui/lab-gate";

/** Tools tab wrapper so custom stream zones stay behind Lab features. */
export function StreamZonesTool() {
  return (
    <LabGate feature="Stream zones">
      <StreamZonesPanel />
    </LabGate>
  );
}

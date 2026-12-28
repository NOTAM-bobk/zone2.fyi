import type { ReactNode } from "react";
import { ActivitiesSectionShell } from "@/components/activities/activities-section-shell";

export default function ActivitiesLayout({ children }: { children: ReactNode }) {
  return <ActivitiesSectionShell>{children}</ActivitiesSectionShell>;
}

import type { Metadata } from "next";
import { StravaArchiveView } from "@/components/activities/strava-archive-view";
import { requireSession } from "@/lib/session-server";

export const metadata: Metadata = {
  title: "Strava archive",
};

export default async function StravaArchivePage() {
  const session = await requireSession();
  return <StravaArchiveView readOnly={Boolean(session.demo)} />;
}

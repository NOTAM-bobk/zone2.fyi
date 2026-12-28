import type { Metadata } from "next";
import { ConnectRequired } from "@/components/app/connect-required";
import { DashboardView } from "@/components/dashboard/dashboard-view";
import { providersFromSession } from "@/lib/providers";
import { readTrainingDataSession } from "@/lib/session-server";

export const metadata: Metadata = {
  title: "Dashboard",
};

export default async function DashboardPage() {
  const session = await readTrainingDataSession();
  if (!session) {
    return <ConnectRequired title="Dashboard" provider="wearable" />;
  }
  const providers = providersFromSession(session);
  return (
    <DashboardView
      intervalsConnected={providers.intervals}
      garminConnected={providers.garmin}
      fitbitConnected={providers.fitbit}
    />
  );
}

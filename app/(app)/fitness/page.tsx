import type { Metadata } from "next";
import { ConnectRequired } from "@/components/app/connect-required";
import { FitnessView } from "@/components/fitness/fitness-view";
import { providersFromSession } from "@/lib/providers";
import { requireSession } from "@/lib/session-server";

export const metadata: Metadata = {
  title: "Fitness & wellness",
};

export default async function FitnessPage() {
  const session = await requireSession();
  const providers = providersFromSession(session);
  const wearableConnected = Boolean(
    providers.polar ||
      providers.suunto ||
      providers.withings ||
      providers.oura ||
      providers.whoop ||
      providers.concept2,
  );
  const hasTrainingData = Boolean(
    session.demo ||
      providers.intervals ||
      providers.garmin ||
      providers.fitbit ||
      providers.coros ||
      providers.wahoo ||
      wearableConnected,
  );
  // Accounts without a wearable can still see fitness and form from their
  // uploaded activity files.
  if (!hasTrainingData && !session.account) {
    return <ConnectRequired title="Fitness & wellness" provider="wearable" />;
  }
  return (
    <FitnessView
      intervalsConnected={providers.intervals}
      garminConnected={providers.garmin}
      fitbitConnected={providers.fitbit}
      corosConnected={providers.coros}
      wearableConnected={wearableConnected}
      filesOnly={!hasTrainingData}
      demo={session.demo === true}
    />
  );
}

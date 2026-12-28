import type { Metadata } from "next";
import { ConnectRequired } from "@/components/app/connect-required";
import { FatigueTestsView } from "@/components/fitness/fatigue-tests-view";
import { readTrainingDataSession } from "@/lib/session-server";

export const metadata: Metadata = {
  title: "Fatigue tests",
};

export default async function FatigueTestsPage() {
  const session = await readTrainingDataSession();
  if (!session) {
    return <ConnectRequired title="Fatigue tests" provider="wearable" />;
  }
  return <FatigueTestsView />;
}

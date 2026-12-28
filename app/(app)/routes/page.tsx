import type { Metadata } from "next";
import { ConnectRequired } from "@/components/app/connect-required";
import { RoutesView } from "@/components/routes/routes-view";
import { readTrainingDataSession } from "@/lib/session-server";

export const metadata: Metadata = {
  title: "Repeat routes",
};

export default async function RoutesPage() {
  const session = await readTrainingDataSession();
  if (!session) return <ConnectRequired title="Repeat routes" provider="wearable" />;
  return <RoutesView />;
}

import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { ConnectRequired } from "@/components/app/connect-required";
import { RouteDetailView } from "@/components/routes/route-detail-view";
import { isValidActivityId } from "@/lib/activity-id";
import { readTrainingDataSession } from "@/lib/session-server";

export const metadata: Metadata = {
  title: "Route",
};

export default async function RouteDetailPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const session = await readTrainingDataSession();
  if (!session) return <ConnectRequired title="Route" provider="wearable" />;
  const { id } = await params;
  if (!isValidActivityId(id)) notFound();
  return <RouteDetailView key={id} routeId={id} />;
}

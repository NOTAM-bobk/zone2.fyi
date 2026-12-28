import type { Metadata } from "next";
import { GearTracker } from "@/components/tools/gear-tracker";
import { readSessionFromCookies } from "@/lib/session-server";

export const metadata: Metadata = {
  title: "Gear",
};

export default async function GearPage() {
  const session = await readSessionFromCookies();
  return (
    <div className="space-y-5 sm:space-y-6">
      <GearTracker demo={Boolean(session?.demo)} />
    </div>
  );
}

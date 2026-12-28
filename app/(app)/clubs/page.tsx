import type { Metadata } from "next";
import { GroupsView } from "@/components/coach/groups-view";
import { CoachModeGate } from "@/components/coach/coach-mode-gate";
import { publicDisplayName } from "@/lib/account/rules";
import { requireSession } from "@/lib/session-server";

export const metadata: Metadata = {
  title: "Groups",
};

export default async function GroupsPage() {
  const session = await requireSession();
  const account = session.account ?? null;
  return (
    <CoachModeGate account={account}>
      <GroupsView
        owner={
          account
            ? {
                publicId: account.publicId,
                name: publicDisplayName(account.displayName),
              }
            : null
        }
      />
    </CoachModeGate>
  );
}

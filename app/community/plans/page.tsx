import type { Metadata } from "next";
import { CommunityPlansLibrary } from "@/components/community/community-plans-library";
import { CommunityFrame } from "@/components/community/community-frame";
import type { CommunityViewer } from "@/components/community/community-shell";
import { readSessionFromCookies } from "@/lib/session-server";

export const dynamic = "force-dynamic";

export const metadata: Metadata = {
  title: "Community plans",
  description:
    "Browse training plans shared by endurance athletes. Copy any plan into your own Planning and edit it freely.",
};

export default async function CommunityPlansPage() {
  const session = await readSessionFromCookies();
  const viewer: CommunityViewer = {
    signedIn: Boolean(session?.account && session.demo !== true),
    isDemo: session?.demo === true,
    accountName: session?.account?.displayName ?? null,
  };
  return (
    <CommunityFrame viewer={viewer}>
      <CommunityPlansLibrary />
    </CommunityFrame>
  );
}

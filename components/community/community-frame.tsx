import type { ReactNode } from "react";
import { AppShell } from "@/components/app/app-shell";
import {
  CommunityShell,
  type CommunityViewer,
} from "@/components/community/community-shell";
import { AppProviders } from "@/components/providers/app-providers";
import { providersFromSession } from "@/lib/providers";
import { readSessionFromCookies } from "@/lib/session-server";

/**
 * Frame for the public community plan pages. Signed-in athletes see the page
 * inside the normal app shell with the sidebar; logged-out visitors and demo
 * sessions keep the simple public shell.
 */
export async function CommunityFrame({
  viewer,
  children,
}: {
  viewer: CommunityViewer;
  children: ReactNode;
}) {
  const session = await readSessionFromCookies();
  const account = session?.account ?? null;
  if (!session || !account || session.demo === true) {
    return <CommunityShell viewer={viewer}>{children}</CommunityShell>;
  }

  const stravaSession =
    session.stravaAthleteId && session.stravaConnectedAt
      ? {
          athleteId: session.stravaAthleteId,
          connectedAt: session.stravaConnectedAt,
        }
      : null;
  const keysNeedSync = Boolean(
    session.keyStore !== "local" && session.keysSynced !== true,
  );

  return (
    <AppProviders
      account={account}
      initialAccountData={undefined}
      avatarSync
      keysNeedSync={keysNeedSync}
    >
      <AppShell
        providers={providersFromSession(session)}
        stravaSession={stravaSession}
        demo={false}
        account={account}
      >
        {children}
      </AppShell>
    </AppProviders>
  );
}

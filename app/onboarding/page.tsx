import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { OnboardingFlow } from "@/components/onboarding/onboarding-flow";
import { AppProviders } from "@/components/providers/app-providers";
import { loadAccountDataSnapshot } from "@/lib/account/server-data";
import { isGoogleConnectionsConfigured } from "@/lib/google/config";
import {
  buildGoogleCalendarNotice,
  buildGoogleTasksNotice,
} from "@/lib/google/notices";
import { providersFromSession } from "@/lib/providers";
import { readSessionFromCookies } from "@/lib/session-server";

export const metadata: Metadata = {
  title: "Welcome",
};

function firstParam(value: string | string[] | undefined): string {
  return (Array.isArray(value) ? value[0] : value) ?? "";
}

export default async function OnboardingPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const [session, params] = await Promise.all([
    readSessionFromCookies(),
    searchParams,
  ]);
  if (!session) redirect("/");
  const account = session.account ?? null;
  if (!account) redirect("/");

  const initialAccountData =
    session.demo !== true ? await loadAccountDataSnapshot(account.id) : null;
  const providers = providersFromSession(session);
  const googleConfigured = isGoogleConnectionsConfigured();

  return (
    <AppProviders account={account} initialAccountData={initialAccountData}>
      <OnboardingFlow
        account={account}
        providers={{
          intervals: providers.intervals,
          garmin: providers.garmin,
          googleTasks: providers.googleTasks,
          googleCalendar: providers.googleCalendar,
        }}
        googleConfigured={googleConfigured}
        initialStep={
          firstParam(params.step) === "google" ? "google" : undefined
        }
        googleTasksNotice={buildGoogleTasksNotice(params)}
        googleCalendarNotice={buildGoogleCalendarNotice(params)}
      />
    </AppProviders>
  );
}

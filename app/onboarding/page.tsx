import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { OnboardingFlow } from "@/components/onboarding/onboarding-flow";
import { AppProviders } from "@/components/providers/app-providers";
import { loadAccountDataSnapshot } from "@/lib/account/server-data";
import { buildCorosNotice } from "@/lib/coros/notices";
import {
  FITBIT_HEALTH_SIGNUP_URL,
  isFitbitConfigured,
} from "@/lib/fitbit/config";
import {
  buildFitbitNotice,
  isAccountNotLinkedReason,
} from "@/lib/fitbit/notices";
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
  const fitbitConfigured = isFitbitConfigured();
  const fitbitNotice = buildFitbitNotice(params);
  const stepParam = firstParam(params.step);
  const initialStep =
    stepParam === "google"
      ? "google"
      : stepParam === "wearable"
        ? "wearable"
        : undefined;

  return (
    <AppProviders account={account} initialAccountData={initialAccountData}>
      <OnboardingFlow
        account={account}
        providers={{
          intervals: providers.intervals,
          garmin: providers.garmin,
          fitbit: providers.fitbit,
          coros: providers.coros,
          googleTasks: providers.googleTasks,
          googleCalendar: providers.googleCalendar,
        }}
        googleConfigured={googleConfigured}
        fitbitConfigured={fitbitConfigured}
        fitbitNotice={fitbitNotice}
        fitbitNoticeSignupUrl={
          fitbitNotice?.tone === "error" && isAccountNotLinkedReason(params.reason)
            ? FITBIT_HEALTH_SIGNUP_URL
            : null
        }
        corosNotice={buildCorosNotice(params)}
        initialStep={initialStep}
        googleTasksNotice={buildGoogleTasksNotice(params)}
        googleCalendarNotice={buildGoogleCalendarNotice(params)}
      />
    </AppProviders>
  );
}

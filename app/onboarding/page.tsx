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
import { isWahooConfigured } from "@/lib/wahoo/config";
import { buildWahooNotice } from "@/lib/wahoo/notices";
import {
  WEARABLE_PROVIDER_IDS,
  type WearableProviderId,
} from "@/lib/wearables/catalog";
import { isWearableConfigured } from "@/lib/wearables/config";
import {
  buildWearableNotice,
  type WearableNotice,
} from "@/lib/wearables/notices";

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
  const wearableConfigured = Object.fromEntries(
    WEARABLE_PROVIDER_IDS.map((provider) => [
      provider,
      isWearableConfigured(provider),
    ]),
  ) as Record<WearableProviderId, boolean>;
  const wearableNotices: Partial<Record<WearableProviderId, WearableNotice>> = {};
  for (const provider of WEARABLE_PROVIDER_IDS) {
    const notice = buildWearableNotice(provider, params[provider], params.reason);
    if (notice) wearableNotices[provider] = notice;
  }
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
          polar: providers.polar,
          suunto: providers.suunto,
          withings: providers.withings,
          oura: providers.oura,
          whoop: providers.whoop,
          wahoo: providers.wahoo,
          concept2: providers.concept2,
          googleTasks: providers.googleTasks,
          googleCalendar: providers.googleCalendar,
        }}
        wearableConfigured={wearableConfigured}
        wearableNotices={wearableNotices}
        wahooConfigured={isWahooConfigured()}
        wahooNotice={buildWahooNotice(params)}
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

import type { Metadata } from "next";
import { notFound } from "next/navigation";
import {
  SharedActivityUnavailable,
  SharedActivityView,
} from "@/components/shared/shared-activity-view";
import {
  AccountStoreError,
  getSharedActivityByToken,
  isAccountStoreConfigured,
} from "@/lib/account/supabase";
import {
  SHARE_TOKEN_PATTERN,
  type PublicSharedActivity,
} from "@/lib/activity-visibility";

export const dynamic = "force-dynamic";

export const metadata: Metadata = {
  title: "Shared activity",
  description: "A training activity shared from zone2.fyi.",
  robots: { index: false, follow: false },
};

export default async function SharedActivityPage({
  params,
}: {
  params: Promise<{ token: string }>;
}) {
  const { token } = await params;
  if (!SHARE_TOKEN_PATTERN.test(token)) notFound();
  if (!isAccountStoreConfigured()) return <SharedActivityUnavailable />;

  let activity: PublicSharedActivity | null = null;
  try {
    activity = await getSharedActivityByToken(token);
  } catch (error) {
    if (
      error instanceof AccountStoreError &&
      (error.code === "account_store_not_configured" ||
        error.code === "account_store_not_ready")
    ) {
      return <SharedActivityUnavailable />;
    }
    return <SharedActivityUnavailable />;
  }
  if (!activity) notFound();

  return <SharedActivityView activity={activity} />;
}

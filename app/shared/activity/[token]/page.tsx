import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { Mascot } from "@/components/ui/mascot";
import { SportTile } from "@/components/ui/sport-mark";
import {
  AccountStoreError,
  getSharedActivityByToken,
  isAccountStoreConfigured,
} from "@/lib/account/supabase";
import {
  SHARE_TOKEN_PATTERN,
  type PublicSharedActivity,
} from "@/lib/activity-visibility";
import { formatDayLong } from "@/lib/calendar-format";
import { dateKeyFromDateTime } from "@/lib/date-keys";
import { getSportGroup, getSportLabel } from "@/lib/sports";
import {
  formatDistanceShort,
  formatDurationShort,
  formatElevation,
  formatPace,
  formatSpeed,
} from "@/lib/units";

export const dynamic = "force-dynamic";

export const metadata: Metadata = {
  title: "Shared activity",
  description: "A training activity shared from zone2.fyi.",
  robots: { index: false, follow: false },
};

function Stat({
  label,
  value,
}: {
  label: string;
  value: string;
}) {
  return (
    <div className="rounded-2xl bg-surface-container px-4 py-3.5">
      <dt className="text-xs font-medium text-muted">{label}</dt>
      <dd className="mt-1 text-xl font-semibold tnum text-on-surface">
        {value}
      </dd>
    </div>
  );
}

function SharedActivityUnavailable() {
  return (
    <main className="mx-auto flex min-h-dvh w-full max-w-xl flex-col justify-center px-4 py-10 sm:px-6">
      <section className="rounded-3xl surface-3d p-6 text-center shadow-panel sm:p-8">
        <Mascot size={72} pose="rest" className="mx-auto" />
        <h1 className="mt-4 display-title text-xl text-on-surface">
          This shared activity is not available right now
        </h1>
        <p className="mx-auto mt-2 max-w-sm text-sm leading-relaxed text-muted">
          Ask the athlete for a new link, or try again in a moment.
        </p>
        <Link
          href="/"
          className="mt-5 inline-flex text-sm font-medium text-on-surface underline decoration-outline-strong underline-offset-4 hover:decoration-primary"
        >
          Go to zone2.fyi
        </Link>
      </section>
    </main>
  );
}

function buildStats(activity: PublicSharedActivity) {
  const stats: { label: string; value: string }[] = [];
  const group = getSportGroup(activity.type);
  const distance = activity.distanceMeters;
  const time = activity.movingTimeSeconds;
  const units = activity.units;

  if (time !== null && time > 0) {
    stats.push({ label: "Moving time", value: formatDurationShort(time) });
  }
  if (distance !== null && distance > 0) {
    stats.push({ label: "Distance", value: formatDistanceShort(distance, units) });
  }
  if (time !== null && time > 0 && distance !== null && distance > 0) {
    if (group === "run" || group === "walk") {
      stats.push({
        label: "Pace",
        value: formatPace(time / (distance / 1_000), units),
      });
    } else if (group === "ride") {
      stats.push({ label: "Average speed", value: formatSpeed(distance / time, units) });
    }
  }
  if (activity.averageHeartRate !== null && activity.averageHeartRate > 0) {
    stats.push({
      label: "Average heart rate",
      value: `${Math.round(activity.averageHeartRate)} bpm`,
    });
  }
  if (activity.averageWatts !== null && activity.averageWatts > 0) {
    stats.push({
      label: "Average power",
      value: `${Math.round(activity.averageWatts)} W`,
    });
  }
  if (activity.trainingLoad !== null && activity.trainingLoad > 0) {
    stats.push({
      label: "Training load",
      value: String(Math.round(activity.trainingLoad)),
    });
  }
  if (activity.elevationGainMeters !== null && activity.elevationGainMeters > 0) {
    stats.push({
      label: "Elevation gain",
      value: formatElevation(activity.elevationGainMeters, units),
    });
  }
  return stats;
}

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

  const group = getSportGroup(activity.type);
  const sportLabel = activity.type ? getSportLabel(activity.type) : null;
  const dayKey = dateKeyFromDateTime(activity.startDateLocal);
  const dateLabel = dayKey ? formatDayLong(dayKey) : null;
  const stats = buildStats(activity);
  const subtitle = [sportLabel, dateLabel].filter(Boolean).join(" · ");

  return (
    <main className="mx-auto flex min-h-dvh w-full max-w-xl flex-col justify-center px-4 py-10 sm:px-6">
      <div className="mb-4 flex items-center justify-between px-1">
        <Link
          href="/"
          className="text-sm font-semibold text-on-surface transition-colors hover:text-primary"
        >
          zone2.fyi
        </Link>
        <span className="text-xs font-medium text-muted">Shared activity</span>
      </div>

      <article className="rounded-3xl surface-3d p-6 shadow-panel sm:p-8">
        <div className="flex items-start gap-4 sm:gap-5">
          <SportTile group={group} size="lg" className="mt-1" />
          <div className="min-w-0 flex-1">
            <h1 className="display-title text-balance text-2xl text-on-surface sm:text-3xl">
              {activity.name}
            </h1>
            {subtitle ? (
              <p className="mt-1.5 text-sm text-muted">{subtitle}</p>
            ) : null}
            <p className="mt-1 text-sm text-muted">
              Shared by{" "}
              <span className="font-medium text-on-surface">
                {activity.athleteName}
              </span>
            </p>
          </div>
        </div>

        {stats.length > 0 ? (
          <dl className="mt-6 grid grid-cols-2 gap-3 sm:grid-cols-3">
            {stats.map((stat) => (
              <Stat key={stat.label} label={stat.label} value={stat.value} />
            ))}
          </dl>
        ) : (
          <p className="mt-6 text-sm text-muted">
            This activity has no summary numbers to show.
          </p>
        )}

        <p className="mt-6 border-t border-outline pt-4 text-xs leading-relaxed text-muted">
          Only this summary is shown on the link. Streams, notes, and account
          details stay private.
        </p>
      </article>
    </main>
  );
}

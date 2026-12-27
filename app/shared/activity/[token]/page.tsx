import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { Lock } from "lucide-react";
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
import { cn } from "@/lib/utils";

export const dynamic = "force-dynamic";

export const metadata: Metadata = {
  title: "Shared activity",
  description: "A training activity shared from zone2.fyi.",
  robots: { index: false, follow: false },
};

type SharedStat = { label: string; value: string };

function buildStats(activity: PublicSharedActivity): {
  headline: SharedStat[];
  details: SharedStat[];
} {
  const headline: SharedStat[] = [];
  const details: SharedStat[] = [];
  const group = getSportGroup(activity.type);
  const distance = activity.distanceMeters;
  const time = activity.movingTimeSeconds;
  const units = activity.units;

  if (time !== null && time > 0) {
    headline.push({ label: "Moving time", value: formatDurationShort(time) });
  }
  if (distance !== null && distance > 0) {
    headline.push({
      label: "Distance",
      value: formatDistanceShort(distance, units),
    });
  }
  if (time !== null && time > 0 && distance !== null && distance > 0) {
    if (group === "run" || group === "walk") {
      headline.push({
        label: "Pace",
        value: formatPace(time / (distance / 1_000), units),
      });
    } else if (group === "ride") {
      headline.push({
        label: "Average speed",
        value: formatSpeed(distance / time, units),
      });
    }
  }

  if (activity.averageHeartRate !== null && activity.averageHeartRate > 0) {
    details.push({
      label: "Average heart rate",
      value: `${Math.round(activity.averageHeartRate)} bpm`,
    });
  }
  if (activity.averageWatts !== null && activity.averageWatts > 0) {
    details.push({
      label: "Average power",
      value: `${Math.round(activity.averageWatts)} W`,
    });
  }
  if (activity.trainingLoad !== null && activity.trainingLoad > 0) {
    details.push({
      label: "Training load",
      value: String(Math.round(activity.trainingLoad)),
    });
  }
  if (activity.elevationGainMeters !== null && activity.elevationGainMeters > 0) {
    details.push({
      label: "Elevation gain",
      value: formatElevation(activity.elevationGainMeters, units),
    });
  }

  return { headline, details };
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
  const { headline, details } = buildStats(activity);
  const subtitle = [sportLabel, dateLabel].filter(Boolean).join(" · ");
  const hasStats = headline.length > 0 || details.length > 0;

  return (
    <main className="mx-auto flex min-h-dvh w-full max-w-2xl flex-col px-4 py-4 sm:px-6 sm:py-7">
      <header className="flex items-center justify-between gap-3 px-1">
        <Link
          href="/"
          aria-label="zone2.fyi home"
          className="inline-flex items-center gap-2 rounded-xl focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
        >
          <Mascot
            bare
            pose="run"
            size={36}
            className="pointer-events-none -rotate-6 opacity-90"
          />
          <span className="wordmark text-[1.1rem] leading-none text-on-surface">
            zone2.fyi
          </span>
        </Link>
        <span className="inline-flex items-center gap-1.5 text-xs font-medium text-muted">
          <Lock aria-hidden="true" className="size-3.5" strokeWidth={1.8} />
          Shared activity
        </span>
      </header>

      <div className="flex flex-1 flex-col justify-center py-6 sm:py-10">
        <article className="overflow-hidden rounded-3xl surface-3d shadow-panel">
          <div className="p-5 sm:p-8">
            <div className="flex items-start gap-4 sm:gap-5">
              <SportTile group={group} size="lg" className="mt-0.5" />
              <div className="min-w-0 flex-1">
                <h1 className="display-title text-balance text-[1.65rem] leading-tight text-on-surface sm:text-[2.1rem]">
                  {activity.name}
                </h1>
                {subtitle ? (
                  <p className="mt-2 flex flex-wrap items-center gap-x-2 gap-y-1 text-sm text-muted">
                    {[sportLabel, dateLabel]
                      .filter((part): part is string => Boolean(part))
                      .map((part, index) => (
                        <span
                          key={part}
                          className="inline-flex items-center gap-2"
                        >
                          {index > 0 ? (
                            <span
                              aria-hidden="true"
                              className="text-outline-strong"
                            >
                              ·
                            </span>
                          ) : null}
                          <span className={index > 0 ? "tnum" : undefined}>
                            {part}
                          </span>
                        </span>
                      ))}
                  </p>
                ) : null}
                <p className="mt-1.5 text-sm text-muted">
                  Shared by{" "}
                  <span className="font-medium text-on-surface">
                    {activity.athleteName}
                  </span>
                </p>
              </div>
            </div>

            {hasStats ? (
              <>
                {headline.length > 0 ? (
                  <dl className="mt-7 grid grid-cols-2 gap-2.5 sm:grid-cols-3">
                    {headline.map((stat) => (
                      <div
                        key={stat.label}
                        className="min-w-0 rounded-2xl bg-surface-container/60 px-4 py-3.5"
                      >
                        <dt className="text-xs font-medium text-muted">
                          {stat.label}
                        </dt>
                        <dd className="display-number mt-1.5 whitespace-nowrap text-[1.4rem] leading-none text-on-surface sm:text-[1.6rem]">
                          {stat.value}
                        </dd>
                      </div>
                    ))}
                  </dl>
                ) : null}

                {details.length > 0 ? (
                  <dl
                    className={cn(
                      "overflow-hidden rounded-2xl border border-outline",
                      headline.length > 0 && "mt-3",
                    )}
                  >
                    {details.map((stat, index) => (
                      <div
                        key={stat.label}
                        className={cn(
                          "flex items-baseline justify-between gap-4 px-4 py-3",
                          index > 0 && "border-t border-outline",
                        )}
                      >
                        <dt className="text-sm text-muted">{stat.label}</dt>
                        <dd className="tnum shrink-0 text-sm font-semibold text-on-surface">
                          {stat.value}
                        </dd>
                      </div>
                    ))}
                  </dl>
                ) : null}
              </>
            ) : (
              <p className="mt-6 rounded-2xl border border-dashed border-outline px-4 py-4 text-sm text-muted">
                This activity has no summary numbers to show.
              </p>
            )}
          </div>

          <div className="flex items-start gap-2 border-t border-outline bg-surface-muted/40 px-5 py-4 text-xs leading-relaxed text-muted sm:px-8">
            <Lock
              aria-hidden="true"
              className="mt-0.5 size-3.5 shrink-0"
              strokeWidth={1.8}
            />
            <p>
              Only this summary is shown on the link. Streams, notes, and
              account details stay private.
            </p>
          </div>
        </article>
      </div>

      <footer className="px-1 text-center text-xs text-muted">
        <Link
          href="/"
          className="underline decoration-outline-strong underline-offset-4 transition-colors hover:text-on-surface"
        >
          Training dashboard on zone2.fyi
        </Link>
      </footer>
    </main>
  );
}

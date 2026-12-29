import Link from "next/link";
import {
  Flame,
  HeartPulse,
  Lock,
  Mountain,
  Zap,
  type LucideIcon,
} from "lucide-react";
import { FooterBadges } from "@/components/shared/footer-badges";
import { Mascot } from "@/components/ui/mascot";
import { SportTile } from "@/components/ui/sport-mark";
import type { PublicSharedActivity } from "@/lib/activity-visibility";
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

type SharedStat = { label: string; value: string };
type SharedDetail = SharedStat & { icon: LucideIcon };

function buildStats(activity: PublicSharedActivity): {
  headline: SharedStat[];
  details: SharedDetail[];
} {
  const headline: SharedStat[] = [];
  const details: SharedDetail[] = [];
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
      icon: HeartPulse,
      label: "Avg heart rate",
      value: `${Math.round(activity.averageHeartRate)} bpm`,
    });
  }
  if (activity.averageWatts !== null && activity.averageWatts > 0) {
    details.push({
      icon: Zap,
      label: "Avg power",
      value: `${Math.round(activity.averageWatts)} W`,
    });
  }
  if (activity.trainingLoad !== null && activity.trainingLoad > 0) {
    details.push({
      icon: Flame,
      label: "Training load",
      value: String(Math.round(activity.trainingLoad)),
    });
  }
  if (activity.elevationGainMeters !== null && activity.elevationGainMeters > 0) {
    details.push({
      icon: Mountain,
      label: "Elevation gain",
      value: formatElevation(activity.elevationGainMeters, units),
    });
  }

  return { headline, details };
}

export function SharedActivityUnavailable() {
  return (
    <main className="mx-auto flex min-h-dvh w-full max-w-xl flex-col justify-center px-4 py-6 sm:px-6 sm:py-8">
      <section className="rounded-3xl surface-3d p-6 text-center shadow-panel sm:p-8">
        <Mascot size={72} pose="rest" className="mx-auto" />
        <h1 className="mt-4 display-title text-2xl text-on-surface">
          This shared activity is not available right now
        </h1>
        <p className="mx-auto mt-2 max-w-sm text-sm leading-relaxed text-muted">
          Ask the athlete for a new link, or try again in a moment.
        </p>
        <Link
          href="/"
          className="mt-6 inline-flex text-sm font-medium text-on-surface underline decoration-outline-strong underline-offset-4 hover:decoration-primary"
        >
          Go to zone2.fyi
        </Link>
      </section>
    </main>
  );
}

/**
 * Public summary of one shared activity. Spacing uses the 8-point grid and a
 * four-step type scale: title (24/36), primary stats (24/30), body (14), and
 * labels (12).
 */
export function SharedActivityView({
  activity,
}: {
  activity: PublicSharedActivity;
}) {
  const group = getSportGroup(activity.type);
  const sportLabel = activity.type ? getSportLabel(activity.type) : null;
  const dayKey = dateKeyFromDateTime(activity.startDateLocal);
  const dateLabel = dayKey ? formatDayLong(dayKey) : null;
  const { headline, details } = buildStats(activity);
  const hasStats = headline.length > 0 || details.length > 0;

  return (
    <main className="mx-auto flex min-h-dvh w-full max-w-2xl flex-col px-4 py-6 sm:px-6 sm:py-8">
      <header className="flex items-center justify-between gap-4">
        <Link
          href="/"
          aria-label="zone2.fyi home"
          className="inline-flex items-center gap-2 rounded-xl focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
        >
          <Mascot
            bare
            pose="run"
            size={40}
            className="pointer-events-none -rotate-6 opacity-90"
          />
          <span className="wordmark text-[1.1rem] leading-none text-on-surface">
            zone2.fyi
          </span>
        </Link>
        <span className="inline-flex items-center gap-2 text-xs font-medium text-muted">
          <Lock aria-hidden="true" className="size-4" strokeWidth={1.8} />
          Shared activity
        </span>
      </header>

      <div className="flex flex-1 flex-col justify-center py-6 sm:py-8">
        <article className="overflow-hidden rounded-3xl surface-3d shadow-panel">
          <div className="p-6 sm:p-8">
            <div className="flex items-start gap-4">
              <SportTile group={group} size="lg" className="shrink-0" />
              <div className="min-w-0 flex-1">
                <h1 className="display-title text-balance text-2xl leading-tight text-on-surface sm:text-4xl">
                  {activity.name}
                </h1>
                {sportLabel || dateLabel ? (
                  <p className="mt-2 text-sm text-muted">
                    {sportLabel ? <span>{sportLabel}</span> : null}
                    {sportLabel && dateLabel ? (
                      <span
                        aria-hidden="true"
                        className="mx-1.5 text-outline-strong"
                      >
                        ·
                      </span>
                    ) : null}
                    {dateLabel ? <span className="tnum">{dateLabel}</span> : null}
                  </p>
                ) : null}
                <p className="mt-1 text-sm text-muted">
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
                  <dl className="mt-8 grid grid-cols-2 gap-2 sm:grid-cols-3">
                    {headline.map((stat, index) => {
                      const wide =
                        headline.length % 2 === 1 &&
                        index === headline.length - 1;
                      return (
                        <div
                          key={stat.label}
                          className={cn(
                            "min-w-0 rounded-xl bg-surface-container/70 p-4",
                            wide &&
                              "col-span-2 flex items-center justify-between gap-4 sm:col-span-1 sm:block",
                          )}
                        >
                          <dt className="text-xs font-medium text-muted">
                            {stat.label}
                          </dt>
                          <dd
                            className={cn(
                              "display-number whitespace-nowrap text-2xl leading-none text-on-surface sm:mt-2 sm:text-3xl",
                              wide ? "mt-0" : "mt-2",
                            )}
                          >
                            {stat.value}
                          </dd>
                        </div>
                      );
                    })}
                  </dl>
                ) : null}

                {details.length > 0 ? (
                  <section
                    className={cn(
                      "border-t border-outline pt-6",
                      headline.length > 0 ? "mt-6" : "mt-8",
                    )}
                  >
                    <h2 className="text-sm font-medium text-on-surface">
                      More details
                    </h2>
                    <dl className="mt-4 grid grid-cols-2 gap-x-6 gap-y-4 sm:grid-cols-4">
                      {details.map((detail) => {
                        const Icon = detail.icon;
                        return (
                          <div key={detail.label} className="min-w-0">
                            <dt className="flex items-center gap-2 text-xs text-muted">
                              <Icon
                                aria-hidden="true"
                                className="size-4 shrink-0"
                                strokeWidth={1.8}
                              />
                              <span className="truncate">{detail.label}</span>
                            </dt>
                            <dd className="tnum mt-1 text-sm font-semibold text-on-surface">
                              {detail.value}
                            </dd>
                          </div>
                        );
                      })}
                    </dl>
                  </section>
                ) : null}
              </>
            ) : (
              <p className="mt-8 rounded-xl border border-dashed border-outline p-4 text-sm text-muted">
                This activity has no summary numbers to show.
              </p>
            )}
          </div>

          <div className="flex items-start gap-2 border-t border-outline bg-surface-muted/40 px-6 py-4 text-xs leading-relaxed text-muted sm:px-8">
            <Lock
              aria-hidden="true"
              className="mt-0.5 size-4 shrink-0"
              strokeWidth={1.8}
            />
            <p>
              Only this summary is shown on the link. Streams, notes, and
              account details stay private.
            </p>
          </div>
        </article>
      </div>

      <footer className="flex flex-col items-center gap-3 text-center text-xs text-muted">
        <Link
          href="/"
          className="underline decoration-outline-strong underline-offset-4 transition-colors hover:text-on-surface"
        >
          Training dashboard on zone2.fyi
        </Link>
        <FooterBadges />
      </footer>
    </main>
  );
}

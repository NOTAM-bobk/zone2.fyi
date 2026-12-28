import {
  BedDouble,
  Bike,
  Dumbbell,
  Flag,
  Footprints,
  Gauge,
  Layers,
  Route,
  Zap,
  type LucideIcon,
} from "lucide-react";
import {
  communityDayShort,
  communitySessionTypeLabel,
  type CommunityPlanSession,
  type CommunityPlanStructure,
  type CommunitySessionType,
} from "@/lib/community-plans";
import { cn } from "@/lib/utils";

const SESSION_ICONS: Record<CommunitySessionType, LucideIcon> = {
  easy: Footprints,
  long: Route,
  tempo: Gauge,
  intervals: Zap,
  cross: Bike,
  rest: BedDouble,
  strength: Dumbbell,
  race: Flag,
  brick: Layers,
};

function formatSessionDuration(minutes: number | null): string | null {
  if (minutes === null || minutes <= 0) return null;
  if (minutes < 60) return `${minutes} min`;
  const hours = Math.floor(minutes / 60);
  const rest = minutes % 60;
  return rest === 0 ? `${hours} h` : `${hours} h ${rest} min`;
}

function daySortOrder(day: number): number {
  return day === 0 ? 7 : day;
}

/**
 * Week-by-week view of a community plan's sessions. Public detail pages and
 * the private plan preview share this component.
 */
export function PlanStructureView({
  structure,
  defaultOpenWeeks = 1,
}: {
  structure: CommunityPlanStructure;
  defaultOpenWeeks?: number;
}) {
  return (
    <section
      aria-label="Week by week plan"
      className="overflow-hidden rounded-2xl surface-3d shadow-panel"
    >
      <div className="flex items-baseline justify-between gap-3 border-b border-outline px-4 py-3.5 sm:px-5">
        <h2 className="text-sm font-semibold text-on-surface">Week by week</h2>
        <span className="tnum text-xs text-muted">
          {structure.weeks.length}{" "}
          {structure.weeks.length === 1 ? "week" : "weeks"}
        </span>
      </div>
      <div className="divide-y divide-outline">
        {structure.weeks.map((week, index) => {
          const sessions = [...week.sessions].sort(
            (a, b) => daySortOrder(a.day) - daySortOrder(b.day),
          );
          const activeCount = sessions.filter(
            (session) => session.type !== "rest",
          ).length;
          return (
            <details
              key={week.weekNumber}
              open={index < defaultOpenWeeks}
              className="group"
            >
              <summary className="flex cursor-pointer list-none flex-wrap items-center gap-x-3 gap-y-1.5 px-4 py-3.5 transition-colors hover:bg-surface-muted/50 focus-visible:outline-2 focus-visible:outline-offset-[-2px] focus-visible:outline-ring sm:px-5 [&::-webkit-details-marker]:hidden">
                <span className="flex min-w-0 flex-1 flex-wrap items-center gap-x-2 gap-y-1">
                  <span className="text-sm font-semibold text-on-surface">
                    Week {week.weekNumber}
                  </span>
                  <span className="tnum text-xs text-muted">
                    {activeCount}{" "}
                    {activeCount === 1 ? "session" : "sessions"}
                  </span>
                </span>
                <svg
                  aria-hidden="true"
                  viewBox="0 0 16 16"
                  className="size-3.5 shrink-0 text-muted transition-transform duration-150 group-open:rotate-180"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="1.75"
                >
                  <path
                    d="M4 6l4 4 4-4"
                    strokeLinecap="round"
                    strokeLinejoin="round"
                  />
                </svg>
                {week.focus ? (
                  <p className="w-full text-xs leading-relaxed text-muted">
                    {week.focus}
                  </p>
                ) : null}
              </summary>
              {sessions.length > 0 ? (
                <ul className="divide-y divide-outline border-t border-outline bg-surface-muted/20">
                  {sessions.map((session, sessionIndex) => {
                    const Icon = SESSION_ICONS[session.type];
                    const isRest = session.type === "rest";
                    const isRace = session.type === "race";
                    const duration = formatSessionDuration(
                      session.durationMinutes,
                    );
                    return (
                      <li
                        key={`${week.weekNumber}-${sessionIndex}-${session.name}`}
                        className={cn(
                          "flex items-start gap-3 px-4 py-3 sm:px-5",
                          isRace && "bg-primary-container/25",
                          isRest && "opacity-75",
                        )}
                      >
                        <span
                          aria-hidden="true"
                          className={cn(
                            "mt-0.5 grid size-8 shrink-0 place-items-center rounded-lg",
                            isRace
                              ? "bg-primary text-on-primary"
                              : session.type === "intervals" ||
                                  session.type === "tempo"
                                ? "bg-primary-container/60 text-on-primary-container"
                                : "bg-surface-container text-muted",
                          )}
                        >
                          <Icon className="size-4" strokeWidth={1.8} />
                        </span>
                        <div className="min-w-0 flex-1">
                          <div className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-0.5">
                            <p className="min-w-0 break-words text-sm font-semibold text-on-surface">
                              {session.name}
                            </p>
                            <p className="tnum shrink-0 text-[0.7rem] font-medium text-muted">
                              {communityDayShort(session.day)}
                              {" · "}
                              {communitySessionTypeLabel(session.type)}
                            </p>
                          </div>
                          {session.description ? (
                            <p className="mt-0.5 break-words text-xs leading-relaxed text-muted">
                              {session.description}
                            </p>
                          ) : null}
                          {duration ? (
                            <p className="tnum mt-1.5 text-[0.7rem] font-medium text-on-surface">
                              {duration}
                            </p>
                          ) : null}
                        </div>
                      </li>
                    );
                  })}
                </ul>
              ) : (
                <p className="border-t border-outline px-4 py-3 text-xs text-muted sm:px-5">
                  No sessions in this week.
                </p>
              )}
            </details>
          );
        })}
      </div>
    </section>
  );
}

export function PlanSessionCount({
  structure,
}: {
  structure: CommunityPlanStructure;
}) {
  const count = structure.weeks.reduce(
    (sum, week) =>
      sum + week.sessions.filter((session) => session.type !== "rest").length,
    0,
  );
  return (
    <>
      {count} {count === 1 ? "session" : "sessions"}
    </>
  );
}

export type { CommunityPlanSession };

import Link from "next/link";
import { Copy } from "lucide-react";
import { AnimatedValue } from "@/components/ui/animated-value";
import { SportTile } from "@/components/ui/sport-mark";
import {
  communityGoalLabel,
  communityLevelLabel,
  communityPlanPath,
  communitySportGroup,
  communitySportLabel,
  type CommunityPlanSummary,
} from "@/lib/community-plans";

/** One plan card in the community library. */
export function CommunityPlanCard({ plan }: { plan: CommunityPlanSummary }) {
  return (
    <article className="flex h-full flex-col rounded-2xl surface-3d p-5 shadow-panel transition-colors duration-150 hover:border-outline-strong">
      <div className="flex items-start gap-3">
        <SportTile
          group={communitySportGroup(plan.sport)}
          size="md"
          className="shrink-0"
        />
        <div className="min-w-0 flex-1">
          <h3 className="text-base font-semibold leading-snug text-on-surface">
            <Link
              href={communityPlanPath(plan.id)}
              className="break-words rounded-sm focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring hover:underline hover:decoration-outline-strong hover:underline-offset-4"
            >
              {plan.title}
            </Link>
          </h3>
          <p className="mt-0.5 truncate text-xs text-muted">
            by{" "}
            <span className="font-medium text-on-surface">
              {plan.authorName}
            </span>
          </p>
        </div>
      </div>

      {plan.description ? (
        <p className="mt-3 line-clamp-2 text-sm leading-relaxed text-muted">
          {plan.description}
        </p>
      ) : null}

      <dl className="mt-4 grid grid-cols-2 gap-x-4 gap-y-2 text-xs">
        <div className="min-w-0">
          <dt className="text-muted">Sport</dt>
          <dd className="mt-0.5 truncate font-medium text-on-surface">
            {communitySportLabel(plan.sport)}
          </dd>
        </div>
        <div className="min-w-0">
          <dt className="text-muted">Goal</dt>
          <dd className="mt-0.5 truncate font-medium text-on-surface">
            {communityGoalLabel(plan.goalType)}
          </dd>
        </div>
        <div className="min-w-0">
          <dt className="text-muted">Length</dt>
          <dd className="tnum mt-0.5 font-medium text-on-surface">
            {plan.weeks} {plan.weeks === 1 ? "week" : "weeks"} ·{" "}
            {plan.sessionsPerWeek} / week
          </dd>
        </div>
        <div className="min-w-0">
          <dt className="text-muted">Level</dt>
          <dd className="mt-0.5 truncate font-medium text-on-surface">
            {communityLevelLabel(plan.level)}
          </dd>
        </div>
      </dl>

      <div className="mt-auto flex items-end justify-between gap-3 border-t border-outline pt-3.5">
        <div className="flex flex-wrap gap-1.5">
          {plan.tags.slice(0, 3).map((tag) => (
            <span
              key={tag}
              className="rounded-full bg-surface-container px-2 py-0.5 text-[0.68rem] font-medium text-muted"
            >
              {tag}
            </span>
          ))}
        </div>
        <span className="tnum inline-flex shrink-0 items-center gap-1 text-xs text-muted">
          <Copy aria-hidden="true" className="size-3.5" strokeWidth={1.8} />
          <AnimatedValue
            text={`${plan.copyCount} ${plan.copyCount === 1 ? "copy" : "copies"}`}
            mode="count"
          />
        </span>
      </div>
    </article>
  );
}

"use client";

import { useState, type FormEvent } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import {
  ArrowLeft,
  Copy,
  EyeOff,
  Flag,
  Pencil,
  Trash2,
} from "lucide-react";
import {
  PlanStructureView,
  PlanSessionCount,
} from "@/components/community/plan-structure-view";
import type { CommunityViewer } from "@/components/community/community-shell";
import { AnimatedValue } from "@/components/ui/animated-value";
import { Button, buttonClassName } from "@/components/ui/button";
import { InlineAlert } from "@/components/ui/inline-alert";
import { SportTile } from "@/components/ui/sport-mark";
import { ApiClientError, apiJson } from "@/lib/api-client";
import {
  COMMUNITY_GOAL_OPTIONS,
  COMMUNITY_LEVEL_OPTIONS,
  COMMUNITY_PLANS_PATH,
  COMMUNITY_REPORT_REASON_OPTIONS,
  COMMUNITY_SPORT_OPTIONS,
  communityGoalLabel,
  communityLevelLabel,
  communityPlanPath,
  communitySportGroup,
  communitySportLabel,
  formatCommunityTagsInput,
  parseCommunityTagsInput,
  type CommunityPlanDetail,
  type CommunityReportReason,
} from "@/lib/community-plans";
import { inputClassName } from "@/components/ui/secret-input";
import { cn } from "@/lib/utils";

type CopyState =
  | { status: "idle" }
  | { status: "copying" }
  | { status: "success" }
  | { status: "error"; message: string; needsAccount: boolean };

function formatCommunityDate(value: string): string {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return value.slice(0, 10);
  return new Intl.DateTimeFormat("en-GB", {
    day: "numeric",
    month: "short",
    year: "numeric",
    timeZone: "UTC",
  }).format(date);
}

/**
 * Public detail view of one community plan. Visitors can read every week and
 * copy the plan, logged-out visitors are asked to sign in first, and the
 * owner gets edit, unpublish, and delete controls.
 */
export function CommunityPlanDetailView({
  plan: initialPlan,
  viewer,
  isOwner,
}: {
  plan: CommunityPlanDetail;
  viewer: CommunityViewer;
  isOwner: boolean;
}) {
  const router = useRouter();
  const [plan, setPlan] = useState(initialPlan);
  const [copyState, setCopyState] = useState<CopyState>({ status: "idle" });
  const [reportOpen, setReportOpen] = useState(false);
  const [reportReason, setReportReason] =
    useState<CommunityReportReason>("spam");
  const [reportDetails, setReportDetails] = useState("");
  const [reportBusy, setReportBusy] = useState(false);
  const [reported, setReported] = useState(false);
  const [reportError, setReportError] = useState<string | null>(null);
  const [editing, setEditing] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [ownerBusy, setOwnerBusy] = useState(false);
  const [ownerError, setOwnerError] = useState<string | null>(null);
  const [ownerNotice, setOwnerNotice] = useState<string | null>(null);

  // Owner edit fields.
  const [title, setTitle] = useState(plan.title);
  const [description, setDescription] = useState(plan.description);
  const [authorName, setAuthorName] = useState(plan.authorName);
  const [sport, setSport] = useState(plan.sport);
  const [goalType, setGoalType] = useState(plan.goalType);
  const [level, setLevel] = useState(plan.level);
  const [sessionsPerWeek, setSessionsPerWeek] = useState(
    String(plan.sessionsPerWeek),
  );
  const [tagsInput, setTagsInput] = useState(
    formatCommunityTagsInput(plan.tags),
  );

  const loginHref = `/login?next=${encodeURIComponent(communityPlanPath(plan.id))}`;
  const signupHref = `/signup?next=${encodeURIComponent(communityPlanPath(plan.id))}`;

  async function handleCopy() {
    if (viewer.isDemo) {
      setCopyState({
        status: "error",
        message:
          "Demo mode is read-only. Create an account to copy this plan into your own Planning.",
        needsAccount: true,
      });
      return;
    }
    if (!viewer.signedIn) {
      setCopyState({
        status: "error",
        message: "Sign in to copy this plan to your own Planning.",
        needsAccount: true,
      });
      return;
    }
    setCopyState({ status: "copying" });
    try {
      const result = await apiJson<{ ok: true; copyCount?: unknown }>(
        `/api/community/plans/${encodeURIComponent(plan.id)}/copy`,
        { method: "POST" },
      );
      setPlan((current) => ({
        ...current,
        copyCount:
          typeof result.copyCount === "number" &&
          Number.isFinite(result.copyCount) &&
          result.copyCount >= 0
            ? Math.floor(result.copyCount)
            : current.copyCount + 1,
      }));
      setCopyState({ status: "success" });
    } catch (caught) {
      setCopyState({
        status: "error",
        message:
          caught instanceof ApiClientError
            ? caught.message
            : "Could not copy this plan. Try again.",
        needsAccount:
          caught instanceof ApiClientError &&
          (caught.status === 401 || caught.status === 403),
      });
    }
  }

  async function handleReport(event: FormEvent) {
    event.preventDefault();
    setReportBusy(true);
    setReportError(null);
    try {
      await apiJson(
        `/api/community/plans/${encodeURIComponent(plan.id)}/report`,
        {
          method: "POST",
          body: JSON.stringify({
            reason: reportReason,
            ...(reportDetails.trim() ? { details: reportDetails.trim() } : {}),
          }),
        },
      );
      setReported(true);
      setReportOpen(false);
    } catch (caught) {
      setReportError(
        caught instanceof ApiClientError
          ? caught.message
          : "Could not send this report. Try again.",
      );
    } finally {
      setReportBusy(false);
    }
  }

  async function handleOwnerSave(event: FormEvent) {
    event.preventDefault();
    setOwnerBusy(true);
    setOwnerError(null);
    setOwnerNotice(null);
    const parsedSessions = Number(sessionsPerWeek);
    try {
      const data = await apiJson<{ ok: true; plan: CommunityPlanDetail }>(
        `/api/community/plans/${encodeURIComponent(plan.id)}`,
        {
          method: "PATCH",
          body: JSON.stringify({
            title: title.trim(),
            description: description.trim(),
            authorName: authorName.trim(),
            sport,
            goalType,
            level,
            sessionsPerWeek: Number.isFinite(parsedSessions)
              ? Math.round(parsedSessions)
              : plan.sessionsPerWeek,
            tags: parseCommunityTagsInput(tagsInput),
          }),
        },
      );
      setPlan(data.plan);
      setEditing(false);
      setOwnerNotice("Public details saved.");
      router.refresh();
    } catch (caught) {
      setOwnerError(
        caught instanceof ApiClientError
          ? caught.message
          : "Could not save the changes. Try again.",
      );
    } finally {
      setOwnerBusy(false);
    }
  }

  async function handleUnpublish() {
    setOwnerBusy(true);
    setOwnerError(null);
    try {
      await apiJson(`/api/community/plans/${encodeURIComponent(plan.id)}`, {
        method: "PATCH",
        body: JSON.stringify({ published: false }),
      });
      router.push(COMMUNITY_PLANS_PATH);
      router.refresh();
    } catch (caught) {
      setOwnerError(
        caught instanceof ApiClientError
          ? caught.message
          : "Could not unpublish this plan. Try again.",
      );
      setOwnerBusy(false);
    }
  }

  async function handleDelete() {
    setOwnerBusy(true);
    setOwnerError(null);
    try {
      await apiJson(`/api/community/plans/${encodeURIComponent(plan.id)}`, {
        method: "DELETE",
      });
      router.push(COMMUNITY_PLANS_PATH);
      router.refresh();
    } catch (caught) {
      setOwnerError(
        caught instanceof ApiClientError
          ? caught.message
          : "Could not delete this plan. Try again.",
      );
      setOwnerBusy(false);
    }
  }

  return (
    <div className="space-y-5">
      <Link
        href={COMMUNITY_PLANS_PATH}
        className="inline-flex items-center gap-1.5 text-sm font-medium text-muted transition-colors hover:text-on-surface"
      >
        <ArrowLeft aria-hidden="true" className="size-4" strokeWidth={1.8} />
        All community plans
      </Link>

      <article className="rounded-2xl surface-3d p-5 shadow-panel sm:p-7">
        <div className="flex flex-wrap items-start gap-4">
          <SportTile
            group={communitySportGroup(plan.sport)}
            size="lg"
            className="shrink-0"
          />
          <div className="min-w-0 flex-1">
            <h1 className="display-title break-words text-balance text-2xl leading-tight text-on-surface sm:text-3xl">
              {plan.title}
            </h1>
            <p className="mt-2 text-sm text-muted">
              Shared by{" "}
              <span className="font-medium text-on-surface">
                {plan.authorName}
              </span>
              {plan.publishedAt ? (
                <>
                  <span aria-hidden="true" className="mx-1.5">
                    ·
                  </span>
                  <span className="tnum">
                    Published {formatCommunityDate(plan.publishedAt)}
                  </span>
                </>
              ) : null}
            </p>
          </div>
        </div>

        {plan.description ? (
          <p className="mt-4 max-w-3xl whitespace-pre-line break-words text-sm leading-relaxed text-on-surface">
            {plan.description}
          </p>
        ) : null}

        <dl className="mt-5 grid grid-cols-2 gap-2.5 sm:grid-cols-4">
          <div className="min-w-0 rounded-xl bg-surface-container/60 px-3.5 py-3">
            <dt className="text-[0.68rem] font-medium text-muted">Sport</dt>
            <dd className="mt-1 truncate text-sm font-semibold text-on-surface">
              {communitySportLabel(plan.sport)}
            </dd>
          </div>
          <div className="min-w-0 rounded-xl bg-surface-container/60 px-3.5 py-3">
            <dt className="text-[0.68rem] font-medium text-muted">Goal</dt>
            <dd className="mt-1 truncate text-sm font-semibold text-on-surface">
              {communityGoalLabel(plan.goalType)}
            </dd>
          </div>
          <div className="min-w-0 rounded-xl bg-surface-container/60 px-3.5 py-3">
            <dt className="text-[0.68rem] font-medium text-muted">Length</dt>
            <dd className="mt-1 text-sm font-semibold text-on-surface">
              <span className="tnum block">
                {plan.weeks} {plan.weeks === 1 ? "week" : "weeks"}
              </span>
              <span className="tnum block text-xs font-normal text-muted">
                {plan.sessionsPerWeek} sessions / week
              </span>
            </dd>
          </div>
          <div className="min-w-0 rounded-xl bg-surface-container/60 px-3.5 py-3">
            <dt className="text-[0.68rem] font-medium text-muted">Level</dt>
            <dd className="mt-1 truncate text-sm font-semibold text-on-surface">
              {communityLevelLabel(plan.level)}
            </dd>
          </div>
        </dl>

        {plan.tags.length > 0 ? (
          <ul className="mt-4 flex flex-wrap gap-1.5" aria-label="Tags">
            {plan.tags.map((tag) => (
              <li
                key={tag}
                className="rounded-full bg-surface-container px-2.5 py-1 text-xs font-medium text-muted"
              >
                {tag}
              </li>
            ))}
          </ul>
        ) : null}

        <div className="mt-5 flex flex-wrap items-center gap-3 border-t border-outline pt-5">
          <Button
            size="lg"
            onClick={handleCopy}
            disabled={copyState.status === "copying"}
          >
            <Copy aria-hidden="true" className="size-4" strokeWidth={1.8} />
            {copyState.status === "copying"
              ? "Copying..."
              : "Copy to my plans"}
          </Button>
          <span className="tnum inline-flex items-center gap-1.5 text-xs text-muted">
            <Copy aria-hidden="true" className="size-3.5" strokeWidth={1.8} />
            <span>
              <AnimatedValue
                text={`${plan.copyCount} ${plan.copyCount === 1 ? "copy" : "copies"}`}
                mode="count"
              />{" "}
              · <PlanSessionCount structure={plan.structure} />
            </span>
          </span>
        </div>

        {copyState.status === "success" ? (
          <InlineAlert tone="success" className="mt-4">
            Copied to My plans. You can edit your copy freely, and the original
            plan stays credited.
            <Link
              href="/planning?tab=plans"
              className="mt-1 block font-medium underline underline-offset-4"
            >
              Open My plans
            </Link>
          </InlineAlert>
        ) : null}
        {copyState.status === "error" ? (
          <InlineAlert tone="info" className="mt-4">
            <p>{copyState.message}</p>
            {copyState.needsAccount ? (
              viewer.isDemo ? (
                <Link
                  href={signupHref}
                  className="mt-1 inline-block font-medium underline underline-offset-4"
                >
                  Create an account
                </Link>
              ) : (
                <Link
                  href={loginHref}
                  className="mt-1 inline-block font-medium underline underline-offset-4"
                >
                  Sign in
                </Link>
              )
            ) : null}
          </InlineAlert>
        ) : null}

        {isOwner ? (
          <section
            aria-label="Owner controls"
            className="mt-5 rounded-xl border border-outline bg-surface-muted/50 p-4"
          >
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h2 className="text-sm font-semibold text-on-surface">
                You published this plan
              </h2>
              <div className="flex flex-wrap gap-2">
                <Button
                  variant="outline"
                  size="sm"
                  onClick={() => setEditing((value) => !value)}
                  aria-expanded={editing}
                >
                  <Pencil aria-hidden="true" className="size-3.5" />
                  {editing ? "Close editor" : "Edit details"}
                </Button>
                <Button
                  variant="outline"
                  size="sm"
                  onClick={handleUnpublish}
                  disabled={ownerBusy}
                >
                  <EyeOff aria-hidden="true" className="size-3.5" />
                  Unpublish
                </Button>
                {confirmDelete ? (
                  <span className="inline-flex flex-wrap items-center gap-2">
                    <Button
                      variant="danger"
                      size="sm"
                      onClick={handleDelete}
                      disabled={ownerBusy}
                    >
                      {ownerBusy ? "Deleting..." : "Confirm delete"}
                    </Button>
                    <Button
                      variant="ghost"
                      size="sm"
                      onClick={() => setConfirmDelete(false)}
                      disabled={ownerBusy}
                    >
                      Cancel
                    </Button>
                  </span>
                ) : (
                  <Button
                    variant="ghost"
                    size="sm"
                    onClick={() => setConfirmDelete(true)}
                    disabled={ownerBusy}
                  >
                    <Trash2 aria-hidden="true" className="size-3.5" />
                    Delete
                  </Button>
                )}
              </div>
            </div>
            <p className="mt-1.5 text-xs leading-relaxed text-muted">
              Unpublishing removes it from the library. Your private plan in
              Planning does not change.
            </p>
            {ownerError ? (
              <InlineAlert tone="error" className="mt-3">
                {ownerError}
              </InlineAlert>
            ) : null}
            {ownerNotice ? (
              <InlineAlert tone="success" className="mt-3">
                {ownerNotice}
              </InlineAlert>
            ) : null}

            {editing ? (
              <form
                onSubmit={handleOwnerSave}
                className="mt-4 space-y-3 border-t border-outline pt-4"
              >
                <div>
                  <label
                    htmlFor="owner-title"
                    className="block text-xs font-semibold text-on-surface"
                  >
                    Title
                  </label>
                  <input
                    id="owner-title"
                    type="text"
                    value={title}
                    onChange={(event) => setTitle(event.target.value)}
                    maxLength={80}
                    required
                    className={cn(inputClassName(), "mt-1.5")}
                  />
                </div>
                <div>
                  <label
                    htmlFor="owner-description"
                    className="block text-xs font-semibold text-on-surface"
                  >
                    Description
                  </label>
                  <textarea
                    id="owner-description"
                    value={description}
                    onChange={(event) => setDescription(event.target.value)}
                    rows={3}
                    maxLength={1200}
                    className={cn(inputClassName(), "mt-1.5")}
                  />
                </div>
                <div className="grid gap-3 sm:grid-cols-2">
                  <div className="min-w-0">
                    <label
                      htmlFor="owner-author"
                      className="block text-xs font-semibold text-on-surface"
                    >
                      Public display name
                    </label>
                    <input
                      id="owner-author"
                      type="text"
                      value={authorName}
                      onChange={(event) => setAuthorName(event.target.value)}
                      maxLength={40}
                      className={cn(inputClassName(), "mt-1.5")}
                    />
                  </div>
                  <div className="min-w-0">
                    <label
                      htmlFor="owner-tags"
                      className="block text-xs font-semibold text-on-surface"
                    >
                      Tags
                    </label>
                    <input
                      id="owner-tags"
                      type="text"
                      value={tagsInput}
                      onChange={(event) => setTagsInput(event.target.value)}
                      placeholder="10K, Beginner"
                      className={cn(inputClassName(), "mt-1.5")}
                    />
                  </div>
                  <div className="min-w-0">
                    <label
                      htmlFor="owner-sport"
                      className="block text-xs font-semibold text-on-surface"
                    >
                      Sport
                    </label>
                    <select
                      id="owner-sport"
                      value={sport}
                      onChange={(event) =>
                        setSport(event.target.value as typeof sport)
                      }
                      className={cn(inputClassName(), "mt-1.5")}
                    >
                      {COMMUNITY_SPORT_OPTIONS.map((option) => (
                        <option key={option.value} value={option.value}>
                          {option.label}
                        </option>
                      ))}
                    </select>
                  </div>
                  <div className="min-w-0">
                    <label
                      htmlFor="owner-goal"
                      className="block text-xs font-semibold text-on-surface"
                    >
                      Goal
                    </label>
                    <select
                      id="owner-goal"
                      value={goalType}
                      onChange={(event) =>
                        setGoalType(event.target.value as typeof goalType)
                      }
                      className={cn(inputClassName(), "mt-1.5")}
                    >
                      {COMMUNITY_GOAL_OPTIONS.map((option) => (
                        <option key={option.value} value={option.value}>
                          {option.label}
                        </option>
                      ))}
                    </select>
                  </div>
                  <div className="min-w-0">
                    <label
                      htmlFor="owner-level"
                      className="block text-xs font-semibold text-on-surface"
                    >
                      Level
                    </label>
                    <select
                      id="owner-level"
                      value={level}
                      onChange={(event) =>
                        setLevel(event.target.value as typeof level)
                      }
                      className={cn(inputClassName(), "mt-1.5")}
                    >
                      {COMMUNITY_LEVEL_OPTIONS.map((option) => (
                        <option key={option.value} value={option.value}>
                          {option.label}
                        </option>
                      ))}
                    </select>
                  </div>
                  <div className="min-w-0">
                    <label
                      htmlFor="owner-sessions"
                      className="block text-xs font-semibold text-on-surface"
                    >
                      Sessions per week
                    </label>
                    <input
                      id="owner-sessions"
                      type="number"
                      inputMode="numeric"
                      min={1}
                      max={14}
                      value={sessionsPerWeek}
                      onChange={(event) =>
                        setSessionsPerWeek(event.target.value)
                      }
                      className={cn(inputClassName(), "mt-1.5")}
                    />
                  </div>
                </div>
                <div className="flex flex-wrap gap-2">
                  <Button type="submit" size="sm" disabled={ownerBusy}>
                    {ownerBusy ? "Saving..." : "Save details"}
                  </Button>
                  <Button
                    variant="ghost"
                    size="sm"
                    onClick={() => setEditing(false)}
                    disabled={ownerBusy}
                  >
                    Cancel
                  </Button>
                </div>
              </form>
            ) : null}
          </section>
        ) : null}

        <div className="mt-5 flex flex-wrap items-center justify-between gap-2 border-t border-outline pt-4">
          {reported ? (
            <p className="text-xs text-muted" role="status">
              Report saved for review. Thank you.
            </p>
          ) : (
            <button
              type="button"
              onClick={() => setReportOpen((value) => !value)}
              aria-expanded={reportOpen}
              className="inline-flex items-center gap-1.5 rounded-lg text-xs font-medium text-muted transition-colors hover:text-on-surface focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
            >
              <Flag aria-hidden="true" className="size-3.5" strokeWidth={1.8} />
              {reportOpen ? "Close report form" : "Report this plan"}
            </button>
          )}
          <span className="text-xs text-muted">
            Only shared plan details are shown. Account details stay private.
          </span>
        </div>

        {reportOpen && !reported ? (
          <form
            onSubmit={handleReport}
            className="mt-3 space-y-3 rounded-xl border border-outline bg-surface-muted/50 p-4"
          >
            <div>
              <label
                htmlFor="report-reason"
                className="block text-xs font-semibold text-on-surface"
              >
                Reason
              </label>
              <select
                id="report-reason"
                value={reportReason}
                onChange={(event) =>
                  setReportReason(event.target.value as CommunityReportReason)
                }
                className={cn(inputClassName(), "mt-1.5")}
              >
                {COMMUNITY_REPORT_REASON_OPTIONS.map((option) => (
                  <option key={option.value} value={option.value}>
                    {option.label}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label
                htmlFor="report-details"
                className="block text-xs font-semibold text-on-surface"
              >
                Details (optional)
              </label>
              <textarea
                id="report-details"
                value={reportDetails}
                onChange={(event) => setReportDetails(event.target.value)}
                rows={3}
                maxLength={500}
                className={cn(inputClassName(), "mt-1.5")}
              />
            </div>
            {reportError ? (
              <InlineAlert tone="error">{reportError}</InlineAlert>
            ) : null}
            <Button type="submit" variant="outline" size="sm" disabled={reportBusy}>
              {reportBusy ? "Sending..." : "Send report"}
            </Button>
          </form>
        ) : null}
      </article>

      <PlanStructureView structure={plan.structure} defaultOpenWeeks={1} />

      <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl surface-3d p-5 shadow-panel">
        <p className="text-sm text-muted">
          Want to make this plan yours? Copy it and edit every week.
        </p>
        <Link
          href={COMMUNITY_PLANS_PATH}
          className={buttonClassName({ variant: "outline", size: "sm" })}
        >
          Browse more plans
        </Link>
      </div>
    </div>
  );
}

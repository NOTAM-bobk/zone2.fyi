"use client";

import { useState } from "react";
import Link from "next/link";
import { ExternalLink, Pencil, Plus, Trash2, Users } from "lucide-react";
import { PlanEditor } from "@/components/community/plan-editor";
import { Button, buttonClassName } from "@/components/ui/button";
import { InlineAlert } from "@/components/ui/inline-alert";
import { Mascot } from "@/components/ui/mascot";
import { Skeleton } from "@/components/ui/skeleton";
import {
  useCreateMyPlan,
  useDeleteCommunityPlan,
  useDeleteMyPlan,
  useMyPlans,
  usePublishMyPlan,
  useUpdateCommunityPlan,
  useUpdateMyPlan,
} from "@/hooks/use-community-plans";
import { ApiClientError } from "@/lib/api-client";
import {
  COMMUNITY_PLANS_PATH,
  buildStarterStructure,
  communityGoalLabel,
  communityLevelLabel,
  communityPlanPath,
  communitySessionTypeLabel,
  communitySportLabel,
  type CommunityPlanContent,
  type MyPlan,
} from "@/lib/community-plans";
import { inputClassName } from "@/components/ui/secret-input";
import { cn } from "@/lib/utils";

type View =
  | { mode: "list" }
  | { mode: "create" }
  | { mode: "edit"; plan: MyPlan };

type Notice = { text: string; href?: string; linkLabel?: string };

function newPlanContent(): CommunityPlanContent {
  return {
    title: "",
    description: "",
    sport: "run",
    goalType: "10k",
    weeks: 8,
    sessionsPerWeek: 4,
    level: "intermediate",
    tags: [],
    structure: buildStarterStructure({
      sport: "run",
      level: "intermediate",
      weeks: 8,
      sessionsPerWeek: 4,
    }),
  };
}

function planToContent(plan: MyPlan): CommunityPlanContent {
  return {
    title: plan.title,
    description: plan.description,
    sport: plan.sport,
    goalType: plan.goalType,
    weeks: plan.weeks,
    sessionsPerWeek: plan.sessionsPerWeek,
    level: plan.level,
    tags: plan.tags,
    structure: plan.structure,
  };
}

function errorMessage(caught: unknown, fallback: string): string {
  return caught instanceof ApiClientError ? caught.message : fallback;
}

function publicationLabel(plan: MyPlan): string {
  if (plan.publication?.status === "published") return "Published";
  if (plan.publication) return "Unpublished";
  return "";
}

/**
 * Planning panel for an athlete's own private plans: create from scratch,
 * publish or unpublish to the community library, edit copies, and delete.
 * Copies keep a credit link to the original plan and author.
 */
export function MyPlansPanel({
  accountName = null,
}: {
  accountName?: string | null;
}) {
  const { data, isPending, error: loadError, refetch } = useMyPlans();
  const createPlan = useCreateMyPlan();
  const updatePlan = useUpdateMyPlan();
  const deletePlan = useDeleteMyPlan();
  const publishPlan = usePublishMyPlan();
  const updateCommunityPlan = useUpdateCommunityPlan();
  const deleteCommunityPlan = useDeleteCommunityPlan();

  const [view, setView] = useState<View>({ mode: "list" });
  const [notice, setNotice] = useState<Notice | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);
  const [confirmCommunityDeleteId, setConfirmCommunityDeleteId] =
    useState<string | null>(null);
  const [publishingId, setPublishingId] = useState<string | null>(null);
  const [publishAuthor, setPublishAuthor] = useState("");
  const [busyAction, setBusyAction] = useState<string | null>(null);

  const plans = data?.plans ?? [];
  const demo = data?.demo === true;
  const configured = data?.configured !== false;
  const listMessage = data?.message ?? null;

  function backToList(nextNotice?: Notice | null) {
    setView({ mode: "list" });
    setError(null);
    setConfirmDeleteId(null);
    setConfirmCommunityDeleteId(null);
    setPublishingId(null);
    if (nextNotice !== undefined) setNotice(nextNotice);
  }

  async function handleCreate(
    content: CommunityPlanContent,
    options: { publish: boolean; authorName: string },
  ) {
    setError(null);
    try {
      const result = await createPlan.mutateAsync({
        ...content,
        publish: options.publish,
        ...(options.authorName ? { authorName: options.authorName } : {}),
      });
      if (result.communityPlan) {
        backToList({
          text: "Plan saved and published to the community library.",
          href: communityPlanPath(result.communityPlan.id),
          linkLabel: "View public plan",
        });
      } else {
        backToList({ text: "Plan saved to My plans." });
      }
    } catch (caught) {
      setError(errorMessage(caught, "Could not save the plan. Try again."));
    }
  }

  async function handleEdit(plan: MyPlan, content: CommunityPlanContent) {
    setError(null);
    try {
      await updatePlan.mutateAsync({ planId: plan.id, patch: content });
      backToList({
        text:
          plan.publication?.status === "published"
            ? "Plan saved. The public plan keeps its published version until you edit its details there."
            : "Plan saved to My plans.",
      });
    } catch (caught) {
      setError(errorMessage(caught, "Could not save the plan. Try again."));
    }
  }

  async function handleDeletePrivate(plan: MyPlan) {
    setBusyAction(plan.id);
    setError(null);
    try {
      await deletePlan.mutateAsync({ planId: plan.id });
      setConfirmDeleteId(null);
      setNotice({
        text: plan.publication?.status === "published"
          ? "Private plan deleted. The published community plan stays in the library until you unpublish or delete it there."
          : "Plan deleted.",
      });
    } catch (caught) {
      setError(errorMessage(caught, "Could not delete the plan. Try again."));
    } finally {
      setBusyAction(null);
    }
  }

  async function handlePublish(plan: MyPlan) {
    setBusyAction(plan.id);
    setError(null);
    try {
      const result = await publishPlan.mutateAsync({
        planId: plan.id,
        authorName: publishAuthor.trim() || undefined,
      });
      setPublishingId(null);
      setPublishAuthor("");
      setNotice({
        text:
          plan.publication?.status === "unpublished"
            ? "Plan republished to the community library."
            : "Plan published to the community library.",
        href: communityPlanPath(result.plan.id),
        linkLabel: "View public plan",
      });
    } catch (caught) {
      setError(errorMessage(caught, "Could not publish the plan. Try again."));
    } finally {
      setBusyAction(null);
    }
  }

  async function handleUnpublish(plan: MyPlan) {
    if (!plan.publication) return;
    setBusyAction(plan.id);
    setError(null);
    try {
      await updateCommunityPlan.mutateAsync({
        planId: plan.publication.id,
        patch: { published: false },
      });
      setNotice({
        text: "Plan unpublished. It no longer shows in the community library. Your private plan is unchanged.",
      });
    } catch (caught) {
      setError(errorMessage(caught, "Could not unpublish the plan. Try again."));
    } finally {
      setBusyAction(null);
    }
  }

  async function handleDeleteCommunity(plan: MyPlan) {
    if (!plan.publication) return;
    setBusyAction(plan.id);
    setError(null);
    try {
      await deleteCommunityPlan.mutateAsync({ planId: plan.publication.id });
      setConfirmCommunityDeleteId(null);
      setNotice({
        text: "Plan deleted from the community library. Your private plan is unchanged.",
      });
    } catch (caught) {
      setError(
        errorMessage(caught, "Could not delete the community plan. Try again."),
      );
    } finally {
      setBusyAction(null);
    }
  }

  return (
    <section className="rounded-2xl surface-3d p-4 shadow-panel sm:p-6">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0">
          <h2 className="text-base font-semibold text-on-surface">My plans</h2>
          <p className="mt-1 max-w-2xl text-sm leading-relaxed text-muted">
            Save your own weeks, copy plans from the community, and publish a
            plan when you want to share it.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <Link
            href={COMMUNITY_PLANS_PATH}
            className={buttonClassName({ variant: "outline", size: "sm" })}
          >
            <Users aria-hidden="true" className="size-3.5" strokeWidth={1.8} />
            Community library
          </Link>
          {view.mode === "list" && !demo ? (
            <Button
              size="sm"
              onClick={() => {
                setNotice(null);
                setError(null);
                setView({ mode: "create" });
              }}
            >
              <Plus aria-hidden="true" className="size-3.5" strokeWidth={1.8} />
              New plan
            </Button>
          ) : null}
        </div>
      </div>

      {demo ? (
        <InlineAlert tone="info" className="mt-4">
          Demo mode is read-only. Create an account to save your own plans and
          publish them to the community.{" "}
          <Link href="/signup" className="font-medium underline underline-offset-4">
            Create an account
          </Link>
        </InlineAlert>
      ) : null}

      {notice ? (
        <InlineAlert tone="success" className="mt-4">
          <p>{notice.text}</p>
          {notice.href ? (
            <Link
              href={notice.href}
              className="mt-1 inline-block font-medium underline underline-offset-4"
            >
              {notice.linkLabel ?? "Open"}
            </Link>
          ) : null}
        </InlineAlert>
      ) : null}

      {error ? (
        <InlineAlert tone="error" className="mt-4">
          {error}
        </InlineAlert>
      ) : null}
      {loadError ? (
        <InlineAlert tone="error" className="mt-4">
          Could not load your plans.{" "}
          <button
            type="button"
            onClick={() => void refetch()}
            className="font-medium underline underline-offset-4"
          >
            Try again
          </button>
        </InlineAlert>
      ) : null}

      {view.mode === "create" ? (
        <div className="mt-5 border-t border-outline pt-5">
          <h3 className="text-sm font-semibold text-on-surface">New plan</h3>
          <p className="mt-1 text-xs leading-relaxed text-muted">
            Start from a simple structure, then change any session. Publishing
            is optional.
          </p>
          <div className="mt-4">
            <PlanEditor
              key="create-plan"
              initial={newPlanContent()}
              submitLabel="Save plan"
              busy={createPlan.isPending}
              error={error}
              allowPublish
              defaultAuthorName={accountName ?? ""}
              onSubmit={handleCreate}
              onCancel={() => backToList(null)}
            />
          </div>
        </div>
      ) : null}

      {view.mode === "edit" ? (
        <div className="mt-5 border-t border-outline pt-5">
          <h3 className="text-sm font-semibold text-on-surface">
            Edit plan
          </h3>
          <div className="mt-4">
            <PlanEditor
              key={`edit-${view.plan.id}`}
              initial={planToContent(view.plan)}
              submitLabel="Save changes"
              busy={updatePlan.isPending}
              error={error}
              onSubmit={(content) => handleEdit(view.plan, content)}
              onCancel={() => backToList(null)}
            />
          </div>
        </div>
      ) : null}

      {view.mode === "list" ? (
        <div className="mt-5 border-t border-outline pt-5">
          {isPending ? (
            <div className="space-y-3" aria-hidden="true">
              <Skeleton className="h-24 w-full" rounded="xl" />
              <Skeleton className="h-24 w-full" rounded="xl" />
            </div>
          ) : !configured ? (
            <InlineAlert tone="info">
              {listMessage ??
                "My plans aren't available right now. Something's not right. Try again in a moment."}
            </InlineAlert>
          ) : plans.length === 0 ? (
            <div className="rounded-xl border border-dashed border-outline px-4 py-8 text-center">
              <Mascot bare pose="plan" size={64} className="mx-auto" />
              <h3 className="mt-2 text-sm font-semibold text-on-surface">
                No plans yet
              </h3>
              <p className="mx-auto mt-1 max-w-sm text-sm leading-relaxed text-muted">
                Create a plan from scratch or copy one from the community
                library. Copies land here and can be edited freely.
              </p>
              {!demo ? (
                <div className="mt-4 flex flex-wrap justify-center gap-2">
                  <Button
                    size="sm"
                    onClick={() => {
                      setNotice(null);
                      setView({ mode: "create" });
                    }}
                  >
                    <Plus
                      aria-hidden="true"
                      className="size-3.5"
                      strokeWidth={1.8}
                    />
                    New plan
                  </Button>
                  <Link
                    href={COMMUNITY_PLANS_PATH}
                    className={buttonClassName({ variant: "outline", size: "sm" })}
                  >
                    Browse community plans
                  </Link>
                </div>
              ) : null}
            </div>
          ) : (
            <ul className="grid list-none gap-3 lg:grid-cols-2">
              {plans.map((plan) => {
                const published = plan.publication?.status === "published";
                const statusLabel = publicationLabel(plan);
                const busy = busyAction === plan.id;
                const sessionTypes = Array.from(
                  new Set(
                    plan.structure.weeks
                      .flatMap((week) => week.sessions)
                      .filter((session) => session.type !== "rest")
                      .map((session) => communitySessionTypeLabel(session.type)),
                  ),
                ).slice(0, 3);
                return (
                  <li
                    key={plan.id}
                    className="flex min-w-0 flex-col rounded-xl border border-outline bg-surface p-4"
                  >
                    <div className="flex items-start justify-between gap-2">
                      <h3 className="min-w-0 break-words text-sm font-semibold text-on-surface">
                        {plan.title}
                      </h3>
                      {statusLabel ? (
                        <span
                          className={cn(
                            "shrink-0 rounded-full px-2 py-0.5 text-[0.65rem] font-medium leading-tight",
                            published
                              ? "bg-data-soft text-on-surface"
                              : "bg-surface-container text-muted",
                          )}
                        >
                          {statusLabel}
                        </span>
                      ) : null}
                    </div>
                    <p className="tnum mt-1 text-xs text-muted">
                      {communitySportLabel(plan.sport)} · {plan.weeks}{" "}
                      {plan.weeks === 1 ? "week" : "weeks"} ·{" "}
                      {plan.sessionsPerWeek} / week ·{" "}
                      {communityLevelLabel(plan.level)} ·{" "}
                      {communityGoalLabel(plan.goalType)}
                    </p>
                    {plan.description ? (
                      <p className="mt-2 line-clamp-2 text-xs leading-relaxed text-muted">
                        {plan.description}
                      </p>
                    ) : null}
                    {plan.source ? (
                      <p className="mt-2 break-words text-xs text-muted">
                        Copied from{" "}
                        <Link
                          href={communityPlanPath(plan.source.planId)}
                          className="font-medium text-on-surface underline decoration-outline-strong underline-offset-2 hover:decoration-primary"
                        >
                          {plan.source.title}
                        </Link>{" "}
                        by {plan.source.authorName}
                      </p>
                    ) : null}
                    {sessionTypes.length > 0 ? (
                      <p className="mt-2 text-[0.7rem] text-muted">
                        Includes {sessionTypes.join(", ").toLowerCase()}.
                      </p>
                    ) : null}

                    {publishingId === plan.id ? (
                      <div className="mt-3 rounded-lg border border-outline bg-surface-muted/50 p-3">
                        <label
                          htmlFor={`publish-author-${plan.id}`}
                          className="block text-xs font-semibold text-on-surface"
                        >
                          Public display name
                        </label>
                        <p className="mt-0.5 text-[0.7rem] leading-relaxed text-muted">
                          Optional. Leave blank to use{" "}
                          {accountName || "your profile name"}.
                        </p>
                        <input
                          id={`publish-author-${plan.id}`}
                          type="text"
                          value={publishAuthor}
                          onChange={(event) =>
                            setPublishAuthor(event.target.value)
                          }
                          maxLength={40}
                          placeholder={accountName || "Zone2 athlete"}
                          autoComplete="off"
                          className={cn(inputClassName(), "mt-2")}
                        />
                        <div className="mt-2 flex flex-wrap gap-2">
                          <Button
                            size="sm"
                            onClick={() => void handlePublish(plan)}
                            disabled={busy}
                          >
                            {busy ? "Publishing..." : "Publish plan"}
                          </Button>
                          <Button
                            variant="ghost"
                            size="sm"
                            onClick={() => setPublishingId(null)}
                            disabled={busy}
                          >
                            Cancel
                          </Button>
                        </div>
                      </div>
                    ) : null}

                    <div className="mt-3 flex flex-wrap items-center gap-1.5 border-t border-outline pt-3">
                      <Button
                        variant="outline"
                        size="sm"
                        onClick={() => {
                          setNotice(null);
                          setError(null);
                          setView({ mode: "edit", plan });
                        }}
                        disabled={busy}
                      >
                        <Pencil aria-hidden="true" className="size-3.5" />
                        Edit
                      </Button>
                      {published && plan.publication ? (
                        <>
                          <Link
                            href={communityPlanPath(plan.publication.id)}
                            className={buttonClassName({
                              variant: "outline",
                              size: "sm",
                            })}
                          >
                            <ExternalLink
                              aria-hidden="true"
                              className="size-3.5"
                              strokeWidth={1.8}
                            />
                            View public
                          </Link>
                          <Button
                            variant="outline"
                            size="sm"
                            onClick={() => void handleUnpublish(plan)}
                            disabled={busy}
                          >
                            Unpublish
                          </Button>
                        </>
                      ) : (
                        <Button
                          variant="outline"
                          size="sm"
                          onClick={() => {
                            setPublishingId(plan.id);
                            setPublishAuthor(accountName ?? "");
                          }}
                          disabled={busy || demo}
                        >
                          {plan.publication ? "Republish" : "Publish"}
                        </Button>
                      )}
                      {plan.publication ? (
                        confirmCommunityDeleteId === plan.id ? (
                          <span className="inline-flex flex-wrap items-center gap-1.5">
                            <Button
                              variant="danger"
                              size="sm"
                              onClick={() => void handleDeleteCommunity(plan)}
                              disabled={busy}
                            >
                              Delete public
                            </Button>
                            <Button
                              variant="ghost"
                              size="sm"
                              onClick={() => setConfirmCommunityDeleteId(null)}
                              disabled={busy}
                            >
                              Cancel
                            </Button>
                          </span>
                        ) : (
                          <Button
                            variant="ghost"
                            size="sm"
                            onClick={() =>
                              setConfirmCommunityDeleteId(plan.id)
                            }
                            disabled={busy}
                          >
                            Delete public
                          </Button>
                        )
                      ) : null}
                      {confirmDeleteId === plan.id ? (
                        <span className="inline-flex flex-wrap items-center gap-1.5">
                          <Button
                            variant="danger"
                            size="sm"
                            onClick={() => void handleDeletePrivate(plan)}
                            disabled={busy}
                          >
                            Confirm delete
                          </Button>
                          <Button
                            variant="ghost"
                            size="sm"
                            onClick={() => setConfirmDeleteId(null)}
                            disabled={busy}
                          >
                            Cancel
                          </Button>
                        </span>
                      ) : (
                        <Button
                          variant="ghost"
                          size="sm"
                          onClick={() => setConfirmDeleteId(plan.id)}
                          disabled={busy}
                          className="ml-auto"
                        >
                          <Trash2 aria-hidden="true" className="size-3.5" />
                          Delete
                        </Button>
                      )}
                    </div>
                  </li>
                );
              })}
            </ul>
          )}
        </div>
      ) : null}
    </section>
  );
}

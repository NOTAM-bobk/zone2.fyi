"use client";

import { useMemo, useState, type FormEvent } from "react";
import Link from "next/link";
import { Users } from "lucide-react";
import { Button } from "@/components/ui/button";
import { InlineAlert } from "@/components/ui/inline-alert";
import { inputClassName } from "@/components/ui/secret-input";
import { ApiClientError, apiJson } from "@/lib/api-client";
import {
  communityPlanContentSchema,
  communityPlanPath,
  trainingPlanToCommunityContent,
  type CommunityPlanDetail,
} from "@/lib/community-plans";
import type { TrainingPlan } from "@/lib/plan-templates";
import { cn } from "@/lib/utils";

type PublishResult = {
  ok: true;
  plan: { id: string };
  communityPlan?: CommunityPlanDetail;
};

/**
 * "Publish to community" action shown under a generated race plan. It saves
 * the plan to My plans and publishes a linked community plan in one step.
 */
export function PublishPlanAction({ plan }: { plan: TrainingPlan }) {
  const initial = useMemo(() => trainingPlanToCommunityContent(plan), [plan]);
  const [open, setOpen] = useState(false);
  const [description, setDescription] = useState(initial.description);
  const [authorName, setAuthorName] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [needsAccount, setNeedsAccount] = useState(false);
  const [publishedId, setPublishedId] = useState<string | null>(null);

  async function handlePublish(event: FormEvent) {
    event.preventDefault();
    setError(null);
    setNeedsAccount(false);
    const content = communityPlanContentSchema.safeParse({
      ...initial,
      description: description.trim(),
    });
    if (!content.success) {
      setError(
        content.error.issues[0]?.message ??
          "This plan could not be prepared for publishing.",
      );
      return;
    }
    setBusy(true);
    try {
      const result = await apiJson<PublishResult>("/api/planning/plans", {
        method: "POST",
        body: JSON.stringify({
          ...content.data,
          publish: true,
          ...(authorName.trim() ? { authorName: authorName.trim() } : {}),
        }),
      });
      setPublishedId(result.communityPlan?.id ?? result.plan.id);
      setOpen(false);
    } catch (caught) {
      setError(
        caught instanceof ApiClientError
          ? caught.message
          : "Could not publish this plan. Try again.",
      );
      setNeedsAccount(
        caught instanceof ApiClientError &&
          (caught.status === 401 || caught.status === 403),
      );
    } finally {
      setBusy(false);
    }
  }

  if (publishedId) {
    return (
      <InlineAlert tone="success">
        <p>
          Plan published to the community library and saved to My plans.
        </p>
        <p className="mt-1 flex flex-wrap gap-x-4 gap-y-1 font-medium">
          <Link
            href={communityPlanPath(publishedId)}
            className="underline underline-offset-4"
          >
            View public plan
          </Link>
          <Link
            href="/planning?tab=plans"
            className="underline underline-offset-4"
          >
            Open My plans
          </Link>
        </p>
      </InlineAlert>
    );
  }

  return (
    <div>
      {open ? (
        <form
          onSubmit={handlePublish}
          className="rounded-xl border border-outline bg-surface-muted/50 p-4"
        >
          <h4 className="text-sm font-semibold text-on-surface">
            Publish this plan to the community
          </h4>
          <p className="mt-1 text-xs leading-relaxed text-muted">
            Only the title, description, structure, and display name become
            public. The plan is also saved to My plans.
          </p>
          {error ? (
            <InlineAlert tone="error" className="mt-3">
              <p>{error}</p>
              {needsAccount ? (
                <Link
                  href="/signup"
                  className="mt-1 inline-block font-medium underline underline-offset-4"
                >
                  Create an account
                </Link>
              ) : null}
            </InlineAlert>
          ) : null}
          <div className="mt-3 grid gap-3 sm:grid-cols-[1fr_14rem]">
            <label className="min-w-0">
              <span className="block text-xs font-semibold text-on-surface">
                Description
              </span>
              <textarea
                value={description}
                onChange={(event) => setDescription(event.target.value)}
                rows={3}
                maxLength={1200}
                className={cn(inputClassName(), "mt-1.5")}
              />
            </label>
            <label className="min-w-0">
              <span className="block text-xs font-semibold text-on-surface">
                Public display name
              </span>
              <input
                type="text"
                value={authorName}
                onChange={(event) => setAuthorName(event.target.value)}
                maxLength={40}
                placeholder="Optional. Uses your profile name."
                autoComplete="off"
                className={cn(inputClassName(), "mt-1.5")}
              />
              <span className="mt-1 block text-[0.7rem] leading-relaxed text-muted">
                Shown on the public plan instead of your profile name.
              </span>
            </label>
          </div>
          <div className="mt-3 flex flex-wrap gap-2">
            <Button type="submit" size="sm" disabled={busy}>
              {busy ? "Publishing..." : "Publish plan"}
            </Button>
            <Button
              variant="ghost"
              size="sm"
              onClick={() => {
                setOpen(false);
                setError(null);
              }}
              disabled={busy}
            >
              Cancel
            </Button>
          </div>
        </form>
      ) : (
        <div className="flex flex-wrap items-center gap-2">
          <Button variant="outline" onClick={() => setOpen(true)}>
            <Users aria-hidden="true" className="size-4" strokeWidth={1.8} />
            Publish to community
          </Button>
          {error ? (
            <InlineAlert tone="info" className="w-full">
              <p>{error}</p>
              {needsAccount ? (
                <Link
                  href="/signup"
                  className="mt-1 inline-block font-medium underline underline-offset-4"
                >
                  Create an account
                </Link>
              ) : null}
            </InlineAlert>
          ) : null}
        </div>
      )}
    </div>
  );
}

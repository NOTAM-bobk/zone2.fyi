"use client";

import { useState, type FormEvent } from "react";
import { Plus, Trash2, Wand2 } from "lucide-react";
import { PlanningField } from "@/components/planning/planning-field";
import { Button } from "@/components/ui/button";
import { InlineAlert } from "@/components/ui/inline-alert";
import { inputClassName } from "@/components/ui/secret-input";
import {
  COMMUNITY_DAYS,
  COMMUNITY_GOAL_OPTIONS,
  COMMUNITY_LEVEL_OPTIONS,
  COMMUNITY_SESSION_TYPES,
  COMMUNITY_SPORT_OPTIONS,
  buildStarterStructure,
  communityPlanContentSchema,
  communitySessionTypeLabel,
  formatCommunityTagsInput,
  parseCommunityTagsInput,
  type CommunityGoal,
  type CommunityPlanContent,
  type CommunityPlanSession,
  type CommunityPlanStructure,
  type CommunityPlanWeek,
  type CommunitySessionType,
  type CommunitySport,
} from "@/lib/community-plans";
import { PLAN_LEVELS, type PlanLevel } from "@/lib/plan-templates";
import { cn } from "@/lib/utils";

function daySortOrder(day: number): number {
  return day === 0 ? 7 : day;
}

function sortWeekSessions(week: CommunityPlanWeek): CommunityPlanWeek {
  return {
    ...week,
    sessions: [...week.sessions].sort(
      (a, b) => daySortOrder(a.day) - daySortOrder(b.day),
    ),
  };
}

/**
 * Create or edit a private training plan: details, length, level, tags, and a
 * simple week-by-week session editor. Also used to publish a new plan from
 * scratch when `allowPublish` is on.
 */
export function PlanEditor({
  initial,
  submitLabel = "Save plan",
  busy = false,
  error,
  allowPublish = false,
  defaultAuthorName = "",
  onSubmit,
  onCancel,
}: {
  initial: CommunityPlanContent;
  submitLabel?: string;
  busy?: boolean;
  error?: string | null;
  allowPublish?: boolean;
  defaultAuthorName?: string;
  onSubmit: (
    content: CommunityPlanContent,
    options: { publish: boolean; authorName: string },
  ) => void | Promise<void>;
  onCancel: () => void;
}) {
  const [title, setTitle] = useState(initial.title);
  const [description, setDescription] = useState(initial.description);
  const [sport, setSport] = useState<CommunitySport>(initial.sport);
  const [goalType, setGoalType] = useState<CommunityGoal>(initial.goalType);
  const [level, setLevel] = useState<PlanLevel>(initial.level);
  const [weeksInput, setWeeksInput] = useState(String(initial.weeks));
  const [sessionsInput, setSessionsInput] = useState(
    String(initial.sessionsPerWeek),
  );
  const [tagsInput, setTagsInput] = useState(
    formatCommunityTagsInput(initial.tags),
  );
  const [structure, setStructure] = useState<CommunityPlanStructure>(
    initial.structure,
  );
  const [publish, setPublish] = useState(false);
  const [authorName, setAuthorName] = useState(defaultAuthorName);
  const [localError, setLocalError] = useState<string | null>(null);
  const [openWeek, setOpenWeek] = useState<number | null>(1);

  const weeksNumber = Number(weeksInput);
  const sessionsNumber = Number(sessionsInput);
  const weeksValid =
    Number.isInteger(weeksNumber) && weeksNumber >= 1 && weeksNumber <= 52;
  const sessionsValid =
    Number.isInteger(sessionsNumber) &&
    sessionsNumber >= 1 &&
    sessionsNumber <= 14;

  function resizeStructure(nextWeeks: number) {
    setStructure((current) => {
      if (nextWeeks === current.weeks.length) return current;
      if (nextWeeks < current.weeks.length) {
        return { weeks: current.weeks.slice(0, nextWeeks) };
      }
      const starter = buildStarterStructure({
        sport,
        level,
        weeks: nextWeeks,
        sessionsPerWeek: Number.isInteger(sessionsNumber)
          ? Math.min(14, Math.max(1, sessionsNumber))
          : 4,
      });
      const extra = starter.weeks
        .slice(current.weeks.length)
        .map((week, index) => ({
          ...week,
          weekNumber: current.weeks.length + index + 1,
        }));
      return { weeks: [...current.weeks, ...extra] };
    });
  }

  function handleWeeksChange(raw: string) {
    setWeeksInput(raw);
    const next = Number(raw);
    if (Number.isInteger(next) && next >= 1 && next <= 52) {
      resizeStructure(next);
    }
  }

  function handleGenerate() {
    if (!weeksValid || !sessionsValid) {
      setLocalError(
        "Set a whole number of weeks (1–52) and sessions per week (1–14) first.",
      );
      return;
    }
    setLocalError(null);
    setStructure(
      buildStarterStructure({
        sport,
        level,
        weeks: weeksNumber,
        sessionsPerWeek: sessionsNumber,
      }),
    );
  }

  function updateWeek(weekIndex: number, update: (week: CommunityPlanWeek) => CommunityPlanWeek) {
    setStructure((current) => ({
      weeks: current.weeks.map((week, index) =>
        index === weekIndex ? update(week) : week,
      ),
    }));
  }

  function addSession(weekIndex: number) {
    updateWeek(weekIndex, (week) => {
      if (week.sessions.length >= 21) return week;
      const usedDays = new Set(week.sessions.map((session) => session.day));
      const nextDay =
        COMMUNITY_DAYS.find((day) => !usedDays.has(day.value))?.value ?? 1;
      const session: CommunityPlanSession = {
        day: nextDay,
        type: "easy",
        name: "Easy session",
        description: "",
        durationMinutes: null,
      };
      return sortWeekSessions({ ...week, sessions: [...week.sessions, session] });
    });
  }

  function updateSession(
    weekIndex: number,
    sessionIndex: number,
    patch: Partial<CommunityPlanSession>,
  ) {
    updateWeek(weekIndex, (week) => ({
      ...week,
      sessions: week.sessions.map((session, index) =>
        index === sessionIndex ? { ...session, ...patch } : session,
      ),
    }));
  }

  function removeSession(weekIndex: number, sessionIndex: number) {
    updateWeek(weekIndex, (week) => ({
      ...week,
      sessions: week.sessions.filter((_, index) => index !== sessionIndex),
    }));
  }

  async function handleSubmit(event: FormEvent) {
    event.preventDefault();
    setLocalError(null);
    const parsed = communityPlanContentSchema.safeParse({
      title,
      description,
      sport,
      goalType,
      weeks: weeksNumber,
      sessionsPerWeek: sessionsNumber,
      level,
      tags: parseCommunityTagsInput(tagsInput),
      structure,
    });
    if (!parsed.success) {
      setLocalError(
        parsed.error.issues[0]?.message ?? "Check the plan details and try again.",
      );
      return;
    }
    await onSubmit(parsed.data, {
      publish: allowPublish && publish,
      authorName: authorName.trim(),
    });
  }

  return (
    <form onSubmit={handleSubmit} className="space-y-5">
      {localError || error ? (
        <InlineAlert tone="error">{localError ?? error}</InlineAlert>
      ) : null}

      <section className="rounded-xl border border-outline bg-surface-muted/40 p-4 sm:p-5">
        <h3 className="text-sm font-semibold text-on-surface">Plan details</h3>
        <div className="mt-3 grid gap-3 sm:grid-cols-2">
          <PlanningField
            label="Title"
            htmlFor="plan-editor-title"
            className="sm:col-span-2"
            hint="3 to 80 characters. Shown on the library card and public page."
          >
            <input
              id="plan-editor-title"
              type="text"
              value={title}
              onChange={(event) => setTitle(event.target.value)}
              maxLength={80}
              required
              placeholder="e.g. Autumn half marathon build"
              autoComplete="off"
              className={inputClassName()}
            />
          </PlanningField>
          <PlanningField
            label="Description"
            htmlFor="plan-editor-description"
            className="sm:col-span-2"
            optional
            hint="What the plan is for and who it suits. 1,200 characters max."
          >
            <textarea
              id="plan-editor-description"
              value={description}
              onChange={(event) => setDescription(event.target.value)}
              rows={3}
              maxLength={1200}
              placeholder="A steady 12-week build with one quality day and a long run each weekend."
              className={inputClassName()}
            />
          </PlanningField>
          <PlanningField label="Sport" htmlFor="plan-editor-sport">
            <select
              id="plan-editor-sport"
              value={sport}
              onChange={(event) => setSport(event.target.value as CommunitySport)}
              className={inputClassName()}
            >
              {COMMUNITY_SPORT_OPTIONS.map((option) => (
                <option key={option.value} value={option.value}>
                  {option.label}
                </option>
              ))}
            </select>
          </PlanningField>
          <PlanningField label="Goal distance or event" htmlFor="plan-editor-goal">
            <select
              id="plan-editor-goal"
              value={goalType}
              onChange={(event) =>
                setGoalType(event.target.value as CommunityGoal)
              }
              className={inputClassName()}
            >
              {COMMUNITY_GOAL_OPTIONS.map((option) => (
                <option key={option.value} value={option.value}>
                  {option.label}
                </option>
              ))}
            </select>
          </PlanningField>
          <PlanningField label="Level" htmlFor="plan-editor-level">
            <select
              id="plan-editor-level"
              value={level}
              onChange={(event) => setLevel(event.target.value as PlanLevel)}
              className={inputClassName()}
            >
              {PLAN_LEVELS.map((value) => (
                <option key={value} value={value}>
                  {COMMUNITY_LEVEL_OPTIONS.find((item) => item.value === value)?.label ?? value}
                </option>
              ))}
            </select>
          </PlanningField>
          <PlanningField label="Tags" htmlFor="plan-editor-tags" optional hint="Comma separated, up to 5 tags.">
            <input
              id="plan-editor-tags"
              type="text"
              value={tagsInput}
              onChange={(event) => setTagsInput(event.target.value)}
              placeholder="10K, Beginner"
              autoComplete="off"
              className={inputClassName()}
            />
          </PlanningField>
          <PlanningField label="Weeks" htmlFor="plan-editor-weeks">
            <input
              id="plan-editor-weeks"
              type="number"
              inputMode="numeric"
              min={1}
              max={52}
              value={weeksInput}
              onChange={(event) => handleWeeksChange(event.target.value)}
              className={cn(inputClassName(), "tnum")}
            />
          </PlanningField>
          <PlanningField
            label="Sessions per week"
            htmlFor="plan-editor-sessions"
            hint="Used on the library card. Edit each week's sessions below."
          >
            <input
              id="plan-editor-sessions"
              type="number"
              inputMode="numeric"
              min={1}
              max={14}
              value={sessionsInput}
              onChange={(event) => setSessionsInput(event.target.value)}
              className={cn(inputClassName(), "tnum")}
            />
          </PlanningField>
        </div>
      </section>

      <section className="rounded-xl border border-outline bg-surface-muted/40 p-4 sm:p-5">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="min-w-0">
            <h3 className="text-sm font-semibold text-on-surface">
              Weeks and sessions
            </h3>
            <p className="mt-1 text-xs leading-relaxed text-muted">
              Choose the days, types, names, and short notes for each session.
              Session names are 80 characters max and notes 400 max.
            </p>
          </div>
          <Button variant="outline" size="sm" onClick={handleGenerate}>
            <Wand2 aria-hidden="true" className="size-3.5" />
            Generate simple sessions
          </Button>
        </div>

        <div className="mt-4 space-y-2.5">
          {structure.weeks.map((week, weekIndex) => {
            const open = openWeek === week.weekNumber;
            return (
              <div
                key={week.weekNumber}
                className="overflow-hidden rounded-xl border border-outline bg-surface"
              >
                <button
                  type="button"
                  onClick={() =>
                    setOpenWeek(open ? null : week.weekNumber)
                  }
                  aria-expanded={open}
                  className="flex w-full items-center justify-between gap-3 px-3.5 py-3 text-left transition-colors hover:bg-surface-muted/60 focus-visible:outline-2 focus-visible:outline-offset-[-2px] focus-visible:outline-ring"
                >
                  <span className="min-w-0">
                    <span className="block text-sm font-semibold text-on-surface">
                      Week {week.weekNumber}
                    </span>
                    <span className="tnum block text-xs text-muted">
                      {week.sessions.length}{" "}
                      {week.sessions.length === 1 ? "session" : "sessions"}
                    </span>
                  </span>
                  <span
                    aria-hidden="true"
                    className="text-xs font-medium text-muted"
                  >
                    {open ? "Close" : "Edit"}
                  </span>
                </button>
                {open ? (
                  <div className="space-y-3 border-t border-outline p-3.5">
                    <div>
                      <label
                        htmlFor={`week-focus-${week.weekNumber}`}
                        className="block text-xs font-semibold text-on-surface"
                      >
                        Week focus
                      </label>
                      <input
                        id={`week-focus-${week.weekNumber}`}
                        type="text"
                        value={week.focus}
                        maxLength={160}
                        onChange={(event) =>
                          updateWeek(weekIndex, (current) => ({
                            ...current,
                            focus: event.target.value,
                          }))
                        }
                        placeholder="e.g. Build week with a 12 km long run"
                        className={cn(inputClassName(), "mt-1.5")}
                      />
                    </div>

                    <ul className="space-y-2.5">
                      {week.sessions.map((session, sessionIndex) => (
                        <li
                          key={sessionIndex}
                          className="rounded-lg border border-outline bg-surface-muted/40 p-3"
                        >
                          <div className="grid gap-2 sm:grid-cols-[7.5rem_9rem_1fr_5.5rem]">
                            <label className="min-w-0">
                              <span className="mb-1 block text-[0.68rem] font-medium text-muted">
                                Day
                              </span>
                              <select
                                value={session.day}
                                onChange={(event) =>
                                  updateSession(weekIndex, sessionIndex, {
                                    day: Number(event.target.value),
                                  })
                                }
                                aria-label={`Session ${sessionIndex + 1} day`}
                                className={inputClassName()}
                              >
                                {COMMUNITY_DAYS.map((day) => (
                                  <option key={day.value} value={day.value}>
                                    {day.label}
                                  </option>
                                ))}
                              </select>
                            </label>
                            <label className="min-w-0">
                              <span className="mb-1 block text-[0.68rem] font-medium text-muted">
                                Type
                              </span>
                              <select
                                value={session.type}
                                onChange={(event) =>
                                  updateSession(weekIndex, sessionIndex, {
                                    type: event.target.value as CommunitySessionType,
                                  })
                                }
                                aria-label={`Session ${sessionIndex + 1} type`}
                                className={inputClassName()}
                              >
                                {COMMUNITY_SESSION_TYPES.map((type) => (
                                  <option key={type} value={type}>
                                    {communitySessionTypeLabel(type)}
                                  </option>
                                ))}
                              </select>
                            </label>
                            <label className="min-w-0">
                              <span className="mb-1 block text-[0.68rem] font-medium text-muted">
                                Name
                              </span>
                              <input
                                type="text"
                                value={session.name}
                                maxLength={80}
                                required
                                onChange={(event) =>
                                  updateSession(weekIndex, sessionIndex, {
                                    name: event.target.value,
                                  })
                                }
                                aria-label={`Session ${sessionIndex + 1} name`}
                                placeholder="Easy run · 5 km"
                                className={inputClassName()}
                              />
                            </label>
                            <label className="min-w-0">
                              <span className="mb-1 block text-[0.68rem] font-medium text-muted">
                                Minutes
                              </span>
                              <input
                                type="number"
                                inputMode="numeric"
                                min={0}
                                max={600}
                                value={session.durationMinutes ?? ""}
                                onChange={(event) => {
                                  const raw = event.target.value.trim();
                                  const parsed = raw === "" ? null : Number(raw);
                                  updateSession(weekIndex, sessionIndex, {
                                    durationMinutes:
                                      parsed === null || !Number.isFinite(parsed)
                                        ? null
                                        : Math.max(0, Math.min(600, Math.round(parsed))),
                                  });
                                }}
                                placeholder="45"
                                aria-label={`Session ${sessionIndex + 1} minutes`}
                                className={cn(inputClassName(), "tnum")}
                              />
                            </label>
                          </div>
                          <div className="mt-2">
                            <label className="block">
                              <span className="mb-1 block text-[0.68rem] font-medium text-muted">
                                Session notes
                              </span>
                              <textarea
                                value={session.description}
                                maxLength={400}
                                rows={2}
                                onChange={(event) =>
                                  updateSession(weekIndex, sessionIndex, {
                                    description: event.target.value,
                                  })
                                }
                                aria-label={`Session ${sessionIndex + 1} notes`}
                                placeholder="Warm up 10 min easy, then 4 × 1 km at 10K effort, cool down 10 min."
                                className={inputClassName()}
                              />
                            </label>
                          </div>
                          <div className="mt-2 flex justify-end">
                            <Button
                              variant="ghost"
                              size="sm"
                              onClick={() =>
                                removeSession(weekIndex, sessionIndex)
                              }
                              aria-label={`Remove session ${sessionIndex + 1} from week ${week.weekNumber}`}
                            >
                              <Trash2 aria-hidden="true" className="size-3.5" />
                              Remove
                            </Button>
                          </div>
                        </li>
                      ))}
                    </ul>
                    <Button
                      variant="outline"
                      size="sm"
                      onClick={() => addSession(weekIndex)}
                      disabled={week.sessions.length >= 21}
                    >
                      <Plus aria-hidden="true" className="size-3.5" />
                      Add session
                    </Button>
                  </div>
                ) : null}
              </div>
            );
          })}
        </div>
      </section>

      {allowPublish ? (
        <section className="rounded-xl border border-outline bg-surface-muted/40 p-4 sm:p-5">
          <label className="flex cursor-pointer items-start gap-2.5 text-sm">
            <input
              type="checkbox"
              checked={publish}
              onChange={(event) => setPublish(event.target.checked)}
              className="mt-0.5 size-4 accent-[var(--primary)]"
            />
            <span>
              <span className="block font-semibold text-on-surface">
                Publish to the community library
              </span>
              <span className="mt-0.5 block text-xs leading-relaxed text-muted">
                Only the title, description, structure, and display name below
                become public. You can unpublish or delete it at any time.
              </span>
            </span>
          </label>
          {publish ? (
            <div className="mt-3">
              <PlanningField
                label="Public display name"
                htmlFor="plan-editor-author"
                optional
                hint="Shown on the public plan. Leave blank to use your profile name."
              >
                <input
                  id="plan-editor-author"
                  type="text"
                  value={authorName}
                  onChange={(event) => setAuthorName(event.target.value)}
                  maxLength={40}
                  placeholder={defaultAuthorName || "Zone2 athlete"}
                  autoComplete="off"
                  className={inputClassName()}
                />
              </PlanningField>
            </div>
          ) : null}
        </section>
      ) : null}

      <div className="flex flex-wrap items-center gap-2">
        <Button type="submit" disabled={busy}>
          {busy ? "Saving..." : submitLabel}
        </Button>
        <Button variant="ghost" onClick={onCancel} disabled={busy}>
          Cancel
        </Button>
      </div>
    </form>
  );
}

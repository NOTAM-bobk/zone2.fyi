"use client";

import Link from "next/link";
import { useId, useState, type FormEvent } from "react";
import {
  ChevronDown,
  LoaderCircle,
  Pencil,
  Plus,
  Settings2,
  Trash2,
  UserPlus,
  UsersRound,
} from "lucide-react";
import { AthleteAvatar } from "@/components/app/athlete-avatar";
import { PageHeading } from "@/components/app/page-heading";
import { CoachSetupPanel } from "@/components/coach/athletes-view";
import { Button, buttonClassName } from "@/components/ui/button";
import { InlineAlert } from "@/components/ui/inline-alert";
import { MascotBadge } from "@/components/ui/mascot";
import { ToggleSwitch } from "@/components/ui/toggle-switch";
import { inputClassName } from "@/components/ui/secret-input";
import {
  useAddCoachGroupMember,
  useCoachGroups,
  useCreateCoachGroup,
  useDeleteCoachGroup,
  useRemoveCoachGroupMember,
  useUpdateCoachGroup,
} from "@/hooks/use-coach-groups";
import { useCoachOverview } from "@/hooks/use-coach";
import { ApiClientError } from "@/lib/api-client";
import type {
  CoachGroup,
  CoachGroupMember,
  CoachGroupSettingsView,
} from "@/lib/coach/types";
import { cn } from "@/lib/utils";

const GROUPS_MIGRATION = "supabase/migrations/20270105000000_coach_groups.sql";

const DEFAULT_SETTINGS: CoachGroupSettingsView = {
  autoAssignCoach: false,
  shareActivities: true,
  allowDirectMessages: true,
  requireAthleteApproval: true,
};

const SETTING_ROWS: readonly {
  key: keyof CoachGroupSettingsView;
  label: string;
  hint: string;
}[] = [
  {
    key: "autoAssignCoach",
    label: "Auto-assign default coach",
    hint: "When an athlete joins, send a coach request from the default coach automatically.",
  },
  {
    key: "shareActivities",
    label: "Share activities with coaches",
    hint: "Group default for activity summaries shared with accepted coaches. Saved now; not enforced yet.",
  },
  {
    key: "allowDirectMessages",
    label: "Direct messages",
    hint: "Group default for coach and athlete direct messages. Saved now; not enforced yet.",
  },
  {
    key: "requireAthleteApproval",
    label: "Ask athletes to approve",
    hint: "Athletes accept a coach request before planning and messages unlock. Saved now; not enforced yet.",
  },
];

type CoachOption = { publicId: string; label: string };

function pageError(caught: unknown, fallback: string): string {
  return caught instanceof Error && caught.message ? caught.message : fallback;
}

function GroupSettingsControls({
  prefix,
  values,
  onChange,
  disabled,
  coachOptions,
}: {
  prefix: string;
  values: CoachGroupSettingsView;
  onChange: (next: CoachGroupSettingsView) => void;
  disabled: boolean;
  coachOptions: readonly CoachOption[];
}) {
  return (
    <div>
      <div className="grid gap-3 sm:grid-cols-2">
        {SETTING_ROWS.map((row) => {
        const labelId = `${prefix}-${row.key}-label`;
        const hintId = `${prefix}-${row.key}-hint`;
        return (
          <div
            key={row.key}
            className="flex items-start justify-between gap-3 rounded-xl border border-outline bg-surface px-3.5 py-3"
          >
            <div className="min-w-0">
              <p
                id={labelId}
                className="text-sm font-medium text-on-surface"
              >
                {row.label}
              </p>
              <p id={hintId} className="mt-0.5 text-xs leading-relaxed text-muted">
                {row.hint}
                {row.key === "autoAssignCoach" && coachOptions.length === 0
                  ? " Pick a default coach first."
                  : ""}
              </p>
            </div>
            <ToggleSwitch
              labelledBy={labelId}
              checked={values[row.key]}
              disabled={disabled}
              onChange={(next) => onChange({ ...values, [row.key]: next })}
            />
          </div>
        );
        })}
      </div>
      <p className="mt-2 text-xs leading-relaxed text-muted">
        Only Auto-assign default coach changes behaviour today. The other
        switches are saved with the group for later use.
      </p>
    </div>
  );
}

function CoachSelect({
  id,
  label,
  value,
  options,
  onChange,
  disabled,
}: {
  id: string;
  label: string;
  value: string;
  options: readonly CoachOption[];
  onChange: (next: string) => void;
  disabled: boolean;
}) {
  return (
    <label className="block min-w-0">
      <span className="mb-1 block text-xs font-medium text-muted">{label}</span>
      <select
        id={id}
        value={value}
        disabled={disabled}
        onChange={(event) => onChange(event.target.value)}
        className={inputClassName(false)}
      >
        <option value="">No default coach</option>
        {options.map((option) => (
          <option key={option.publicId} value={option.publicId}>
            {option.label}
          </option>
        ))}
      </select>
    </label>
  );
}

function linkStatusLabel(
  member: CoachGroupMember,
  group: CoachGroup,
): string {
  if (!group.defaultCoach) {
    return group.settings.autoAssignCoach
      ? "Pick a default coach to assign"
      : "No default coach";
  }
  if (member.coachLinkStatus === "accepted") {
    return `Coached by ${group.defaultCoach.name}`;
  }
  if (member.coachLinkStatus === "pending") {
    return `Coach request pending with ${group.defaultCoach.name}`;
  }
  return group.settings.autoAssignCoach
    ? `No request yet from ${group.defaultCoach.name}`
    : "Auto-assign is off";
}

function GroupMemberRow({
  group,
  member,
  onRemove,
  busy,
}: {
  group: CoachGroup;
  member: CoachGroupMember;
  onRemove: () => void;
  busy: boolean;
}) {
  return (
    <li className="flex flex-wrap items-center gap-2.5 px-3 py-2.5">
      <AthleteAvatar name={member.name} size="sm" />
      <div className="min-w-0 flex-1">
        <p className="truncate text-sm font-medium text-on-surface">
          {member.name}
        </p>
        <p className="mt-0.5 flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs text-muted">
          <code className="font-mono text-[0.68rem]">{member.publicId}</code>
          <span>{linkStatusLabel(member, group)}</span>
        </p>
      </div>
      <Button
        type="button"
        variant="ghost"
        size="sm"
        disabled={busy}
        onClick={onRemove}
        aria-label={`Remove ${member.name} from ${group.name}`}
        className="text-muted hover:text-on-surface"
      >
        Remove
      </Button>
    </li>
  );
}

function GroupCard({
  group,
  coachOptions,
  onNotice,
  onError,
}: {
  group: CoachGroup;
  coachOptions: readonly CoachOption[];
  onNotice: (message: string) => void;
  onError: (message: string) => void;
}) {
  const updateGroup = useUpdateCoachGroup();
  const deleteGroup = useDeleteCoachGroup();
  const addMember = useAddCoachGroupMember();
  const removeMember = useRemoveCoachGroupMember();

  const baseId = useId();
  const [editing, setEditing] = useState(false);
  const [editName, setEditName] = useState(group.name);
  const [editCoach, setEditCoach] = useState(group.defaultCoach?.publicId ?? "");
  const [editSettings, setEditSettings] = useState<CoachGroupSettingsView>(
    group.settings,
  );
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [athleteInput, setAthleteInput] = useState("");
  const [memberError, setMemberError] = useState<string | null>(null);
  const [memberNotice, setMemberNotice] = useState<string | null>(null);

  const busy =
    updateGroup.isPending ||
    deleteGroup.isPending ||
    addMember.isPending ||
    removeMember.isPending;

  function startEdit() {
    setEditName(group.name);
    setEditCoach(group.defaultCoach?.publicId ?? "");
    setEditSettings(group.settings);
    setEditing(true);
  }

  async function handleSave(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (updateGroup.isPending) return;
    const name = editName.trim();
    if (!name) {
      onError("Enter a group name.");
      return;
    }
    try {
      const result = await updateGroup.mutateAsync({
        groupId: group.id,
        name,
        defaultCoach: editCoach ? editCoach : null,
        settings: editSettings,
      });
      setEditing(false);
      onNotice(
        result.assigned > 0
          ? `Saved ${result.group.name}. Sent ${result.assigned} coach ${result.assigned === 1 ? "request" : "requests"}.`
          : `Saved ${result.group.name}.`,
      );
    } catch (caught) {
      onError(pageError(caught, "Could not update the group. Try again."));
    }
  }

  async function handleDelete() {
    if (deleteGroup.isPending) return;
    try {
      await deleteGroup.mutateAsync({ groupId: group.id });
      onNotice(`Deleted ${group.name}. Athletes stay in your athlete list.`);
    } catch (caught) {
      onError(pageError(caught, "Could not delete the group. Try again."));
    }
  }

  async function handleAddMember(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (addMember.isPending) return;
    const value = athleteInput.trim();
    if (!value) {
      setMemberError("Enter a public ID or public name.");
      return;
    }
    setMemberError(null);
    setMemberNotice(null);
    try {
      const result = await addMember.mutateAsync({
        groupId: group.id,
        athlete: value,
      });
      setAthleteInput("");
      if (result.alreadyMember) {
        setMemberNotice(`${result.athlete.name} is already in ${group.name}.`);
      } else if (result.assigned) {
        setMemberNotice(
          `Added ${result.athlete.name}. A coach request from the default coach is on its way.`,
        );
      } else {
        setMemberNotice(`Added ${result.athlete.name} to ${group.name}.`);
      }
    } catch (caught) {
      setMemberError(pageError(caught, "Could not add the athlete. Try again."));
    }
  }

  async function handleRemoveMember(member: CoachGroupMember) {
    if (removeMember.isPending) return;
    setMemberError(null);
    setMemberNotice(null);
    try {
      await removeMember.mutateAsync({
        groupId: group.id,
        athlete: member.publicId,
      });
      setMemberNotice(`Removed ${member.name} from ${group.name}.`);
    } catch (caught) {
      setMemberError(pageError(caught, "Could not remove the athlete. Try again."));
    }
  }

  return (
    <li className="rounded-2xl surface-3d shadow-panel">
      <div className="flex flex-wrap items-start gap-3 p-4 sm:p-5">
        <span
          aria-hidden="true"
          className="grid size-10 shrink-0 place-items-center rounded-xl bg-surface-container text-muted"
        >
          <UsersRound className="size-5" strokeWidth={1.8} />
        </span>
        <div className="min-w-0 flex-1">
          <h3 className="break-words text-base font-semibold text-on-surface">
            {group.name}
          </h3>
          <p className="mt-0.5 text-xs text-muted">
            {group.members.length} {group.members.length === 1 ? "athlete" : "athletes"}
            {" · "}
            {group.defaultCoach
              ? `Default coach: ${group.defaultCoach.name}`
              : "No default coach"}
          </p>
        </div>
        <div className="flex shrink-0 flex-wrap items-center gap-1.5">
          {!editing ? (
            <Button
              type="button"
              variant="outline"
              size="sm"
              disabled={busy}
              onClick={startEdit}
              aria-expanded={editing}
            >
              <Pencil aria-hidden="true" className="size-3.5" strokeWidth={1.8} />
              Edit
            </Button>
          ) : null}
          {confirmDelete ? (
            <>
              <Button
                type="button"
                variant="danger"
                size="sm"
                disabled={busy}
                onClick={() => void handleDelete()}
              >
                {deleteGroup.isPending ? "Deleting..." : "Delete group"}
              </Button>
              <Button
                type="button"
                variant="ghost"
                size="sm"
                disabled={busy}
                onClick={() => setConfirmDelete(false)}
              >
                Keep
              </Button>
            </>
          ) : (
            <Button
              type="button"
              variant="ghost"
              size="sm"
              disabled={busy}
              onClick={() => setConfirmDelete(true)}
              aria-label={`Delete ${group.name}`}
              className="text-muted hover:text-on-surface"
            >
              <Trash2 aria-hidden="true" className="size-3.5" strokeWidth={1.8} />
              Delete
            </Button>
          )}
        </div>
      </div>

      {confirmDelete ? (
        <p className="mx-4 mb-4 rounded-xl border border-outline bg-surface-muted/60 px-3 py-2 text-xs leading-relaxed text-muted sm:mx-5">
          Delete {group.name}? The athlete list stays under Athletes, and
          existing coach links are not removed.
        </p>
      ) : null}

      {editing ? (
        <form
          onSubmit={handleSave}
          noValidate
          aria-label={`Edit ${group.name}`}
          className="space-y-4 border-t border-outline p-4 sm:p-5"
        >
          <div className="grid gap-3 sm:grid-cols-2">
            <label className="block min-w-0">
              <span className="mb-1 block text-xs font-medium text-muted">
                Group name
              </span>
              <input
                type="text"
                value={editName}
                maxLength={80}
                disabled={busy}
                onChange={(event) => setEditName(event.target.value)}
                className={inputClassName(editName.trim().length === 0)}
              />
            </label>
            <CoachSelect
              id={`${baseId}-edit-coach`}
              label="Default coach"
              value={editCoach}
              options={coachOptions}
              disabled={busy}
              onChange={setEditCoach}
            />
          </div>
          <GroupSettingsControls
            prefix={`${baseId}-edit`}
            values={editSettings}
            onChange={setEditSettings}
            disabled={busy}
            coachOptions={coachOptions}
          />
          <div className="flex flex-wrap items-center gap-2">
            <Button type="submit" size="sm" disabled={busy}>
              {updateGroup.isPending ? (
                <LoaderCircle
                  aria-hidden="true"
                  className="size-3.5 animate-spin motion-reduce:animate-none"
                />
              ) : null}
              {updateGroup.isPending ? "Saving..." : "Save group"}
            </Button>
            <Button
              type="button"
              variant="ghost"
              size="sm"
              disabled={busy}
              onClick={() => setEditing(false)}
            >
              Cancel
            </Button>
          </div>
        </form>
      ) : (
        <>
          <div className="mx-4 mb-4 grid gap-x-6 gap-y-1.5 rounded-xl bg-surface-muted/50 px-3.5 py-3 text-xs sm:mx-5 sm:grid-cols-2">
            {SETTING_ROWS.map((row) => (
              <p key={row.key} className="flex items-baseline justify-between gap-3">
                <span className="text-muted">{row.label}</span>
                <span className="shrink-0 font-medium text-on-surface">
                  {group.settings[row.key] ? "On" : "Off"}
                </span>
              </p>
            ))}
          </div>

          <div className="border-t border-outline px-4 py-4 sm:px-5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h4 className="text-sm font-semibold text-on-surface">
                Athletes in this group
              </h4>
              {group.members.length > 0 ? (
                <span className="tnum text-xs text-muted">
                  {group.members.length}
                </span>
              ) : null}
            </div>

            {memberNotice ? (
              <p
                role="status"
                className="mt-2.5 rounded-xl border border-[color-mix(in_oklab,var(--data)_30%,transparent)] bg-data-soft px-3 py-2 text-xs text-on-surface"
              >
                {memberNotice}
              </p>
            ) : null}
            {memberError ? (
              <InlineAlert tone="error" className="mt-2.5 text-xs">
                {memberError}
              </InlineAlert>
            ) : null}

            {group.members.length > 0 ? (
              <ul className="mt-2.5 divide-y divide-outline rounded-xl border border-outline">
                {group.members.map((member) => (
                  <GroupMemberRow
                    key={member.publicId}
                    group={group}
                    member={member}
                    busy={busy}
                    onRemove={() => void handleRemoveMember(member)}
                  />
                ))}
              </ul>
            ) : (
              <p className="mt-2.5 rounded-xl border border-dashed border-outline px-3 py-3 text-xs leading-relaxed text-muted">
                No athletes yet. Add one with their Zone2 public ID or public
                name.
              </p>
            )}

            <form
              onSubmit={handleAddMember}
              noValidate
              className="mt-3 flex flex-col gap-2 sm:flex-row sm:items-start"
            >
              <div className="min-w-0 flex-1">
                <label htmlFor={`${baseId}-member`} className="sr-only">
                  Athlete public ID or public name for {group.name}
                </label>
                <input
                  id={`${baseId}-member`}
                  type="text"
                  value={athleteInput}
                  maxLength={80}
                  autoComplete="off"
                  autoCapitalize="characters"
                  spellCheck={false}
                  disabled={addMember.isPending}
                  placeholder="Z2-ABCD2345 or public name"
                  onChange={(event) => {
                    setAthleteInput(event.target.value);
                    setMemberError(null);
                  }}
                  className={inputClassName(false, "h-10 text-sm sm:h-9")}
                />
              </div>
              <Button
                type="submit"
                variant="outline"
                size="sm"
                disabled={addMember.isPending}
                className="h-10 sm:h-9"
              >
                {addMember.isPending ? (
                  <LoaderCircle
                    aria-hidden="true"
                    className="size-3.5 animate-spin motion-reduce:animate-none"
                  />
                ) : (
                  <UserPlus aria-hidden="true" className="size-3.5" strokeWidth={1.9} />
                )}
                {addMember.isPending ? "Adding..." : "Add athlete"}
              </Button>
            </form>
          </div>
        </>
      )}
    </li>
  );
}

/**
 * Groups for teams and coaching organisations: group athletes, choose a
 * default coach that gets assigned automatically, and save group settings.
 */
export function GroupsView({
  owner,
}: {
  /** The signed-in coach's public reference, when available. */
  owner: { publicId: string; name: string } | null;
}) {
  const overviewQuery = useCoachOverview();
  const groupsQuery = useCoachGroups(true);
  const createGroup = useCreateCoachGroup();

  const formId = useId();
  const [createOpen, setCreateOpen] = useState(false);
  const [name, setName] = useState("");
  const [defaultCoach, setDefaultCoach] = useState("");
  const [settings, setSettings] =
    useState<CoachGroupSettingsView>(DEFAULT_SETTINGS);
  const [fieldError, setFieldError] = useState<string | null>(null);
  const [formError, setFormError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);

  const overview = overviewQuery.data ?? null;
  const groups = groupsQuery.data?.groups ?? [];

  const coachOptions: CoachOption[] = [];
  if (owner) {
    coachOptions.push({
      publicId: owner.publicId,
      label: `${owner.name} (you)`,
    });
  }
  for (const coach of overview?.coaches ?? []) {
    if (coachOptions.some((option) => option.publicId === coach.coachPublicId)) {
      continue;
    }
    coachOptions.push({
      publicId: coach.coachPublicId,
      label: `${coach.coachName} (${coach.coachPublicId})`,
    });
  }

  async function handleCreate(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (createGroup.isPending) return;
    const trimmed = name.trim();
    if (!trimmed) {
      setFieldError("Enter a group name.");
      return;
    }
    setFieldError(null);
    setFormError(null);
    setNotice(null);
    setActionError(null);
    try {
      const result = await createGroup.mutateAsync({
        name: trimmed,
        defaultCoach: defaultCoach || null,
        settings,
      });
      setNotice(
        result.assigned > 0
          ? `Created ${result.group.name}. Sent ${result.assigned} coach ${result.assigned === 1 ? "request" : "requests"}.`
          : `Created ${result.group.name}. Add athletes below to build the roster.`,
      );
      setName("");
      setDefaultCoach("");
      setSettings(DEFAULT_SETTINGS);
      setCreateOpen(false);
    } catch (caught) {
      if (caught instanceof ApiClientError && caught.field === "name") {
        setFieldError(caught.message);
      } else {
        setFormError(pageError(caught, "Could not create the group. Try again."));
      }
    }
  }

  const configured = overview?.configured;
  const groupsNotReady =
    groupsQuery.isError &&
    groupsQuery.error instanceof Error &&
    /coach_groups\.sql|not ready|not configured/i.test(groupsQuery.error.message);

  return (
    <div className="space-y-5 sm:space-y-6">
      <PageHeading title="Groups">
        <Button
          onClick={() => {
            setCreateOpen((open) => !open);
            setFieldError(null);
            setFormError(null);
          }}
          aria-expanded={createOpen}
          aria-controls="create-group-form"
        >
          <Plus aria-hidden="true" className="size-4" strokeWidth={2} />
          New group
        </Button>
      </PageHeading>

      <p className="max-w-2xl text-sm leading-relaxed text-muted">
        Create groups of athletes for a team or coaching organisation. Pick a
        default coach, and new members get a coach request from that coach
        automatically. Save group settings for activity sharing, messages, and
        athlete approval.
      </p>

      {notice ? (
        <p
          role="status"
          className="rounded-xl border border-[color-mix(in_oklab,var(--data)_30%,transparent)] bg-data-soft px-3.5 py-2.5 text-sm text-on-surface"
        >
          {notice}
        </p>
      ) : null}
      {actionError ? <InlineAlert tone="error">{actionError}</InlineAlert> : null}

      {createOpen ? (
        <form
          id="create-group-form"
          onSubmit={handleCreate}
          noValidate
          aria-label="Create a group"
          className="rounded-2xl surface-3d p-4 shadow-panel sm:p-5"
        >
          <div className="flex items-start gap-2.5">
            <span
              aria-hidden="true"
              className="mt-0.5 hidden size-9 shrink-0 place-items-center rounded-xl bg-primary-container text-on-primary-container sm:grid"
            >
              <UsersRound className="size-4" strokeWidth={1.8} />
            </span>
            <div className="min-w-0 flex-1">
              <h2 className="text-sm font-semibold text-on-surface">New group</h2>
              <p className="mt-0.5 text-xs leading-relaxed text-muted">
                Name the squad, then pick who coaches it. You can change these
                later.
              </p>
            </div>
          </div>

          <div className="mt-4 grid gap-3 sm:grid-cols-2">
            <label className="block min-w-0">
              <span className="mb-1 block text-xs font-medium text-muted">
                Group name
              </span>
              <input
                type="text"
                value={name}
                maxLength={80}
                disabled={createGroup.isPending}
                autoComplete="off"
                placeholder="e.g. Riverside Run Club"
                onChange={(event) => {
                  setName(event.target.value);
                  setFieldError(null);
                }}
                aria-invalid={fieldError ? true : undefined}
                aria-describedby={fieldError ? `${formId}-name-error` : undefined}
                className={inputClassName(Boolean(fieldError))}
              />
              {fieldError ? (
                <p
                  id={`${formId}-name-error`}
                  role="alert"
                  className="mt-1.5 text-xs font-medium text-error"
                >
                  {fieldError}
                </p>
              ) : null}
            </label>
            <CoachSelect
              id={`${formId}-coach`}
              label="Default coach"
              value={defaultCoach}
              options={coachOptions}
              disabled={createGroup.isPending}
              onChange={setDefaultCoach}
            />
          </div>

          <div className="mt-4">
            <GroupSettingsControls
              prefix={`${formId}-new`}
              values={settings}
              onChange={setSettings}
              disabled={createGroup.isPending}
              coachOptions={coachOptions}
            />
          </div>

          {formError ? (
            <InlineAlert tone="error" className="mt-3 text-xs">
              {formError}
            </InlineAlert>
          ) : null}

          <div className="mt-4 flex flex-wrap items-center gap-2">
            <Button type="submit" disabled={createGroup.isPending}>
              {createGroup.isPending ? (
                <LoaderCircle
                  aria-hidden="true"
                  className="size-4 animate-spin motion-reduce:animate-none"
                />
              ) : null}
              {createGroup.isPending ? "Creating..." : "Create group"}
            </Button>
            <Button
              type="button"
              variant="ghost"
              disabled={createGroup.isPending}
              onClick={() => setCreateOpen(false)}
            >
              Cancel
            </Button>
          </div>
        </form>
      ) : null}

      {overviewQuery.isPending && !overview ? (
        <div aria-busy="true" aria-label="Loading groups" className="space-y-2.5">
          {[0, 1].map((item) => (
            <span key={item} className="skeleton block h-40 w-full rounded-2xl" />
          ))}
        </div>
      ) : overviewQuery.isError && !overview ? (
        <div className="rounded-2xl surface-3d p-6 text-center shadow-panel">
          <MascotBadge pose="oops" size={56} className="mx-auto" />
          <h2 className="display-title mt-3 text-xl text-on-surface">
            Could not load your coaching account
          </h2>
          <InlineAlert tone="error" className="mt-3 text-left">
            {pageError(
              overviewQuery.error,
              "Could not load your coaching account. Try again.",
            )}
          </InlineAlert>
          <Button
            className="mt-4"
            variant="outline"
            onClick={() => void overviewQuery.refetch()}
            disabled={overviewQuery.isFetching}
          >
            {overviewQuery.isFetching ? "Trying again..." : "Try again"}
          </Button>
        </div>
      ) : configured === false ? (
        <CoachSetupPanel />
      ) : groupsQuery.isPending ? (
        <div aria-busy="true" aria-label="Loading groups" className="space-y-2.5">
          {[0, 1].map((item) => (
            <span key={item} className="skeleton block h-40 w-full rounded-2xl" />
          ))}
        </div>
      ) : groupsQuery.isError ? (
        <div className="rounded-2xl surface-3d p-5 shadow-panel sm:p-6">
          <InlineAlert tone="error">{pageError(groupsQuery.error, "Could not load groups.")}</InlineAlert>
          {groupsNotReady ? (
            <div className="mt-3 rounded-xl border border-dashed border-outline px-3.5 py-3 text-xs leading-relaxed text-muted">
              Group tables live in{" "}
              <code className="rounded bg-surface-container px-1.5 py-0.5 font-mono text-[0.72rem]">
                {GROUPS_MIGRATION}
              </code>
              . Run that file in the Supabase SQL editor, then reload this page.
            </div>
          ) : null}
          <Button
            className="mt-4"
            variant="outline"
            size="sm"
            onClick={() => void groupsQuery.refetch()}
            disabled={groupsQuery.isFetching}
          >
            {groupsQuery.isFetching ? "Trying again..." : "Try again"}
          </Button>
        </div>
      ) : groups.length === 0 ? (
        <section
          aria-label="No groups yet"
          className="flex flex-col items-center rounded-2xl border border-dashed border-outline bg-surface-muted/40 px-5 py-10 text-center"
        >
          <MascotBadge pose="plan" size={64} className="mb-4" />
          <h2 className="display-title text-[1.3rem] text-on-surface">
            No groups yet
          </h2>
          <p className="mt-2 max-w-md text-sm leading-relaxed text-muted">
            Make a group for a squad, club, or training camp. Add athletes to
            it, choose a default coach, and the coach request is sent for you.
          </p>
          {!createOpen ? (
            <Button className="mt-4" size="sm" onClick={() => setCreateOpen(true)}>
              <Plus aria-hidden="true" className="size-4" strokeWidth={2} />
              New group
            </Button>
          ) : null}
        </section>
      ) : (
        <ul className="space-y-3">
          {groups.map((group) => (
            <GroupCard
              key={group.id}
              group={group}
              coachOptions={coachOptions}
              onNotice={(message) => {
                setActionError(null);
                setNotice(message);
              }}
              onError={(message) => {
                setNotice(null);
                setActionError(message);
              }}
            />
          ))}
        </ul>
      )}

      <section
        aria-labelledby="groups-more-heading"
        className="rounded-2xl border border-outline bg-surface-muted/40 p-4 sm:p-5"
      >
        <div className="flex items-start gap-3">
          <span
            aria-hidden="true"
            className="hidden size-9 shrink-0 place-items-center rounded-xl bg-surface-container text-muted sm:grid"
          >
            <Settings2 className="size-4" strokeWidth={1.8} />
          </span>
          <div className="min-w-0">
            <h2
              id="groups-more-heading"
              className="text-sm font-semibold text-on-surface"
            >
              Configure many athletes at once
            </h2>
            <p className="mt-1 max-w-2xl text-sm leading-relaxed text-muted">
              To set custom fields, training zones, or feature switches for
              several athletes together, open Athletes and choose Configure
              athletes. Auto-assign is active now; the other group switches are
              saved with the group as your team defaults.
            </p>
            <Link
              href="/athletes"
              className={cn(buttonClassName({ variant: "outline", size: "sm" }), "mt-3")}
            >
              <ChevronDown aria-hidden="true" className="size-3.5 rotate-[-90deg]" strokeWidth={1.9} />
              Open Athletes
            </Link>
          </div>
        </div>
      </section>
    </div>
  );
}

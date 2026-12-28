"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { LoaderCircle, SendHorizontal, Trash2, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { InlineAlert } from "@/components/ui/inline-alert";
import {
  SegmentedControl,
  type SegmentedOption,
} from "@/components/ui/segmented-control";
import {
  useActivityNote,
  useSaveActivityNote,
} from "@/hooks/use-activity-notes";
import { useMarkCoachNotesRead } from "@/hooks/use-unread";
import {
  ACTIVITY_NOTE_MAX_LENGTH,
  type ActivityNoteVisibility,
} from "@/lib/activity-notes";
import { cn } from "@/lib/utils";

const VISIBILITY_OPTIONS: readonly SegmentedOption<ActivityNoteVisibility>[] = [
  { value: "self", label: "Only me" },
  { value: "coach", label: "My coach" },
];

/** Blank lines separate the athlete's messages inside the stored note. */
const MESSAGE_SEPARATOR = "\n\n";

export function splitNoteMessages(note: string): string[] {
  return note
    .split(/\n\s*\n/)
    .map((part) => part.trim())
    .filter((part) => part.length > 0);
}

export function joinNoteMessages(messages: readonly string[]): string {
  return messages.join(MESSAGE_SEPARATOR);
}

/** One message keeps its own line breaks but never a blank line. */
function normalizeMessage(text: string): string {
  return text
    .trim()
    .replace(/\n\s*\n+/g, "\n");
}

function formatStamp(value: string): string {
  if (!value) return "";
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return value.slice(0, 10);
  return date.toLocaleString(undefined, {
    month: "short",
    day: "numeric",
    hour: "numeric",
    minute: "2-digit",
  });
}

type ThreadItem =
  | {
      kind: "coach";
      key: string;
      author: string;
      text: string;
      stamp: string;
      unread: boolean;
      sortAt: string;
    }
  | {
      kind: "self";
      key: string;
      index: number;
      text: string;
      stamp: string;
      sortAt: string;
    };

/**
 * Notes for one activity in a chat-style panel fixed to the right side.
 * Coach notes show on the left, the athlete's own messages on the right, and
 * new messages are sent from the box at the bottom. The athlete chooses if
 * their notes stay private or are visible to their coach.
 */
export function ActivityNotesPanel({
  id,
  activityId,
  activityName,
  activityDate,
  readOnly = false,
  onClose,
}: {
  id?: string;
  activityId: string;
  activityName: string;
  activityDate: string;
  readOnly?: boolean;
  onClose: () => void;
}) {
  const noteQuery = useActivityNote(activityId);
  const saveNote = useSaveActivityNote(activityId);
  const { mutate: markCoachNotesRead } = useMarkCoachNotesRead(activityId);
  const markedKeyRef = useRef<string | null>(null);
  const threadRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLTextAreaElement>(null);

  const [message, setMessage] = useState("");
  const [draftVisibility, setDraftVisibility] =
    useState<ActivityNoteVisibility | null>(null);
  const [error, setError] = useState<string | null>(null);

  const saved = noteQuery.data?.note ?? null;
  const savedNote = saved?.note ?? "";
  const savedVisibility: ActivityNoteVisibility = saved?.visibility ?? "self";
  const visibility = draftVisibility ?? savedVisibility;
  const available = noteQuery.data?.available === true;
  const coachNotes = useMemo(
    () => noteQuery.data?.coachNotes ?? [],
    [noteQuery.data?.coachNotes],
  );
  const unreadKey = coachNotes
    .filter((item) => !item.readAt)
    .map((item) => `${item.coachName}:${item.updatedAt}`)
    .join("|");
  const unavailableMessage =
    noteQuery.data?.message ??
    "Notes need a zone2 account. Sign in to keep notes.";
  const disabled = readOnly || !available;
  const ownMessages = useMemo(() => splitNoteMessages(savedNote), [savedNote]);

  const thread = useMemo<ThreadItem[]>(() => {
    const items: ThreadItem[] = coachNotes.map((note, index) => ({
      kind: "coach",
      key: `coach-${note.coachName}-${note.updatedAt}-${index}`,
      author: note.coachName,
      text: note.note,
      stamp: formatStamp(note.updatedAt),
      unread: !note.readAt,
      sortAt: note.updatedAt || note.createdAt || "",
    }));
    const ownAt = saved?.updatedAt ?? "";
    ownMessages.forEach((text, index) => {
      items.push({
        kind: "self",
        key: `self-${index}`,
        index,
        text,
        stamp: index === ownMessages.length - 1 ? formatStamp(ownAt) : "",
        sortAt: ownAt,
      });
    });
    // Stable sort keeps the athlete's messages in their written order.
    return items
      .map((item, order) => ({ item, order }))
      .sort(
        (a, b) =>
          a.item.sortAt.localeCompare(b.item.sortAt) || a.order - b.order,
      )
      .map(({ item }) => item);
  }, [coachNotes, ownMessages, saved?.updatedAt]);

  // Opening the panel with an unread coach note marks it read.
  useEffect(() => {
    if (!unreadKey || readOnly || !available) return;
    if (markedKeyRef.current === unreadKey) return;
    markedKeyRef.current = unreadKey;
    markCoachNotesRead();
  }, [unreadKey, readOnly, available, markCoachNotesRead]);

  // Keep the newest message in view.
  useEffect(() => {
    const node = threadRef.current;
    if (node) node.scrollTop = node.scrollHeight;
  }, [thread.length]);

  useEffect(() => {
    function onKeyDown(event: KeyboardEvent) {
      if (event.key === "Escape") onClose();
    }
    document.addEventListener("keydown", onKeyDown);
    return () => document.removeEventListener("keydown", onKeyDown);
  }, [onClose]);

  async function save(
    nextNote: string,
    nextVisibility: ActivityNoteVisibility,
  ): Promise<boolean> {
    if (nextNote.length > ACTIVITY_NOTE_MAX_LENGTH) {
      setError(
        `Notes on one activity are limited to ${ACTIVITY_NOTE_MAX_LENGTH.toLocaleString("en-US")} characters.`,
      );
      return false;
    }
    setError(null);
    try {
      await saveNote.mutateAsync({
        note: nextNote,
        visibility: nextVisibility,
        activityName,
        activityDate,
      });
      setDraftVisibility(null);
      return true;
    } catch (caught) {
      setError(
        caught instanceof Error
          ? caught.message
          : "Could not send the note. Try again.",
      );
      return false;
    }
  }

  async function handleSend() {
    if (disabled || saveNote.isPending) return;
    const text = normalizeMessage(message);
    if (!text) return;
    const ok = await save(joinNoteMessages([...ownMessages, text]), visibility);
    if (ok) {
      setMessage("");
      inputRef.current?.focus();
    }
  }

  async function handleDelete(index: number) {
    if (disabled || saveNote.isPending) return;
    await save(
      joinNoteMessages(ownMessages.filter((_, at) => at !== index)),
      visibility,
    );
  }

  async function handleVisibility(next: ActivityNoteVisibility) {
    setDraftVisibility(next);
    // With notes already saved, apply the choice right away.
    if (!disabled && savedNote && next !== savedVisibility) {
      await save(savedNote, next);
    }
  }

  return (
    <aside
      id={id}
      aria-labelledby="activity-notes-heading"
      className="fixed inset-y-0 right-0 z-40 flex w-full flex-col border-l border-outline bg-surface shadow-lift sm:w-[24rem]"
    >
      <div className="flex items-center justify-between gap-4 border-b border-outline px-4 py-3">
        <h2
          id="activity-notes-heading"
          className="display-title text-xl leading-tight text-on-surface"
        >
          Notes
        </h2>
        <button
          type="button"
          onClick={onClose}
          aria-label="Close notes"
          className="grid size-8 shrink-0 place-items-center rounded-full text-muted transition-colors hover:bg-surface-muted hover:text-on-surface focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
        >
          <X aria-hidden="true" className="size-4" />
        </button>
      </div>

      <div
        ref={threadRef}
        className="min-h-0 flex-1 space-y-3 overflow-y-auto px-4 py-4"
        aria-live="polite"
      >
        {noteQuery.isPending ? (
          <div aria-busy="true" aria-label="Loading notes" className="space-y-3">
            <span className="skeleton block h-12 w-3/4 rounded-2xl" />
            <span className="skeleton ml-auto block h-12 w-2/3 rounded-2xl" />
          </div>
        ) : noteQuery.isError ? (
          <div className="space-y-2">
            <InlineAlert tone="error">{noteQuery.error.message}</InlineAlert>
            <Button
              variant="outline"
              size="sm"
              onClick={() => void noteQuery.refetch()}
              disabled={noteQuery.isFetching}
            >
              {noteQuery.isFetching ? "Trying again..." : "Try again"}
            </Button>
          </div>
        ) : (
          <>
            {disabled ? (
              <InlineAlert tone="info">
                {readOnly
                  ? "Demo mode is read-only."
                  : unavailableMessage}
              </InlineAlert>
            ) : null}
            {thread.length === 0 && !disabled ? (
              <p className="pt-8 text-center text-sm text-muted">
                No notes yet. How did it feel?
              </p>
            ) : null}
            {thread.map((item) =>
              item.kind === "coach" ? (
                <div key={item.key} className="flex flex-col items-start">
                  <span className="mb-1 flex items-center gap-2 px-1 text-xs font-medium text-muted">
                    {item.author}
                    {item.unread ? (
                      <span className="rounded-full bg-primary px-1.5 py-0.5 text-[0.65rem] font-medium leading-none text-on-primary">
                        New
                      </span>
                    ) : null}
                  </span>
                  <p className="max-w-[85%] whitespace-pre-line break-words rounded-2xl rounded-bl-md bg-surface-container px-3 py-2 text-sm leading-relaxed text-on-surface">
                    {item.text}
                  </p>
                  {item.stamp ? (
                    <span className="tnum mt-1 px-1 text-[0.7rem] text-faint">
                      {item.stamp}
                    </span>
                  ) : null}
                </div>
              ) : (
                <div key={item.key} className="group flex flex-col items-end">
                  <div className="flex max-w-[85%] items-center gap-1">
                    {!disabled ? (
                      <button
                        type="button"
                        onClick={() => void handleDelete(item.index)}
                        aria-label="Delete this note"
                        className="grid size-7 shrink-0 place-items-center rounded-full text-muted opacity-0 transition-opacity hover:bg-surface-muted hover:text-on-surface focus-visible:opacity-100 group-hover:opacity-100"
                      >
                        <Trash2 aria-hidden="true" className="size-3.5" />
                      </button>
                    ) : null}
                    <p className="whitespace-pre-line break-words rounded-2xl rounded-br-md bg-primary px-3 py-2 text-sm leading-relaxed text-on-primary">
                      {item.text}
                    </p>
                  </div>
                  {item.stamp ? (
                    <span className="tnum mt-1 px-1 text-[0.7rem] text-faint">
                      {item.stamp}
                    </span>
                  ) : null}
                </div>
              ),
            )}
          </>
        )}
      </div>

      <div className="border-t border-outline px-4 pb-4 pt-3">
        <div className="mb-2 flex items-center justify-between gap-2">
          <span id="activity-note-visibility-label" className="text-xs text-muted">
            Visible to
          </span>
          <SegmentedControl
            name="activity-note-visibility"
            value={visibility}
            options={VISIBILITY_OPTIONS}
            onChange={(value) => void handleVisibility(value)}
            labelledBy="activity-note-visibility-label"
            disabled={disabled || saveNote.isPending}
          />
        </div>
        {error ? (
          <div className="mb-2">
            <InlineAlert tone="error">{error}</InlineAlert>
          </div>
        ) : null}
        <form
          className="flex items-end gap-2"
          onSubmit={(event) => {
            event.preventDefault();
            void handleSend();
          }}
        >
          <textarea
            ref={inputRef}
            aria-label="Write a note"
            value={message}
            onChange={(event) => {
              setMessage(event.target.value);
              setError(null);
            }}
            onKeyDown={(event) => {
              if (event.key === "Enter" && !event.shiftKey) {
                event.preventDefault();
                void handleSend();
              }
            }}
            rows={1}
            maxLength={ACTIVITY_NOTE_MAX_LENGTH}
            disabled={disabled}
            placeholder="Write a note..."
            className="max-h-32 min-h-10 flex-1 resize-none rounded-2xl border border-outline bg-surface-muted px-3 py-2 text-sm text-on-surface outline-none transition-colors placeholder:text-faint focus:border-primary disabled:opacity-60 [field-sizing:content]"
          />
          <button
            type="submit"
            aria-label="Send note"
            disabled={disabled || saveNote.isPending || !message.trim()}
            className={cn(
              "grid size-10 shrink-0 place-items-center rounded-full bg-primary text-on-primary transition-opacity disabled:opacity-40",
            )}
          >
            {saveNote.isPending ? (
              <LoaderCircle
                aria-hidden="true"
                className="size-4 animate-spin motion-reduce:animate-none"
              />
            ) : (
              <SendHorizontal aria-hidden="true" className="size-4" />
            )}
          </button>
        </form>
      </div>
    </aside>
  );
}

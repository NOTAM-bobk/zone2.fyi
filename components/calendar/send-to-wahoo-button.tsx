"use client";

import { useState } from "react";
import { Bike, LoaderCircle } from "lucide-react";
import { useUnitSystem } from "@/hooks/use-unit-system";
import { useWorkoutLibrary } from "@/hooks/use-workout-library";
import { ApiClientError, apiJson } from "@/lib/api-client";
import type { CalendarEventSummary } from "@/lib/intervals/types";
import { cn } from "@/lib/utils";
import { workoutPlanFromCalendarEvent } from "@/lib/wahoo/calendar-workout";

type SendNotice = { tone: "success" | "error"; text: string };

/**
 * "Send to Wahoo" action for a planned calendar workout. Structured workout
 * text in the event description is parsed, or a saved workout from the local
 * library with the same name is used, then the plan is scheduled on the
 * event's date.
 */
export function SendToWahooButton({
  event,
  className,
}: {
  event: CalendarEventSummary;
  className?: string;
}) {
  const { entries: library } = useWorkoutLibrary();
  const unitSystem = useUnitSystem();
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<SendNotice | null>(null);

  async function handleSend() {
    if (busy) return;
    setNotice(null);
    const built = workoutPlanFromCalendarEvent(event, library, unitSystem);
    if (!built.ok) {
      setNotice({ tone: "error", text: built.message });
      return;
    }
    setBusy(true);
    try {
      const data = await apiJson<{ ok: true; message: string }>(
        "/api/wahoo/workouts",
        { method: "POST", body: JSON.stringify(built.plan) },
      );
      setNotice({ tone: "success", text: data.message });
    } catch (error) {
      setNotice({
        tone: "error",
        text:
          error instanceof ApiClientError
            ? error.message
            : "Could not send this workout to Wahoo. Try again in a moment.",
      });
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className={cn("mt-3", className)}>
      <button
        type="button"
        onClick={() => void handleSend()}
        disabled={busy}
        aria-busy={busy}
        className="inline-flex h-10 items-center gap-1.5 rounded-xl border border-outline-strong bg-surface px-3.5 text-xs font-medium text-on-surface transition-colors duration-150 hover:bg-surface-muted focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring disabled:opacity-60 sm:h-9"
      >
        {busy ? (
          <LoaderCircle
            aria-hidden="true"
            className="size-3.5 animate-spin motion-reduce:animate-none"
          />
        ) : (
          <Bike aria-hidden="true" className="size-3.5" />
        )}
        {busy ? "Sending to Wahoo..." : "Send to Wahoo"}
      </button>
      {notice ? (
        <p
          role={notice.tone === "error" ? "alert" : "status"}
          className={cn(
            "mt-2 text-xs leading-relaxed",
            notice.tone === "error" ? "text-error" : "text-muted",
          )}
        >
          {notice.text}
        </p>
      ) : null}
    </div>
  );
}

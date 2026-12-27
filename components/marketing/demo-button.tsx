"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { LoaderCircle, PlayCircle } from "lucide-react";
import { demoErrorMessage, startDemoSession } from "@/lib/start-demo";
import { cn } from "@/lib/utils";

/** One-click entry to the read-only demo account with sample data. */
export function DemoButton({
  className,
  label = "Try the demo account",
}: {
  className?: string;
  label?: string;
}) {
  const router = useRouter();
  const [isPending, setIsPending] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function startDemo() {
    if (isPending) return;
    setError(null);
    setIsPending(true);
    try {
      await startDemoSession();
      router.replace("/calendar");
      router.refresh();
    } catch (cause) {
      setError(demoErrorMessage(cause));
      setIsPending(false);
    }
  }

  return (
    <span className="demo-wrap">
      <button
        type="button"
        className={cn("btn btn-demo", className ?? "btn-secondary btn-lg")}
        onClick={() => void startDemo()}
        disabled={isPending}
        aria-busy={isPending || undefined}
      >
        {isPending ? (
          <LoaderCircle aria-hidden="true" size={18} className="demo-spin" />
        ) : (
          <PlayCircle aria-hidden="true" size={18} />
        )}
        <span>{isPending ? "Opening the demo\u2026" : label}</span>
      </button>
      <span role="status" aria-live="polite" className="demo-error">
        {error}
      </span>
    </span>
  );
}

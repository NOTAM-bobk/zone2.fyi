import Link from "next/link";
import { ChevronRight, Repeat2 } from "lucide-react";

/** Entry point from the Activities page to the repeat route comparison. */
export function RoutesLink() {
  return (
    <Link
      href="/routes"
      className="group flex items-center gap-3 rounded-2xl surface-3d px-4 py-3.5 shadow-panel transition-colors duration-150 hover:bg-surface-muted/40 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring sm:px-5"
    >
      <span className="grid size-9 shrink-0 place-items-center rounded-lg bg-surface-container text-muted">
        <Repeat2 aria-hidden="true" className="size-4" strokeWidth={1.8} />
      </span>
      <span className="min-w-0 flex-1">
        <span className="block text-sm font-semibold text-on-surface">
          Repeat routes
        </span>
        <span className="mt-0.5 block text-xs leading-relaxed text-muted">
          Compare your pace and heart rate on the same loop, month over month.
        </span>
      </span>
      <ChevronRight
        aria-hidden="true"
        className="size-4 shrink-0 text-muted"
        strokeWidth={1.8}
      />
    </Link>
  );
}

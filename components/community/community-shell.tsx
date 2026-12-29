import Link from "next/link";
import type { ReactNode } from "react";
import { Users } from "lucide-react";
import { FooterBadges } from "@/components/shared/footer-badges";
import { Mascot } from "@/components/ui/mascot";

export type CommunityViewer = {
  signedIn: boolean;
  isDemo: boolean;
  accountName?: string | null;
};

/**
 * Shared public chrome for the community plan library and detail pages.
 * Matches the shared activity page: bare mascot wordmark, a quiet label, and
 * a simple footer back to the app.
 */
export function CommunityShell({
  children,
  viewer,
}: {
  children: ReactNode;
  viewer: CommunityViewer;
}) {
  const next = "/community/plans";
  return (
    <main className="mx-auto flex min-h-dvh w-full max-w-5xl flex-col px-4 py-5 sm:px-6 sm:py-7">
      <header className="flex flex-wrap items-center justify-between gap-3">
        <Link
          href="/"
          aria-label="zone2.fyi home"
          className="inline-flex items-center gap-2 rounded-xl focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
        >
          <Mascot
            bare
            pose="run"
            size={40}
            className="pointer-events-none -rotate-6 opacity-90"
          />
          <span className="wordmark text-[1.1rem] leading-none text-on-surface">
            zone2.fyi
          </span>
        </Link>
        <div className="flex items-center gap-3">
          <span className="inline-flex items-center gap-1.5 text-xs font-medium text-muted">
            <Users aria-hidden="true" className="size-4" strokeWidth={1.8} />
            Community plans
          </span>
          {viewer.signedIn && !viewer.isDemo ? (
            <Link
              href="/planning?tab=plans"
              className="inline-flex h-9 items-center rounded-full border border-outline bg-surface px-3.5 text-[0.8125rem] font-medium text-on-surface shadow-xs transition-colors duration-150 hover:bg-surface-container"
            >
              My plans
            </Link>
          ) : viewer.isDemo ? (
            <Link
              href="/signup"
              className="inline-flex h-9 items-center rounded-full bg-primary px-3.5 text-[0.8125rem] font-medium text-on-primary shadow-xs transition-colors duration-150 hover:bg-primary/90"
            >
              Create account
            </Link>
          ) : (
            <Link
              href={`/login?next=${encodeURIComponent(next)}`}
              className="inline-flex h-9 items-center rounded-full bg-primary px-3.5 text-[0.8125rem] font-medium text-on-primary shadow-xs transition-colors duration-150 hover:bg-primary/90"
            >
              Sign in
            </Link>
          )}
        </div>
      </header>

      <div className="flex-1 py-6 sm:py-8">{children}</div>

      <footer className="flex flex-col items-center gap-3 text-xs text-muted">
        <div className="flex w-full flex-wrap items-center justify-between gap-2">
          <Link
            href="/"
            className="underline decoration-outline-strong underline-offset-4 transition-colors hover:text-on-surface"
          >
            Training dashboard on zone2.fyi
          </Link>
          <span>Shared by athletes. Only published plan details are shown.</span>
        </div>
        <FooterBadges />
      </footer>
    </main>
  );
}

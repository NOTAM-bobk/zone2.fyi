import Link from "next/link";
import { ArrowRight, ShieldCheck } from "lucide-react";
import { buttonClassName } from "@/components/ui/button";
import { API_SCOPE_META, type ApiScope } from "@/lib/public-api/scopes";

/** Card shown when an authorization request cannot proceed. */
export function AuthorizeErrorCard({
  title,
  message,
}: {
  title: string;
  message: string;
}) {
  return (
    <main className="grid min-h-dvh place-items-center bg-surface px-5 py-10 text-on-surface">
      <section className="w-full max-w-md rounded-2xl border border-outline bg-surface p-6 sm:p-8">
        <h1 className="text-lg font-semibold text-on-surface">{title}</h1>
        <p className="mt-2 text-sm leading-relaxed text-muted">{message}</p>
        <div className="mt-5 flex flex-wrap gap-2">
          <Link href="/" className={buttonClassName({ variant: "outline" })}>
            Go to zone2.fyi
          </Link>
          <Link href="/developers" className={buttonClassName({ variant: "ghost" })}>
            API docs
          </Link>
        </div>
      </section>
    </main>
  );
}

/**
 * Consent screen for third-party OAuth apps. It is a plain HTML form, so
 * allowing or cancelling works without client-side JavaScript.
 */
export function AuthorizeConsent({
  clientName,
  clientDescription,
  clientHomepageUrl,
  redirectHost,
  scopes,
  state,
  clientId,
  redirectUri,
  codeChallenge,
  accountLabel,
}: {
  clientName: string;
  clientDescription: string;
  clientHomepageUrl: string;
  redirectHost: string;
  scopes: readonly ApiScope[];
  state: string | null;
  clientId: string;
  redirectUri: string;
  codeChallenge: string;
  accountLabel: string;
}) {
  return (
    <main className="grid min-h-dvh place-items-center bg-surface px-5 py-10 text-on-surface">
      <section
        aria-labelledby="authorize-title"
        className="w-full min-w-0 max-w-lg rounded-2xl border border-outline bg-surface p-6 sm:p-8"
      >
        <div className="flex items-start gap-3">
          <span
            aria-hidden="true"
            className="grid size-10 shrink-0 place-items-center rounded-xl bg-surface-muted text-on-surface"
          >
            <ShieldCheck className="size-5" strokeWidth={1.8} />
          </span>
          <div className="min-w-0">
            <p className="text-xs font-medium text-muted">
              zone2.fyi account access
            </p>
            <h1
              id="authorize-title"
              className="mt-1 break-words text-xl font-semibold tracking-tight text-on-surface"
            >
              Allow {clientName} to read your training data?
            </h1>
          </div>
        </div>

        {clientDescription ? (
          <p className="mt-4 break-words text-sm leading-relaxed text-muted">
            {clientDescription}
          </p>
        ) : null}

        <p className="mt-3 break-words text-sm leading-relaxed text-muted">
          Signed in as <span className="font-medium text-on-surface">{accountLabel}</span>.
          {" "}
          {clientName} will be able to:
        </p>

        <ul className="mt-4 divide-y divide-outline rounded-xl border border-outline">
          {scopes.map((scope) => {
            const meta = API_SCOPE_META[scope];
            return (
              <li key={scope} className="flex items-start gap-3 px-4 py-3">
                <div className="min-w-0 flex-1">
                  <p className="text-sm font-medium text-on-surface">
                    {meta.label}
                  </p>
                  <p className="mt-0.5 text-sm leading-relaxed text-muted">
                    {meta.description}
                  </p>
                </div>
                <code className="mt-0.5 rounded-md bg-surface-muted px-1.5 py-0.5 font-mono text-[0.7rem] text-muted">
                  {scope}
                </code>
              </li>
            );
          })}
        </ul>

        <p className="mt-4 break-words text-xs leading-relaxed text-muted">
          {clientName} cannot change your data, see your provider keys, or act
          as you in the zone2.fyi app. After you allow access, you return to{" "}
          <span className="font-medium text-on-surface">{redirectHost}</span>. You
          can remove access any time in Settings → API &amp; developers.
        </p>

        <form method="post" action="/api/oauth/authorize" className="mt-6 space-y-2.5">
          <input type="hidden" name="client_id" value={clientId} />
          <input type="hidden" name="redirect_uri" value={redirectUri} />
          <input type="hidden" name="response_type" value="code" />
          <input type="hidden" name="scope" value={scopes.join(" ")} />
          {state !== null ? <input type="hidden" name="state" value={state} /> : null}
          <input type="hidden" name="code_challenge" value={codeChallenge} />
          <input type="hidden" name="code_challenge_method" value="S256" />

          <button
            type="submit"
            name="decision"
            value="allow"
            className={buttonClassName({ className: "w-full" })}
          >
            Allow access
            <ArrowRight aria-hidden="true" className="size-4" strokeWidth={1.9} />
          </button>
          <button
            type="submit"
            name="decision"
            value="deny"
            className={buttonClassName({ variant: "outline", className: "w-full" })}
          >
            Cancel
          </button>
        </form>

        {clientHomepageUrl ? (
          <p className="mt-4 break-words text-center text-xs text-muted">
            <a
              href={clientHomepageUrl}
              target="_blank"
              rel="noopener noreferrer"
              className="underline decoration-outline-strong underline-offset-4 hover:text-on-surface"
            >
              About {clientName}
            </a>
          </p>
        ) : null}
      </section>
    </main>
  );
}

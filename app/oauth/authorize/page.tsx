import type { Metadata } from "next";
import { redirect } from "next/navigation";
import {
  AuthorizeConsent,
  AuthorizeErrorCard,
} from "@/components/oauth/authorize-consent";
import { AccountStoreError } from "@/lib/account/supabase";
import { validateAuthorizeRequest } from "@/lib/public-api/oauth";
import { findOAuthClient } from "@/lib/public-api/store";
import { readSessionFromCookies } from "@/lib/session-server";

export const dynamic = "force-dynamic";

export const metadata: Metadata = {
  title: "Authorize app",
  robots: { index: false, follow: false },
};

type PageProps = {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
};

function first(value: string | string[] | undefined): string | null {
  if (Array.isArray(value)) return value[0] ?? null;
  return typeof value === "string" ? value : null;
}

/**
 * OAuth consent screen. Third-party apps send people here with client_id,
 * redirect_uri, scope, state, and a PKCE code challenge. The form posts to
 * /api/oauth/authorize.
 */
export default async function AuthorizePage({ searchParams }: PageProps) {
  const params = await searchParams;
  const fields = {
    clientId: first(params.client_id),
    redirectUri: first(params.redirect_uri),
    responseType: first(params.response_type),
    scope: first(params.scope),
    state: first(params.state),
    codeChallenge: first(params.code_challenge),
    codeChallengeMethod: first(params.code_challenge_method),
  };

  let validation;
  try {
    validation = await validateAuthorizeRequest(findOAuthClient, fields);
  } catch (error) {
    if (error instanceof AccountStoreError) {
      return (
        <AuthorizeErrorCard
          title="Sign-in is not available"
          message="App sign-in is not ready on this server yet. Try again in a moment."
        />
      );
    }
    throw error;
  }
  if (!validation.ok) {
    return (
      <AuthorizeErrorCard
        title="This sign-in link cannot be used"
        message={validation.message}
      />
    );
  }

  const session = await readSessionFromCookies();
  if (!session || !session.account || session.demo) {
    const query = new URLSearchParams();
    query.set("client_id", validation.client.clientId);
    query.set("redirect_uri", validation.redirectUri);
    query.set("response_type", "code");
    query.set("scope", validation.scopes.join(" "));
    if (validation.state) query.set("state", validation.state);
    query.set("code_challenge", validation.codeChallenge);
    query.set("code_challenge_method", "S256");
    redirect(`/login?next=${encodeURIComponent(`/oauth/authorize?${query.toString()}`)}`);
  }

  const { client, redirectUri, scopes, state, codeChallenge } = validation;
  let redirectHost: string;
  try {
    redirectHost = new URL(redirectUri).host;
  } catch {
    return (
      <AuthorizeErrorCard
        title="This sign-in link cannot be used"
        message="The redirect URI is not valid."
      />
    );
  }

  const account = session.account;
  const accountLabel = account.displayName
    ? `${account.displayName} (${account.email})`
    : account.email;

  return (
    <AuthorizeConsent
      clientName={client.name}
      clientDescription={client.description}
      clientHomepageUrl={client.homepageUrl}
      redirectHost={redirectHost}
      scopes={scopes}
      state={state}
      clientId={client.clientId}
      redirectUri={redirectUri}
      codeChallenge={codeChallenge}
      accountLabel={accountLabel}
    />
  );
}

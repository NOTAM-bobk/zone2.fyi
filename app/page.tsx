import type { Metadata, Viewport } from "next";
import { cookies, headers } from "next/headers";
import { redirect } from "next/navigation";
import { JsonLd } from "@/components/content/json-ld";
import {
  ACCOUNT_MODE_COOKIE,
  parseAccountModeCookie,
} from "@/lib/account-mode";
import { LandingPage } from "@/components/marketing/landing-page";
import { siteGraphSchema } from "@/lib/content/schema";
import { shareMetadata } from "@/lib/content/site";
import {
  providersFromSession,
  sessionHomePath,
} from "@/lib/providers";
import {
  hasSessionCookieHeader,
  readSessionFromCookies,
} from "@/lib/session-server";

const SITE_TITLE = "zone2.fyi — The better intervals.icu replacement";
const SITE_DESCRIPTION =
  "zone2.fyi is the intervals.icu replacement for runners, riders and triathletes: everything you rely on, done better, in one calm, data-heavy week. Starts with Garmin Connect. Free forever.";

// The landing page always uses the white surface, so its browser chrome and
// native controls match it even when the app theme is dark.
export const viewport: Viewport = {
  width: "device-width",
  initialScale: 1,
  viewportFit: "cover",
  themeColor: "#ffffff",
  colorScheme: "light",
};

export const metadata: Metadata = {
  title: { absolute: SITE_TITLE },
  description: SITE_DESCRIPTION,
  alternates: { canonical: "/" },
  ...shareMetadata({ title: SITE_TITLE, description: SITE_DESCRIPTION, path: "/" }),
};

export default async function HomePage() {
  // Public visitors rarely have a session cookie. Skip Better Auth setup for
  // them so the landing page document responds faster.
  const cookieHeader = (await headers()).get("cookie");
  const session = hasSessionCookieHeader(cookieHeader)
    ? await readSessionFromCookies()
    : null;
  if (session) {
    const accountMode = parseAccountModeCookie(
      (await cookies()).get(ACCOUNT_MODE_COOKIE)?.value,
    );
    redirect(
      sessionHomePath(
        providersFromSession(session),
        Boolean(session.account),
        accountMode,
      ),
    );
  }

  return (
    <>
      <JsonLd data={siteGraphSchema} />
      <LandingPage />
    </>
  );
}

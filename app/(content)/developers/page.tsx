import type { Metadata } from "next";
import { DevelopersPage } from "@/components/content/developers-page";
import { shareMetadata } from "@/lib/content/site";
import "./developers.css";

const TITLE = "Public API for developers";
const DESCRIPTION =
  "Read your zone2.fyi profile, activities, and wellness data with a personal API key or OAuth 2.0. OpenAPI spec, scopes, and examples.";

export const metadata: Metadata = {
  title: TITLE,
  description: DESCRIPTION,
  alternates: { canonical: "/developers" },
  ...shareMetadata({ title: TITLE, description: DESCRIPTION, path: "/developers" }),
};

export default function DevelopersRoute() {
  return <DevelopersPage />;
}

export const dynamic = "force-static";

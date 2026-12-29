import type { MetadataRoute } from "next";

export default function manifest(): MetadataRoute.Manifest {
  return {
    id: "/",
    name: "zone2.fyi — Training dashboard",
    short_name: "zone2.fyi",
    description:
      "zone2.fyi is a clean, data-heavy training dashboard for intervals.icu and Garmin Connect. See your calendar, activities, fitness, and recovery in one place.",
    lang: "en",
    dir: "ltr",
    start_url: "/",
    scope: "/",
    display: "standalone",
    display_override: ["standalone", "minimal-ui"],
    orientation: "any",
    prefer_related_applications: false,
    background_color: "#ffffff",
    theme_color: "#ffffff",
    categories: ["health", "fitness", "sports"],
    icons: [
      {
        src: "/icons/icon-192.png?v=3",
        sizes: "192x192",
        type: "image/png",
        purpose: "any",
      },
      {
        src: "/icons/icon-512.png?v=3",
        sizes: "512x512",
        type: "image/png",
        purpose: "any",
      },
      {
        src: "/icons/icon-maskable-512.png?v=3",
        sizes: "512x512",
        type: "image/png",
        purpose: "maskable",
      },
    ],
  };
}

import type { ReactNode } from "react";

/**
 * External directory badges shown in the site footer. The badge artwork and
 * links stay as the providers supply them. A small shared stylesheet keeps
 * the badges centered and compact.
 */
export function FooterBadges({
  className,
  children,
}: {
  className?: string;
  children?: ReactNode;
}) {
  return (
    <div className={className ? `footer-badges ${className}` : "footer-badges"}>
      <a href="https://twelve.tools" target="_blank" rel="noopener noreferrer">
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img
          src="https://twelve.tools/badge1-light.svg"
          alt="Featured on Twelve Tools"
          width={148}
          height={40}
        />
      </a>
      <a
        href="https://openhunts.com"
        target="_blank"
        rel="noopener noreferrer"
        title="OpenHunts Club"
      >
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img
          src="https://cdn.openhunts.com/badges/club.webp"
          alt="OpenHunts Club Member"
          width={486}
          height={105}
          style={{ width: 195, height: "auto" }}
        />
      </a>
      {children}
    </div>
  );
}

/**
 * External directory badges shown in the site footer. The markup is kept
 * exactly as the badge providers supply it so their artwork and links stay
 * valid. A small shared stylesheet keeps the pair centered and compact.
 */
const BADGES_HTML = `
<a href="https://twelve.tools" target="_blank"><img src="https://twelve.tools/badge1-light.svg" alt="Featured on Twelve Tools" width="148" height="40"></a>
<a href="https://openhunts.com" target="_blank" rel="noopener noreferrer" title="OpenHunts Club"><img src="https://cdn.openhunts.com/badges/club.webp" alt="OpenHunts Club Member" width="486" height="105" style="width:195px;height:auto"></a>
`;

export function FooterBadges({ className }: { className?: string }) {
  return (
    <div
      className={className ? `footer-badges ${className}` : "footer-badges"}
      dangerouslySetInnerHTML={{ __html: BADGES_HTML }}
    />
  );
}

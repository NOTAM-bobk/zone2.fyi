"use client";

import { useEffect, useRef } from "react";

declare global {
  interface Window {
    Trustpilot?: {
      loadFromElement?: (element: HTMLElement | null, force?: boolean) => void;
    };
  }
}

/**
 * Trustpilot Review Collector TrustBox.
 *
 * The bootstrap script loads once from the root layout head. Settings mounts
 * later, so ask Trustpilot to render this element when it appears (Trustpilot's
 * single-page-app guidance). If the script is still loading, the load listener
 * runs the same call when it finishes.
 */
export function TrustpilotWidget() {
  const ref = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const element = ref.current;
    if (!element) return;

    const render = () => {
      window.Trustpilot?.loadFromElement?.(element, true);
    };

    if (window.Trustpilot) {
      render();
      return;
    }

    const script = document.querySelector<HTMLScriptElement>(
      'script[src*="widget.trustpilot.com/bootstrap"]',
    );
    if (!script) return;
    script.addEventListener("load", render, { once: true });
    return () => script.removeEventListener("load", render);
  }, []);

  return (
    <div
      ref={ref}
      className="trustpilot-widget min-h-[52px] w-full overflow-hidden rounded-xl"
      data-locale="en-US"
      data-template-id="56278e9abfbbba0bdcd568bc"
      data-businessunit-id="6b302fa47c9e71396b3091cb"
      data-style-height="52px"
      data-style-width="100%"
    >
      <a
        href="https://www.trustpilot.com/review/zone2.fyi"
        target="_blank"
        rel="noopener noreferrer"
      >
        Trustpilot
      </a>
    </div>
  );
}

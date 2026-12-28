import { cn } from "@/lib/utils";

/**
 * Real screenshots captured from the zone2.fyi demo athlete. Every capture
 * lives in /public/screenshots. Thin neutral chrome frames each capture as a
 * product plate on the light page.
 */
export type Shot = {
  src: string;
  alt: string;
  width: number;
  height: number;
};

const DOTS = [0, 1, 2] as const;
const SHOT_WIDTHS = [480, 720, 960, 1200] as const;

/** Responsive candidates generated from each 1440x900 app capture. */
function shotSrcSet(src: string): string {
  const base = src.replace(/\.webp$/, "");
  return `${SHOT_WIDTHS.map((width) => `${base}-${width}.webp ${width}w`).join(", ")}, ${src} 1440w`;
}

/** Desktop app capture inside a quiet window frame. */
export function AppWindow({
  shot,
  label,
  priority = false,
  className,
}: {
  shot: Shot;
  label: string;
  /** Set on the first screen in view so it loads before the rest. */
  priority?: boolean;
  className?: string;
}) {
  const responsive = shot.width === 1440 && shot.width / shot.height === 1.6;
  return (
    <figure className={cn("lp-window", className)}>
      <div className="lp-window-bar" aria-hidden="true">
        <span className="lp-window-dots">
          {DOTS.map((dot) => (
            <span key={dot} />
          ))}
        </span>
        <span className="lp-window-label">{label}</span>
      </div>
      {/* Local capture: plain images keep the page light and cacheable. */}
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img
        src={shot.src}
        srcSet={responsive ? shotSrcSet(shot.src) : undefined}
        sizes={responsive ? "(max-width: 760px) calc(100vw - 48px), 720px" : undefined}
        alt={shot.alt}
        width={shot.width}
        height={shot.height}
        loading={priority ? "eager" : "lazy"}
        fetchPriority={priority ? "high" : undefined}
        decoding="async"
        draggable={false}
      />
    </figure>
  );
}

/** Phone capture inside a simple dark bezel. */
export function PhoneShot({
  shot,
  priority = false,
  className,
}: {
  shot: Shot;
  priority?: boolean;
  className?: string;
}) {
  return (
    <figure className={cn("lp-phone", className)}>
      {/* Local capture: plain images keep the page light and cacheable. */}
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img
        src={shot.src}
        alt={shot.alt}
        width={shot.width}
        height={shot.height}
        loading={priority ? "eager" : "lazy"}
        fetchPriority={priority ? "high" : undefined}
        decoding="async"
        draggable={false}
      />
    </figure>
  );
}

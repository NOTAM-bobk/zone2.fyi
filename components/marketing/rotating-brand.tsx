"use client";

import { useEffect, useLayoutEffect, useRef, useState } from "react";

/** Apps the hero headline cycles through. The first is the resting word. */
export const ROTATING_BRANDS = [
  "intervals.icu",
  "Garmin Connect",
  "COROS",
  "Fitbit",
  "Google Fit",
  "TrainingPeaks",
  "Strava",
  "Polar",
  "Suunto",
  "Withings",
  "Oura",
  "WHOOP",
  "Wahoo",
  "Concept2",
] as const;

/** How long the resting word stays before the next cycle, in ms. */
const REST_MS = 4200;
/** How long each other brand stays, in ms. */
const STEP_MS = 1500;

/**
 * Swaps the hero brand with a blur-and-rotate flip. It rests on intervals.icu,
 * runs through the other apps, and lands on intervals.icu again. Screen readers
 * and reduced-motion visitors get the static first word.
 */
export function RotatingBrand() {
  const [index, setIndex] = useState(0);
  const [prev, setPrev] = useState<number | null>(null);
  const [tick, setTick] = useState(0);
  const [widths, setWidths] = useState<number[]>([]);
  const measureRef = useRef<HTMLSpanElement>(null);

  // Measure every word in the headline font so the slot can ease between
  // widths instead of jumping the rest of the line around.
  useLayoutEffect(() => {
    const host = measureRef.current;
    if (!host) return;
    const measure = () =>
      setWidths(
        Array.from(host.children).map((el) => (el as HTMLElement).getBoundingClientRect().width),
      );
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(host);
    void document.fonts?.ready.then(measure);
    return () => ro.disconnect();
  }, []);

  useEffect(() => {
    const reduce = window.matchMedia("(prefers-reduced-motion: reduce)");
    if (reduce.matches) return;
    const delay = index === 0 ? REST_MS : STEP_MS;
    const id = window.setTimeout(() => {
      // Hold the word while the tab is in the background.
      if (document.hidden) return setTick((t) => t + 1);
      setPrev(index);
      setIndex((i) => (i + 1) % ROTATING_BRANDS.length);
    }, delay);
    return () => window.clearTimeout(id);
  }, [index, tick]);

  const width = widths[index];

  return (
    <>
      <span className="sr-only">{ROTATING_BRANDS[0]}</span>
      <span
        className="brand-rotator"
        aria-hidden="true"
        style={width ? { width: `${Math.ceil(width)}px` } : undefined}
      >
        {prev !== null ? (
          <span key={`out-${prev}-${index}`} className="brand-word is-out">
            {ROTATING_BRANDS[prev]}
          </span>
        ) : null}
        <span key={`in-${index}`} className={prev === null ? "brand-word" : "brand-word is-in"}>
          {ROTATING_BRANDS[index]}
        </span>
        <span ref={measureRef} className="brand-measure">
          {ROTATING_BRANDS.map((b) => (
            <span key={b}>{b}</span>
          ))}
        </span>
      </span>
    </>
  );
}

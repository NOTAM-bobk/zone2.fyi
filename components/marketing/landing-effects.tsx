"use client";

import { useEffect } from "react";

function clamp(value: number, min: number, max: number) {
  return Math.min(max, Math.max(min, value));
}

/**
 * Scroll effects for the landing page:
 * - reveals elements with [data-reveal] as they enter the viewport; the value
 *   picks the motion ("left", "right", "scale", "row", or the default rise)
 * - lights up the words of [data-scrub-text] headings as they scroll in
 * - settles [data-tilt] media out of a 3D tilt into its resting angle
 * - drives the stacked cover panels ([data-stack]) through the --cover property
 * - adds a small parallax shift to [data-parallax] media
 * - compacts the floating nav after the first scroll (is-scrolled)
 * The page stays fully readable without JavaScript; hidden states only apply
 * after "is-enhanced" is set here.
 */
export function LandingEffects() {
  useEffect(() => {
    const root = document.querySelector<HTMLElement>(".lp");
    if (!root) return;
    const motion = window.matchMedia("(prefers-reduced-motion: reduce)");
    if (motion.matches) return;

    root.classList.add("is-enhanced");

    const revealEls = Array.from(root.querySelectorAll<HTMLElement>("[data-reveal]"));
    const io = new IntersectionObserver(
      (entries) => {
        for (const entry of entries) {
          if (!entry.isIntersecting) continue;
          entry.target.classList.add("is-in");
          io.unobserve(entry.target);
        }
      },
      { rootMargin: "0px 0px -8% 0px", threshold: 0.1 },
    );
    revealEls.forEach((el) => io.observe(el));

    const stacks = Array.from(root.querySelectorAll<HTMLElement>("[data-stack]")).map(
      (panel) => ({
        panel,
        next: panel.nextElementSibling as HTMLElement | null,
      }),
    );
    const parallaxEls = Array.from(root.querySelectorAll<HTMLElement>("[data-parallax]")).map(
      (el) => ({ el, amount: Number(el.dataset.parallax ?? 0) }),
    );
    const scrubEls = Array.from(root.querySelectorAll<HTMLElement>("[data-scrub-text]"));
    const tiltEls = Array.from(root.querySelectorAll<HTMLElement>("[data-tilt]")).map((el) => ({
      el,
      max: Number(el.dataset.tilt ?? 0),
    }));

    let frame = 0;
    const update = () => {
      frame = 0;
      const vh = window.innerHeight;
      root.classList.toggle("is-scrolled", window.scrollY > 24);
      for (const { panel, next } of stacks) {
        if (!next) continue;
        const rect = next.getBoundingClientRect();
        const progress = clamp((vh - rect.top) / vh, 0, 1);
        panel.style.setProperty("--cover", progress.toFixed(3));
      }
      for (const { el, amount } of parallaxEls) {
        if (!amount) continue;
        const rect = el.getBoundingClientRect();
        if (rect.bottom < -200 || rect.top > vh + 200) continue;
        const offset = (rect.top + rect.height / 2 - vh / 2) / vh;
        el.style.setProperty("--parallax-y", `${(-offset * amount).toFixed(1)}px`);
      }
      for (const el of scrubEls) {
        const rect = el.getBoundingClientRect();
        const progress = clamp((vh * 0.88 - rect.top) / (vh * 0.4), 0, 1);
        el.style.setProperty("--p", progress.toFixed(3));
      }
      for (const { el, max } of tiltEls) {
        if (!max) continue;
        const rect = el.getBoundingClientRect();
        const settle = clamp((vh * 0.95 - rect.top) / (vh * 0.6), 0, 1);
        el.style.setProperty("--settle", settle.toFixed(3));
        el.style.setProperty("--tilt", `${((1 - settle) * max).toFixed(2)}deg`);
      }
    };
    const request = () => {
      if (!frame) frame = requestAnimationFrame(update);
    };

    update();
    window.addEventListener("scroll", request, { passive: true });
    window.addEventListener("resize", request);

    const teardown = () => {
      io.disconnect();
      window.removeEventListener("scroll", request);
      window.removeEventListener("resize", request);
      if (frame) cancelAnimationFrame(frame);
      root.classList.remove("is-enhanced", "is-scrolled");
      revealEls.forEach((el) => el.classList.remove("is-in"));
      stacks.forEach(({ panel }) => panel.style.removeProperty("--cover"));
      parallaxEls.forEach(({ el }) => el.style.removeProperty("--parallax-y"));
      scrubEls.forEach((el) => el.style.removeProperty("--p"));
      tiltEls.forEach(({ el }) => {
        el.style.removeProperty("--settle");
        el.style.removeProperty("--tilt");
      });
    };

    // If the system switches to reduced motion while the page is open, undo
    // every active state and stop listening.
    const onMotionChange = () => {
      if (motion.matches) teardown();
    };
    motion.addEventListener("change", onMotionChange);

    return () => {
      motion.removeEventListener("change", onMotionChange);
      teardown();
    };
  }, []);

  return null;
}

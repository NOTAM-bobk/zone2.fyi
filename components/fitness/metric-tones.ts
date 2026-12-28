import type { FormTone, RampTone } from "@/lib/fitness";

/** Badge classes for form (TSB) states, shared by the PMC cards and projection. */
export const FORM_TONE_CLASS: Record<FormTone, string> = {
  fresh: "bg-secondary-container text-on-secondary-container",
  neutral: "bg-surface-container text-muted",
  working: "bg-tertiary-container text-on-tertiary-container",
  overloaded: "bg-error-container text-on-error-container",
};

/** Badge classes for ramp-rate states. */
export const RAMP_TONE_CLASS: Record<RampTone, string> = {
  building: "bg-secondary-container text-on-secondary-container",
  steady: "bg-surface-container text-muted",
  easing: "bg-surface-container text-muted",
  fast: "bg-error-container text-on-error-container",
};

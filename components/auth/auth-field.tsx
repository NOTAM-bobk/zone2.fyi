"use client";

import {
  useEffect,
  useRef,
  type ComponentType,
  type ReactNode,
  type SVGProps,
} from "react";
import { Check } from "lucide-react";

type IconType = ComponentType<SVGProps<SVGSVGElement> & { strokeWidth?: number }>;

function prefersReducedMotion() {
  return (
    typeof window !== "undefined" &&
    window.matchMedia("(prefers-reduced-motion: reduce)").matches
  );
}

/** Small horizontal shake, replayed on each failed submit. */
function useShake<T extends HTMLElement>(active: boolean, attempt: number) {
  const ref = useRef<T>(null);
  useEffect(() => {
    if (!active || attempt === 0 || !ref.current || prefersReducedMotion()) {
      return;
    }
    ref.current.animate(
      [
        { transform: "translateX(0)" },
        { transform: "translateX(-5px)" },
        { transform: "translateX(4px)" },
        { transform: "translateX(-2px)" },
        { transform: "translateX(0)" },
      ],
      { duration: 360, easing: "cubic-bezier(.36,.07,.19,.97)" },
    );
  }, [active, attempt]);
  return ref;
}

/**
 * Text field with a leading icon and the field name as a tag on the right
 * edge. The tag slides away while the athlete types, the icon takes the
 * petrol accent on focus, and a check fades in once the value is valid.
 */
export function AuthField({
  id,
  label,
  value,
  onChange,
  icon: Icon,
  type = "text",
  placeholder,
  autoComplete,
  inputMode,
  disabled,
  error,
  hint,
  valid,
  attempt = 0,
  trailing,
  footer,
}: {
  id: string;
  label: string;
  value: string;
  onChange: (value: string) => void;
  icon?: IconType;
  type?: string;
  placeholder?: string;
  autoComplete?: string;
  inputMode?: "email" | "text";
  disabled?: boolean;
  error?: string;
  hint?: string;
  /** Shows a check mark when the value passes the field's own rules. */
  valid?: boolean;
  /** Failed-submit counter, so the error shake replays each time. */
  attempt?: number;
  trailing?: ReactNode;
  footer?: ReactNode;
}) {
  const errorId = `${id}-error`;
  const hintId = `${id}-hint`;
  const describedBy = error ? errorId : hint ? hintId : undefined;
  const boxRef = useShake<HTMLDivElement>(Boolean(error), attempt);
  const isEmail = type === "email";

  return (
    <div className="af-field">
      <div
        ref={boxRef}
        className="af-box"
        data-filled={value ? "" : undefined}
        data-invalid={error ? "" : undefined}
        data-disabled={disabled ? "" : undefined}
      >
        {Icon ? (
          <Icon aria-hidden="true" className="af-icon" strokeWidth={1.75} />
        ) : null}
        <input
          id={id}
          name={id}
          type={type}
          value={value}
          placeholder={placeholder}
          autoComplete={autoComplete}
          inputMode={inputMode}
          autoCapitalize={isEmail ? "none" : undefined}
          autoCorrect={isEmail ? "off" : undefined}
          spellCheck={isEmail ? false : undefined}
          disabled={disabled}
          aria-invalid={error ? true : undefined}
          aria-describedby={describedBy}
          onChange={(event) => onChange(event.target.value)}
          className="af-input"
        />
        <span
          className="af-valid"
          data-on={valid && !error ? "" : undefined}
          aria-hidden="true"
        >
          <Check strokeWidth={2.4} />
        </span>
        <label htmlFor={id} className="af-tag">
          <span>{label}</span>
        </label>
        {trailing}
      </div>
      {footer}
      {error ? (
        <p id={errorId} role="alert" className="af-message af-message-error">
          {error}
        </p>
      ) : hint ? (
        <p id={hintId} className="af-message">
          {hint}
        </p>
      ) : null}
    </div>
  );
}

export function AuthCheckbox({
  id,
  checked,
  onChange,
  disabled,
  invalid,
  attempt = 0,
  describedBy,
  children,
}: {
  id: string;
  checked: boolean;
  onChange: (checked: boolean) => void;
  disabled?: boolean;
  invalid?: boolean;
  attempt?: number;
  describedBy?: string;
  children: ReactNode;
}) {
  const ref = useShake<HTMLDivElement>(Boolean(invalid), attempt);
  return (
    <div ref={ref} className="af-check">
      <span className="af-check-box">
        <input
          id={id}
          type="checkbox"
          checked={checked}
          disabled={disabled}
          aria-invalid={invalid ? true : undefined}
          aria-describedby={describedBy}
          onChange={(event) => onChange(event.target.checked)}
        />
        <svg viewBox="0 0 12 12" fill="none" aria-hidden="true">
          <path
            d="M3 6.2 5 8.1 9 3.9"
            stroke="currentColor"
            strokeWidth="1.7"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
        </svg>
      </span>
      <label htmlFor={id}>{children}</label>
    </div>
  );
}

const STRENGTH_LABELS = ["Too short", "Weak", "Okay", "Good", "Strong"] as const;

/** 0 to 4: 0 below the minimum, then length and character variety. */
export function passwordStrength(password: string, min: number): number {
  if (password.length < min) return 0;
  const variety = [/[a-z]/, /[A-Z]/, /\d/, /[^A-Za-z0-9]/].filter((rule) =>
    rule.test(password),
  ).length;
  let score = 1;
  if (password.length >= min + 4) score += 1;
  if (variety >= 3) score += 1;
  if (variety === 4 || password.length >= min + 8) score += 1;
  return Math.min(4, score);
}

export function PasswordMeter({
  password,
  min,
}: {
  password: string;
  min: number;
}) {
  const score = passwordStrength(password, min);
  const filled = password ? Math.max(1, score) : 0;
  return (
    <div
      className="af-meter"
      data-show={password ? "" : undefined}
      data-score={score}
      aria-live="polite"
    >
      <div className="af-meter-bars" aria-hidden="true">
        {[1, 2, 3, 4].map((step) => (
          <span key={step} data-on={step <= filled ? "" : undefined} />
        ))}
      </div>
      <span className="af-meter-label">
        {password ? `Password strength: ${STRENGTH_LABELS[score]}` : ""}
      </span>
    </div>
  );
}

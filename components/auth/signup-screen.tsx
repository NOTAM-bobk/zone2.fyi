"use client";

import { useState, type FormEvent, type ReactNode } from "react";
import Link from "next/link";
import {
  ArrowLeft,
  ArrowRight,
  CircleAlert,
  Eye,
  EyeOff,
  Info,
  LoaderCircle,
} from "lucide-react";
import { PASSWORD_MAX, PASSWORD_MIN } from "@/lib/account/rules";
import { authClient } from "@/lib/auth-client";
import {
  EMAIL_PATTERN,
  GoogleIcon,
  mapEmailError,
  mapGoogleError,
  mapOAuthError,
} from "@/components/auth/auth-screen";

type FieldName = "firstName" | "lastName" | "email" | "password" | "terms";
type FieldErrors = Partial<Record<FieldName, string>>;

const NAME_MAX = 60;

/**
 * Sign-up screen: a split layout with the form on an ivory paper panel and a
 * grain-gradient panel in the petrol and ivory palette beside it. Better Auth
 * handles email/password and Google (Gmail) sign-up; new accounts land in
 * onboarding.
 */
export function SignupScreen({
  googleEnabled,
  accountsReady,
  initialError,
  nextPath = null,
}: {
  googleEnabled: boolean;
  accountsReady: boolean;
  initialError?: string | null;
  /** Same-site path to open after sign-up, such as an OAuth consent page. */
  nextPath?: string | null;
}) {
  const loginHref = nextPath
    ? `/login?next=${encodeURIComponent(nextPath)}`
    : "/login";

  const [firstName, setFirstName] = useState("");
  const [lastName, setLastName] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [acceptedTerms, setAcceptedTerms] = useState(false);
  const [showPassword, setShowPassword] = useState(false);
  const [pending, setPending] = useState<"email" | "google" | null>(null);
  const [error, setError] = useState<string | null>(() =>
    mapOAuthError(initialError),
  );
  const [fieldErrors, setFieldErrors] = useState<FieldErrors>({});
  const busy = pending !== null;

  const homeAfterAuth = nextPath ?? "/onboarding";

  function clearError(field: FieldName) {
    setFieldErrors((current) => ({ ...current, [field]: undefined }));
    setError(null);
  }

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy || !accountsReady) return;
    setError(null);
    setFieldErrors({});

    const trimmedFirst = firstName.trim();
    const trimmedLast = lastName.trim();
    const trimmedEmail = email.trim();
    const nextErrors: FieldErrors = {};
    if (!trimmedFirst) {
      nextErrors.firstName = "Enter your first name.";
    } else if (trimmedFirst.length > NAME_MAX) {
      nextErrors.firstName = `Keep it to ${NAME_MAX} characters or fewer.`;
    }
    if (trimmedLast.length > NAME_MAX) {
      nextErrors.lastName = `Keep it to ${NAME_MAX} characters or fewer.`;
    }
    if (!trimmedEmail || !EMAIL_PATTERN.test(trimmedEmail)) {
      nextErrors.email = "Enter a valid email address.";
    }
    if (password.length < PASSWORD_MIN) {
      nextErrors.password = `Use at least ${PASSWORD_MIN} characters for your password.`;
    } else if (password.length > PASSWORD_MAX) {
      nextErrors.password = `Keep your password to ${PASSWORD_MAX} characters or fewer.`;
    }
    if (!acceptedTerms) {
      nextErrors.terms = "Accept the Terms and Privacy Policy to continue.";
    }
    if (Object.values(nextErrors).some(Boolean)) {
      setFieldErrors(nextErrors);
      return;
    }

    setPending("email");
    try {
      const fullName = [trimmedFirst, trimmedLast].filter(Boolean).join(" ");
      const result = await authClient.signUp.email({
        email: trimmedEmail,
        password,
        name: fullName || trimmedEmail.split("@")[0] || "Zone2 athlete",
      });

      if (result.error) {
        const mapped = mapEmailError(
          result.error.code,
          result.error.status,
          "signup",
        );
        if (mapped.field) {
          setFieldErrors({ [mapped.field]: mapped.message });
        } else {
          setError(mapped.message);
        }
        setPending(null);
        return;
      }

      // Full navigation so server components read the new session cookies.
      window.location.assign(homeAfterAuth);
    } catch {
      setError("Could not reach the server. Check your connection and try again.");
      setPending(null);
    }
  }

  async function handleGoogle() {
    if (busy || !googleEnabled || !accountsReady) return;
    setError(null);
    setFieldErrors({});
    setPending("google");
    try {
      const result = await authClient.signIn.social({
        provider: "google",
        callbackURL: homeAfterAuth,
        newUserCallbackURL: nextPath ?? "/onboarding",
        errorCallbackURL: "/signup",
      });
      if (result?.error) {
        setError(mapGoogleError(result.error.code, result.error.status));
        setPending(null);
      }
      // On success the browser leaves for Google's account picker.
    } catch {
      setError("Could not reach the server. Check your connection and try again.");
      setPending(null);
    }
  }

  return (
    <div className="su-page">
      <div className="su-grid">
        <section className="su-form-panel" aria-labelledby="su-title">
          <div className="su-form-inner">
            <header className="su-header">
              <Link href="/" className="auth-brand" aria-label="zone2.fyi home">
                {/* Fixed local icon, so the plain image element stays crisp. */}
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img
                  src="/icons/brand-mark.png"
                  width={30}
                  height={30}
                  alt=""
                  draggable={false}
                />
                <span>zone2.fyi</span>
              </Link>
              <Link href="/" className="auth-back">
                <ArrowLeft aria-hidden="true" strokeWidth={1.9} />
                <span>Back to home</span>
              </Link>
            </header>

            <div className="su-heading">
              <h1 id="su-title" className="su-title">
                Create an account
              </h1>
              <p className="su-sub">Plan in the calendar, train in zone 2.</p>
            </div>

            {!accountsReady ? (
              <p className="auth-notice" role="status">
                <Info aria-hidden="true" strokeWidth={1.9} />
                <span>
                  Sign-up is not set up on this server yet. Add the Supabase
                  settings, then try again.
                </span>
              </p>
            ) : null}

            <div className="su-social">
              <button
                type="button"
                className="su-social-btn"
                onClick={() => void handleGoogle()}
                disabled={busy || !googleEnabled || !accountsReady}
                aria-busy={pending === "google" || undefined}
                aria-describedby={!googleEnabled ? "su-google-note" : undefined}
              >
                {pending === "google" ? (
                  <LoaderCircle
                    aria-hidden="true"
                    className="su-social-icon auth-spin"
                    strokeWidth={2}
                  />
                ) : (
                  <GoogleIcon className="su-social-icon" />
                )}
                <span>
                  {pending === "google" ? "Opening Gmail…" : "Sign up with Gmail"}
                </span>
              </button>
              {!googleEnabled ? (
                <p id="su-google-note" className="auth-google-note">
                  Gmail sign-up is not set up on this server yet.
                </p>
              ) : null}
            </div>

            <div className="su-or" aria-hidden="true">
              or
            </div>

            <form className="su-form" onSubmit={handleSubmit} noValidate>
              <div className="su-row">
                <FieldBox
                  id="su-first-name"
                  label="First name"
                  value={firstName}
                  placeholder="Alex"
                  autoComplete="given-name"
                  disabled={busy}
                  error={fieldErrors.firstName}
                  onChange={(value) => {
                    setFirstName(value);
                    clearError("firstName");
                  }}
                />
                <FieldBox
                  id="su-last-name"
                  label="Last name"
                  value={lastName}
                  placeholder="Rivera"
                  autoComplete="family-name"
                  disabled={busy}
                  error={fieldErrors.lastName}
                  onChange={(value) => {
                    setLastName(value);
                    clearError("lastName");
                  }}
                />
              </div>

              <FieldBox
                id="su-email"
                label="Email"
                type="email"
                value={email}
                placeholder="you@example.com"
                autoComplete="email"
                inputMode="email"
                disabled={busy}
                error={fieldErrors.email}
                onChange={(value) => {
                  setEmail(value);
                  clearError("email");
                }}
              />

              <FieldBox
                id="su-password"
                label="Password"
                type={showPassword ? "text" : "password"}
                value={password}
                placeholder={`At least ${PASSWORD_MIN} characters`}
                autoComplete="new-password"
                disabled={busy}
                error={fieldErrors.password}
                hint={`Use ${PASSWORD_MIN} or more characters.`}
                onChange={(value) => {
                  setPassword(value);
                  clearError("password");
                }}
                trailing={
                  <button
                    type="button"
                    className="su-eye"
                    onClick={() => setShowPassword((value) => !value)}
                    aria-label={showPassword ? "Hide password" : "Show password"}
                    aria-pressed={showPassword}
                    disabled={busy}
                  >
                    {showPassword ? (
                      <EyeOff aria-hidden="true" strokeWidth={1.75} />
                    ) : (
                      <Eye aria-hidden="true" strokeWidth={1.75} />
                    )}
                  </button>
                }
              />

              <div className="su-checks">
                <CheckboxLine
                  id="su-terms"
                  checked={acceptedTerms}
                  disabled={busy}
                  invalid={Boolean(fieldErrors.terms)}
                  describedBy={fieldErrors.terms ? "su-terms-error" : undefined}
                  onChange={(checked) => {
                    setAcceptedTerms(checked);
                    clearError("terms");
                  }}
                >
                  By creating an account, you agree to our{" "}
                  <Link href="/terms">Terms of Service</Link> and{" "}
                  <Link href="/privacy">Privacy Policy</Link>
                </CheckboxLine>
                {fieldErrors.terms ? (
                  <p id="su-terms-error" role="alert" className="auth-field-error">
                    {fieldErrors.terms}
                  </p>
                ) : null}
              </div>

              {error ? (
                <p role="alert" className="auth-alert">
                  <CircleAlert aria-hidden="true" strokeWidth={1.9} />
                  <span>{error}</span>
                </p>
              ) : null}

              <button
                type="submit"
                className="su-submit"
                disabled={busy || !accountsReady}
                aria-busy={pending === "email" || undefined}
              >
                {pending === "email" ? (
                  <LoaderCircle
                    aria-hidden="true"
                    className="auth-spin"
                    strokeWidth={2}
                  />
                ) : null}
                <span>
                  {pending === "email" ? "Creating account…" : "Create account"}
                </span>
              </button>
            </form>

            <p className="su-switch">
              Already have an account? <Link href={loginHref}>Sign in</Link>
            </p>
          </div>
        </section>

        <aside className="su-art" aria-label="zone2.fyi">
          <div className="su-grain" aria-hidden="true">
            <span className="su-blob su-blob-a" />
            <span className="su-blob su-blob-b" />
            <span className="su-blob su-blob-c" />
            <span className="su-blob su-blob-d" />
            <span className="su-noise" />
          </div>

          <div className="su-art-content">
            <h2 className="su-art-title">
              Train easy,
              <br />
              race faster
            </h2>

            <Link href={loginHref} className="su-art-link">
              <span className="su-art-link-text">
                Already training with us? Sign in
              </span>
              <ArrowRight aria-hidden="true" strokeWidth={1.9} />
            </Link>
          </div>
        </aside>
      </div>
    </div>
  );
}

function FieldBox({
  id,
  label,
  value,
  onChange,
  type = "text",
  placeholder,
  autoComplete,
  inputMode,
  disabled,
  error,
  hint,
  trailing,
}: {
  id: string;
  label: string;
  value: string;
  onChange: (value: string) => void;
  type?: string;
  placeholder?: string;
  autoComplete?: string;
  inputMode?: "email" | "text";
  disabled?: boolean;
  error?: string;
  hint?: string;
  trailing?: ReactNode;
}) {
  const errorId = `${id}-error`;
  const hintId = `${id}-hint`;
  const describedBy = error ? errorId : hint ? hintId : undefined;

  return (
    <div className="su-field">
      <div
        className="su-box"
        data-filled={value ? "" : undefined}
        data-invalid={error ? "" : undefined}
      >
        <input
          id={id}
          name={id}
          type={type}
          value={value}
          placeholder={placeholder}
          autoComplete={autoComplete}
          inputMode={inputMode}
          autoCapitalize={type === "email" ? "none" : undefined}
          autoCorrect={type === "email" ? "off" : undefined}
          spellCheck={type === "email" ? false : undefined}
          disabled={disabled}
          aria-invalid={error ? true : undefined}
          aria-describedby={describedBy}
          onChange={(event) => onChange(event.target.value)}
          className="su-input"
        />
        <label htmlFor={id} className="su-box-label">
          {label}
        </label>
        {trailing}
      </div>
      {error ? (
        <p id={errorId} role="alert" className="auth-field-error">
          {error}
        </p>
      ) : hint ? (
        <p id={hintId} className="auth-hint">
          {hint}
        </p>
      ) : null}
    </div>
  );
}

function CheckboxLine({
  id,
  checked,
  onChange,
  disabled,
  invalid,
  describedBy,
  children,
}: {
  id: string;
  checked: boolean;
  onChange: (checked: boolean) => void;
  disabled?: boolean;
  invalid?: boolean;
  describedBy?: string;
  children: ReactNode;
}) {
  return (
    <div className="su-check">
      <span className="su-check-box">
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
            strokeWidth="1.6"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
        </svg>
      </span>
      <label htmlFor={id}>{children}</label>
    </div>
  );
}

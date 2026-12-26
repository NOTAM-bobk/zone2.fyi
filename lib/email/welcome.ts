import { z } from "zod";

/**
 * Welcome email for new zone2.fyi accounts.
 *
 * Accounts are created by Better Auth (email and password, or Google). When
 * RESEND_API_KEY and EMAIL_FROM are set, one welcome email is sent through
 * Resend. Trustpilot's Automatic Feedback Service address is added as a BCC,
 * so Trustpilot sends its own review invitation to the new account holder.
 * Missing settings or failed sends never block sign-up.
 */

export const TRUSTPILOT_INVITE_EMAIL =
  "zone2.fyi+2f15f72e75@invite.trustpilot.com";

const RESEND_EMAILS_URL = "https://api.resend.com/emails";
const EMAIL_SEND_TIMEOUT_MS = 8_000;
const emailSchema = z.email();

export type WelcomeEmailConfig = {
  apiKey: string;
  from: string;
  trustpilotInviteEmail: string;
};

export type WelcomeEmailInput = {
  email: string;
  name?: string | null;
};

export type WelcomeEmailResult =
  | { sent: true; id: string | null }
  | {
      sent: false;
      reason: "not_configured" | "invalid_recipient" | "failed";
      status?: number;
    };

/** Read the server-only email settings. Returns null until both are set. */
export function resolveWelcomeEmailConfig(): WelcomeEmailConfig | null {
  const apiKey = process.env.RESEND_API_KEY?.trim();
  const from = process.env.EMAIL_FROM?.trim();
  if (!apiKey || !from) return null;

  const override = process.env.TRUSTPILOT_INVITE_EMAIL?.trim().toLowerCase();
  const trustpilotInviteEmail =
    override && emailSchema.safeParse(override).success
      ? override
      : TRUSTPILOT_INVITE_EMAIL;

  return { apiKey, from, trustpilotInviteEmail };
}

function escapeHtml(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

/** Use a plain first name in the greeting; anything unusual falls back. */
function greetingName(name: string | null | undefined): string {
  const first = (name ?? "").trim().split(/\s+/)[0] ?? "";
  return /^[A-Za-z][A-Za-z'-]{0,29}$/.test(first) ? first : "";
}

export function buildWelcomeEmailContent(name?: string | null): {
  subject: string;
  html: string;
  text: string;
} {
  const firstName = greetingName(name);
  const greeting = firstName ? `Hi ${firstName},` : "Hi there,";
  const subject = "Welcome to zone2.fyi";

  const text = `${greeting}

Your zone2.fyi account is ready. Open it here:
https://zone2.fyi/

Connect intervals.icu or Garmin Connect to see your calendar, activities, fitness, and recovery in one place.

You received this email because an account was created with this address. If that was not you, ignore this email.

zone2.fyi`;

  const html = `<!doctype html>
<html lang="en">
  <body style="margin:0;padding:24px;background-color:#f6f6f5;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Helvetica,Arial,sans-serif;color:#18181b;">
    <div style="max-width:520px;margin:0 auto;background-color:#ffffff;border:1px solid #e4e4e7;border-radius:12px;padding:28px;">
      <p style="margin:0 0 16px;font-size:16px;line-height:1.6;">${escapeHtml(greeting)}</p>
      <p style="margin:0 0 16px;font-size:16px;line-height:1.6;">Your zone2.fyi account is ready.</p>
      <p style="margin:0 0 22px;font-size:16px;line-height:1.6;">Connect intervals.icu or Garmin Connect to see your calendar, activities, fitness, and recovery in one place.</p>
      <p style="margin:0 0 24px;"><a href="https://zone2.fyi/" style="display:inline-block;padding:10px 18px;border-radius:999px;background-color:#18181b;color:#ffffff;font-size:15px;font-weight:600;text-decoration:none;">Open zone2.fyi</a></p>
      <p style="margin:0;font-size:13px;line-height:1.6;color:#71717a;">You received this email because an account was created with this address. If that was not you, ignore this email.</p>
    </div>
    <p style="max-width:520px;margin:16px auto 0;font-size:13px;line-height:1.6;color:#71717a;text-align:center;">zone2.fyi</p>
  </body>
</html>`;

  return { subject, html, text };
}

/** Send one welcome email. The Trustpilot invitation address is always BCC'd. */
export async function sendWelcomeEmail(
  input: WelcomeEmailInput,
): Promise<WelcomeEmailResult> {
  const config = resolveWelcomeEmailConfig();
  if (!config) return { sent: false, reason: "not_configured" };

  const email = input.email.trim().toLowerCase();
  if (!emailSchema.safeParse(email).success) {
    return { sent: false, reason: "invalid_recipient" };
  }

  const { subject, html, text } = buildWelcomeEmailContent(input.name);
  try {
    const response = await fetch(RESEND_EMAILS_URL, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${config.apiKey}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        from: config.from,
        to: [email],
        bcc: [config.trustpilotInviteEmail],
        subject,
        html,
        text,
      }),
      signal: AbortSignal.timeout(EMAIL_SEND_TIMEOUT_MS),
    });

    if (!response.ok) {
      return { sent: false, reason: "failed", status: response.status };
    }

    const payload = (await response.json().catch(() => null)) as
      | { id?: unknown }
      | null;
    return {
      sent: true,
      id: typeof payload?.id === "string" ? payload.id : null,
    };
  } catch {
    return { sent: false, reason: "failed" };
  }
}

/** Better Auth hook helper. Keeps email failures away from account creation. */
export async function sendNewAccountWelcomeEmail(user: {
  email?: unknown;
  name?: unknown;
}): Promise<void> {
  if (typeof user.email !== "string") return;

  const result = await sendWelcomeEmail({
    email: user.email,
    name: typeof user.name === "string" ? user.name : null,
  });

  if (!result.sent && result.reason === "failed") {
    console.warn(
      `Welcome email could not be sent${
        result.status ? ` (status ${result.status})` : ""
      }. Sign-up continues.`,
    );
  }
}

import { afterEach, describe, expect, it, vi } from "vitest";
import {
  buildWelcomeEmailContent,
  resolveWelcomeEmailConfig,
  sendWelcomeEmail,
  TRUSTPILOT_INVITE_EMAIL,
} from "@/lib/email/welcome";

function jsonResponse(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

describe("welcome email", () => {
  it("does nothing until Resend is configured", async () => {
    vi.stubEnv("RESEND_API_KEY", "");
    vi.stubEnv("EMAIL_FROM", "");
    const fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);

    expect(resolveWelcomeEmailConfig()).toBeNull();
    await expect(
      sendWelcomeEmail({ email: "sam@example.com", name: "Sam" }),
    ).resolves.toEqual({ sent: false, reason: "not_configured" });
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("sends one welcome email with the Trustpilot invite address in BCC", async () => {
    vi.stubEnv("RESEND_API_KEY", "re_test_key");
    vi.stubEnv("EMAIL_FROM", "zone2.fyi <hello@zone2.fyi>");
    vi.stubEnv("TRUSTPILOT_INVITE_EMAIL", "");
    const fetchMock = vi.fn(
      async (input: RequestInfo | URL, init?: RequestInit) => {
        void input;
        void init;
        return jsonResponse({ id: "email_123" });
      },
    );
    vi.stubGlobal("fetch", fetchMock);

    const result = await sendWelcomeEmail({
      email: " Sam@Example.com ",
      name: "Sam <Lee>",
    });

    expect(result).toEqual({ sent: true, id: "email_123" });
    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [url, init] = fetchMock.mock.calls[0]!;
    expect(url).toBe("https://api.resend.com/emails");
    expect(init?.method).toBe("POST");
    const headers = new Headers(init?.headers);
    expect(headers.get("authorization")).toBe("Bearer re_test_key");
    expect(headers.get("content-type")).toBe("application/json");
    const body = JSON.parse(String(init?.body)) as {
      from: string;
      to: string[];
      bcc: string[];
      subject: string;
      html: string;
      text: string;
    };
    expect(body.from).toBe("zone2.fyi <hello@zone2.fyi>");
    expect(body.to).toEqual(["sam@example.com"]);
    expect(body.bcc).toEqual([TRUSTPILOT_INVITE_EMAIL]);
    expect(body.bcc).toEqual([
      "zone2.fyi+2f15f72e75@invite.trustpilot.com",
    ]);
    expect(body.subject).toBe("Welcome to zone2.fyi");
    expect(body.html).toContain("Hi Sam,");
    expect(body.html).toContain("https://zone2.fyi/");
    expect(body.text).toContain("Your zone2.fyi account is ready.");
  });

  it("uses a configured invite address and reports failed sends", async () => {
    vi.stubEnv("RESEND_API_KEY", "re_test_key");
    vi.stubEnv("EMAIL_FROM", "zone2.fyi <hello@zone2.fyi>");
    vi.stubEnv("TRUSTPILOT_INVITE_EMAIL", "reviews@example.com");
    const fetchMock = vi.fn(
      async (input: RequestInfo | URL, init?: RequestInit) => {
        void input;
        void init;
        return jsonResponse({ message: "nope" }, 422);
      },
    );
    vi.stubGlobal("fetch", fetchMock);

    expect(resolveWelcomeEmailConfig()?.trustpilotInviteEmail).toBe(
      "reviews@example.com",
    );
    await expect(
      sendWelcomeEmail({ email: "not-an-email" }),
    ).resolves.toEqual({ sent: false, reason: "invalid_recipient" });
    await expect(
      sendWelcomeEmail({ email: "sam@example.com" }),
    ).resolves.toEqual({ sent: false, reason: "failed", status: 422 });
    expect(fetchMock).toHaveBeenCalledTimes(1);
    const body = JSON.parse(
      String(fetchMock.mock.calls[0]?.[1]?.body),
    ) as { bcc: string[] };
    expect(body.bcc).toEqual(["reviews@example.com"]);
  });

  it("greets plain first names and falls back for odd names", () => {
    expect(buildWelcomeEmailContent("Sam Jones").text.startsWith("Hi Sam,")).toBe(
      true,
    );
    expect(buildWelcomeEmailContent("Sam Jones").html).toContain("Hi Sam,");
    expect(buildWelcomeEmailContent("<script>").text.startsWith("Hi there,")).toBe(
      true,
    );
    expect(buildWelcomeEmailContent("Sam<Lee>").text.startsWith("Hi there,")).toBe(
      true,
    );
    expect(buildWelcomeEmailContent(null).text.startsWith("Hi there,")).toBe(
      true,
    );
  });
});

import { expect, it, vi } from "vitest";
import { sendAccountEmail, type AccountEmail } from "../src/smtp.ts";
import { captureSmtp } from "./smtp-fixture.ts";

const email = "member@example.test";
const messages: AccountEmail[] = [
  { kind: "verify", email, otp: "123456" },
  { kind: "reset", email, otp: "654321" },
  {
    kind: "invite",
    email,
    url: "https://example.test/invite",
    organization: "Studio",
    role: "clerk",
  },
];

it.each(messages)("sends $kind from notifications with replies to support", async (mail) => {
  const { commands, message } = await captureSmtp(() => sendAccountEmail(mail));
  expect(commands).toContain("MAIL FROM:<notifications@example.test>");
  expect(commands).toContain("RCPT TO:<member@example.test>");
  expect(message).toContain("From: Cinkbot <notifications@example.test>");
  expect(message).toMatch(/^Reply-To: .*support@example\.test/m);
  expect(message).not.toContain("invoices@example.test");
  expect(message).toContain(mail.kind === "invite" ? mail.url : mail.otp);
});

it.each([undefined, ""])(
  "keeps single-sender settings for optional values of %s",
  async (value) => {
    const { commands, message } = await captureSmtp(async () => {
      vi.stubEnv("INVOICE_MAIL_FROM", "original@example.test");
      vi.stubEnv("NOTIFICATION_MAIL_FROM", value);
      vi.stubEnv("NOTIFICATION_MAIL_REPLY_TO", value);
      await sendAccountEmail(messages[0]);
    });
    expect(commands).toContain("MAIL FROM:<original@example.test>");
    expect(message).toContain("From: Cinkbot <original@example.test>");
    expect(message).not.toMatch(/^Reply-To:/im);
  }
);

it.each(["NOTIFICATION_MAIL_FROM", "NOTIFICATION_MAIL_REPLY_TO"])(
  "rejects an invalid %s before SMTP instead of silently falling back",
  async (field) => {
    const { commands } = await captureSmtp(async () => {
      vi.stubEnv(field, "invalid address");
      await expect(sendAccountEmail(messages[0])).rejects.toThrow("E-mail se nepodařilo odeslat.");
    });
    expect(commands).toEqual([]);
  }
);

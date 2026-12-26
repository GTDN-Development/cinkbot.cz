import { expect, it } from "vitest";
import { captureSmtp } from "../../../packages/core/tests/smtp-fixture.ts";
import { sendDigest } from "../src/digest.ts";

it("delivers a plain-text morning summary from notifications with replies to support", async () => {
  const { commands, message } = await captureSmtp(async () => {
    expect(await sendDigest({ to: "team@example.test", text: "Summary for the owner" })).toBe(
      "sent"
    );
  });
  expect(commands).toContain("MAIL FROM:<notifications@example.test>");
  expect(commands.filter((line) => line.startsWith("RCPT"))).toEqual([
    "RCPT TO:<team@example.test>",
  ]);
  expect(message).toContain("From: Cinkbot <notifications@example.test>");
  expect(message).toMatch(/^Reply-To: .*support@example\.test/m);
  expect(message).toContain("Content-Type: text/plain");
  expect(message).toContain("Summary for the owner");
  expect(message).not.toContain("attachment");
  expect(message).not.toContain("invoices@example.test");
});

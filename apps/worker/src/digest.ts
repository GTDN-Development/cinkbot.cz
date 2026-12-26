import { z } from "zod";
import { smtpTransport } from "@cinkbot/core/smtp";
import { smtpFailure } from "./smtp.ts";

// No customer addresses, attachments or invoice content belong in a team digest.
export async function sendDigest({ to, text }: { to: string; text: string }) {
  const recipient = z.email().max(254).safeParse(to);
  if (!recipient.success) return "failed";
  let transport;
  try {
    transport = smtpTransport(process.env, "notification");
  } catch {
    return "retry";
  }
  const { from, replyTo, smtp } = transport;
  try {
    const result = await smtp.sendMail({
      envelope: { from, to: [recipient.data] },
      from: { name: "Cinkbot", address: from },
      replyTo,
      to: { name: "", address: recipient.data },
      subject: "Ranní souhrn upozornění v Cinkbotu",
      text,
    });
    return result.accepted.length === 1 ? "sent" : "failed";
  } catch (error) {
    return smtpFailure(error);
  }
}

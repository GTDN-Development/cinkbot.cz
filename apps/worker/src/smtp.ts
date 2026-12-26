import { smtpTransport } from "@cinkbot/core/smtp";
import { invoiceFilePrefix } from "@cinkbot/core/invoice";
import type { Transport } from "./delivery.ts";

export { smtpSettings } from "@cinkbot/core/smtp";

export type DeliveryOutcome = "sent" | "failed" | "retry" | "unknown";

export function smtpFailure(error: unknown): DeliveryOutcome {
  const { responseCode, code, command, timeoutType, syscall, originalCode } = (error ?? {}) as {
    responseCode?: number;
    code?: string;
    command?: string;
    timeoutType?: string;
    syscall?: string;
    originalCode?: string;
  };
  if (responseCode && responseCode >= 500 && responseCode < 600) return "failed";
  if (responseCode && responseCode >= 400 && responseCode < 500) return "retry";
  if (code === "EAUTH" || code === "EENVELOPE" || code === "ETLS") return "failed";
  // Nodemailer also reports socket errors after DATA as CONN. Retry only
  // errors that prove the TCP connection was never established. Multi-address
  // connection refusals can carry an originalCode without a syscall.
  if (
    code === "ESOCKET" &&
    command === "CONN" &&
    (syscall === "connect" || (!syscall && originalCode === "ECONNREFUSED"))
  )
    return "retry";
  if (
    code === "EDNS" ||
    command === "MAIL FROM" ||
    command === "RCPT TO" ||
    timeoutType === "CONNECT_TIMEOUT" ||
    timeoutType === "GREETING_TIMEOUT" ||
    timeoutType === "UPGRADE_TIMEOUT"
  )
    return "retry";
  // A timeout after DATA might mean the response was lost after acceptance.
  return "unknown";
}

export function mailTransport(env: NodeJS.ProcessEnv): Pick<Transport, "from" | "send"> {
  const { from, smtp } = smtpTransport(env, "invoice");
  return {
    from,
    async send(delivery, invoice, pdf) {
      try {
        const name = invoice.supplier.fields.name.replace(/[\p{Cc}\u2028\u2029]/gu, " ");
        const result = await smtp.sendMail({
          envelope: { from, to: [delivery.recipient] },
          from: { name: name + " přes Cinkbot", address: from },
          replyTo: { name, address: delivery.replyTo },
          to: { name: "", address: delivery.recipient },
          messageId: "<" + delivery.id + "@" + from.split("@")[1] + ">",
          subject: delivery.subject,
          text: delivery.message,
          attachments: pdf
            ? [
                {
                  filename:
                    invoiceFilePrefix(invoice) +
                    invoice.number!.replace(/[^A-Za-z0-9_-]/g, "-") +
                    ".pdf",
                  contentType: "application/pdf",
                  content: pdf,
                },
              ]
            : [],
        });
        return result.accepted.length === 1 ? "sent" : "failed";
      } catch (error) {
        return smtpFailure(error);
      }
    },
  };
}

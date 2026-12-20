import nodemailer from "nodemailer";
import { z } from "zod";
import type { Transport } from "./delivery.ts";

export type DeliveryOutcome = "sent" | "failed" | "retry" | "unknown";

export function smtpFailure(error: unknown): DeliveryOutcome {
  const { responseCode, code, command, timeoutType } = (error ?? {}) as {
    responseCode?: number;
    code?: string;
    command?: string;
    timeoutType?: string;
  };
  if (responseCode && responseCode >= 500 && responseCode < 600) return "failed";
  if (responseCode && responseCode >= 400 && responseCode < 500) return "retry";
  if (code === "EAUTH" || code === "EENVELOPE" || code === "ETLS") return "failed";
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

export function smtpSettings(env: NodeJS.ProcessEnv) {
  const host = env.SMTP_HOST?.trim();
  const port = Number(env.SMTP_PORT || 587);
  const user = env.SMTP_USER;
  const pass = env.SMTP_PASSWORD;
  const capture = env.SMTP_LOCAL_CAPTURE === "true";
  if (capture && (host !== "mailpit" || port !== 1025 || user || pass))
    throw new Error("Local capture requires the private Mailpit service without credentials.");
  const local = capture || host === "127.0.0.1" || host === "::1" || host === "localhost";
  if (!host || !Number.isInteger(port) || port < 1 || port > 65535)
    throw new Error("Configure SMTP_HOST and SMTP_PORT before starting the mail worker.");
  if (!!user !== !!pass) throw new Error("Set both SMTP_USER and SMTP_PASSWORD.");
  return {
    host,
    port,
    secure: port === 465,
    requireTLS: !local && port !== 465,
    ignoreTLS: local && port !== 465 && !user,
    auth: user && pass ? { user, pass } : undefined,
    disableFileAccess: true,
    disableUrlAccess: true,
    connectionTimeout: 10_000,
    greetingTimeout: 10_000,
    socketTimeout: 45_000,
  };
}

export function mailTransport(env: NodeJS.ProcessEnv): Pick<Transport, "from" | "send"> {
  const from = z.email().safeParse(env.INVOICE_MAIL_FROM);
  if (!from.success)
    throw new Error("Configure INVOICE_MAIL_FROM before starting the mail worker.");
  const smtp = nodemailer.createTransport(smtpSettings(env));
  return {
    from: from.data,
    async send(delivery, invoice, pdf) {
      try {
        const name = invoice.supplier.fields.name.replace(/[\p{Cc}\u2028\u2029]/gu, " ");
        const result = await smtp.sendMail({
          envelope: { from: from.data, to: [delivery.recipient] },
          from: { name: name + " přes Cinkbot", address: from.data },
          replyTo: { name, address: delivery.replyTo },
          to: { name: "", address: delivery.recipient },
          messageId: "<" + delivery.id + "@" + from.data.split("@")[1] + ">",
          subject: delivery.subject,
          text: delivery.message,
          attachments: pdf
            ? [
                {
                  filename: "faktura-" + invoice.number!.replace(/[^A-Za-z0-9_-]/g, "-") + ".pdf",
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

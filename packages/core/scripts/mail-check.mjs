import { smtpTransport } from "../src/smtp.ts";

const mode = process.env.SMTP_LOCAL_CAPTURE === "true" ? "Mailpit capture" : "delivery";
let failure = "Invalid sender or SMTP settings.";
try {
  const { smtp } = smtpTransport(process.env);
  failure = "Check connectivity, TLS and credentials.";
  await smtp.verify();
  console.log(`SMTP verified (${mode}). No mail sent.`);
} catch {
  // Provider errors can contain private information. Only report the failed step.
  console.log(`SMTP check failed (${mode}). ${failure}`);
  process.exitCode = 1;
}

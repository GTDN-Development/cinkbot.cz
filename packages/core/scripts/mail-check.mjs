import { mailSender, smtpTransport } from "../src/smtp.ts";

const mode = process.env.SMTP_LOCAL_CAPTURE === "true" ? "Mailpit capture" : "delivery";
let failure = "Invalid sender or SMTP settings.";
try {
  mailSender(process.env, "notification");
  const { smtp } = smtpTransport(process.env, "invoice");
  failure = "Check connectivity, TLS and credentials.";
  await smtp.verify();
  console.log(`SMTP verified (${mode}). No mail sent.`);
  if (process.argv.includes("--require-empty-queue")) {
    failure = "Could not check the outgoing mail queue.";
    const { createDatabase } = await import("../../db/src/index.ts");
    const db = createDatabase(process.env.DATABASE_URL ?? "");
    try {
      const { rows } = await db.$client.query(`
        SELECT
          (SELECT count(*)::int FROM invoice_delivery
            WHERE status IN ('queued', 'sending')) AS deliveries,
          (SELECT count(*)::int FROM graphile_worker.jobs
            WHERE task_identifier IN ('send_invoice_email', 'deliver_notification_digest')
              AND (locked_at IS NOT NULL OR attempts < max_attempts)) AS jobs,
          (SELECT count(*)::int FROM notification_preferences
            WHERE cardinality(digest_kinds) > 0) AS subscriptions
      `);
      const { deliveries, jobs, subscriptions } = rows[0];
      console.log(
        `Mail queue: deliveries=${deliveries} jobs=${jobs} digest subscriptions=${subscriptions}`
      );
      if (deliveries || jobs) {
        console.error("Pending mail found. Review the queue before changing senders.");
        process.exitCode = 1;
      }
    } finally {
      await db.$client.end();
    }
  }
} catch {
  // Provider errors can contain private information. Only report the failed step.
  console.log(`SMTP check failed (${mode}). ${failure}`);
  process.exitCode = 1;
}

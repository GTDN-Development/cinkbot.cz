import { createDatabase } from "@cinkbot/db";
import { recordInvoiceBounce } from "../src/invoice-bounce.ts";

let db;
try {
  let messageId = "";
  process.stdin.setEncoding("utf8");
  for await (const chunk of process.stdin) {
    messageId += chunk;
    if (messageId.length > 512) throw new Error();
  }
  db = createDatabase(process.env.DATABASE_URL);
  if (!(await recordInvoiceBounce(db, messageId))) throw new Error();
  console.log("Bounce recorded. No mail sent.");
} catch {
  console.error("Could not record bounce. Check the original Message-ID and SMTP handoff status.");
  process.exitCode = 1;
} finally {
  await db?.$client.end();
}

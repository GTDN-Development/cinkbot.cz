import { createDatabase } from "@cinkbot/db";
import { bankMailDomain } from "../src/bank-connections.ts";
import { createBankSmtpServer } from "../src/bank-smtp.ts";

const domain = bankMailDomain();
const port = Number(process.env.CINKBOT_BANK_SMTP_PORT ?? 2526);
if (!domain || !Number.isInteger(port) || port < 1024 || port > 65535)
  throw new Error("Set CINKBOT_BANK_MAIL_DOMAIN and a valid non-privileged SMTP port");
const url = new URL(process.env.DATABASE_URL ?? "postgres://missing");
if (!["127.0.0.1", "localhost", "[::1]"].includes(url.hostname) || url.searchParams.has("host"))
  throw new Error("Local bank mail requires local PostgreSQL");
const db = createDatabase(url.toString());
const server = createBankSmtpServer(db);
server.on("error", () => {
  console.error("Bank SMTP error");
  if (!server.server.listening) process.exitCode = 1;
});
server.listen(port, "127.0.0.1", () => console.log("Bank mail listening on 127.0.0.1:" + port));
function stop() {
  server.close(() => void db.$client.end());
}
process.once("SIGINT", stop);
process.once("SIGTERM", stop);

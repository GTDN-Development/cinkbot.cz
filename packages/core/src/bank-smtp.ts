import { SMTPServer, type SMTPServerDataStream } from "smtp-server";
import type { Database } from "@cinkbot/db";
import { maxBankMailBytes } from "./bank-mail.ts";
import { isBankRecipient, receiveBankMail } from "./bank-ingestion.ts";

function failure(responseCode: number, message: string) {
  return Object.assign(new Error(message), { responseCode });
}

async function deliver(db: Database, recipient: string, stream: SMTPServerDataStream) {
  let total = 0;
  const chunks: Buffer[] = [];
  for await (const chunk of stream) {
    total += chunk.length;
    if (total <= maxBankMailBytes) chunks.push(chunk);
  }
  if (stream.sizeExceeded || total > maxBankMailBytes) return failure(552, "Message too large");
  const accepted = await receiveBankMail(db, recipient, Buffer.concat(chunks));
  if (!accepted) return failure(550, "Bank notice rejected");
}

// Private last hop from a local relay only. Never log SMTP content or expose
// database errors to a sender. Acknowledge DATA only after the commit.
export function createBankSmtpServer(db: Database) {
  return new SMTPServer({
    name: "localhost",
    authOptional: true,
    disabledCommands: ["AUTH", "STARTTLS"],
    disableReverseLookup: true,
    logger: false,
    size: maxBankMailBytes,
    rejectOversized: true,
    maxClients: 4,
    socketTimeout: 30_000,
    onRcptTo({ address }, session, done) {
      if (session.envelope.rcptTo.length || !isBankRecipient(address))
        return done(failure(550, "Recipient rejected"));
      done();
    },
    onData(stream, session, done) {
      deliver(db, session.envelope.rcptTo[0].address, stream).then(
        (error) => done(error),
        () => done(failure(451, "Temporary delivery failure"))
      );
    },
  });
}

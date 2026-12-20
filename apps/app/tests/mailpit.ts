import type { APIRequestContext } from "@playwright/test";

type Message = { ID: string; Subject: string; To: { Address: string }[] };

// Search by recipient before pagination so parallel sign-ups cannot hide an invoice.
export async function messagesFor(
  request: APIRequestContext,
  recipient: string,
  mailbox = process.env.TEST_MAILPIT_URL
) {
  if (!mailbox) throw new Error("Missing TEST_MAILPIT_URL");
  const response = await request.get(mailbox + "/api/v1/search", {
    params: { query: "to:" + recipient },
    failOnStatusCode: true,
  });
  const { messages }: { messages: Message[] } = await response.json();
  return messages
    .filter(({ To }) => To.some(({ Address }) => Address === recipient))
    .map(({ ID, Subject }) => ({ subject: Subject, url: mailbox + "/api/v1/message/" + ID }));
}

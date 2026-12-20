import { and, eq, inArray, isNotNull, sql } from "drizzle-orm";
import { z } from "zod";
import { invoiceDelivery as delivery, type Database } from "@cinkbot/db";

// The operator has already verified the permanent failure with the sender.
// A Message-ID identifies a delivery. It is not a credential for a public endpoint.
export async function recordInvoiceBounce(db: Database, messageId: string) {
  const match = /^<([^@<>\s]+)@([^@<>\s]+)>$/.exec(messageId.trim());
  if (!match || !z.uuid().safeParse(match[1]).success) return false;
  const [row] = await db
    .update(delivery)
    .set({
      status: "bounced",
      bouncedAt: sql`coalesce(${delivery.bouncedAt}, now())`,
    })
    .where(
      and(
        eq(delivery.id, match[1]),
        sql`lower(split_part(${delivery.fromAddress}, '@', 2)) = ${match[2].toLowerCase()}`,
        isNotNull(delivery.sentAt),
        inArray(delivery.status, ["sent", "bounced"])
      )
    )
    .returning({ id: delivery.id });
  return !!row;
}

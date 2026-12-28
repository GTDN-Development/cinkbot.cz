import { randomUUID } from "node:crypto";
import { and, eq } from "drizzle-orm";
import {
  bankConnection as connection,
  member,
  organization,
  operationEvent,
  supplierSettings,
  type Database,
} from "@cinkbot/db";
import { bankMailDomain } from "./bank-connections.ts";
import { accountKey } from "./bank-account.ts";
import { verifyBankMail } from "./bank-mail.ts";
import { parseBankNotice, type BankNotice } from "./bank-notices.ts";
import { storeTransfer } from "./bank-operations.ts";
import { transferFields, mailBanks } from "./bank.ts";
import { pragueToday } from "./supplier.ts";

export function isBankRecipient(address: string) {
  const domain = bankMailDomain();
  const parts = address.split("@");
  return (
    !!domain && parts.length === 2 && parts[1] === domain && /^bank-[a-f0-9]{40}$/.test(parts[0])
  );
}

const clock = new Intl.DateTimeFormat("sv-SE", {
  timeZone: "Europe/Prague",
  year: "numeric",
  month: "2-digit",
  day: "2-digit",
  hour: "2-digit",
  minute: "2-digit",
  hourCycle: "h23",
});
function localMinute(date: Date) {
  return clock.format(date).replace(" ", "T");
}

// Use the time printed by the bank, not the delivery order. Where that time
// doesn't distinguish two amounts, hide both until a newer observation arrives.
function snapshot(
  current: typeof connection.$inferSelect,
  balance: BankNotice["balance"],
  sentAt: Date
) {
  if (!balance?.date || !balance.time) return;
  const asOf = balance.date + "T" + balance.time.padStart(5, "0");
  if (asOf > localMinute(new Date(Math.min(sentAt.getTime(), Date.now()) + 300_000))) return;
  if (current.balanceAsOf && asOf <= current.balanceAsOf) {
    if (
      asOf === current.balanceAsOf &&
      (balance.kind !== current.balanceKind || balance.amountHalere !== current.balanceHalere)
    ) {
      return { balanceHalere: null, balanceConflict: true };
    }
    return;
  }
  return {
    balanceKind: balance.kind,
    balanceAsOf: asOf,
    balanceHalere: balance.amountHalere,
    balanceConflict: false,
  };
}

// false = permanent rejection. Throw on transient errors so the relay retries.
// Never accept a profile id, a parsed transfer or authentication flags from SMTP.
export async function receiveBankMail(
  db: Database,
  recipient: string,
  raw: Buffer
): Promise<boolean> {
  if (!isBankRecipient(recipient)) return false;
  const route = eq(connection.address, recipient);
  const [target] = await db
    .select({ organizationId: connection.organizationId, memberId: connection.memberId })
    .from(connection)
    .where(route);
  if (!target) return false;
  const mail = await verifyBankMail(raw, recipient);
  if (!mail) return false;
  const source = mailBanks.find((bank) => bank.code === mail.bankCode)?.source;
  if (!source) return false;
  const { organizationId, memberId } = target;
  const { sentAt } = mail;
  // Never apply a later opt-in retroactively. A message signed in the
  // same second as an option change goes to review if its date is earlier.
  const enabled = (since: Date | null) => since !== null && sentAt >= since;
  return db.transaction(async (tx) => {
    // Match the owner/profile locks taken by interactive writes. Re-read the
    // route and registered accounts after waiting for any concurrent change.
    const [owner] = await tx
      .select({ userId: member.userId })
      .from(member)
      .innerJoin(organization, eq(organization.id, member.organizationId))
      .where(
        and(
          eq(member.id, memberId),
          eq(member.organizationId, organizationId),
          eq(member.role, "owner")
        )
      )
      .for("no key update");
    if (!owner) return false;
    const [row] = await tx
      .select({
        current: connection,
        primary: supplierSettings.bankAccount,
        additional: supplierSettings.additionalBankAccounts,
      })
      .from(connection)
      .innerJoin(supplierSettings, eq(supplierSettings.organizationId, connection.organizationId))
      .where(
        and(route, eq(connection.organizationId, organizationId), eq(connection.memberId, memberId))
      );
    if (!row) return false;
    const { current, primary, additional } = row;
    const ownAccounts = [primary, ...additional];
    if (
      sentAt.getTime() < Math.floor(current.activatedAt.getTime() / 1000) * 1000 ||
      !current.account.endsWith("/" + mail.bankCode) ||
      !ownAccounts.includes(current.account)
    )
      return false;

    const notice = parseBankNotice(
      mail.text,
      enabled(current.trackBalanceSince),
      mail.bankCode,
      ownAccounts
    );
    const lastReceivedAt = new Date();
    async function problem(problem: "format" | "conflict" | "account") {
      await tx
        .update(connection)
        .set({ lastReceivedAt, problem, version: current.version + 1 })
        .where(route);
      return true;
    }
    if (!notice) return problem("format");
    if (accountKey(notice.account) !== accountKey(current.account)) return problem("account");

    if (notice.transfer) {
      const { paidOn, reference, variableSymbol, amountHalere, uncertainDirection } =
        notice.transfer;
      if (
        !reference ||
        !paidOn ||
        uncertainDirection ||
        paidOn > pragueToday() ||
        paidOn > localMinute(sentAt).slice(0, 10)
      )
        return problem("format");
      const transfer = transferFields.safeParse({
        account: current.account,
        // Keep the ID an older receiver would have written for this route,
        // even during a rolling upgrade. Reads also check historical padding.
        externalId: current.account.replace(/^0{1,6}-/, "") + ":" + reference,
        variableSymbol,
        amountHalere,
        paidOn,
      });
      if (!transfer.success) return problem("format");
      const { userId } = owner;
      const saved = await storeTransfer(
        { tx, actor: { userId, surface: "bank" } },
        { organizationId, ...transfer.data },
        source,
        enabled(current.autoMatchSince),
        notice.transfer.ownTransfer ?? false
      );
      if (!saved) return problem("conflict");
      if (!saved.created) return true;
      await tx.insert(operationEvent).values({
        id: randomUUID(),
        organizationId,
        userId,
        recordId: saved.record.id,
        operation: "receive_bank_transaction",
        surface: "bank",
      });
    }
    const balance = snapshot(current, notice.balance, sentAt);
    await tx
      .update(connection)
      .set({
        lastReceivedAt,
        ...balance,
      })
      .where(route);
    return true;
  });
}

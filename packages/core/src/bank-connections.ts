import { randomBytes } from "node:crypto";
import { and, eq, isNotNull, sql } from "drizzle-orm";
import { z } from "zod";
import { bankConnection as connection, bankTransaction } from "@cinkbot/db";
import { supplierSettings } from "./supplier.ts";
import { listInvoiceBankAccounts } from "./invoice-operations.ts";
import { businessInput, defineOperation, OperationError } from "./operations.ts";
import { bankForAccount } from "./bank.ts";

export function bankMailDomain() {
  const domain = process.env.CINKBOT_BANK_MAIL_DOMAIN?.trim().toLowerCase();
  if (!domain || domain.length > 200 || !z.email().safeParse("bank@" + domain).success) return;
  return domain;
}

function requireDomain() {
  const domain = bankMailDomain();
  if (!domain) throw new OperationError("access_denied");
  return domain;
}

function newAddress(domain: string) {
  return "bank-" + randomBytes(20).toString("hex") + "@" + domain;
}

const account = supplierSettings.shape.bankAccount.min(1);
const options = { autoMatch: z.boolean(), trackBalance: z.boolean() };
const key = businessInput.extend({ id: z.uuid(), version: z.int().positive() });

export const listBankConnections = defineOperation({
  name: "list_bank_connections",
  permission: "bank:manage",
  kind: "read",
  description: "Show the owner's bank mail settings and addresses.",
  input: businessInput,
  output: z.array(
    key.omit({ organizationId: true }).extend({
      account,
      address: z.email(),
      ...options,
      activatedAt: z.iso.datetime(),
      lastMatchedAt: z.iso.datetime().nullable(),
      lastReceivedAt: z.iso.datetime().nullable(),
      problem: z.enum(["format", "account", "conflict", "balance_conflict"]).nullable(),
    })
  ),
  async run({ tx, business }) {
    requireDomain();
    const rows = await tx
      .select({
        id: connection.id,
        version: connection.version,
        account: connection.account,
        address: connection.address,
        auto: connection.autoMatchSince,
        balance: connection.trackBalanceSince,
        last: connection.lastReceivedAt,
        activated: connection.activatedAt,
        matched: sql<string | null>`(
          select max(b.created_at) from ${bankTransaction} b
          where b.organization_id = ${connection.organizationId}
            and b.account = ${connection.account} and b.source <> 'test'
            and b.created_at >= ${connection.activatedAt} and (b.reason is null or b.reason = 'reopened')
        )`,
        problem: connection.problem,
        balanceConflict: connection.balanceConflict,
      })
      .from(connection)
      .where(eq(connection.organizationId, business.id))
      .orderBy(connection.account);
    return rows.map(
      ({ auto, balance, last, activated, matched, balanceConflict, problem, ...item }) => ({
        ...item,
        problem: problem ?? (balanceConflict ? ("balance_conflict" as const) : null),
        autoMatch: !!auto,
        trackBalance: !!balance,
        activatedAt: activated.toISOString(),
        lastMatchedAt: matched ? new Date(matched).toISOString() : null,
        lastReceivedAt: last?.toISOString() ?? null,
      })
    );
  },
});

export const listBankBalances = defineOperation({
  name: "list_bank_balances",
  permission: "bank:manage",
  kind: "read",
  description: "Read the latest optional owner-only balance per connected account.",
  input: businessInput,
  output: z.array(
    z.strictObject({
      account,
      amountHalere: z.int().nullable(),
      asOf: z.string(),
      kind: z.enum(["available", "booked", "current"]),
      conflict: z.boolean(),
    })
  ),
  async run({ tx, business }) {
    requireDomain();
    const rows = await tx
      .select({
        account: connection.account,
        amountHalere: connection.balanceHalere,
        asOf: connection.balanceAsOf,
        kind: connection.balanceKind,
        conflict: connection.balanceConflict,
      })
      .from(connection)
      .where(
        and(
          eq(connection.organizationId, business.id),
          isNotNull(connection.trackBalanceSince),
          isNotNull(connection.balanceAsOf)
        )
      )
      .orderBy(connection.account);
    return rows.map((row) => ({ ...row, asOf: row.asOf!, kind: row.kind! }));
  },
});

export const changeBankConnection = defineOperation({
  name: "change_bank_connection",
  permission: "bank:manage",
  kind: "write",
  description: "Set up or revoke one account's bank mail delivery and owner preferences.",
  input: z.discriminatedUnion("action", [
    businessInput.extend({ action: z.literal("connect"), account, ...options }),
    key.extend({ action: z.literal("update"), ...options }),
    key.extend({ action: z.enum(["rotate", "disconnect", "acknowledge"]) }),
  ]),
  output: z.strictObject({ id: z.uuid() }),
  async run(context, input) {
    const domain = requireDomain();
    const { tx, memberId } = context;
    const { organizationId } = input;
    const now = new Date();
    if (input.action === "connect") {
      const registered = await listInvoiceBankAccounts.run(context, { organizationId });
      if (
        !bankForAccount(input.account) ||
        ![registered.bankAccount, ...(registered.additionalBankAccounts ?? [])].includes(
          input.account
        )
      ) {
        throw new OperationError("invalid_input");
      }
      const [saved] = await tx
        .insert(connection)
        .values({
          organizationId,
          memberId,
          account: input.account,
          address: newAddress(domain),
          activatedAt: now,
          autoMatchSince: input.autoMatch ? now : null,
          trackBalanceSince: input.trackBalance ? now : null,
        })
        .onConflictDoNothing()
        .returning({ id: connection.id });
      if (!saved) throw new OperationError("conflict");
      return saved;
    }
    const where = and(
      eq(connection.organizationId, organizationId),
      eq(connection.id, input.id),
      eq(connection.version, input.version)
    );
    const [existing] = await tx.select().from(connection).where(where);
    if (!existing) throw new OperationError("conflict");
    if (input.action === "disconnect") {
      await tx.delete(connection).where(where);
    } else if (input.action === "acknowledge") {
      if (!existing.problem) throw new OperationError("conflict");
      await tx
        .update(connection)
        .set({ problem: null, version: existing.version + 1 })
        .where(where);
    } else {
      const changes =
        input.action === "update"
          ? {
              autoMatchSince: input.autoMatch ? (existing.autoMatchSince ?? now) : null,
              trackBalanceSince: input.trackBalance ? (existing.trackBalanceSince ?? now) : null,
              ...(!input.trackBalance && {
                balanceHalere: null,
                balanceAsOf: null,
                balanceKind: null,
                balanceConflict: false,
              }),
            }
          : {
              address: newAddress(domain),
              activatedAt: now,
              lastReceivedAt: null,
            };
      await tx
        .update(connection)
        .set({ ...changes, memberId, version: existing.version + 1 })
        .where(where);
    }
    return { id: existing.id };
  },
});

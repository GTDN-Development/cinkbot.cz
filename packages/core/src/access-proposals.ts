import { eq } from "drizzle-orm";
import { bankConnection } from "@cinkbot/db";
import { createHash } from "node:crypto";
import { z } from "zod";
import {
  businessInput,
  defineOperation,
  id,
  OperationError,
  role,
  type OperationContext,
  delegatedPermissions,
} from "./operations.ts";
import { readTeam } from "./business.ts";
import { bankMailDomain, listBankConnections } from "./bank-connections.ts";
import { bankForAccount } from "./bank.ts";
import { listGrants, oauthScopes } from "./oauth.ts";
import { missingReadScope } from "./scope-pairs.ts";
import { checkSupplierWrite, supplierSettings, bankAccountLabels } from "./supplier.ts";
import { readSupplierSettings, updateSupplierSettings } from "./supplier-operations.ts";

const version = z.int().min(0).max(2147483647);
const fields = {
  bankAccount: supplierSettings.shape.bankAccount,
  additionalBankAccounts: supplierSettings.shape.additionalBankAccounts,
  bankAccountLabels,
};
const connection = listBankConnections.output.element
  .pick({
    id: true,
    version: true,
    account: true,
    autoMatch: true,
    trackBalance: true,
    problem: true,
  })
  .strip();
export const readBankSettings = defineOperation({
  name: "read_bank_settings",
  description:
    "Read the owner's invoice accounts, labels and bank mail options. Excludes forwarding addresses, bank notices and balances.",
  permission: "bank:read",
  kind: "read",
  input: businessInput,
  output: z.object({
    version,
    ...fields,
    mailEnabled: z.boolean(),
    connections: connection.array(),
  }),
  async run(ctx, input) {
    const settings = await readSupplierSettings.run(ctx, input);
    const mailEnabled = !!bankMailDomain();
    const rows = mailEnabled ? await listBankConnections.run(ctx, input) : [];
    return {
      version: settings.version,
      bankAccount: settings.bankAccount,
      additionalBankAccounts: settings.additionalBankAccounts,
      bankAccountLabels: settings.bankAccountLabels ?? {},
      mailEnabled,
      connections: rows.map((r) => connection.parse(r)),
    };
  },
});

// An invitation ID is also part of a private accept URL. Only expose a reference.
export function invitationReference(value: string) {
  return createHash("sha256").update(value).digest("hex");
}
export const readTeamAccess = defineOperation({
  ...readTeam,
  permission: "team:read",
  description:
    "Read members and pending invitations as owner. Invitation IDs are cancellation references, never acceptance links.",
  async run(ctx, input) {
    const team = await readTeam.run(ctx, input);
    return {
      ...team,
      invitations: team.invitations.map((row) => ({ ...row, id: invitationReference(row.id) })),
    };
  },
});
export const readSecurity = defineOperation({
  ...listGrants,
  name: "read_security",
  permission: "security:read",
  description:
    "Review your own connected apps, consented and active scopes, versions and last activity for this profile. Does not expose tokens.",
});

const assignment = role.exclude(["owner"]);
export const teamChange = z.discriminatedUnion("action", [
  z.strictObject({
    action: z.literal("invite"),
    email: z.email().max(254).toLowerCase(),
    role: assignment,
  }),
  z.strictObject({ action: z.literal("cancel"), invitationId: z.string().regex(/^[0-9a-f]{64}$/) }),
  z.strictObject({ action: z.literal("role"), memberId: id, role: assignment }),
  z.strictObject({ action: z.literal("remove"), memberId: id }),
]);
export const securityChange = z.discriminatedUnion("action", [
  z.strictObject({ action: z.literal("revoke"), grantId: id, version }),
  z.strictObject({
    action: z.literal("permissions"),
    grantId: id,
    version,
    scopes: z
      .array(z.enum(oauthScopes).exclude(["offline_access"]))
      .min(1)
      .max(oauthScopes.length),
  }),
]);
const options = { autoMatch: z.boolean(), trackBalance: z.boolean() };
export const bankChange = z.discriminatedUnion("action", [
  z.strictObject({
    action: z.literal("accounts"),
    version,
    ...fields,
    additionalBankAccounts: fields.additionalBankAccounts.removeDefault().max(100).optional(),
    bankAccountLabels: bankAccountLabels.optional(),
  }),
  z.strictObject({ action: z.literal("connect"), account: fields.bankAccount.min(1), ...options }),
  z.strictObject({ action: z.literal("update"), id: z.uuid(), version, ...options }),
  z.strictObject({
    action: z.enum(["disconnect", "acknowledge", "rotate"]),
    id: z.uuid(),
    version,
  }),
]);
export const proposedChange = z.discriminatedUnion("area", [
  z.strictObject({ area: z.literal("bank"), change: bankChange }),
  z.strictObject({ area: z.literal("team"), change: teamChange }),
  z.strictObject({ area: z.literal("security"), change: securityChange }),
]);
export type Proposal = z.output<typeof proposedChange>;

export async function accountUpdate(
  ctx: OperationContext,
  change: Extract<z.output<typeof bankChange>, { action: "accounts" }>
) {
  const before = supplierSettings.parse(
    await readSupplierSettings.run(ctx, { organizationId: ctx.business.id })
  );
  if (before.version !== change.version) throw new OperationError("conflict");
  const { action: _, ...patch } = change;
  const parsed = updateSupplierSettings.input.safeParse({ ...before, ...patch });
  if (!parsed.success) throw new OperationError("invalid_input");
  const { issues, accounts } = checkSupplierWrite(parsed.data, before);
  if (issues.length) throw new OperationError("invalid_input", issues);
  if (
    change.bankAccountLabels &&
    Object.keys(change.bankAccountLabels).some(
      (k) =>
        ![
          change.bankAccount,
          ...(change.additionalBankAccounts ?? before.additionalBankAccounts),
        ].includes(k)
    )
  )
    throw new OperationError("invalid_input");
  return { before, after: { ...parsed.data, ...accounts } };
}

// Reconstruct the exact target at approval. Version checks are necessary but
// insufficient for unversioned team memberships, pending invites and bank links.
export async function describeChange(ctx: OperationContext, proposal: Proposal) {
  const input = { organizationId: ctx.business.id };
  if (proposal.area === "team") {
    const c = proposal.change;
    const { members, invitations } = await readTeamAccess.run(ctx, input);
    if (c.action === "invite") {
      if ([...members, ...invitations].some((row) => row.email.toLowerCase() === c.email))
        throw new OperationError("duplicate");
      return { action: c.action, email: c.email, role: c.role };
    }
    if (c.action === "cancel") {
      const row = invitations.find((row) => row.id === c.invitationId);
      if (!row) throw new OperationError("not_found");
      return { action: c.action, email: row.email, role: row.role };
    }
    const target = members.find((row) => row.id === c.memberId);
    if (!target || target.role === "owner") throw new OperationError("access_denied");
    if (c.action === "role" && target.role === c.role) throw new OperationError("invalid_input");
    return {
      action: c.action,
      email: target.email,
      previousRole: target.role,
      role: c.action === "role" ? c.role : null,
    };
  }
  if (proposal.area === "security") {
    const c = proposal.change;
    const { grants } = await listGrants.run(ctx, input);
    const grant = grants.find((g) => g.id === c.grantId);
    if (!grant || grant.version !== c.version) throw new OperationError("conflict");
    if (c.action === "permissions") {
      const allowed = new Set<string>(delegatedPermissions(ctx.business.role));
      if (
        grant.disabled ||
        new Set(c.scopes).size !== c.scopes.length ||
        missingReadScope(c.scopes) ||
        !c.scopes.every((s) => allowed.has(s) && grant.scopes.includes(s))
      )
        throw new OperationError("invalid_input");
    }
    return {
      action: c.action,
      name: grant.name,
      grantId: grant.id,
      resource: grant.resource,
      currentScopes: grant.activeScopes,
      scopes:
        c.action === "permissions"
          ? [...c.scopes, ...grant.activeScopes.filter((s) => s === "offline_access")]
          : [],
    };
  }
  const c = proposal.change;
  const bank = readBankSettings.output.parse(await readBankSettings.run(ctx, input));
  if (c.action === "accounts") {
    const { before, after } = await accountUpdate(ctx, c);
    const list = (s: typeof before | typeof after) =>
      [s.bankAccount, ...s.additionalBankAccounts]
        .filter(Boolean)
        .map((account) => ({ account, label: s.bankAccountLabels?.[account] ?? "" }));
    // Account removal also deletes routing data when inbound mail is disabled.
    const connected = await ctx.tx
      .select({
        account: bankConnection.account,
        id: bankConnection.id,
        version: bankConnection.version,
      })
      .from(bankConnection)
      .where(eq(bankConnection.organizationId, ctx.business.id))
      .orderBy(bankConnection.account);
    return {
      action: c.action,
      previousDefault: before.bankAccount,
      nextDefault: after.bankAccount,
      before: list(before),
      after: list(after),
      disconnect: connected.filter((row) => !list(after).some((a) => a.account === row.account)),
    };
  }
  if (!bank.mailEnabled) throw new OperationError("access_denied");
  if (c.action === "connect") {
    if (
      !bankForAccount(c.account) ||
      ![bank.bankAccount, ...bank.additionalBankAccounts].includes(c.account)
    )
      throw new OperationError("invalid_input");
    if (bank.connections.some((row) => row.account === c.account))
      throw new OperationError("conflict");
    return {
      action: c.action,
      account: c.account,
      autoMatch: c.autoMatch,
      trackBalance: c.trackBalance,
    };
  }
  const row = bank.connections.find((row) => row.id === c.id);
  if (!row || row.version !== c.version) throw new OperationError("conflict");
  if (c.action === "acknowledge" && (!row.problem || row.problem === "balance_conflict"))
    throw new OperationError("conflict");
  return {
    action: c.action,
    account: row.account,
    previousAutoMatch: row.autoMatch,
    previousTrackBalance: row.trackBalance,
    autoMatch: c.action === "update" ? c.autoMatch : row.autoMatch,
    trackBalance: c.action === "update" ? c.trackBalance : row.trackBalance,
    problem: row.problem,
  };
}

import { and, eq, gt, sql } from "drizzle-orm";
import { member, organization, session, type Database } from "@cinkbot/db";
import { z } from "zod";

export const role = z.enum(["owner", "clerk", "accountant"]);
export const id = z.string().min(1).max(128);
export const businessInput = z.strictObject({ organizationId: id });
export const profile = z.object({ id, name: z.string(), role });
export type Actor = { userId: string; sessionId: string };
type Transaction = Parameters<Parameters<Database["transaction"]>[0]>[0];
type Context = { tx: Transaction; actor: Actor; business: z.output<typeof profile> };

export class OperationError extends Error {
  readonly code: "invalid_input" | "access_denied" | "conflict";
  constructor(code: OperationError["code"]) {
    super(code);
    this.code = code;
  }
}

type Operation<I extends z.ZodType<{ organizationId: string }>, O extends z.ZodType> = {
  name: string;
  description: string;
  permission: "business:read" | "team:manage" | "supplier:manage";
  kind: "read" | "write";
  input: I;
  output: O;
  run(context: Context, input: z.output<I>): Promise<z.input<O>>;
};

export function defineOperation<
  I extends z.ZodType<{ organizationId: string }>,
  O extends z.ZodType,
>(operation: Operation<I, O>) {
  return operation;
}

// Only the authentication adapter supplies the actor. A selected company is never proof of access.
export async function execute<I extends z.ZodType<{ organizationId: string }>, O extends z.ZodType>(
  db: Database,
  actor: Actor,
  operation: Operation<I, O>,
  raw: unknown
): Promise<z.output<O>> {
  const input = operation.input.safeParse(raw);
  if (!input.success) throw new OperationError("invalid_input");

  return db.transaction(async (tx) => {
    const [row] = await tx
      .select({ id: organization.id, name: organization.name, role: member.role })
      .from(member)
      .innerJoin(organization, eq(organization.id, member.organizationId))
      .innerJoin(session, eq(session.userId, member.userId))
      .where(
        and(
          eq(session.id, actor.sessionId),
          eq(session.userId, actor.userId),
          gt(session.expiresAt, sql`now() at time zone 'UTC'`),
          eq(member.organizationId, input.data.organizationId)
        )
      )
      // Take write locks up front. Concurrent renames must not both upgrade a shared lock.
      .for(operation.kind === "write" ? "no key update" : "share");
    const business = profile.safeParse(row);
    if (
      !business.success ||
      (operation.permission !== "business:read" && business.data.role !== "owner")
    ) {
      throw new OperationError("access_denied");
    }
    const result = await operation.run({ tx, actor, business: business.data }, input.data);
    return operation.output.parse(result);
  });
}

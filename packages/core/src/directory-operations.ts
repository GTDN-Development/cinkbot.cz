import { createHash } from "node:crypto";
import { and, eq, getTableColumns, sql } from "drizzle-orm";
import { z } from "zod";
import { catalogItem, customer, directoryReceipt, recurringInvoice } from "@cinkbot/db";
import { businessInput, defineOperation, OperationError, type Transaction } from "./operations.ts";
import {
  catalogFields,
  catalogRecord,
  customerFields,
  customerRecord,
  directoryQuery,
  externalDic,
  groupVatMarker,
  importedDic,
  type CatalogFields,
  type CustomerFields,
} from "./directory.ts";
import { lookupSupplierInAres } from "./ares.ts";
import { directorySearch, foldDirectory } from "./search-queries.ts";

const recordKey = businessInput.extend({ id: z.uuid() });
const archiveInput = recordKey.extend({
  version: customerRecord.shape.version,
  archived: z.boolean(),
});
type DirectoryTable = typeof customer | typeof catalogItem;
type Key = z.output<typeof recordKey>;
type Edit = Key & { version: number };
const { searchText: _customerSearch, ...customerColumns } = getTableColumns(customer);
const { searchText: _catalogSearch, ...catalogColumns } = getTableColumns(catalogItem);

function key(table: DirectoryTable, input: Key) {
  return and(eq(table.organizationId, input.organizationId), eq(table.id, input.id));
}

function revision(table: DirectoryTable, input: Edit) {
  return and(key(table, input), eq(table.version, input.version));
}

// A record outside this profile must be indistinguishable from a missing record.
async function failedEdit(tx: Transaction, table: DirectoryTable, input: Key): Promise<never> {
  const [present] = await tx.select({ id: table.id }).from(table).where(key(table, input));
  throw new OperationError(present ? "conflict" : "not_found");
}

function customerSearch(fields: CustomerFields) {
  return foldDirectory([fields.name, fields.ico, fields.email].join("\n"));
}

function catalogSearch(fields: CatalogFields) {
  return foldDirectory([fields.name, fields.description].join("\n"));
}

function page<T extends z.ZodType>(record: T) {
  return z.strictObject({
    items: record.array(),
    total: z.int().nonnegative(),
    activeCount: z.int().nonnegative(),
    archivedCount: z.int().nonnegative(),
  });
}

async function filterPage(
  tx: Transaction,
  table: DirectoryTable,
  input: z.output<typeof directoryQuery>
) {
  const { profile, matches, where, order } = directorySearch(table, input);
  const [counts] = await tx
    .select({
      total: sql`count(*) filter (where ${matches})`.mapWith(Number),
      activeCount: sql`count(*) filter (where not ${table.archived})`.mapWith(Number),
      archivedCount: sql`count(*) filter (where ${table.archived})`.mapWith(Number),
    })
    .from(table)
    .where(profile);
  return { counts, where, order };
}

export const listCustomers = defineOperation({
  name: "list_customers",
  description:
    "Search customers by name, IČO or email. Results follow Czech alphabetical order by name. Set archived to true to search the archive.",
  permission: "directory:read",
  kind: "read",
  input: directoryQuery,
  output: page(customerRecord),
  async run({ tx }, input) {
    const { counts, where, order } = await filterPage(tx, customer, input);
    if (input.offset >= counts.total) return { ...counts, items: [] };
    const items = await tx
      .select(customerColumns)
      .from(customer)
      .where(where)
      .orderBy(...order)
      .limit(input.limit)
      .offset(input.offset);
    return { ...counts, items };
  },
});

export const getCustomer = defineOperation({
  name: "get_customer",
  description: "Read a customer and its current version by ID.",
  permission: "directory:read",
  kind: "read",
  input: recordKey,
  output: customerRecord,
  async run({ tx }, input) {
    const [row] = await tx.select(customerColumns).from(customer).where(key(customer, input));
    if (!row) throw new OperationError("not_found");
    return row;
  },
});

export const findCustomerByIco = defineOperation({
  name: "find_customer_by_ico",
  description:
    "Find an exact IČO in this profile, including archived customers. Does not contact ARES.",
  permission: "directory:read",
  kind: "read",
  input: businessInput.extend({ ico: lookupSupplierInAres.input.shape.ico }),
  output: z.object({
    match: customerRecord.pick({ id: true, name: true, archived: true }).nullable(),
  }),
  async run({ tx }, { organizationId, ico }) {
    const [match] = await tx
      .select({ id: customer.id, name: customer.name, archived: customer.archived })
      .from(customer)
      .where(and(eq(customer.organizationId, organizationId), eq(customer.ico, ico)));
    return { match: match ?? null };
  },
});

export const lookupCustomerInAres = defineOperation({
  ...lookupSupplierInAres,
  name: "lookup_customer_in_ares",
  description: "Look up a customer's public billing details in ARES by IČO without saving them.",
  permission: "directory:read",
});

const createInput = businessInput.extend({
  requestId: z
    .uuid()
    .optional()
    .describe(
      "Use a fresh UUID per creation. Reuse it with unchanged fields on the same connection only to retry a lost response."
    ),
});
type Context = Parameters<typeof getCustomer.run>[0];

// execute() serializes creates under the profile lock. A write-only client must
// never learn later edits by replaying a request for the original version.
async function createOnce<T extends { id: string; version: number }>(
  context: Context,
  kind: "customer" | "catalog",
  input: z.output<typeof createInput> & Record<string, unknown>,
  read: (context: Context, key: Key) => Promise<T>,
  save: () => Promise<T>
) {
  const { organizationId, requestId, ...fields } = input;
  if (!requestId) return save();
  const { tx, actor, memberId } = context;
  const grant = "oauth" in actor ? actor.oauth.grantId : null;
  const values = Object.keys(fields)
    .sort()
    .map((key) => [key, fields[key]]);
  const requestHash = createHash("sha256")
    .update(JSON.stringify([kind, memberId, actor.userId, actor.surface ?? "ui", grant, values]))
    .digest("hex");
  const [receipt] = await tx
    .select()
    .from(directoryReceipt)
    .where(
      and(
        eq(directoryReceipt.organizationId, organizationId),
        eq(directoryReceipt.requestId, requestId)
      )
    );
  if (receipt) {
    if (receipt.requestHash !== requestHash) throw new OperationError("conflict");
    const saved = await read(context, { organizationId, id: receipt.recordId });
    if (saved.version !== 1) throw new OperationError("conflict");
    return saved;
  }
  const saved = await save();
  await tx
    .insert(directoryReceipt)
    .values({ organizationId, requestId, requestHash, recordId: saved.id });
  return saved;
}

export const createCustomer = defineOperation({
  name: "create_customer",
  description:
    "Create a customer in this invoicing profile. An IČO must be unique within the profile, including archived customers.",
  permission: "directory:write",
  kind: "write",
  input: customerFields.extend({ ...createInput.shape, dic: importedDic.default("") }),
  output: customerRecord,
  async run(context, input) {
    return createOnce(context, "customer", input, getCustomer.run, async () => {
      const { requestId: _, ...fields } = input;
      const [saved] = await context.tx
        .insert(customer)
        .values({ ...fields, searchText: customerSearch(fields) })
        .onConflictDoNothing()
        .returning(customerColumns);
      if (!saved) throw new OperationError("duplicate");
      return saved;
    });
  },
});

export const updateCustomer = defineOperation({
  name: "update_customer",
  description:
    "Replace all customer fields at the given version. Send an empty string to clear an optional field. Changing the recipient of active scheduled emails also requires invoice:send.",
  permission: "directory:write",
  kind: "write",
  input: customerRecord.omit({ archived: true }).extend({
    dic: externalDic.describe("Czech DIČ. Empty clears it. SKUPINOVE_DPH keeps the saved value."),
  }),
  output: customerRecord,
  async run({ tx, permissions }, input) {
    const { id, organizationId, version, ...fields } = input;
    // A directory-only integration must not redirect future PDF deliveries.
    // The profile lock also serializes activation of a schedule with this edit.
    if (!permissions.includes("invoice:send")) {
      const [redirect] = await tx
        .select({ id: customer.id })
        .from(customer)
        .innerJoin(
          recurringInvoice,
          and(
            eq(recurringInvoice.organizationId, customer.organizationId),
            eq(recurringInvoice.customerId, customer.id)
          )
        )
        .where(
          and(
            revision(customer, input),
            sql`${customer.email} <> ${fields.email}`,
            eq(recurringInvoice.status, "active"),
            sql`${recurringInvoice.terms} ->> 'sendTime' is not null`
          )
        )
        .limit(1);
      if (redirect) throw new OperationError("access_denied");
    }
    try {
      const [saved] = await tx
        .update(customer)
        .set({
          ...fields,
          dic: fields.dic === groupVatMarker ? undefined : fields.dic,
          version: version + 1,
          searchText: customerSearch(fields),
        })
        .where(revision(customer, input))
        .returning(customerColumns);
      return saved ?? failedEdit(tx, customer, input);
    } catch (error) {
      const cause = error instanceof Error ? error.cause : null;
      if (
        cause &&
        typeof cause === "object" &&
        "constraint" in cause &&
        cause.constraint === "customer_profile_ico_uidx"
      ) {
        throw new OperationError("duplicate");
      }
      throw error;
    }
  },
});

export const setCustomerArchived = defineOperation({
  name: "set_customer_archived",
  description: "Archive or restore a customer at the given version.",
  permission: "directory:write",
  kind: "write",
  input: archiveInput,
  output: customerRecord,
  async run({ tx }, input) {
    const [saved] = await tx
      .update(customer)
      .set({ archived: input.archived, version: input.version + 1 })
      .where(revision(customer, input))
      .returning(customerColumns);
    return saved ?? failedEdit(tx, customer, input);
  },
});

export const listCatalogItems = defineOperation({
  name: "list_catalog_items",
  description:
    "Search reusable items by name or description. Set archived to true to search the archive.",
  permission: "directory:read",
  kind: "read",
  input: directoryQuery,
  output: page(catalogRecord),
  async run({ tx }, input) {
    const { counts, where, order } = await filterPage(tx, catalogItem, input);
    if (input.offset >= counts.total) return { ...counts, items: [] };
    const items = await tx
      .select(catalogColumns)
      .from(catalogItem)
      .where(where)
      .orderBy(...order)
      .limit(input.limit)
      .offset(input.offset);
    return { ...counts, items };
  },
});

export const getCatalogItem = defineOperation({
  name: "get_catalog_item",
  description: "Read a catalog item and its current version by ID.",
  permission: "directory:read",
  kind: "read",
  input: recordKey,
  output: catalogRecord,
  async run({ tx }, input) {
    const [row] = await tx.select(catalogColumns).from(catalogItem).where(key(catalogItem, input));
    if (!row) throw new OperationError("not_found");
    return row;
  },
});

export const createCatalogItem = defineOperation({
  name: "create_catalog_item",
  description: "Create a reusable invoice item. Unit prices are integer haléře (100 = 1 CZK).",
  permission: "directory:write",
  kind: "write",
  input: catalogFields.extend(createInput.shape),
  output: catalogRecord,
  async run(context, input) {
    return createOnce(context, "catalog", input, getCatalogItem.run, async () => {
      const { requestId: _, ...fields } = input;
      const [saved] = await context.tx
        .insert(catalogItem)
        .values({ ...fields, searchText: catalogSearch(fields) })
        .returning(catalogColumns);
      return saved;
    });
  },
});

export const updateCatalogItem = defineOperation({
  name: "update_catalog_item",
  description:
    "Replace all catalog item fields at the given version. Unit prices are integer haléře (100 = 1 CZK).",
  permission: "directory:write",
  kind: "write",
  input: catalogRecord.omit({ archived: true }),
  output: catalogRecord,
  async run({ tx }, input) {
    const { id, organizationId, version, ...fields } = input;
    const [saved] = await tx
      .update(catalogItem)
      .set({ ...fields, version: version + 1, searchText: catalogSearch(fields) })
      .where(revision(catalogItem, input))
      .returning(catalogColumns);
    return saved ?? failedEdit(tx, catalogItem, input);
  },
});

export const setCatalogItemArchived = defineOperation({
  name: "set_catalog_item_archived",
  description: "Archive or restore a reusable invoice item at the given version.",
  permission: "directory:write",
  kind: "write",
  input: archiveInput,
  output: catalogRecord,
  async run({ tx }, input) {
    const [saved] = await tx
      .update(catalogItem)
      .set({ archived: input.archived, version: input.version + 1 })
      .where(revision(catalogItem, input))
      .returning(catalogColumns);
    return saved ?? failedEdit(tx, catalogItem, input);
  },
});

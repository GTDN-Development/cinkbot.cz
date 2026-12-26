import { and, eq, getTableColumns, sql } from "drizzle-orm";
import { z } from "zod";
import { catalogItem, customer } from "@cinkbot/db";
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

// Normalize both sides without requiring a PostgreSQL extension or interpreting LIKE wildcards.
function fold(text: string) {
  return text.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase();
}

function customerSearch(fields: CustomerFields) {
  return fold([fields.name, fields.ico, fields.email].join("\n"));
}

function catalogSearch(fields: CatalogFields) {
  return fold([fields.name, fields.description].join("\n"));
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
  const profile = eq(table.organizationId, input.organizationId);
  const matches = and(
    eq(table.archived, input.archived),
    input.search ? sql`strpos(${table.searchText}, ${fold(input.search)}) > 0` : undefined
  );
  const [counts] = await tx
    .select({
      total: sql`count(*) filter (where ${matches})`.mapWith(Number),
      activeCount: sql`count(*) filter (where not ${table.archived})`.mapWith(Number),
      archivedCount: sql`count(*) filter (where ${table.archived})`.mapWith(Number),
    })
    .from(table)
    .where(profile);
  return { counts, where: and(profile, matches) };
}

export const listCustomers = defineOperation({
  name: "list_customers",
  description:
    "Search customers by name, IČO or email. Set archived to true to search the archive.",
  permission: "directory:read",
  kind: "read",
  input: directoryQuery,
  output: page(customerRecord),
  async run({ tx }, input) {
    const { counts, where } = await filterPage(tx, customer, input);
    const items = await tx
      .select(customerColumns)
      .from(customer)
      .where(where)
      .orderBy(customer.searchText, customer.id)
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

export const createCustomer = defineOperation({
  name: "create_customer",
  description:
    "Create a customer in this invoicing profile. An IČO must be unique within the profile, including archived customers.",
  permission: "directory:write",
  kind: "write",
  input: customerFields.extend({ ...businessInput.shape, dic: importedDic.default("") }),
  output: customerRecord,
  async run({ tx }, input) {
    const [saved] = await tx
      .insert(customer)
      .values({ ...input, searchText: customerSearch(input) })
      .onConflictDoNothing()
      .returning(customerColumns);
    if (!saved) throw new OperationError("duplicate");
    return saved;
  },
});

export const updateCustomer = defineOperation({
  name: "update_customer",
  description:
    "Replace all customer fields at the given version. Send an empty string to clear an optional field.",
  permission: "directory:write",
  kind: "write",
  input: customerRecord.omit({ archived: true }).extend({
    dic: externalDic.describe("Czech DIČ. Empty clears it. SKUPINOVE_DPH keeps the saved value."),
  }),
  output: customerRecord,
  async run({ tx }, input) {
    const { id, organizationId, version, ...fields } = input;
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
    const { counts, where } = await filterPage(tx, catalogItem, input);
    const items = await tx
      .select(catalogColumns)
      .from(catalogItem)
      .where(where)
      .orderBy(catalogItem.searchText, catalogItem.id)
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
  input: catalogFields.extend(businessInput.shape),
  output: catalogRecord,
  async run({ tx }, input) {
    const [saved] = await tx
      .insert(catalogItem)
      .values({ ...input, searchText: catalogSearch(input) })
      .returning(catalogColumns);
    return saved;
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

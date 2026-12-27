import { sql } from "drizzle-orm";
import { z } from "zod";
import { catalogItem, customer, invoice } from "@cinkbot/db";
import { directoryQuery } from "./directory.ts";
import { creditTitleForVatStatus, type Invoice } from "./invoice.ts";
import { defineOperation } from "./operations.ts";
import { readLists } from "./read-lists.ts";
import { directorySearch, invoiceSearch } from "./search-queries.ts";

const categoryLimit = 20;
type VatStatus = Invoice["supplier"]["fields"]["vatStatus"];
const hit = z.strictObject({
  id: z.uuid(),
  view: z.enum(["invoices", "customers", "catalog"]),
  name: z.string(),
  detail: z.string(),
  number: z.string().optional().describe("Own document number, only for issued documents."),
});

export const searchWorkspace = defineOperation({
  name: "search_workspace",
  description:
    "Find invoices, drafts, active customers and active catalog items in this profile. Exact document numbers rank first. Offset and limit apply independently to each category. Use the returned IDs to read individual records.",
  permission: "directory:read",
  additionalPermissions: ["invoice:read"],
  kind: "read",
  input: z.strictObject({
    organizationId: directoryQuery.shape.organizationId,
    search: directoryQuery.shape.search.removeDefault().min(2),
    offset: directoryQuery.shape.offset.describe("Results to skip in each category."),
    limit: z.int().min(1).max(categoryLimit).default(4).describe("Maximum hits per category."),
  }),
  output: z.strictObject({ items: z.array(hit).max(3 * categoryLimit) }),
  async run({ tx }, input) {
    // Share list filters and ordering, without computing totals or fetching
    // full billing snapshots, line items and mail history on each keystroke.
    const { limit, offset } = input;
    const active = directoryQuery.parse(input);
    const documents = invoiceSearch(input);
    const contacts = directorySearch(customer, active);
    const products = directorySearch(catalogItem, active);
    const invoiceHits = tx
      .select({
        id: invoice.id,
        number: invoice.number,
        buyer: sql<string | null>`${invoice.customer}->'fields'->>'name'`.as("buyer"),
        creditVat: sql<VatStatus | null>`case when ${invoice.creditOfId} is not null
          then ${invoice.supplier}->'fields'->>'vatStatus' end`.as("creditVat"),
      })
      .from(invoice)
      .where(documents.where)
      .orderBy(...documents.order)
      .limit(limit)
      .offset(offset);
    const customerHits = tx
      .select({ id: customer.id, name: customer.name, ico: customer.ico, city: customer.city })
      .from(customer)
      .where(contacts.where)
      .orderBy(...contacts.order)
      .limit(limit)
      .offset(offset);
    const catalogHits = tx
      .select({ id: catalogItem.id, name: catalogItem.name, unit: catalogItem.unit })
      .from(catalogItem)
      .where(products.where)
      .orderBy(...products.order)
      .limit(limit)
      .offset(offset);
    const { invoices, customers, catalog } = await readLists(tx, {
      invoices: invoiceHits,
      customers: customerHits,
      catalog: catalogHits,
    });
    return {
      items: [
        ...invoices.map((row) => ({
          id: row.id,
          view: "invoices" as const,
          name: row.number
            ? (row.creditVat ? creditTitleForVatStatus(row.creditVat) : "Faktura") +
              " " +
              row.number
            : "Koncept faktury",
          detail: row.buyer || "Bez odběratele",
          ...(row.number ? { number: row.number } : {}),
        })),
        ...customers.map(({ id, name, ico, city }) => ({
          id,
          view: "customers" as const,
          name,
          detail: ico ? "IČO " + ico : city,
        })),
        ...catalog.map(({ id, name, unit }) => ({
          id,
          view: "catalog" as const,
          name,
          detail: unit,
        })),
      ],
    };
  },
});

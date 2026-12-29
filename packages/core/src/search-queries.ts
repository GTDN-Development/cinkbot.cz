import { and, desc, eq, or, sql } from "drizzle-orm";
import { catalogItem, customer, invoice } from "@cinkbot/db";

type Search = { organizationId: string; search: string };

// Use the same normalization for stored text and literal substring searches.
export function foldDirectory(text: string) {
  return text.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase();
}

export function foldInvoice(text: string) {
  return foldDirectory(text).replace(/\s+/g, " ").trim();
}

export function directorySearch(
  table: typeof customer | typeof catalogItem,
  { organizationId, archived, search }: Search & { archived: boolean }
) {
  const profile = eq(table.organizationId, organizationId);
  // Match a pasted, spaced IČO without changing literal name and catalog searches.
  const ico = table === customer ? search.replace(/\s/g, "") : "";
  const matches = and(
    eq(table.archived, archived),
    or(
      search ? sql`strpos(${table.searchText}, ${foldDirectory(search)}) > 0` : undefined,
      ico !== search && /^\d{8}$/.test(ico) ? eq(customer.ico, ico) : undefined
    )
  );
  // Keep the folded search key for matching. Czech Č and Ch each have their own place.
  const sortKey =
    table === customer ? sql`${customer.name} collate pg_catalog."cs-x-icu"` : table.searchText;
  return { profile, matches, where: and(profile, matches), order: [sortKey, table.id] };
}

export function invoiceSearch({
  organizationId,
  search,
  recurringId,
}: Search & { recurringId?: string }) {
  const where = and(
    eq(invoice.organizationId, organizationId),
    recurringId ? eq(invoice.recurringId, recurringId) : undefined,
    search ? sql`strpos(${invoice.searchText}, ${foldInvoice(search)}) > 0` : undefined
  );
  // Credits also match their original's number. Put exact matches ahead of
  // references before limiting either the full list or quick search.
  const rank = search
    ? [
        sql`case when ${invoice.number} = ${search} then 0
         when lower(${invoice.number}) = lower(${search}) then 1 else 2 end`,
      ]
    : [];
  return {
    where,
    order: [
      ...rank,
      desc(recurringId ? invoice.recurringDate : invoice.updatedAt),
      desc(invoice.id),
    ],
  };
}

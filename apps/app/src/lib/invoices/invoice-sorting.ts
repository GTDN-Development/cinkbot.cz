import { invoiceSort, invoiceSortDirection, type InvoiceListInput } from "@cinkbot/core/invoice";

export type SortColumn = NonNullable<InvoiceListInput["sort"]>;
export type InvoiceOrder = {
  sort: SortColumn;
  direction: NonNullable<InvoiceListInput["direction"]>;
} | null;

export const newestIssued = { sort: "issueDate", direction: "desc" } as const;

export const columnLabels = {
  number: "Číslo",
  symbol: "Variabilní symbol",
  customer: "Odběratel",
  description: "První položka",
  issueDate: "Vystaveno",
  dueDate: "Splatnost",
  amount: "Částka",
  status: "Stav",
  saved: "Naposledy uloženo",
  itemCount: "Položky",
  tags: "Štítky",
} satisfies Record<SortColumn, string>;

// Filters can switch from invoices to drafts. Drop a sort that no longer has a column.
export function sortColumns(drafts: boolean, customer: boolean): SortColumn[] {
  const title = customer ? "description" : "customer";
  return drafts
    ? [title, "tags", "itemCount", "saved", "amount"]
    : ["number", "symbol", title, "tags", "issueDate", "dueDate", "amount", "status"];
}

export function readOrder(
  params: Pick<URLSearchParams, "get" | "getAll">,
  fields: SortColumn[]
): InvoiceOrder {
  if (params.getAll("sort").length !== 1 || params.getAll("direction").length !== 1) return null;
  const sort = invoiceSort.safeParse(params.get("sort"));
  const direction = invoiceSortDirection.safeParse(params.get("direction"));
  return sort.success && direction.success && fields.includes(sort.data)
    ? { sort: sort.data, direction: direction.data }
    : null;
}

export function nextOrder(sort: SortColumn, current: InvoiceOrder): InvoiceOrder {
  if (current?.sort !== sort) return { sort, direction: "asc" };
  return current.direction === "asc" ? { sort, direction: "desc" } : null;
}

export function addOrder(params: URLSearchParams, order: InvoiceOrder) {
  if (!order) return;
  params.set("sort", order.sort);
  params.set("direction", order.direction);
}

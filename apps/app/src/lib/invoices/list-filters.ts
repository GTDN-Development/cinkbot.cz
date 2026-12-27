import { invoiceTagFilterName } from "@cinkbot/core/invoice-tag-names";
import type { InvoiceListInput } from "@cinkbot/core/invoice";
import { readPagination } from "../pagination.ts";
import { newestIssued, readOrder, sortColumns, type InvoiceOrder } from "./invoice-sorting.ts";

export const groups = {
  all: "Vše",
  issued: "Vystavené",
  unpaid: "Neuhrazené",
  overdue: "Po splatnosti",
  paid: "Uhrazené",
  draft: "Koncepty",
} satisfies Record<NonNullable<InvoiceListInput["status"]>, string>;
export type Group = keyof typeof groups;
export const tabs = Object.keys(groups) as Group[];

export function invoiceFilters(params: Pick<URLSearchParams, "get" | "getAll">, customer: boolean) {
  const status = tabs.find((tab) => tab === params.get("status")) ?? "all";
  const sortFields = sortColumns(status === "draft", customer);
  const order = readOrder(params, sortFields);
  const search = (params.get("search") ?? "").slice(0, 200).trim();
  const tag = invoiceTagFilterName(params.get("tag"));
  // Search prioritizes exact invoice numbers unless an explicit sort was requested.
  const defaultOrder: InvoiceOrder = search
    ? null
    : status === "draft"
      ? { sort: "saved", direction: "desc" }
      : newestIssued;
  const sort = order?.sort ?? defaultOrder?.sort;
  const direction = order?.direction ?? defaultOrder?.direction;
  return {
    status,
    sortFields,
    order,
    defaultOrder,
    sort,
    direction,
    tag,
    search,
    ...readPagination(params),
  };
}

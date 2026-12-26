import { randomUUID } from "node:crypto";
import { error, redirect } from "@sveltejs/kit";
import { z } from "zod";
import { readOrder, sortColumns } from "../invoices/invoice-sorting.ts";
import { getInvoiceDefaults, getInvoices } from "../invoices.remote.ts";
import { recurringHref, viewHref } from "../navigation.ts";
import { getRecurring, getRecurringList } from "../recurring.remote.ts";
import type { RecurringEditorData } from "../recurring.ts";
import type { WorkspaceData } from "../workspace.ts";

type Page = {
  parent: () => Promise<WorkspaceData>;
  params: { id?: string; slug: string };
  url: URL;
  depends: (key: string) => void;
};

function offsetOf(url: URL) {
  const offset = Number(url.searchParams.get("offset"));
  return Number.isInteger(offset) && offset > 0 && offset <= 2147483647 && offset % 25 === 0
    ? offset
    : 0;
}

function read(organizationId: string, id?: string) {
  if (!id || !z.uuid().safeParse(id).success) error(404, "Šablona nebyla nalezena.");
  return getRecurring({ organizationId, id });
}

export async function recurringListPage({ parent, url, depends }: Page) {
  depends("app:recurring");
  const { profile } = await parent();
  const search = (url.searchParams.get("q") ?? "")
    .trim()
    .replace(/[\0\r\n]/g, " ")
    .slice(0, 200);
  const offset = offsetOf(url);
  const list = await getRecurringList({ organizationId: profile.id, search, offset, limit: 25 });
  return { list, search, offset };
}

export async function recurringDetailPage({ parent, params, url, depends }: Page) {
  depends("app:recurring");
  depends("app:invoice");
  const { profile } = await parent();
  const template = await read(profile.id, params.id);
  const offset = offsetOf(url);
  const order = readOrder(url.searchParams, sortColumns(false, true));
  const invoices = await getInvoices({
    ...order,
    organizationId: profile.id,
    recurringId: template.id,
    offset,
    limit: 25,
    status: "issued",
    search: "",
  });
  return { template, invoices, offset, order };
}

export function recurringEditor(mode: "new" | "edit" | "copy") {
  return async ({ parent, params }: Page): Promise<{ editor: RecurringEditorData }> => {
    const { profile } = await parent();
    const back = params.id
      ? recurringHref(profile.slug, params.id)
      : viewHref(profile.slug, "recurring");
    if (profile.role === "accountant") redirect(303, back);
    const template = mode === "new" ? null : await read(profile.id, params.id);
    const saved = mode === "edit" ? template : null;
    if (saved?.status === "ended") redirect(303, back);
    const defaults = await getInvoiceDefaults({ organizationId: profile.id });
    const draft = { ...defaults.draft };
    if (template) {
      draft.customer = template.customerArchived ? null : template.customer;
      draft.paymentMethod = template.paymentMethod;
      draft.bankAccountOverride = template.bankAccountOverride;
      draft.note = template.note;
      draft.intro = template.intro ?? "";
      draft.orderNumber = template.orderNumber;
      draft.items = template.items.map((item) => ({ ...item, id: saved ? item.id : randomUUID() }));
    }
    return {
      editor: {
        id: saved?.id ?? randomUUID(),
        version: saved?.version ?? 0,
        today: draft.issueDate,
        defaultUnit: defaults.defaultUnit,
        template,
        copy: mode === "copy",
        draft,
      },
    };
  };
}

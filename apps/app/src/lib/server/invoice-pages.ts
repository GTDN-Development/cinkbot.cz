import { randomUUID } from "node:crypto";
import { error, isHttpError, redirect } from "@sveltejs/kit";
import { z } from "zod";
import { copyCustomer, type Invoice, type InvoiceInput } from "@cinkbot/core/invoice";
import { getInvoice, getInvoiceDefaults, getInvoicePayments } from "../invoices.remote.ts";
import { openCustomer } from "../directory.remote.ts";
import { invoiceHref, viewHref } from "../navigation.ts";
import type { WorkspaceData } from "../workspace.ts";

type Page = { parent: () => Promise<WorkspaceData>; params: { id?: string; slug: string } };

async function detail(organizationId: string, id?: string) {
  if (!id || !z.uuid().safeParse(id).success) error(404, "Faktura nebyla nalezena.");
  return getInvoice({ organizationId, id });
}

export async function invoiceDetailPage({
  parent,
  params,
  depends,
}: Page & { depends: (key: string) => void }) {
  depends("app:invoice");
  const { profile } = await parent();
  const data = await detail(profile.id, params.id);
  if (data.invoice.credit || !data.settlement?.paymentVersion)
    return { detail: data, payments: [] };
  const history = await getInvoicePayments({ organizationId: profile.id, id: data.invoice.id });
  // Avoid combining a later revision's balance with the document just read.
  if (
    history.version !== data.invoice.version ||
    history.settlement.creditedHalere !== data.settlement.creditedHalere
  )
    return { detail: data, payments: null };
  return { detail: { ...data, settlement: history.settlement }, payments: history.items };
}

function editable(invoice: Invoice): InvoiceInput {
  const {
    organizationId,
    supplier,
    customer,
    issueDate,
    dueDate,
    taxDate,
    paymentMethod,
    bankAccountOverride,
    appearance,
    items,
    intro,
    note,
    orderNumber,
  } = invoice;
  return {
    organizationId,
    supplier,
    customer,
    issueDate,
    dueDate,
    taxDate,
    paymentMethod,
    bankAccountOverride,
    appearance,
    items,
    intro,
    note,
    orderNumber,
  };
}

export function invoiceEditor(mode: "new" | "copy" | "edit") {
  return async ({ parent, params, url }: Page & { url: URL }) => {
    const { profile } = await parent();
    const organizationId = profile.id;
    if (profile.role === "accountant") {
      redirect(
        303,
        params.id ? invoiceHref(profile.slug, params.id) : viewHref(profile.slug, "invoices")
      );
    }
    const saved = mode === "new" ? null : await detail(organizationId, params.id);
    const source = saved?.invoice;
    if (
      source &&
      (source.credit || (mode === "edit" && (saved?.lockedAt || saved?.settlement?.creditedHalere)))
    ) {
      redirect(303, invoiceHref(profile.slug, source.id));
    }
    const defaults = await getInvoiceDefaults({ organizationId });
    if (source && mode === "edit") {
      return {
        id: source.id,
        version: source.version,
        updatedAt: source.updatedAt,
        issued: source.status === "issued" ? source : null,
        paidHalere: saved?.settlement?.paidHalere ?? 0,
        draft: editable(source),
        // A changed profile image is an option, never an automatic edit to the saved document.
        profileStampId: defaults.draft.appearance?.stampId,
        defaultUnit: defaults.defaultUnit,
        copy: false,
        warning: "",
      };
    }
    const draft: InvoiceInput = { ...defaults.draft };
    let warning = "";
    if (source) {
      // Copy agreed prices as manual lines. A new customer selection uses current directory data.
      const payer = draft.supplier.fields.vatStatus === "payer";
      draft.items = source.items.map((item) => ({
        ...item,
        id: randomUUID(),
        sourceId: null,
        sourceVersion: null,
        vatRate: payer ? item.vatRate : 0,
      }));
      draft.note = source.note;
      draft.intro = source.intro;
      draft.paymentMethod = source.paymentMethod;
    }
    const customerId =
      mode === "new" ? url.searchParams.get("customer") : source?.customer?.sourceId;
    if (customerId) {
      const customer = z.uuid().safeParse(customerId).success
        ? await openCustomer({ organizationId, id: customerId }).catch((cause) => {
            if (isHttpError(cause, 404)) return null;
            throw cause;
          })
        : null;
      if (!customer) warning = "Odběratel není dostupný. Vyberte jiného.";
      else if (customer.archived) warning = "Původní odběratel je v archivu. Vyberte jiného.";
      else draft.customer = copyCustomer(organizationId, customer);
    }
    return {
      id: randomUUID(),
      version: 0,
      updatedAt: "",
      issued: null,
      paidHalere: 0,
      draft,
      profileStampId: draft.appearance?.stampId,
      defaultUnit: defaults.defaultUnit,
      copy: !!source,
      warning,
    };
  };
}

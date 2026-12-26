import { randomUUID } from "node:crypto";
import { error, isHttpError, redirect } from "@sveltejs/kit";
import { z } from "zod";
import { copyCustomer, type Invoice, type InvoiceInput } from "@cinkbot/core/invoice";
import {
  getInvoice,
  getInvoiceCopy,
  getInvoiceDefaults,
  getInvoicePayments,
} from "../invoices.remote.ts";
import { openCustomer } from "../directory.remote.ts";
import { invoiceHref, viewHref } from "../navigation.ts";
import type { WorkspaceData } from "../workspace.ts";

type Page = { parent: () => Promise<WorkspaceData>; params: { id?: string; slug: string } };

function invoiceKey(organizationId: string, id?: string) {
  if (!id || !z.uuid().safeParse(id).success) error(404, "Faktura nebyla nalezena.");
  return { organizationId, id };
}

export async function invoiceDetailPage({
  parent,
  params,
  depends,
}: Page & { depends: (key: string) => void }) {
  depends("app:invoice");
  const { profile } = await parent();
  const data = await getInvoice(invoiceKey(profile.id, params.id));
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
    if (mode === "edit") {
      const saved = await getInvoice(invoiceKey(organizationId, params.id));
      const source = saved.invoice;
      if (source.credit || saved.lockedAt || saved.settlement?.creditedHalere) {
        redirect(303, invoiceHref(profile.slug, source.id));
      }
      const defaults = await getInvoiceDefaults({ organizationId });
      return {
        id: source.id,
        version: source.version,
        updatedAt: source.updatedAt,
        issued: source.status === "issued" ? source : null,
        paidHalere: saved.settlement?.paidHalere ?? 0,
        draft: editable(source),
        // A changed profile image is an option, never an automatic edit to the saved document.
        profileStampId: defaults.draft.appearance?.stampId,
        defaultUnit: defaults.defaultUnit,
        copy: false,
        warning: "",
      };
    }
    const copy =
      mode === "copy"
        ? await getInvoiceCopy(invoiceKey(organizationId, params.id)).catch((cause) => {
            // A credit note can only be viewed.
            if (isHttpError(cause, 403)) redirect(303, invoiceHref(profile.slug, params.id!));
            throw cause;
          })
        : null;
    const defaults = copy ?? (await getInvoiceDefaults({ organizationId }));
    const draft: InvoiceInput = { ...defaults.draft };
    let warning = copy?.warnings.includes("customer_unavailable")
      ? "Původní odběratel je v archivu nebo není dostupný. Vyberte jiného."
      : "";
    const customerId = mode === "new" ? url.searchParams.get("customer") : null;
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
      copy: !!copy,
      vatChanged: copy?.warnings.includes("vat_changed"),
      warning,
    };
  };
}

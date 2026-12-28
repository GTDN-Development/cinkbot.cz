import { randomUUID } from "node:crypto";
import { error, isHttpError, redirect } from "@sveltejs/kit";
import { z } from "zod";
import { copyCustomer, type Invoice, type InvoiceInput } from "@cinkbot/core/invoice";
import {
  getInvoiceForEdit,
  getInvoiceCopy,
  getInvoiceDefaults,
  getInvoicePage,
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
  return getInvoicePage(invoiceKey(profile.id, params.id));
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
    const { profile, user } = await parent();
    const organizationId = profile.id;
    if (profile.role === "accountant") {
      redirect(
        303,
        params.id ? invoiceHref(profile.slug, params.id) : viewHref(profile.slug, "invoices")
      );
    }
    if (mode === "edit") {
      const key = invoiceKey(organizationId, params.id);
      const saved = await getInvoiceForEdit(key);
      if (!saved) redirect(303, invoiceHref(profile.slug, key.id));
      const source = saved.invoice;
      return {
        id: source.id,
        version: source.version,
        updatedAt: source.updatedAt,
        issued: source.status === "issued" ? source : null,
        paidHalere: saved.paidHalere,
        paymentVersion: saved.paymentVersion,
        userId: user.id,
        draft: editable(source),
        // A changed profile image is an option, never an automatic edit to the saved document.
        profileStampId: saved.profileStampId,
        defaultUnit: saved.defaultUnit,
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
      paymentVersion: 0,
      userId: user.id,
      draft,
      profileStampId: draft.appearance?.stampId,
      defaultUnit: defaults.defaultUnit,
      copy: !!copy,
      vatChanged: copy?.warnings.includes("vat_changed"),
      warning,
    };
  };
}

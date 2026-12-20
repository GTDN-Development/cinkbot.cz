import { convertInvoice, type InvoiceDocument } from "@cinkbot/documents";
import { z } from "zod";
import { error, type RequestEvent } from "@sveltejs/kit";
import {
  listBusinesses,
  execute,
  OperationError,
  prepareInvoice,
  readInvoice,
  previewInvoice,
} from "@cinkbot/core";
import { invoiceAppearance } from "@cinkbot/core/supplier";
import { invoicePreviewInput } from "@cinkbot/core/invoice";
import { exampleDocument } from "./invoice-example.ts";
import { identity, services } from "./services.ts";
import { requireBusiness } from "./profiles.ts";

export async function renderInvoicePdf(doc: InvoiceDocument, download = false) {
  const body = await convertInvoice(doc, process.env.GOTENBERG_URL || "http://127.0.0.1:3017");
  if (!body) error(503, "PDF se nepodařilo vytvořit. Zkuste to znovu.");
  const name = doc.number
    ? "faktura-" + doc.number.replace(/[^A-Za-z0-9_-]/g, "-")
    : doc.sample
      ? "ukazka-faktury"
      : "nahled-konceptu";
  return new Response(body, {
    headers: {
      "content-type": "application/pdf",
      "content-disposition": (download ? "attachment" : "inline") + '; filename="' + name + '.pdf"',
      "cache-control": "private, no-store",
    },
  });
}

export const invoicePdf = (event: RequestEvent) => pdf(event, false);
export const appearancePreview = (event: RequestEvent) => pdf(event, true);

async function pdf({ request, params, url }: RequestEvent, sample: boolean) {
  const current = await identity(request.headers);
  if (!current) error(401, "Přihlaste se prosím znovu.");
  const { db } = services();
  const profiles = await listBusinesses(db, current.user.id);
  const { id: organizationId, role } = requireBusiness(
    profiles.find((p) => p.slug === params.slug)
  );
  try {
    if (request.method === "POST") {
      if (
        request.headers.get("origin") !== url.origin ||
        request.headers.get("content-type")?.split(";")[0] !== "application/json"
      )
        error(403, "Neplatný požadavek.");
      const payload = await request.json().catch(() => null);
      if (sample) {
        if (role !== "owner") error(403, "Nastavení je dostupné pouze vlastníkovi.");
        const appearance = invoiceAppearance.safeParse(payload);
        if (!appearance.success) error(400, "Zkontrolujte nastavení vzhledu.");
        const prepared = await execute(db, current.actor, prepareInvoice, { organizationId });
        return renderInvoicePdf(exampleDocument(prepared, appearance.data));
      }
      const input = invoicePreviewInput.safeParse(payload);
      if (!input.success || input.data.organizationId !== organizationId)
        error(400, "Zkontrolujte zadané údaje.");
      const preview = await execute(db, current.actor, previewInvoice, input.data);
      return renderInvoicePdf({ ...preview, number: null, symbol: null });
    }
    const id = z.uuid().safeParse(params.id);
    if (!id.success) error(404, "Doklad nebyl nalezen.");
    const { invoice } = await execute(db, current.actor, readInvoice, {
      organizationId,
      id: id.data,
    });
    return renderInvoicePdf(
      { invoice, totals: invoice.totals, number: invoice.number, symbol: invoice.variableSymbol },
      url.searchParams.has("download")
    );
  } catch (cause) {
    if (cause instanceof OperationError) {
      if (cause.code === "conflict") error(409, "Změna údajů vyžaduje kontrolu.");
      if (cause.code === "invalid_input") error(400, "Zkontrolujte zadané údaje.");
      error(404, "Doklad není dostupný.");
    }
    throw cause;
  }
}

import { render } from "svelte/server";
import { z } from "zod";
import { error, type RequestEvent } from "@sveltejs/kit";
import {
  listBusinesses,
  execute,
  OperationError,
  readInvoice,
  previewInvoice,
} from "@cinkbot/core";
import { invoicePreviewInput, type DraftTotals, type InvoiceInput } from "@cinkbot/core/invoice";
import font from "@cinkbot/ui/fonts/InstrumentSans.woff2?inline";
import styles from "./invoice-print.css?raw";
import InvoicePrint from "./InvoicePrint.svelte";
import { identity, services } from "./services.ts";
import { requireBusiness } from "./profiles.ts";

export async function renderInvoicePdf(
  invoice: InvoiceInput,
  totals: DraftTotals,
  number: string | null,
  symbol: string | null,
  download: boolean
) {
  const { body } = await render(InvoicePrint, { props: { invoice, totals, number, symbol } });
  const html = `<!doctype html><html lang="cs"><head><meta charset="utf-8">
  <meta http-equiv="Content-Security-Policy" content="default-src 'none'; font-src data:; style-src 'unsafe-inline'">
  <style>@font-face{font-family:Instrument;font-weight:400 700;src:url("${font}") format("woff2")}${styles}</style></head>
  <body>${body}</body></html>`;
  const form = new FormData();
  form.set("files", new Blob([html], { type: "text/html" }), "index.html");
  form.set("printBackground", "true");
  form.set("preferCssPageSize", "true");
  for (const side of ["Top", "Bottom", "Left", "Right"]) form.set("margin" + side, "0");
  const endpoint = new URL(
    "/forms/chromium/convert/html",
    process.env.GOTENBERG_URL || "http://127.0.0.1:3017"
  );
  const response = await fetch(endpoint, {
    method: "POST",
    body: form,
    signal: AbortSignal.timeout(30000),
    redirect: "error",
  }).catch(() => null);
  if (
    !response?.ok ||
    !response.body ||
    !response.headers.get("content-type")?.startsWith("application/pdf")
  ) {
    await response?.body?.cancel();
    error(503, "PDF se nepodařilo vytvořit. Zkuste to znovu.");
  }
  const name = number ? "faktura-" + number.replace(/[^A-Za-z0-9_-]/g, "-") : "nahled-konceptu";
  return new Response(response.body, {
    headers: {
      "content-type": "application/pdf",
      "content-disposition": (download ? "attachment" : "inline") + '; filename="' + name + '.pdf"',
      "cache-control": "private, no-store",
    },
  });
}

export async function invoicePdf({ request, params, url }: RequestEvent) {
  const current = await identity(request.headers);
  if (!current) error(401, "Přihlaste se prosím znovu.");
  const { db } = services();
  const profiles = await listBusinesses(db, current.user.id);
  const { id: organizationId } = requireBusiness(profiles.find((p) => p.slug === params.slug));
  try {
    if (request.method === "POST") {
      if (
        request.headers.get("origin") !== url.origin ||
        request.headers.get("content-type")?.split(";")[0] !== "application/json"
      )
        error(403, "Neplatný požadavek.");
      const input = invoicePreviewInput.safeParse(await request.json().catch(() => null));
      if (!input.success || input.data.organizationId !== organizationId)
        error(400, "Zkontrolujte zadané údaje.");
      const preview = await execute(db, current.actor, previewInvoice, input.data);
      return renderInvoicePdf(preview.invoice, preview.totals, null, null, false);
    }
    const id = z.uuid().safeParse(params.id);
    if (!id.success) error(404, "Doklad nebyl nalezen.");
    const { invoice } = await execute(db, current.actor, readInvoice, {
      organizationId,
      id: id.data,
    });
    return renderInvoicePdf(
      invoice,
      invoice.totals,
      invoice.number,
      invoice.variableSymbol,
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

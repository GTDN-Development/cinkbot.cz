import { render } from "svelte/server";
import { renderSVG } from "uqr";
import {
  invoiceBankAccount,
  paymentQrPayload,
  type DraftTotals,
  type Invoice,
  type InvoiceInput,
} from "@cinkbot/core/invoice";
import { defaultAppearance } from "@cinkbot/core/supplier";
import { loadLogo } from "@cinkbot/core/logos";
// Keep the mark that was part of the issued v1 templates as the site identity evolves.
import mark from "./v1/mark.svg?inline";
import font from "@cinkbot/ui/fonts/InstrumentSans.woff2?inline";
import Legacy from "./legacy/Invoice.svelte";
import legacyStyles from "./legacy/style.css?raw";
import V1 from "./v1/Invoice.svelte";
import v1Styles from "./v1/style.css?raw";

export { invoiceCsv } from "./invoice-csv.ts";
export { invoiceIsdoc, InvoiceIsdocError } from "./isdoc.ts";

export type InvoiceDocument = {
  invoice: InvoiceInput & Pick<Invoice, "credit">;
  totals: DraftTotals;
  number: string | null;
  symbol: string | null;
  sample?: boolean;
  // Unsaved corrections retain their number but are never payment requests.
  preview?: boolean;
  // Only the trusted renderer can attach a normalized image. URLs never come from the draft.
  logoPng?: string;
  stampPng?: string;
};

async function template(doc: InvoiceDocument) {
  const { invoice, number, symbol, totals, sample } = doc;
  // Only invoices issued before the introduction of templates lack a snapshot.
  if (number !== null && !invoice.appearance && !invoice.credit) {
    return { ...(await render(Legacy, { props: doc })), styles: legacyStyles };
  }
  const appearance = invoice.appearance ?? defaultAppearance;
  const payment =
    !invoice.credit && appearance.qrPayment && invoice.paymentMethod === "bank"
      ? paymentQrPayload(invoiceBankAccount(invoice), totals.grossHalere, symbol)
      : null;
  // Drafts and illustrative invoices must never be scannable payment requests.
  const qr =
    number && !sample && !doc.preview && payment
      ? "data:image/svg+xml," +
        encodeURIComponent(renderSVG(payment, { ecc: "M", boostEcc: false, border: 4 }))
      : null;
  const placeholder =
    !invoice.credit && (!number || !!doc.preview) && (sample ? appearance.qrPayment : !!payment);
  const props = { ...doc, appearance, qr, placeholder };
  switch (appearance.template) {
    case "classic-v1":
    case "bold-v1":
      return {
        ...(await render(V1, { props })),
        styles: `:root{--mark:url("${mark}")}${v1Styles}`,
      };
  }
}

export async function renderInvoiceHtml(doc: InvoiceDocument) {
  const { body, styles } = await template(doc);
  return `<!doctype html><html lang="cs"><head><meta charset="utf-8">
  <meta http-equiv="Content-Security-Policy" content="default-src 'none'; font-src data:; img-src data:; style-src 'unsafe-inline'">
  <style>@font-face{font-family:Instrument;font-weight:400 700;src:url("${font}") format("woff2")}${styles}</style></head>
  <body>${body}</body></html>`;
}

export async function convertInvoice(
  doc: InvoiceDocument,
  gotenbergUrl = process.env.GOTENBERG_URL || "http://127.0.0.1:3017",
  signal?: AbortSignal
) {
  // Both downloads and attachments must use the images of the selected revision.
  const { organizationId, appearance } = doc.invoice;
  if (appearance?.logoId) {
    const logo = await loadLogo(organizationId, appearance.logoId);
    doc = { ...doc, logoPng: logo.toString("base64") };
  }
  if (appearance?.stampId) {
    const stamp = await loadLogo(organizationId, appearance.stampId);
    doc = { ...doc, stampPng: stamp.toString("base64") };
  }
  const html = await renderInvoiceHtml(doc);
  const form = new FormData();
  form.set("files", new Blob([html], { type: "text/html" }), "index.html");
  form.set("printBackground", "true");
  form.set("preferCssPageSize", "true");
  for (const side of ["Top", "Bottom", "Left", "Right"]) form.set("margin" + side, "0");
  const response = await fetch(new URL("/forms/chromium/convert/html", gotenbergUrl), {
    method: "POST",
    body: form,
    signal: signal
      ? AbortSignal.any([signal, AbortSignal.timeout(30000)])
      : AbortSignal.timeout(30000),
    redirect: "error",
  }).catch(() => null);
  if (!response?.ok || !response.headers.get("content-type")?.startsWith("application/pdf")) {
    await response?.body?.cancel();
    return null;
  }
  return response.body;
}

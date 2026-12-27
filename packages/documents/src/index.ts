import { render } from "svelte/server";
import { renderSVG } from "uqr";
import {
  invoiceBankAccount,
  paymentQrPayload,
  type DraftTotals,
  type Invoice,
  type InvoiceInput,
} from "@cinkbot/core/invoice";
import {
  defaultAppearance,
  invoicePrintColors,
  type InvoiceAppearance,
} from "@cinkbot/core/supplier";
import { loadLogo } from "@cinkbot/core/logos";
// Keep the mark that was part of the issued v1 templates as the site identity evolves.
import mark from "./v1/mark.svg?inline";
import markSvg from "./v1/mark.svg?raw";
import font from "@cinkbot/ui/fonts/InstrumentSans.woff2?inline";
import Legacy from "./legacy/Invoice.svelte";
import legacyStyles from "./legacy/style.css?raw";
import printStyles from "./print.css?raw";
import fruitStyles from "./fruit.css?raw";
import type { Component } from "svelte";
import V2 from "./v2/Invoice.svelte";
import v2Styles from "./v2/style.css?raw";
import lightStyles from "./v2/light.css?raw";
import V1 from "./v1/Invoice.svelte";
import v1Styles from "./v1/style.css?raw";

export { invoiceCsv } from "./invoice-csv.ts";
export { invoiceIsdoc, InvoiceIsdocError } from "./isdoc.ts";

// A renderer can return a PDF header even when generation stops mid-file.
// Check both boundaries before archiving or mailing a buffered attachment.
export function isInvoicePdf(bytes: Buffer) {
  return (
    bytes.subarray(0, 5).equals(Buffer.from("%PDF-")) &&
    bytes.subarray(-1024).toString("latin1").trimEnd().endsWith("%%EOF")
  );
}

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

export type TemplateProps = InvoiceDocument & {
  qr: string | null;
  placeholder: boolean;
  appearance: InvoiceAppearance;
  accent: string | undefined;
};

const neutralMark =
  "data:image/svg+xml," + encodeURIComponent(markSvg.replace("#2A1832", "#525252"));

// Each stored version keeps its layout, including old revisions and drafts.
const light = { component: V2, css: v2Styles + lightStyles };
const templates = {
  "classic-v1": { component: V1, css: v1Styles },
  "bold-v1": { component: V1, css: v1Styles },
  "classic-v2": { component: V2, css: v2Styles },
  "compact-v1": { component: V2, css: v2Styles },
  "classic-v3": light,
  "compact-v2": light,
  "bold-v2": light,
} satisfies Record<
  InvoiceAppearance["template"],
  { component: Component<TemplateProps>; css: string }
>;

async function template(doc: InvoiceDocument) {
  const { invoice, number, symbol, totals, sample } = doc;
  // Only invoices issued before the introduction of templates lack a snapshot.
  if (number !== null && !invoice.appearance && !invoice.credit) {
    return { ...(await render(Legacy, { props: doc })), styles: legacyStyles };
  }
  const appearance = invoice.appearance ?? defaultAppearance;
  const showQr = !invoice.credit && appearance.qrPayment && invoice.paymentMethod === "bank";
  const payment = showQr
    ? paymentQrPayload(invoiceBankAccount(invoice), totals.grossHalere, symbol)
    : null;
  // Drafts and illustrative invoices must never be scannable payment requests.
  const qr =
    number && !sample && !doc.preview && payment
      ? "data:image/svg+xml," +
        encodeURIComponent(renderSVG(payment, { ecc: "M", boostEcc: false, border: 4 }))
      : null;
  const placeholder = (!number || !!doc.preview) && (sample ? showQr : !!payment);
  const { legacy, rule, ink } = invoicePrintColors(appearance.template, appearance.color);
  const props = { ...doc, appearance, qr, placeholder, accent: legacy ? rule : undefined };
  const { component, css } = templates[appearance.template];
  // Keep the entire stylesheet for stored revisions. Only the new inks use
  // a neutral page, one colored rule and a colored amount.
  const palette = legacy ? "" : `:root{--rule:${rule};--amount:${ink}}${fruitStyles}`;
  return {
    ...(await render(component, { props })),
    styles: `:root{--mark:url("${legacy ? mark : neutralMark}")}${printStyles}${css}${palette}`,
  };
}

export async function renderInvoiceHtml(doc: InvoiceDocument) {
  const { body, styles } = await template(doc);
  return `<!doctype html><html lang="cs"><head><meta charset="utf-8">
  <meta http-equiv="Content-Security-Policy" content="default-src 'none'; font-src data:; img-src data:; style-src 'unsafe-inline'">
  <style>@font-face{font-family:Instrument;font-weight:400 700;src:url("${font}") format("woff2")}${styles}</style></head>
  <body>${body}</body></html>`;
}

// Image IDs are content hashes. Keep only the last successful image per
// role, scoped to one export. Older revisions can use different artwork.
function revisionImage(signal?: AbortSignal) {
  let last: { organizationId: string; id: string; png: string } | undefined;
  return async (organizationId: string, id: string) => {
    if (last?.organizationId === organizationId && last.id === id) return last.png;
    const png = (await loadLogo(organizationId, id, signal)).toString("base64");
    last = { organizationId, id, png };
    return png;
  };
}

export function createInvoiceConverter(
  signal?: AbortSignal,
  gotenbergUrl = process.env.GOTENBERG_URL || "http://127.0.0.1:3017"
) {
  const logo = revisionImage(signal);
  const stamp = revisionImage(signal);
  return async (doc: InvoiceDocument) => {
    signal?.throwIfAborted();
    const { organizationId, appearance } = doc.invoice;
    const [logoPng, stampPng] = await Promise.all([
      appearance?.logoId ? logo(organizationId, appearance.logoId) : doc.logoPng,
      appearance?.stampId ? stamp(organizationId, appearance.stampId) : doc.stampPng,
    ]);
    signal?.throwIfAborted();
    const html = await renderInvoiceHtml({ ...doc, logoPng, stampPng });
    return convertHtml(html, gotenbergUrl, signal);
  };
}

export function convertInvoice(doc: InvoiceDocument, gotenbergUrl?: string, signal?: AbortSignal) {
  return createInvoiceConverter(signal, gotenbergUrl)(doc);
}

async function convertHtml(html: string, gotenbergUrl: string, signal?: AbortSignal) {
  signal?.throwIfAborted();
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
  }).catch(() => {
    signal?.throwIfAborted();
    return null;
  });
  if (!response?.ok || !response.headers.get("content-type")?.startsWith("application/pdf")) {
    await response?.body?.cancel();
    return null;
  }
  return response.body;
}

import type { InvoiceAppearance } from "@cinkbot/core/supplier";
import type { InvoicePreviewInput } from "@cinkbot/core/invoice";
import { invoiceHref, viewHref } from "../navigation.ts";

type Document =
  | { draft: InvoicePreviewInput & { correction: boolean } }
  | { appearance: InvoiceAppearance; logoChange?: string | null }
  | { id: string; download: boolean; version?: number };

// Open the tab during the click, before the asynchronous PDF conversion. A blocked
// popup falls back to a download. Never replace the editor with a PDF or error page.
export async function showPdf(slug: string, document: Document) {
  const payload = "appearance" in document ? document : "draft" in document ? document.draft : null;
  const target =
    "appearance" in document
      ? viewHref(slug, "appearance") + "/nahled"
      : "draft" in document
        ? viewHref(slug, "invoices") + "/nahled"
        : invoiceHref(slug, document.id) + "/pdf";
  const download = "download" in document && document.download;
  const query = new URLSearchParams();
  if (download) query.set("download", "1");
  if ("version" in document && document.version) query.set("version", String(document.version));
  const tab = download ? null : window.open("about:blank", "_blank");
  if (tab) {
    tab.opener = null;
    tab.document.title = "Náhled PDF · Cinkbot";
    tab.document.body.textContent = "Připravuji náhled faktury…";
  }
  try {
    const response = await fetch(
      target + (query.size ? "?" + query : ""),
      payload
        ? {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify(payload),
          }
        : {}
    );
    if (response.status === 409)
      throw new Error("Údaje se změnily. Zkontrolujte je před dalším náhledem.");
    if (response.status === 422 && "appearance" in document)
      throw new Error("Logo se nepodařilo zpracovat. Vyberte jiný obrázek.");
    if (!response.ok || response.headers.get("content-type") !== "application/pdf") {
      throw new Error("PDF se nepodařilo vytvořit. Zkuste to znovu.");
    }
    const url = URL.createObjectURL(await response.blob());
    setTimeout(() => URL.revokeObjectURL(url), 120000);
    if (tab) {
      if (!tab.closed) tab.location.replace(url);
    } else {
      const link = window.document.createElement("a");
      link.download =
        response.headers.get("content-disposition")?.match(/filename="([^"]+)"/)?.[1] ??
        "faktura.pdf";
      link.href = url;
      link.click();
    }
  } catch (error) {
    tab?.close();
    return error instanceof TypeError || !(error instanceof Error)
      ? "Zkontrolujte připojení a zkuste to znovu."
      : error.message;
  }
}

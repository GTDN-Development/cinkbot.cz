import type { InvoiceAppearance } from "@cinkbot/core/supplier";
import type { InvoicePreviewInput } from "@cinkbot/core/invoice";
import { invoiceHref, viewHref } from "../navigation.ts";

type DraftPreview = InvoicePreviewInput & { correction: boolean };
type AppearancePreview = { appearance: InvoiceAppearance; logoChange?: string | null };
type Document =
  { draft: DraftPreview } | AppearancePreview | { id: string; download: boolean; version?: number };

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
  return openPdf(target + (query.size ? "?" + query : ""), download, payload);
}

// Open the tab during the click, before the asynchronous PDF conversion. A blocked
// popup falls back to a download. Never replace the editor with a PDF or error page.
export async function openPdf(
  target: string,
  download = false,
  payload?: AppearancePreview | DraftPreview | null
) {
  let tab: Window | null = null;
  try {
    if (!download) tab = window.open("about:blank", "_blank");
    if (tab) {
      tab.opener = null;
      const doc = tab.document;
      doc.title = "Náhled PDF · Cinkbot";
      doc.documentElement.lang = "cs";
      const status = doc.createElement("main");
      status.setAttribute("role", "status");
      status.style.cssText = "text-align:center;margin-top:35vh;font:1rem system-ui";
      const label = doc.createElement("p");
      label.textContent = "Připravuji náhled faktury…";
      status.append(label, doc.createElement("progress"));
      doc.body.replaceChildren(status);
    }
    const response = await fetch(target, {
      signal: AbortSignal.timeout(45_000),
      ...(payload && {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      }),
    });
    if (response.status === 401) throw new Error("Přihlaste se znovu a otevřete PDF.");
    if (response.status === 403 || response.status === 404)
      throw new Error("Tato verze faktury není dostupná. Ověřte svůj přístup k faktuře.");
    if (response.status === 409)
      throw new Error("Údaje se změnily. Zkontrolujte je před dalším náhledem.");
    if (response.status === 422 && payload && "appearance" in payload)
      throw new Error("Logo se nepodařilo zpracovat. Vyberte jiný obrázek.");
    if (!response.ok || response.headers.get("content-type")?.split(";")[0] !== "application/pdf") {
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
    if (error instanceof DOMException && error.name === "TimeoutError")
      return "Příprava PDF trvá příliš dlouho. Zkuste to znovu za chvíli.";
    return error instanceof TypeError || !(error instanceof Error)
      ? "Zkontrolujte připojení a zkuste to znovu."
      : error.message;
  }
}

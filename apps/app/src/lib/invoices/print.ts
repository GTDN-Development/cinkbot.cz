import type { InvoiceAppearance } from "@cinkbot/core/supplier";
import type { Invoice, InvoicePreviewInput } from "@cinkbot/core/invoice";
import type { RecurringWrite } from "@cinkbot/core/recurring";
import { invoiceHref, viewHref } from "../navigation.ts";

type DraftPreview = InvoicePreviewInput & { correction: boolean };
type AppearancePreview = {
  appearance: InvoiceAppearance;
  logoChange?: string | null;
  stampChange?: string | null;
};
type RecurringPreview = { recurring: RecurringWrite };
type Document =
  | { draft: DraftPreview }
  | RecurringPreview
  | AppearancePreview
  | { invoice: Pick<Invoice, "id" | "status" | "version"> };

export function invoiceDownloadHref(path: string, version: number) {
  return path + "/pdf?download=1&version=" + version;
}

export async function showPdf(slug: string, document: Document) {
  if ("appearance" in document)
    return openPdf(viewHref(slug, "appearance") + "/nahled", false, document);
  if ("draft" in document || "recurring" in document)
    return openPdf(
      viewHref(slug, "invoices") + "/nahled",
      false,
      "draft" in document ? document.draft : document
    );
  const { invoice } = document;
  const path = invoiceHref(slug, invoice.id);
  return invoice.status === "draft"
    ? openPdf(path + "/pdf")
    : openPdf(invoiceDownloadHref(path, invoice.version), true);
}

// Open the tab during the click, before the asynchronous PDF conversion. A blocked
// popup falls back to a download. Never replace the editor with a PDF or error page.
export async function openPdf(
  target: string,
  download = false,
  payload?: AppearancePreview | DraftPreview | RecurringPreview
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
    if (payload && "recurring" in payload) {
      if (response.status === 400)
        throw new Error("Zkontrolujte fakturační údaje, termíny, účet a položky šablony.");
      if (response.status === 404)
        throw new Error("Šablona nebo odběratel už nejsou dostupní. Zkontrolujte výběr.");
    }
    if (response.status === 403 || response.status === 404)
      throw new Error("Tato verze faktury není dostupná. Ověřte svůj přístup k faktuře.");
    if (response.status === 409)
      throw new Error("Údaje se změnily. Zkontrolujte je před dalším náhledem.");
    if (response.status === 422 && payload && "appearance" in payload)
      throw new Error("Obrázek se nepodařilo zpracovat. Vyberte jiný obrázek.");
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

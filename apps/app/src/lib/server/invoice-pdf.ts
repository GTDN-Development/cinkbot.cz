import { isDeepStrictEqual } from "node:util";
import { convertInvoice, type InvoiceDocument } from "@cinkbot/documents";
import { z } from "zod";
import { error, type RequestEvent } from "@sveltejs/kit";
import {
  listBusinesses,
  execute,
  OperationError,
  prepareInvoice,
  readInvoiceForPdf,
  previewInvoice,
  previewInvoiceCorrection,
  previewRecurringInvoice,
  type Actor,
  type OAuthActor,
} from "@cinkbot/core";
import { invoiceAppearance, invoiceImageChanges } from "@cinkbot/core/supplier";
import { invoiceFilePrefix } from "@cinkbot/core/invoice";
import { LogoError, normalizeLogo } from "@cinkbot/core/logos";
import { exampleDocument } from "./invoice-example.ts";
import { bufferInvoicePdf, mcpFileBytes, type InvoiceFile } from "./invoice-file.ts";
import { measureRead, readIdentity } from "./read-request.ts";
import { services } from "./services.ts";
import { resolveBusiness } from "./profiles.ts";

type PdfDocument = InvoiceDocument & { historicalVersion?: number };

function savedDocument({ invoice, latestVersion }: z.output<typeof readInvoiceForPdf.output>) {
  return {
    invoice,
    totals: invoice.totals,
    number: invoice.number,
    symbol: invoice.variableSymbol,
    historicalVersion: invoice.version !== latestVersion ? invoice.version : undefined,
  };
}

export async function savedPdfFile(
  actor: OAuthActor,
  input: unknown,
  signal: AbortSignal
): Promise<InvoiceFile> {
  const read = () => execute(services().db, actor, readInvoiceForPdf, input);
  const saved = await read();
  const doc = savedDocument(saved);
  const stream = await convertInvoice(doc, undefined, signal);
  const bytes = await bufferInvoicePdf(stream, signal, mcpFileBytes);
  // Rendering happens outside the transaction. Recheck both the live grant and
  // the saved document (including its latest version) before disclosing bytes.
  signal.throwIfAborted();
  if (!isDeepStrictEqual(saved, await read())) throw new OperationError("conflict");
  return { filename: pdfFilename(doc), mimeType: "application/pdf", bytes };
}

export async function renderSavedPdf(
  actor: Actor,
  input: unknown,
  request: Request,
  download: boolean
) {
  const saved = await measureRead(request, "invoice", () =>
    execute(services().db, actor, readInvoiceForPdf, input)
  );
  // Time through the renderer's response headers without buffering the PDF stream.
  return measureRead(request, "pdf", () =>
    renderInvoicePdf(
      savedDocument(saved),
      request.signal,
      download || saved.invoice.status === "issued"
    )
  );
}

export function renderPreviewPdf(
  { invoice, totals, number, symbol }: z.output<typeof previewInvoice.output>,
  signal: AbortSignal
) {
  return renderInvoicePdf(
    { invoice, totals, number: number ?? null, symbol: symbol ?? null, preview: true },
    signal
  );
}

function pdfFilename(doc: PdfDocument) {
  const name = doc.number
    ? (doc.preview ? "nahled-" : "") +
      invoiceFilePrefix(doc.invoice) +
      doc.number.replace(/[^A-Za-z0-9_-]/g, "-") +
      (doc.historicalVersion ? "-v" + doc.historicalVersion : "")
    : doc.sample
      ? "ukazka-faktury"
      : "nahled-konceptu";
  return name + ".pdf";
}

async function renderInvoicePdf(doc: PdfDocument, signal: AbortSignal, download = false) {
  const body = await convertInvoice(doc, undefined, signal).catch((cause) => {
    if (cause instanceof LogoError)
      error(503, "Obrázek na faktuře není dostupný. Zkuste to znovu za chvíli.");
    throw cause;
  });
  if (!body) error(503, "PDF se nepodařilo vytvořit. Zkuste to znovu.");
  return new Response(body, {
    headers: {
      "content-type": "application/pdf",
      "content-disposition":
        (download ? "attachment" : "inline") + '; filename="' + pdfFilename(doc) + '"',
      "cache-control": "private, no-store",
    },
  });
}

export const invoicePdf = (event: RequestEvent) => pdf(event, false);
export const appearancePreview = (event: RequestEvent) => pdf(event, true);

async function previewImage(change: string) {
  const png = await normalizeLogo(change).catch(() => error(422, "Neplatný obrázek."));
  return png.toString("base64");
}

async function pdf({ request, params, url }: RequestEvent, sample: boolean) {
  const current = await readIdentity(request);
  if (!current) error(401, "Přihlaste se prosím znovu.");
  const { db } = services();
  const { id: organizationId, role } = await measureRead(request, "profiles", async () =>
    resolveBusiness(await listBusinesses(db, current.user.id), params.slug)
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
        const input = z
          .strictObject({ appearance: invoiceAppearance, ...invoiceImageChanges })
          .safeParse(payload);
        if (!input.success) error(400, "Zkontrolujte nastavení vzhledu.");
        const prepared = await execute(db, current.actor, prepareInvoice, { organizationId });
        const { appearance, logoChange, stampChange } = input.data;
        // A preview can use the current profile image or a temporary upload, never a caller's key.
        const doc = exampleDocument(prepared, {
          ...appearance,
          logoId: logoChange === undefined ? prepared.appearance?.logoId : null,
          stampId: stampChange === undefined ? prepared.appearance?.stampId : null,
        });
        if (logoChange) doc.logoPng = await previewImage(logoChange);
        if (stampChange) doc.stampPng = await previewImage(stampChange);
        return renderInvoicePdf(doc, request.signal);
      }
      if (payload && typeof payload === "object" && "recurring" in payload) {
        const input = z
          .strictObject({
            recurring: z.looseObject({ organizationId: z.literal(organizationId) }),
          })
          .safeParse(payload);
        if (!input.success) error(400, "Zkontrolujte zadané údaje.");
        const preview = await execute(
          db,
          current.actor,
          previewRecurringInvoice,
          input.data.recurring
        );
        return renderPreviewPdf(preview, request.signal);
      }
      // Route first so draft defaults cannot fill in omitted correction fields.
      const input = z
        .looseObject({
          organizationId: z.literal(organizationId),
          correction: z.boolean().default(false),
        })
        .safeParse(payload);
      if (!input.success) error(400, "Zkontrolujte zadané údaje.");
      const { correction, ...fields } = input.data;
      const preview = correction
        ? await execute(db, current.actor, previewInvoiceCorrection, fields)
        : await execute(db, current.actor, previewInvoice, fields);
      return renderPreviewPdf(preview, request.signal);
    }
    const id = z.uuid().safeParse(params.id);
    if (!id.success) error(404, "Doklad nebyl nalezen.");
    const versions = url.searchParams.getAll("version");
    if (versions.length > 1 || (versions.length && !/^[1-9]\d{0,9}$/.test(versions[0]!)))
      error(400, "Neplatná verze faktury.");
    return await renderSavedPdf(
      current.actor,
      {
        organizationId,
        id: id.data,
        version: versions.length ? Number(versions[0]) : undefined,
      },
      request,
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

import {
  execute,
  exportInvoices,
  isFullExport,
  recordAccountingExport,
  OperationError,
  type Actor,
} from "@cinkbot/core";
import { invoiceExportInput, invoiceFilePrefix, type InvoiceExport } from "@cinkbot/core/invoice";
import {
  createInvoiceConverter,
  invoiceCsv,
  invoiceIsdoc,
  InvoiceIsdocError,
  isInvoicePdf,
} from "@cinkbot/documents";
import { zipSync, type Zippable } from "fflate";
import { exportFormat, exportLimits, exportName, type ExportFormat } from "../invoices/export.ts";
import { services } from "./services.ts";
import { failure } from "./tools.ts";

type Row = InvoiceExport["items"][number];
const maxInputBytes = 24 * 1024 * 1024;
const maxFileBytes = 64 * 1024 * 1024;

const issues = {
  too_large: [413, "Reduce the number of invoices or select a shorter period."],
  empty: [422, "No issued invoices match the selection."],
  invalid_isdoc: [422, "An invoice cannot be represented in ISDOC."],
  unavailable: [503, "The complete export could not be generated. Try again later."],
} as const;

class ExportError extends Error {
  constructor(
    readonly code: keyof typeof issues,
    readonly number?: string
  ) {
    super(code);
  }
}

async function renderPdf(
  convert: ReturnType<typeof createInvoiceConverter>,
  row: Row,
  signal: AbortSignal,
  budget: number
) {
  const stream = await convert({
    invoice: row,
    number: row.number,
    symbol: row.variableSymbol,
    totals: row.totals,
  });
  if (!stream) throw new ExportError("unavailable", row.number!);
  const chunks: Uint8Array[] = [];
  let length = 0;
  for await (const part of stream) {
    signal.throwIfAborted();
    length += part.byteLength;
    if (length > budget) throw new ExportError("too_large");
    chunks.push(part);
  }
  const bytes = Buffer.concat(chunks, length);
  if (!isInvoicePdf(bytes)) {
    throw new ExportError("unavailable", row.number!);
  }
  return bytes;
}

async function archive(rows: Row[], format: ExportFormat, signal: AbortSignal) {
  const files: Zippable = {};
  let remaining = maxFileBytes;
  function add(name: string, content: Uint8Array) {
    remaining -= content.byteLength;
    if (remaining < 0) throw new ExportError("too_large");
    files[name] = content;
  }
  const bundle = format === "bundle";
  const convert = createInvoiceConverter(signal);
  if (bundle) add("prehled.csv", Buffer.from(invoiceCsv(rows, "excel")));
  for (const [index, row] of rows.entries()) {
    signal.throwIfAborted();
    // A numeric prefix keeps the selected order and avoids collisions after sanitizing.
    const name =
      String(index + 1).padStart(Math.max(3, String(rows.length).length), "0") +
      "-" +
      invoiceFilePrefix(row) +
      row.number!.replace(/[^A-Za-z0-9_-]/g, "-") +
      "-v" +
      row.version;
    if (bundle || format === "isdoc") {
      try {
        add((bundle ? "ISDOC/" : "") + name + ".isdoc", Buffer.from(invoiceIsdoc(row)));
      } catch (cause) {
        if (cause instanceof InvoiceIsdocError) throw new ExportError("invalid_isdoc", row.number!);
        throw cause;
      }
    }
    if (bundle || format === "pdf") {
      add((bundle ? "PDF/" : "") + name + ".pdf", await renderPdf(convert, row, signal, remaining));
    }
  }
  // PDFs are already compressed. Store them directly and avoid extra CPU in the request.
  signal.throwIfAborted();
  return zipSync(files, { level: 0 });
}

// The operation authorizes each page. Its snapshot covers every matching revision
// and payment, so a change aborts the export instead of mixing two states.
// Read all input first to release database locks before rendering any documents.
export async function downloadInvoices(
  actor: Actor,
  fields: Record<string, unknown>,
  params: URLSearchParams,
  aborted: AbortSignal
) {
  try {
    const format = exportFormat.safeParse(params.get("format"));
    const selection = invoiceExportInput.safeParse(fields);
    if (
      !format.success ||
      !selection.success ||
      params.size !== 1 ||
      "offset" in fields ||
      "limit" in fields
    )
      throw new OperationError("invalid_input");
    const { from, to } = selection.data;
    const signal = AbortSignal.any([aborted, AbortSignal.timeout(90_000)]);
    const rows: Row[] = [];
    let snapshot = selection.data.snapshot;
    let bytes = 0;
    for (;;) {
      signal.throwIfAborted();
      const page = await execute(services().db, actor, exportInvoices, {
        ...selection.data,
        offset: rows.length,
        limit: 100,
        snapshot,
      });
      if (page.total === 0) throw new ExportError("empty");
      if (page.total > exportLimits[format.data]) throw new ExportError("too_large");
      if (!page.items.length) throw new OperationError("conflict");
      snapshot = page.snapshot;
      bytes += Buffer.byteLength(JSON.stringify(page.items));
      if (bytes > maxInputBytes) throw new ExportError("too_large");
      rows.push(...page.items);
      if (rows.length >= page.total) break;
    }
    signal.throwIfAborted();
    const kind = format.data;
    const csv = kind === "csv" || kind === "excel";
    const content = csv ? Buffer.from(invoiceCsv(rows, kind)) : await archive(rows, kind, signal);
    if (content.byteLength > maxFileBytes) throw new ExportError("too_large");
    signal.throwIfAborted();
    // Only an explicit full export in the app acknowledges changes for the team.
    if ((actor.surface ?? "ui") === "ui" && isFullExport(selection.data)) {
      await execute(services().db, actor, recordAccountingExport, { ...selection.data, snapshot });
    } else {
      // PDF rendering can outlast an edit. Recheck the reviewed selection
      // before returning the file, without advancing the accounting baseline.
      await execute(services().db, actor, exportInvoices, {
        ...selection.data,
        snapshot,
        limit: 1,
      });
    }
    const filename = exportName(format.data, from, to, undefined, !!selection.data.selected);
    return new Response(new Uint8Array(content), {
      headers: {
        "Content-Type": csv ? "text/csv; charset=utf-8" : "application/zip",
        "Content-Disposition": 'attachment; filename="' + filename + '"',
        "Cache-Control": "private, no-store",
        "X-Content-Type-Options": "nosniff",
      },
    });
  } catch (cause) {
    if (cause instanceof OperationError) {
      const { status, error } = failure(cause);
      return Response.json({ error }, { status });
    }
    const error = cause instanceof ExportError ? cause : new ExportError("unavailable");
    const [status, message] = issues[error.code];
    return Response.json(
      { error: { code: error.code, message, number: error.number } },
      { status }
    );
  }
}

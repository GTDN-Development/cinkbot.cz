import { randomUUID } from "node:crypto";
import { z } from "zod";
import {
  canExecute,
  exportInvoices,
  OperationError,
  readInvoiceForPdf,
  type OAuthActor,
  type Permission,
} from "@cinkbot/core";
import { exportFormat, exportLimits } from "@cinkbot/core/accounting";
import { invoiceExport, invoiceExportInput } from "@cinkbot/core/invoice";
import { invoiceExportFile } from "./invoice-export.ts";
import { InvoiceFileError, mcpFileBytes, type InvoiceFile } from "./invoice-file.ts";
import { savedPdfFile } from "./invoice-pdf.ts";
import { schema } from "./tools.ts";

// The shared export function still runs invoiceExportInput's range checks.
// File downloads require a reviewed snapshot and never accept pagination.
const exportInput = z
  .strictObject(invoiceExportInput.shape)
  .omit({ offset: true, limit: true })
  .extend({
    format: exportFormat,
    snapshot: invoiceExport.shape.snapshot.describe(
      "Copy the snapshot from preview_accounting_export or export_invoices for this exact selection."
    ),
  });
const metadata = z.strictObject({
  filename: z.string(),
  mimeType: z.enum(["application/pdf", "application/zip", "text/csv"]),
  sizeBytes: z.int().positive().max(mcpFileBytes),
});

const tools = [
  {
    name: "download_invoice_pdf",
    operation: readInvoiceForPdf,
    input: readInvoiceForPdf.input,
    description:
      "Download a saved invoice or draft as a PDF. Supply version for a specific issued revision.",
    generate: savedPdfFile,
  },
  {
    name: "download_invoice_export",
    operation: exportInvoices,
    input: exportInput,
    description:
      "Download a complete export using the same filters and snapshot as preview_accounting_export. " +
      "Leaves the accounting comparison unchanged. PDF, ISDOC and bundle are ZIP archives. " +
      "Excel is semicolon-delimited CSV. Document limits are " +
      Object.entries(exportLimits)
        .map(([format, count]) => count + " for " + format)
        .join(", ") +
      ".",
    generate(actor: OAuthActor, input: Record<string, unknown>, signal: AbortSignal) {
      const parsed = exportInput.safeParse(input);
      if (!parsed.success) throw new OperationError("invalid_input");
      const { format, ...fields } = parsed.data;
      return invoiceExportFile(actor, fields, format, signal);
    },
  },
];

export function listFileTools(organizationId: string, permissions: readonly Permission[]) {
  return tools
    .filter((tool) => canExecute(permissions, tool.operation))
    .map((tool) => {
      const input = schema(tool.input, "input");
      return {
        name: tool.name,
        description:
          tool.description +
          " Returns one embedded MCP resource (base64 blob, up to 4 MiB before encoding).",
        inputSchema: {
          ...input,
          required: input.required?.filter((key) => key !== "organizationId"),
          properties: {
            ...input.properties,
            organizationId: { type: "string", const: organizationId },
          },
        },
        outputSchema: schema(metadata, "output"),
        readOnly: true,
        destructive: false,
        openWorld: false,
      };
    });
}

function embeddedFile({ filename, mimeType, bytes }: InvoiceFile) {
  const structuredContent = metadata.parse({ filename, mimeType, sizeBytes: bytes.byteLength });
  // This URI identifies the embedded bytes only. No download endpoint, public
  // link or server-side copy survives this request.
  const resource = {
    uri: "cinkbot-file:///" + randomUUID() + "/" + filename,
    mimeType,
    blob: Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength).toString("base64"),
  };
  return { structuredContent, content: [{ type: "resource" as const, resource }] };
}

export async function callFileTool(
  actor: OAuthActor,
  permissions: readonly Permission[],
  name: string,
  input: Record<string, unknown>,
  signal: AbortSignal
) {
  const tool = tools.find((tool) => tool.name === name);
  if (!tool) return;
  if (!canExecute(permissions, tool.operation)) throw new OperationError("access_denied");
  return embeddedFile(await tool.generate(actor, input, signal));
}

export function fileError(cause: unknown) {
  if (!(cause instanceof InvoiceFileError)) return;
  const message =
    cause.code === "too_large"
      ? "Reduce the selection or use REST for files over 4 MiB."
      : cause.message;
  return { code: cause.code, message };
}

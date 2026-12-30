import { isInvoicePdf } from "@cinkbot/documents";

// An embedded resource travels inside one JSON response, with base64 overhead.
export const mcpFileBytes = 4 * 1024 * 1024;
export type InvoiceFile = {
  filename: string;
  mimeType: "application/pdf" | "application/zip" | "text/csv";
  bytes: Uint8Array;
};

const issues = {
  too_large: [413, "Reduce the number of invoices or select a shorter period."],
  empty: [422, "No issued invoices match the selection."],
  invalid_isdoc: [422, "An invoice cannot be represented in ISDOC."],
  unavailable: [503, "The complete file could not be generated. Try again later."],
} as const;

export class InvoiceFileError extends Error {
  constructor(
    readonly code: keyof typeof issues,
    readonly number?: string
  ) {
    super(issues[code][1]);
  }

  get status() {
    return issues[this.code][0];
  }
}

// Stop reading as soon as the remaining budget is exhausted. A renderer may
// return a 200 response even when its PDF ends prematurely.
export async function bufferInvoicePdf(
  stream: ReadableStream<Uint8Array> | null,
  signal: AbortSignal,
  budget: number,
  number?: string
) {
  if (!stream) throw new InvoiceFileError("unavailable", number);
  const chunks: Uint8Array[] = [];
  let length = 0;
  for await (const part of stream) {
    signal.throwIfAborted();
    length += part.byteLength;
    if (length > budget) throw new InvoiceFileError("too_large");
    chunks.push(part);
  }
  const bytes = Buffer.concat(chunks, length);
  if (!isInvoicePdf(bytes)) throw new InvoiceFileError("unavailable", number);
  return bytes;
}

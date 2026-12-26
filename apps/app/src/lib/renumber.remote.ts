import { command } from "$app/server";
import { previewInvoiceRenumbering, applyInvoiceRenumbering } from "@cinkbot/core";
import { write } from "./server/run.ts";

export const previewRenumbering = command(previewInvoiceRenumbering.input, (input) =>
  write(previewInvoiceRenumbering, input)
);
export const applyRenumbering = command(applyInvoiceRenumbering.input, (input) =>
  write(applyInvoiceRenumbering, input)
);

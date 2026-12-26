import { command, query } from "$app/server";
import { listInvoiceTags, updateInvoiceTags } from "@cinkbot/core";
import { read, write } from "./server/run.ts";

export const getInvoiceTags = query(listInvoiceTags.input, (input) => read(listInvoiceTags, input));
export const changeInvoiceTags = command(updateInvoiceTags.input, (input) =>
  write(updateInvoiceTags, input)
);

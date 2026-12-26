import { command, query } from "$app/server";
import {
  assignInvoiceTag as assignTag,
  deleteInvoiceTag as deleteTag,
  listInvoiceTags,
  saveInvoiceTag as saveTag,
} from "@cinkbot/core";
import { read, write } from "./server/run.ts";

export const getInvoiceTags = query(listInvoiceTags.input, (input) => read(listInvoiceTags, input));
export const saveInvoiceTag = command(saveTag.input, (input) => write(saveTag, input));
export const deleteInvoiceTag = command(deleteTag.input, (input) => write(deleteTag, input));
export const assignInvoiceTag = command(assignTag.input, (input) => write(assignTag, input));

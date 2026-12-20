import { command, query } from "$app/server";
import {
  prepareInvoice,
  readInvoice,
  listInvoices,
  listInvoiceBankAccounts,
  deleteInvoiceDraft,
  correctInvoice,
  issueInvoice,
  saveInvoiceDraft,
} from "@cinkbot/core";
import { read, write } from "./server/run.ts";

export const getInvoiceBankAccounts = query(listInvoiceBankAccounts.input, (input) =>
  read(listInvoiceBankAccounts, input)
);
export const getInvoices = query(listInvoices.input, (input) => read(listInvoices, input));
export const getInvoice = query(readInvoice.input, (input) => read(readInvoice, input));
export const getInvoiceDefaults = query(prepareInvoice.input, (input) =>
  read(prepareInvoice, input)
);
export const saveDraft = command(saveInvoiceDraft.input, (input) => write(saveInvoiceDraft, input));
export const issue = command(issueInvoice.input, (input) => write(issueInvoice, input));
export const correct = command(correctInvoice.input, (input) => write(correctInvoice, input));
export const deleteDraft = command(deleteInvoiceDraft.input, (input) =>
  write(deleteInvoiceDraft, input)
);

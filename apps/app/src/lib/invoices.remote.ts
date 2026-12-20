import { command, query } from "$app/server";
import {
  prepareInvoice,
  readInvoice,
  listInvoices,
  readCustomerBilling,
  exportInvoices,
  listInvoiceBankAccounts,
  deleteInvoiceDraft,
  correctInvoice,
  issueInvoice,
  issueCreditNote as createCredit,
  saveInvoiceDraft,
  listInvoicePayments,
  recordInvoicePayment,
  reverseInvoicePayment,
  listInvoiceEmails,
  prepareInvoiceEmail,
  prepareInvoiceReminder,
  sendInvoiceReminder,
  sendInvoiceEmail,
  retryInvoiceEmail,
} from "@cinkbot/core";
import { read, write } from "./server/run.ts";

export const getInvoiceBankAccounts = query(listInvoiceBankAccounts.input, (input) =>
  read(listInvoiceBankAccounts, input)
);
export const getInvoices = query(listInvoices.input, (input) => read(listInvoices, input));
export const getCustomerBilling = query(readCustomerBilling.input, (input) =>
  read(readCustomerBilling, input)
);
export const getExportSummary = query(exportInvoices.input, async (input) => {
  const { total, grossHalere, snapshot } = await read(exportInvoices, {
    ...input,
    offset: 0,
    limit: 1,
  });
  return { total, grossHalere, snapshot };
});
export const getInvoice = query(readInvoice.input, (input) => read(readInvoice, input));
export const getInvoiceDefaults = query(prepareInvoice.input, (input) =>
  read(prepareInvoice, input)
);
export const saveDraft = command(saveInvoiceDraft.input, (input) => write(saveInvoiceDraft, input));
export const issue = command(issueInvoice.input, (input) => write(issueInvoice, input));
export const issueCreditNote = command(createCredit.input, (input) => write(createCredit, input));
export const correct = command(correctInvoice.input, (input) => write(correctInvoice, input));
export const deleteDraft = command(deleteInvoiceDraft.input, (input) =>
  write(deleteInvoiceDraft, input)
);
export const getInvoiceEmails = query(listInvoiceEmails.input, (input) =>
  read(listInvoiceEmails, input)
);
export const getInvoiceEmailForm = query(prepareInvoiceEmail.input, (input) =>
  read(prepareInvoiceEmail, input)
);
export const sendEmail = command(sendInvoiceEmail.input, (input) => write(sendInvoiceEmail, input));
export const getInvoiceReminderForm = query(prepareInvoiceReminder.input, (input) =>
  read(prepareInvoiceReminder, input)
);
export const sendReminder = command(sendInvoiceReminder.input, (input) =>
  write(sendInvoiceReminder, input)
);
export const retryEmail = command(retryInvoiceEmail.input, (input) =>
  write(retryInvoiceEmail, input)
);
export const getInvoicePayments = query(listInvoicePayments.input, (input) =>
  read(listInvoicePayments, input)
);
export const recordPayment = command(recordInvoicePayment.input, (input) =>
  write(recordInvoicePayment, input)
);
export const reversePayment = command(reverseInvoicePayment.input, (input) =>
  write(reverseInvoicePayment, input)
);

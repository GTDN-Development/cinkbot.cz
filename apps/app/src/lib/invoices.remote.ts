import { command, query } from "$app/server";
import {
  prepareInvoiceEditor,
  prepareInvoiceCopy,
  readInvoice,
  readInvoiceWriteReceipt,
  readInvoiceForEdit,
  listInvoiceRows,
  readCustomerBilling,
  previewAccountingExport,
  listInvoiceBankAccounts,
  deleteInvoiceDraft,
  deleteInvoiceDrafts,
  setInvoiceLocks,
  correctInvoice,
  issueInvoice,
  issueCreditNote as createCredit,
  saveInvoiceDraft,
  readInvoicePage,
  recordInvoicePayment,
  reverseInvoicePayment,
  listInvoiceNotes,
  saveInvoiceNote,
  setInvoiceLock,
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
export const getInvoices = query(listInvoiceRows.input, (input) => read(listInvoiceRows, input));
export const getCustomerBilling = query(readCustomerBilling.input, (input) =>
  read(readCustomerBilling, input)
);
export const getExportSummary = query(previewAccountingExport.input, (input) =>
  read(previewAccountingExport, input)
);
export const getInvoice = query(readInvoice.input, (input) => read(readInvoice, input));
export const getInvoiceForEdit = query(readInvoiceForEdit.input, (input) =>
  read(readInvoiceForEdit, input)
);
export const getInvoiceCopy = query(prepareInvoiceCopy.input, (input) =>
  read(prepareInvoiceCopy, input)
);
export const getInvoiceDefaults = query(prepareInvoiceEditor.input, (input) =>
  read(prepareInvoiceEditor, input)
);
// A one-off read. A cached query could replay an old miss or recheck previous
// receipts on every navigation that refreshes the invoice.
export const getInvoiceWriteReceipt = command(readInvoiceWriteReceipt.input, (input) =>
  read(readInvoiceWriteReceipt, input)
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
export const getInvoicePage = query(readInvoicePage.input, (input) => read(readInvoicePage, input));
export const recordPayment = command(recordInvoicePayment.input, (input) =>
  write(recordInvoicePayment, input)
);
export const reversePayment = command(reverseInvoicePayment.input, (input) =>
  write(reverseInvoicePayment, input)
);
export const getInvoiceNotes = query(listInvoiceNotes.input, (input) =>
  read(listInvoiceNotes, input)
);
export const saveNote = command(saveInvoiceNote.input, (input) => write(saveInvoiceNote, input));
export const setLock = command(setInvoiceLock.input, (input) => write(setInvoiceLock, input));
export const setLocks = command(setInvoiceLocks.input, (input) => write(setInvoiceLocks, input));
export const deleteDrafts = command(deleteInvoiceDrafts.input, (input) =>
  write(deleteInvoiceDrafts, input)
);

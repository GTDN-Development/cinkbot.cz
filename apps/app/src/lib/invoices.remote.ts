import { command, query } from "$app/server";
import { z } from "zod";
import {
  prepareInvoiceEditor,
  prepareInvoiceCopy,
  readInvoice,
  readInvoiceWriteReceipt,
  readInvoiceForEdit,
  listInvoiceRows,
  readInvoiceActivity,
  readInvoiceActivityRows,
  readCustomerBilling,
  previewAccountingExport,
  listInvoiceAccountChoices,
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

export const getInvoiceBankAccounts = query(listInvoiceAccountChoices.input, (input) =>
  read(listInvoiceAccountChoices, input)
);
export const getInvoices = query(listInvoiceRows.input, (input) => read(listInvoiceRows, input));
export const getInvoiceActivity = query(readInvoiceActivity.input, (input) =>
  read(readInvoiceActivity, input)
);
export const getInvoiceActivityRows = query(readInvoiceActivityRows.input, (input) =>
  read(readInvoiceActivityRows, input)
);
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
// A sign-in in another tab must not silently change the author of an open editor.
const editor = { userId: z.string().min(1) };
export const saveDraft = command(saveInvoiceDraft.input.extend(editor), ({ userId, ...input }) =>
  write(saveInvoiceDraft, input, userId)
);
export const issue = command(issueInvoice.input.extend(editor), ({ userId, ...input }) =>
  write(issueInvoice, input, userId)
);
export const issueCreditNote = command(createCredit.input, (input) => write(createCredit, input));
export const correct = command(correctInvoice.input.extend(editor), ({ userId, ...input }) =>
  write(correctInvoice, input, userId)
);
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

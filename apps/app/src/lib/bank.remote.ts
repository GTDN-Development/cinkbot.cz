import { command, query } from "$app/server";
import {
  importTestTransaction,
  changeBankConnection,
  listBankConnections,
  suggestBankInvoices,
  readBankOverview,
  listBankTransactions,
  previewTestTransaction,
  reviewBankTransaction,
} from "@cinkbot/core";
import { read, write } from "./server/run.ts";

export const getBankTransactions = query(listBankTransactions.input, (input) =>
  read(listBankTransactions, input)
);
// POST a minimal set of fields, never put bank details in a query URL.
export const compareTransfer = command(previewTestTransaction.input, (input) =>
  read(previewTestTransaction, input)
);
export const receiveTransfer = command(importTestTransaction.input, (input) =>
  write(importTestTransaction, input)
);
export const reviewTransfer = command(reviewBankTransaction.input, (input) =>
  write(reviewBankTransaction, input)
);

export const getBankConnections = query(listBankConnections.input, (input) =>
  read(listBankConnections, input)
);
export const getBankSuggestions = query(suggestBankInvoices.input, (input) =>
  read(suggestBankInvoices, input)
);
export const getBankOverview = query(readBankOverview.input, (input) =>
  read(readBankOverview, input)
);
export const saveBankConnection = command(changeBankConnection.input, (input) =>
  write(changeBankConnection, input)
);

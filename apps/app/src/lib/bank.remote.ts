import { command, query } from "$app/server";
import { importTestTransaction, listBankTransactions, reviewBankTransaction } from "@cinkbot/core";
import { read, write } from "./server/run.ts";

export const getBankTransactions = query(listBankTransactions.input, (input) =>
  read(listBankTransactions, input)
);
export const receiveTransfer = command(importTestTransaction.input, (input) =>
  write(importTestTransaction, input)
);
export const reviewTransfer = command(reviewBankTransaction.input, (input) =>
  write(reviewBankTransaction, input)
);

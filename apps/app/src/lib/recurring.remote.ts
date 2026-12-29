import { command, query } from "$app/server";
import {
  listRecurringInvoices,
  readRecurringInvoice,
  readRecurringPage,
  saveRecurringInvoice,
  changeRecurringInvoice,
} from "@cinkbot/core";
import { read, write } from "./server/run.ts";

export const getRecurringList = query(listRecurringInvoices.input, (input) =>
  read(listRecurringInvoices, input)
);
export const getRecurring = query(readRecurringInvoice.input, (input) =>
  read(readRecurringInvoice, input)
);
export const getRecurringPage = query(readRecurringPage.input, (input) =>
  read(readRecurringPage, input)
);
export const saveRecurring = command(saveRecurringInvoice.input, (input) =>
  write(saveRecurringInvoice, input)
);
export const changeRecurring = command(changeRecurringInvoice.input, (input) =>
  write(changeRecurringInvoice, input)
);

import { command } from "$app/server";
import { previewCustomerCorrections, applyCustomerCorrections } from "@cinkbot/core";
import { write } from "./server/run.ts";

export const previewCustomerChanges = command(previewCustomerCorrections.input, (input) =>
  write(previewCustomerCorrections, input)
);
export const applyCustomerChanges = command(applyCustomerCorrections.input, (input) =>
  write(applyCustomerCorrections, input)
);

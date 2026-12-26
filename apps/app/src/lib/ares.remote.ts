import { query } from "$app/server";
import { lookupSupplierInAres } from "@cinkbot/core";
import { read } from "./server/run.ts";

export const lookupSupplier = query(lookupSupplierInAres.input, (input) =>
  read(lookupSupplierInAres, input)
);

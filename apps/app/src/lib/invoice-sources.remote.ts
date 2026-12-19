import { query } from "$app/server";
import { prepareInvoice, readInvoiceSources } from "@cinkbot/core";
import { read } from "./server/run.ts";

export const getInvoiceSources = query(readInvoiceSources.input, async (input) => {
  const [{ supplier }, directory] = await Promise.all([
    read(prepareInvoice, { organizationId: input.organizationId }),
    input.customerId || input.catalogIds.length
      ? read(readInvoiceSources, input)
      : { customer: null, catalog: [] },
  ]);
  return { supplier, ...directory };
});

import { command, query } from "$app/server";
import {
  readAccountingSettings,
  readSupplierSettings,
  updateAccountingSettings,
  previewBulkCorrections,
  applyBulkCorrections,
} from "@cinkbot/core";
import { pragueToday } from "@cinkbot/core/supplier";
import { read, write } from "./server/run.ts";

export const getAccountingSettings = query(readAccountingSettings.input, async (input) => {
  const [preferences, supplier] = await Promise.all([
    read(readAccountingSettings, input),
    read(readSupplierSettings, input),
  ]);
  return { preferences, vatStatus: supplier.vatStatus, month: pragueToday().slice(0, 7) };
});
export const saveAccountingSettings = command(updateAccountingSettings.input, (input) =>
  write(updateAccountingSettings, input)
);
export const previewCorrections = command(previewBulkCorrections.input, (input) =>
  write(previewBulkCorrections, input)
);
export const applyCorrections = command(applyBulkCorrections.input, (input) =>
  write(applyBulkCorrections, input)
);

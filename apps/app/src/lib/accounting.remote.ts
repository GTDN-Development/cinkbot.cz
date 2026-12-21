import { command, query } from "$app/server";
import {
  readAccountingSettings,
  updateAccountingSettings,
  previewBulkCorrections,
  applyBulkCorrections,
} from "@cinkbot/core";
import { read, write } from "./server/run.ts";

export const getAccountingSettings = query(readAccountingSettings.input, (input) =>
  read(readAccountingSettings, input)
);
export const saveAccountingSettings = command(updateAccountingSettings.input, (input) =>
  write(updateAccountingSettings, input)
);
export const previewCorrections = command(previewBulkCorrections.input, (input) =>
  write(previewBulkCorrections, input)
);
export const applyCorrections = command(applyBulkCorrections.input, (input) =>
  write(applyBulkCorrections, input)
);

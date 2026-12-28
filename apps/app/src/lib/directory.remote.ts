import { command, query } from "$app/server";
import { z } from "zod";
import {
  createCatalogItem,
  createCustomer,
  findCustomerByIco,
  getCustomer,
  getCatalogItem,
  listCatalogItems,
  listCustomers,
  lookupCustomerInAres,
  readCustomerRankingReport,
  searchWorkspace,
  setCatalogItemArchived,
  setCustomerArchived,
  updateCustomer,
  updateCatalogItem,
} from "@cinkbot/core";
import { read, write } from "./server/run.ts";

export const findCustomers = query(listCustomers.input, (input) => read(listCustomers, input));
export const getCustomerRankings = query(readCustomerRankingReport.input, (input) =>
  read(readCustomerRankingReport, input)
);
export const checkCustomerIco = query(findCustomerByIco.input, (input) =>
  read(findCustomerByIco, input)
);
export const findCatalogItems = query(listCatalogItems.input, (input) =>
  read(listCatalogItems, input)
);
export const lookupCustomer = query(lookupCustomerInAres.input, (input) =>
  read(lookupCustomerInAres, input)
);

export const openCustomer = query(getCustomer.input, (input) => read(getCustomer, input));
export const openCatalogItem = query(getCatalogItem.input, (input) => read(getCatalogItem, input));

export const searchDirectory = query(
  searchWorkspace.input,
  async (input) => (await read(searchWorkspace, input)).items
);

export const saveCustomer = command(
  z.union([createCustomer.input, updateCustomer.input]),
  (input) => ("id" in input ? write(updateCustomer, input) : write(createCustomer, input))
);
export const saveCatalogItem = command(
  z.union([createCatalogItem.input, updateCatalogItem.input]),
  (input) => ("id" in input ? write(updateCatalogItem, input) : write(createCatalogItem, input))
);
export const archiveCustomer = command(setCustomerArchived.input, (input) =>
  write(setCustomerArchived, input)
);
export const archiveCatalogItem = command(setCatalogItemArchived.input, (input) =>
  write(setCatalogItemArchived, input)
);

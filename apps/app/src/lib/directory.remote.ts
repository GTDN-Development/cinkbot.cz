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
  listInvoices,
  lookupCustomerInAres,
  setCatalogItemArchived,
  setCustomerArchived,
  updateCustomer,
  updateCatalogItem,
} from "@cinkbot/core";
import { read, write } from "./server/run.ts";

export const findCustomers = query(listCustomers.input, (input) => read(listCustomers, input));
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
  listCustomers.input.pick({ organizationId: true, search: true }),
  async ({ organizationId, search }) => {
    const filter = { organizationId, search, limit: 4 };
    const [customers, catalog, invoices] = await Promise.all([
      read(listCustomers, filter),
      read(listCatalogItems, filter),
      read(listInvoices, filter),
    ]);
    return [
      ...invoices.items.map(({ id, number, customer }) => ({
        id,
        name: number ? "Faktura " + number : "Koncept faktury",
        detail: customer?.fields.name || "Bez odběratele",
        view: "invoices" as const,
      })),
      ...customers.items.map(({ id, name, ico, city }) => ({
        id,
        name,
        detail: ico ? "IČO " + ico : city,
        view: "customers" as const,
      })),
      ...catalog.items.map(({ id, name, unit }) => ({
        id,
        name,
        detail: unit,
        view: "catalog" as const,
      })),
    ];
  }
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

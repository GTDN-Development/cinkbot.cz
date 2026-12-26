import { z } from "zod";
import { supplierSettings } from "./supplier.ts";

const record = {
  organizationId: supplierSettings.shape.organizationId,
  id: z.uuid(),
  version: z.int().positive().max(2147483647),
  archived: z.boolean(),
};

const billing = supplierSettings.shape;
// Some registries return a group VAT marker instead of the member's tax ID.
// Accept it on import only. Stored records and all responses stay strictly typed.
export const groupVatMarker = "SKUPINOVE_DPH";
export const externalDic = z.union([
  billing.dic,
  z
    .string()
    .trim()
    .toUpperCase()
    .regex(/^SKUPINOVE_DPH$/),
]);
export const importedDic = externalDic
  .transform((value) => (value === groupVatMarker ? "" : value))
  .describe("Czech DIČ or empty. The SKUPINOVE_DPH placeholder is treated as unknown.");

export const customerRecord = z.strictObject({
  ...record,
  name: billing.name,
  ico: billing.ico,
  dic: billing.dic,
  street: billing.street,
  postalCode: billing.postalCode,
  city: billing.city,
  email: billing.email,
  phone: billing.phone,
  note: z
    .string()
    .trim()
    .max(2000)
    .regex(/^[^\0]*$/),
});

// Defaults apply only on creation. A partial edit must never implicitly clear old fields.
export const customerFields = z.strictObject({
  name: billing.name,
  ico: billing.ico.default(""),
  dic: billing.dic.default(""),
  street: billing.street.default(""),
  postalCode: billing.postalCode.default(""),
  city: billing.city.default(""),
  email: billing.email.default(""),
  phone: billing.phone.default(""),
  note: customerRecord.shape.note.default(""),
});

const singleLine = (max: number) =>
  z
    .string()
    .trim()
    .min(1)
    .max(max)
    .regex(/^[^\r\n\0]*$/);
export const catalogRecord = z.strictObject({
  ...record,
  name: singleLine(200),
  description: z
    .string()
    .trim()
    .max(1000)
    .regex(/^[^\0]*$/),
  unit: singleLine(40),
  priceHalere: z.int().min(0).max(99999999999999),
});

export const catalogFields = z.strictObject({
  name: catalogRecord.shape.name,
  description: catalogRecord.shape.description.default(""),
  unit: catalogRecord.shape.unit,
  priceHalere: catalogRecord.shape.priceHalere,
});

export const directoryQuery = z.strictObject({
  organizationId: record.organizationId,
  search: z
    .string()
    .trim()
    .max(200)
    .regex(/^[^\r\n\0]*$/)
    .default(""),
  archived: z.boolean().default(false),
  offset: z.int().min(0).max(2147483647).default(0),
  limit: z.int().min(1).max(100).default(25),
});

export type CustomerFields = z.output<typeof customerFields>;
export type CatalogFields = z.output<typeof catalogFields>;
export type Customer = z.output<typeof customerRecord>;
export type CatalogItem = z.output<typeof catalogRecord>;
export type DirectoryQuery = z.input<typeof directoryQuery>;

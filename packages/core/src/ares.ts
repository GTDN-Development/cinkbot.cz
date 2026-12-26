import { z } from "zod";
import { importedDic } from "./directory.ts";
import { businessInput, defineOperation } from "./operations.ts";
import { supplierSettings } from "./supplier.ts";

const endpoint = "https://ares.gov.cz/ekonomicke-subjekty-v-be/rest/ekonomicke-subjekty/";
const ico = z.string().regex(/^\d{8}$/);
const found = z.strictObject({
  status: z.literal("found"),
  name: supplierSettings.shape.name,
  ico,
  street: supplierSettings.shape.street,
  postalCode: supplierSettings.shape.postalCode,
  city: supplierSettings.shape.city,
  dic: supplierSettings.shape.dic,
});
const result = z.discriminatedUnion("status", [
  found,
  z.strictObject({ status: z.enum(["not_found", "unavailable"]) }),
]);

// ARES may return many additional registers. Read only the supplier's billing fields.
const addressSchema = z.object({
  nazevObce: z.string().trim().nullish(),
  nazevCastiObce: z.string().trim().nullish(),
  nazevUlice: z.string().trim().nullish(),
  cisloDomovni: z.int().positive().max(9999).nullish(),
  cisloOrientacni: z.int().positive().max(999).nullish(),
  cisloOrientacniPismeno: z.string().trim().max(1).nullish(),
  cisloDoAdresy: z.string().trim().nullish(),
  psc: z.int().nullish(),
  pscTxt: z.string().trim().nullish(),
});
const subject = z.object({
  ico,
  obchodniJmeno: z.string(),
  sidlo: addressSchema.nullish(),
  dic: importedDic.nullish(),
});

function street(address: z.output<typeof addressSchema>) {
  const name = address.nazevUlice || address.nazevCastiObce;
  const house = address.cisloDomovni;
  const orientation = address.cisloOrientacni;
  const number =
    house && orientation
      ? `${house}/${orientation}${address.cisloOrientacniPismeno ?? ""}`
      : (house ?? address.cisloDoAdresy ?? orientation);
  return [name, number].filter(Boolean).join(" ");
}

export const lookupSupplierInAres = defineOperation({
  name: "lookup_supplier_in_ares",
  description:
    "Look up a Czech supplier’s public billing details in ARES by eight-digit IČO. Compare with read_billing_profile before updating. This lookup never saves changes.",
  permission: "supplier:read",
  kind: "read",
  input: businessInput.extend({ ico }),
  output: result,
  async fetchPublic({ ico }): Promise<z.output<typeof result>> {
    try {
      const response = await fetch(endpoint + ico, {
        headers: { accept: "application/json" },
        credentials: "omit",
        redirect: "error",
        signal: AbortSignal.timeout(2500),
      });
      if (response.status === 404) return { status: "not_found" };
      if (!response.ok) return { status: "unavailable" };
      const data = subject.parse(await response.json());
      if (data.ico !== ico) return { status: "unavailable" };
      const { sidlo } = data;
      return found.parse({
        status: "found",
        name: data.obchodniJmeno,
        ico,
        street: sidlo ? street(sidlo) : "",
        postalCode: String(sidlo?.psc ?? sidlo?.pscTxt ?? "").replace(" ", ""),
        city: sidlo?.nazevObce ?? "",
        dic: data.dic ?? "",
      });
    } catch {
      return { status: "unavailable" };
    }
  },
});

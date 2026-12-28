import type { InvoiceInput } from "./invoice.ts";

// XML 1.0 Char. Keep the read schemas permissive so legacy records can be
// opened and corrected even when an old import contains control characters.
export function isXmlText(value: string) {
  return !/[^\t\n\r\u0020-\uD7FF\uE000-\uFFFD\u{10000}-\u{10FFFF}]/u.test(value);
}

export function invoiceTextIssue(invoice: InvoiceInput) {
  const check = (field: string, label: string, value?: string) =>
    value && !isXmlText(value)
      ? {
          field,
          message: `Pole „${label}“ obsahuje znak, který nelze uložit do ISDOC. Odstraňte ho.`,
        }
      : undefined;
  const note =
    check("intro", "Úvodní text", invoice.intro) ??
    check("note", "Poznámka", invoice.note) ??
    check("orderNumber", "Číslo objednávky", invoice.orderNumber);
  if (note) return note;
  for (const party of ["supplier", "customer"] as const) {
    const fields = invoice[party]?.fields;
    if (!fields) continue;
    const label = party === "supplier" ? "Dodavatel" : "Odběratel";
    for (const key of [
      "name",
      "street",
      "city",
      "email",
      "phone",
      "ico",
      "dic",
      "postalCode",
    ] as const) {
      const problem = check(
        party + ".fields." + key,
        label + " · " + partyFields[key],
        fields[key]
      );
      if (problem) return problem;
    }
  }
  const registry = check(
    "supplier.fields.registry",
    "Zápis v rejstříku",
    invoice.supplier.fields.registry
  );
  if (registry) return registry;
  for (const [index, item] of invoice.items.entries()) {
    for (const key of ["name", "description", "unit"] as const) {
      const problem = check(
        `items.${index}.${key}`,
        `Položka ${index + 1} · ${lineFields[key]}`,
        item[key]
      );
      if (problem) return problem;
    }
  }
}

const partyFields = {
  name: "název",
  street: "ulice",
  city: "obec",
  email: "e-mail",
  phone: "telefon",
  ico: "IČO",
  dic: "DIČ",
  postalCode: "PSČ",
};
const lineFields = { name: "název", description: "popis", unit: "jednotka" };

import type { InvoiceDetail } from "@cinkbot/core/invoice";
import { accountLabel } from "../account-label.ts";
import { date, money } from "./format.ts";
import { colorLabels } from "../colors.ts";
import { templateLabels } from "./templates.ts";

type Change = InvoiceDetail["events"][number]["changes"][number];

const fields: Record<string, string> = {
  number: "Číslo faktury",
  variableSymbol: "Variabilní symbol",
  "totals.grossHalere": "Celkem k úhradě",
  "totals.netHalere": "Celkem bez DPH",
  "totals.vatHalere": "DPH celkem",
  issueDate: "Datum vystavení",
  dueDate: "Splatnost",
  taxDate: "DUZP",
  paymentMethod: "Způsob úhrady",
  bankAccount: "Bankovní účet",
  bankAccountOverride: "Volba účtu",
  orderNumber: "Číslo objednávky",
  intro: "Úvodní text",
  note: "Poznámka",
  "appearance.color": "Barva",
  "appearance.template": "Šablona",
  "appearance.qrPayment": "QR platba",
  "appearance.logoId": "Logo",
  "appearance.stampId": "Razítko a podpis",
};
const contacts: Record<string, string> = {
  name: "Název",
  ico: "IČO",
  dic: "DIČ",
  street: "Ulice",
  city: "Obec",
  postalCode: "PSČ",
  email: "E-mail",
  phone: "Telefon",
  subtitle: "Podnázev",
  registry: "Zápis v rejstříku",
  vatStatus: "Režim DPH",
  bankAccount: "Výchozí účet",
  sourceId: "Záznam v kontaktech",
};
const lines: Record<string, string> = {
  name: "Název",
  description: "Popis",
  quantity: "Množství",
  unit: "Jednotka",
  priceHalere: "Cena za jednotku",
  vatRate: "Sazba DPH",
  position: "Pořadí",
  sourceId: "Odkaz do ceníku",
};
const choices: Record<string, Record<string, string>> = {
  paymentMethod: { bank: "Převodem", cash: "Hotově" },
  "supplier.vatStatus": {
    payer: "Plátce DPH",
    nonpayer: "Neplátce DPH",
    identified: "Identifikovaná osoba",
  },
  "appearance.template": templateLabels,
  "appearance.color": colorLabels,
  "appearance.qrPayment": { true: "Zapnuto", false: "Vypnuto" },
};

function label({ field, before, after }: Change) {
  const [group, index, key] = field.split(".");
  if ((group === "items" || group === "removedItems") && key) {
    if (key === "name" && !before) return "Přidaná položka " + index;
    if (key === "name" && !after) return "Odebraná položka " + index;
    return "Položka " + index + " · " + lines[key];
  }
  if ((group === "customer" || group === "supplier") && index) {
    const party = group === "customer" ? "Odběratel" : "Dodavatel";
    return index === "name" ? party : party + " · " + contacts[index];
  }
  return fields[field] ?? field;
}

function display(field: string, value: string, previous: boolean, labels?: Record<string, string>) {
  if (field === "appearance.logoId")
    return value ? (previous ? "Původní logo" : "Nové logo") : "Bez loga";
  if (field === "appearance.stampId")
    return value ? (previous ? "Původní obrázek" : "Nový obrázek") : "Bez razítka a podpisu";
  if (field.endsWith(".sourceId"))
    return value ? (previous ? "Původní záznam" : "Nový záznam") : "Bez vazby";
  if (field === "bankAccountOverride" && !value) return "Podle dodavatele";
  if (field === "appearance.template" && !value) return "Původní šablona";
  if (!value) return "—";
  if (["bankAccount", "bankAccountOverride", "supplier.bankAccount"].includes(field))
    return accountLabel(value, labels);
  if (field.endsWith("Halere")) return money(Number(value));
  if (field.endsWith("Date")) return date(value);
  if (field.endsWith(".quantity")) return value.replace(".", ",");
  if (field.endsWith(".vatRate")) return value + " %";
  return choices[field]?.[value] ?? value;
}

// A whole new or removed line reads better as one entry than as six empty
// cells. Individual field edits on existing lines stay directly comparable.
function summarizeLine(parts: Change[], side: "before" | "after") {
  const line = Object.fromEntries(parts.map((part) => [part.field.split(".")[2], part[side]]));
  const quantity = line.quantity.replace(".", ",") + (line.unit ? " " + line.unit : "");
  const vat = line.vatRate === "0" ? "" : " · DPH " + line.vatRate + " %";
  return [line.name, line.description, quantity + " × " + money(Number(line.priceHalere)) + vat]
    .filter(Boolean)
    .join("\n");
}

export function visibleChanges(changes: Change[], labels?: Record<string, string>) {
  // Avoid repeating the very same amount for invoices without VAT.
  const gross = changes.find((change) => change.field === "totals.grossHalere");
  const wholeLines = new Map<string, Change[]>();
  for (const change of changes) {
    const [group, index, key] = change.field.split(".");
    if (group !== "items" && group !== "removedItems") continue;
    const prefix = group + "." + index;
    if (key === "name" && (!change.before || !change.after)) wholeLines.set(prefix, []);
    wholeLines.get(prefix)?.push(change);
  }
  const result = [];
  for (const change of changes) {
    if (
      change.field === "totals.netHalere" &&
      gross &&
      change.before === gross.before &&
      change.after === gross.after
    )
      continue;
    const line = wholeLines.get(change.field.slice(0, change.field.lastIndexOf(".")));
    if (line && change !== line[0]) continue;
    result.push({
      field: change.field,
      label: label(change),
      item: change.field.endsWith(".name") ? undefined : change.itemName,
      before:
        line && change.before
          ? summarizeLine(line, "before")
          : display(change.field, change.before, true, labels),
      after:
        line && change.after
          ? summarizeLine(line, "after")
          : display(change.field, change.after, false, labels),
    });
  }
  return result;
}

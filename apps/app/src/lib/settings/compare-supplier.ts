import { formatInvoiceNumber, type SupplierSettings } from "@cinkbot/core/supplier";
import { compareFields } from "../directory/changes.ts";
import { displayValue, fieldLabels } from "../invoices/source-changes.ts";

// Keep related settings together. Choosing a different default account also changes
// the list of other accounts, and a VAT mode can require a particular VAT ID.
function fields({
  organizationId: _id,
  version: _version,
  appearance: _appearance,
  vatStatus,
  dic,
  bankAccount,
  additionalBankAccounts,
  numberFormat,
  numberDigits,
  numberPrefix,
  numberSeparator,
  ...other
}: SupplierSettings) {
  return {
    ...other,
    vat: { vatStatus, dic },
    accounts: { bankAccount, additionalBankAccounts },
    series: { numberFormat, numberDigits, numberPrefix, numberSeparator },
  };
}

const labels: Record<string, string> = {
  ...fieldLabels,
  vat: "Režim DPH a DIČ",
  accounts: "Bankovní účty",
  series: "Formát čísla faktury",
  nextNumber: "Další pořadové číslo",
  variableSymbol: "Variabilní symbol",
  dueDays: "Splatnost ve dnech",
  defaultPaymentMethod: "Způsob platby",
  defaultUnit: "Jednotka",
  defaultIntro: "Úvodní text",
  emailSubject: "Předmět e-mailu s fakturou",
  emailTemplate: "Text e-mailu s fakturou",
  reminderSubject: "Předmět upomínky",
  reminderTemplate: "Text upomínky",
};

export function compareSupplier(
  saved: SupplierSettings,
  local: SupplierSettings,
  latest: SupplierSettings,
  year: number,
  accept: (draft: SupplierSettings) => void
) {
  if (
    latest.organizationId !== saved.organizationId ||
    local.organizationId !== saved.organizationId
  )
    throw new Error("Cannot compare different billing profiles.");
  return compareFields(
    fields(saved),
    fields(local),
    fields(latest),
    (key) => labels[key],
    ({ vat, accounts, series, ...other }) => {
      accept({ ...latest, ...other, ...vat, ...accounts, ...series });
    },
    (key, values) => {
      switch (key) {
        case "vat":
          return [displayValue("vatStatus", values.vat.vatStatus), values.vat.dic]
            .filter(Boolean)
            .join(" · ");
        case "accounts":
          return [
            "Výchozí účet " + (values.accounts.bankAccount || "není zadaný"),
            ...values.accounts.additionalBankAccounts,
          ].join("\n");
        case "series":
          return formatInvoiceNumber({ ...values.series, nextNumber: 1 }, year);
        case "variableSymbol":
          return values.variableSymbol ? "Ano" : "Ne";
        case "defaultPaymentMethod":
          return values.defaultPaymentMethod === "bank" ? "Převodem" : "Hotově";
        default:
          return String(values[key]);
      }
    }
  );
}

import { formatInvoiceNumber, type SupplierSettings } from "@cinkbot/core/supplier";
import { compareFields } from "../directory/changes.ts";
import { accountLabel } from "../account-label.ts";
import { displayValue, fieldLabels } from "../invoices/source-changes.ts";

// Keep related settings together. Choosing a different default account also changes
// the list of other accounts, and a VAT mode can require a particular VAT ID.
function fields({
  organizationId: _id,
  version: _version,
  seriesYear,
  nextNumber,
  appearance: _appearance,
  vatStatus,
  dic,
  bankAccount,
  additionalBankAccounts,
  bankAccountLabels,
  numberFormat,
  numberDigits,
  numberPrefix,
  numberSeparator,
  ...other
}: SupplierSettings) {
  return {
    ...other,
    counter: { year: seriesYear, value: nextNumber },
    vat: { vatStatus, dic },
    accounts: { bankAccount, additionalBankAccounts, bankAccountLabels },
    series: { numberFormat, numberDigits, numberPrefix, numberSeparator },
  };
}

const labels: Record<string, string> = {
  ...fieldLabels,
  vat: "Režim DPH a DIČ",
  accounts: "Bankovní účty",
  series: "Formát čísla faktury",
  counter: "Další pořadové číslo",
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
  accept: (draft: SupplierSettings) => void
) {
  if (
    latest.organizationId !== saved.organizationId ||
    local.organizationId !== saved.organizationId
  )
    throw new Error("Cannot compare different billing profiles.");
  return compareFields(
    fields(saved),
    // An edited old-year number no longer applies. Keep changes to other fields.
    fields(
      local.seriesYear === latest.seriesYear ? local : { ...local, nextNumber: saved.nextNumber }
    ),
    fields(latest),
    (key) => labels[key],
    ({ vat, accounts, series, counter, ...other }) => {
      // A choice for December cannot change January's counter.
      const nextNumber = counter.year === latest.seriesYear ? counter.value : latest.nextNumber;
      accept({ ...latest, ...other, ...vat, ...accounts, ...series, nextNumber });
    },
    (key, values) => {
      switch (key) {
        case "vat":
          return [displayValue("vatStatus", values.vat.vatStatus), values.vat.dic]
            .filter(Boolean)
            .join(" · ");
        case "accounts":
          return [
            "Výchozí účet " +
              (accountLabel(values.accounts.bankAccount, values.accounts.bankAccountLabels) ||
                "není zadaný"),
            ...values.accounts.additionalBankAccounts.map((account) =>
              accountLabel(account, values.accounts.bankAccountLabels)
            ),
          ].join("\n");
        case "series":
          return formatInvoiceNumber({ ...values.series, nextNumber: 1 }, values.counter.year);
        case "counter":
          return values.counter.year + " · " + values.counter.value;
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

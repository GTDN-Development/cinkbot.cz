import type { BankEntry } from "@cinkbot/core/bank";
import { money } from "./format.ts";

const reasons = {
  missing_symbol: "Chybí variabilní symbol",
  unknown_symbol: "Variabilní symbol neodpovídá žádné faktuře",
  ambiguous: "Stejný variabilní symbol má více faktur",
  account: "Jiný účet než na faktuře",
  cash: "Faktura je vystavená na hotovost",
  date: "Platba před vystavením faktury",
  settled: "Na faktuře už není co doplatit",
  partial: "Nižší částka než zbývá uhradit",
  overpayment: "Vyšší částka než zbývá uhradit",
} satisfies Record<NonNullable<BankEntry["reason"]>, string>;

export function discrepancyLabel(row: BankEntry) {
  if (row.expectedHalere !== null) {
    const difference = row.amountHalere - row.expectedHalere;
    return (
      "Očekáváno " +
      money(row.expectedHalere) +
      (difference < 0 ? " · Chybělo " : " · Navíc ") +
      money(Math.abs(difference))
    );
  }
  return row.reason ? reasons[row.reason] : "";
}

export const states = {
  pending: "Ke kontrole",
  matched: "Spárováno",
  ignored: "Vyřazeno",
  reversed: "Úhrada zrušena",
} satisfies Record<BankEntry["status"], string>;

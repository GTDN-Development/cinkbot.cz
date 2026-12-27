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
  possible_duplicate: "Možná duplicita. Před spárováním zkontrolujte historii úhrad faktury.",
  own_transfer: "Převod mezi vlastními účty. Pokud nejde o úhradu faktury, platbu vyřaďte.",
  reopened: "Původní spárování bylo zrušeno.",
  manual: "Automatické párování bylo při přijetí vypnuté.",
} satisfies Record<NonNullable<BankEntry["reason"]>, string>;

export function discrepancyLabel(
  row: Pick<BankEntry, "amountHalere" | "expectedHalere" | "reason">
) {
  if (row.expectedHalere !== null && (row.reason === "partial" || row.reason === "overpayment")) {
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

export function transactionId(row: BankEntry) {
  // The account prefix scopes the storage key. Show only the original bank reference.
  return row.source === "test"
    ? row.externalId
    : row.externalId.slice(row.externalId.indexOf(":") + 1);
}

export const states = {
  pending: "Ke kontrole",
  matched: "Spárováno",
  ignored: "Vyřazeno",
  reversed: "Úhrada zrušena",
} satisfies Record<BankEntry["status"], string>;

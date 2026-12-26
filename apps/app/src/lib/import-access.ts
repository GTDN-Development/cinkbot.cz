// These hints are only shown to issuers. Preview also requires invoice:write.
export const importReads = {
  "invoice:read": {
    name: "faktur a exportů",
    check: "Náhled před importem, kontrola duplicit, detail a export faktur",
    tools: "preview_invoice_import, list_invoices, read_invoice, export_invoices",
  },
  "invoice:payments:read": {
    name: "úhrad",
    check: "Porovnání částek a dat jednotlivých úhrad",
    tools: "list_invoice_payments",
  },
  "dashboard:read": {
    name: "přehledu",
    check: "Volitelný souhrn faktur, úhrad a dlužných částek za celý profil",
    tools: "read_dashboard",
  },
};
export type ImportRead = keyof typeof importReads;
const scopesForReview = Object.keys(importReads) as ImportRead[];

// Issuing is deliberately independent of reading. Never add scopes implicitly.
export function missingImportReads(scopes: readonly string[]) {
  return scopes.includes("invoice:write")
    ? scopesForReview.filter((scope) => !scopes.includes(scope))
    : [];
}

export const labels = {
  overview: "Přehled",
  invoices: "Přehled faktur",
  recurring: "Pravidelné faktury",
  customers: "Klienti",
  catalog: "Ceník",
  supplier: "Fakturační údaje",
  bank: "Banka a platby",
  team: "Tým a přístupy",
  account: "Osobní účet",
  integrations: "Propojené aplikace",
} as const;

export type View = keyof typeof labels;

export function viewHref(id: string, view: View) {
  return "/?" + new URLSearchParams({ business: id, view });
}

export function resolveView(value: string | null, owner: boolean): View {
  if (!value || !Object.hasOwn(labels, value)) return owner ? "supplier" : "team";
  if (!owner && (value === "supplier" || value === "bank")) return "team";
  return value as View;
}

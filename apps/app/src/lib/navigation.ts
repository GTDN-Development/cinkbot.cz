export const labels = {
  overview: "Přehled",
  setup: "Nastavení fakturace",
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

const paths = {
  overview: "",
  setup: "/zacit",
  invoices: "/faktury",
  recurring: "/faktury/pravidelne",
  customers: "/klienti",
  catalog: "/cenik",
  supplier: "/nastaveni/fakturacni-udaje",
  bank: "/nastaveni/banka",
  team: "/nastaveni/tym",
  account: "/nastaveni/ucet",
  integrations: "/nastaveni/propojene-aplikace",
} satisfies Record<View, string>;

export function viewHref(slug: string, view: View) {
  return "/p/" + encodeURIComponent(slug) + paths[view];
}

export function invoiceHref(slug: string, id: string, mode?: "edit" | "copy") {
  const suffix = mode === "edit" ? "/upravit" : mode === "copy" ? "/kopie" : "";
  return viewHref(slug, "invoices") + "/" + encodeURIComponent(id) + suffix;
}

export function routeView(routeId: string | null) {
  if (routeId?.startsWith("/p/[slug]/faktury/") && routeId !== "/p/[slug]/faktury/pravidelne")
    return "invoices";
  return (Object.keys(paths) as View[]).find((view) => routeId === "/p/[slug]" + paths[view]);
}

export function resolveView(value: string | null, owner: boolean): View {
  if (!value || !Object.hasOwn(labels, value)) return owner ? "supplier" : "team";
  if (!owner && (value === "supplier" || value === "bank" || value === "setup")) return "team";
  return value as View;
}

export const labels = {
  overview: "Přehled",
  notifications: "Upozornění",
  setup: "Nastavení fakturace",
  invoices: "Přehled faktur",
  recurring: "Pravidelné faktury",
  matching: "Historie plateb",
  customers: "Kontakty",
  catalog: "Ceník",
  supplier: "Fakturační profil",
  defaults: "Fakturace a číslování",
  appearance: "Vzhled faktur",
  bank: "Banka a platby",
  accounting: "Daně a účetnictví",
  team: "Tým a přístupy",
  account: "Osobní účet",
  integrations: "Moje propojení",
} as const;

export type View = keyof typeof labels;

export function viewLabel(view: View, owner: boolean) {
  return view === "team" && !owner ? "Váš přístup" : labels[view];
}

export const supplierViews = ["supplier", "defaults", "appearance", "bank"] as const;
export type SupplierView = (typeof supplierViews)[number];

const paths = {
  overview: "",
  notifications: "/upozorneni",
  setup: "/zacit",
  invoices: "/faktury",
  recurring: "/faktury/pravidelne",
  matching: "/faktury/parovani",
  customers: "/kontakty",
  catalog: "/cenik",
  supplier: "/nastaveni/fakturacni-udaje",
  defaults: "/nastaveni/faktury",
  appearance: "/nastaveni/vzhled-faktur",
  bank: "/nastaveni/banka",
  accounting: "/nastaveni/dane-a-ucetnictvi",
  team: "/nastaveni/tym",
  account: "/nastaveni/ucet",
  integrations: "/nastaveni/propojene-aplikace",
} satisfies Record<View, string>;

export function viewRouteId(view: View) {
  return "/p/[slug]" + paths[view];
}

export function viewHref(slug: string, view: View) {
  return "/p/" + encodeURIComponent(slug) + paths[view];
}

export function businessAvatarUrl(avatarId: string | null) {
  return avatarId ? "/profil/firma/" + avatarId : null;
}

export function isSettingsView(view: View) {
  return paths[view].startsWith("/nastaveni/");
}

export function customerHref(slug: string, id: string) {
  return viewHref(slug, "customers") + "/" + encodeURIComponent(id);
}

export function invoiceHref(slug: string, id: string, mode?: "edit" | "copy") {
  const suffix = mode === "edit" ? "/upravit" : mode === "copy" ? "/kopie" : "";
  return viewHref(slug, "invoices") + "/" + encodeURIComponent(id) + suffix;
}

export function recurringHref(slug: string, id: string, mode?: "edit" | "copy") {
  const suffix = mode === "edit" ? "/upravit" : mode === "copy" ? "/kopie" : "";
  return viewHref(slug, "recurring") + "/" + encodeURIComponent(id) + suffix;
}

export function routeView(routeId: string | null) {
  if (routeId === "/p/[slug]/potvrzeni/[id]") return "integrations";
  if (routeId === "/p/[slug]/profil") return "account";
  if (routeId === "/p/[slug]/faktury/parovani") return "matching";
  if (routeId?.startsWith("/p/[slug]/faktury/pravidelne/")) return "recurring";
  if (routeId === "/p/[slug]/kontakty/[id]") return "customers";
  if (routeId?.startsWith("/p/[slug]/faktury/") && routeId !== "/p/[slug]/faktury/pravidelne")
    return "invoices";
  return (Object.keys(paths) as View[]).find((view) => routeId === viewRouteId(view));
}

export function resolveView(value: string | null, owner: boolean): View {
  if (!value || !Object.hasOwn(labels, value)) return owner ? "supplier" : "team";
  if (!owner && [...supplierViews, "accounting", "matching", "setup"].includes(value))
    return "team";
  return value as View;
}

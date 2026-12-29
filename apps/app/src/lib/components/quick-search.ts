import {
  ArrowRight,
  Bell,
  Building2,
  Calculator,
  CalendarClock,
  CircleAlert,
  CircleCheck,
  Clock,
  ContactRound,
  FilePenLine,
  FilePlus2,
  FileText,
  Landmark,
  LayoutDashboard,
  ListPlus,
  Palette,
  Plug,
  Repeat2,
  Settings2,
  Tags,
  UserPlus,
  UserRound,
  UsersRound,
  Wallet,
} from "@lucide/svelte";
import type { Customer } from "@cinkbot/core/directory";
import type { searchDirectory } from "../directory.remote.ts";
import { groups as invoiceStatuses } from "../invoices/list-filters.ts";
import {
  customerHref,
  invoiceHref,
  isSettingsView,
  recurringHref,
  resolveView,
  viewHref,
  viewLabel,
  type View,
} from "../navigation.ts";
import { preferredViewHref } from "../page-size.ts";
import { settingsSections } from "../settings/sections.ts";
import type { WorkspaceData } from "../workspace.ts";

export type SearchHits = Awaited<ReturnType<typeof searchDirectory>>;
type SearchUrl = Pick<URL, "pathname" | "search">;
type Link = {
  label: string;
  detail?: string;
  href: string;
  icon: typeof FileText;
  inPlace?: boolean;
};
type Group = { heading: string; items: Link[] };

const icons = {
  overview: LayoutDashboard,
  invoices: FileText,
  recurring: CalendarClock,
  customers: ContactRound,
  catalog: Tags,
  notifications: Bell,
  matching: Wallet,
  supplier: Building2,
  defaults: Settings2,
  appearance: Palette,
  bank: Landmark,
  accounting: Calculator,
  team: UsersRound,
  integrations: Plug,
  account: UserRound,
} satisfies Record<Exclude<View, "setup">, typeof FileText>;

function normalize(value: string) {
  return value
    .normalize("NFD")
    .replace(/\p{M}/gu, "")
    .toLowerCase()
    .replace(/\be-?mail/g, "mail")
    .trim();
}

function withParam(href: string, name: string, value: string) {
  const [path, search] = href.split("?");
  const params = new URLSearchParams(search);
  params.set(name, value);
  return path + "?" + params;
}

// Opening an editor from its own list should keep filters and pagination
// without adding a copy of the list to browser history.
function directoryAction(
  data: WorkspaceData,
  url: SearchUrl,
  view: "customers" | "catalog",
  record?: string
) {
  const path = viewHref(data.profile.slug, view);
  const inPlace = url.pathname === path;
  const params = new URLSearchParams(
    inPlace ? url.search : preferredViewHref(data, view).split("?")[1]
  );
  params.delete("record");
  params.delete("create");
  if (record) params.set("record", record);
  else params.set("create", "1");
  return { href: path + "?" + params, inPlace };
}

export function shortcuts(
  data: WorkspaceData,
  url: SearchUrl,
  query: string,
  contact?: Pick<Customer, "id" | "name" | "archived">
): Group[] {
  const { profile, bankMatching } = data;
  const owner = profile.role === "owner";
  const { slug } = profile;
  const term = normalize(query);
  const words = term.split(/\s+/);
  const matches = (text: string) => {
    // Match word beginnings in any order. "Nová" should not find "daňová evidence".
    const terms = normalize(text).split(/\s+/);
    return words.every((word) => terms.some((term) => term.startsWith(word)));
  };

  const pages: Link[] = [];
  const settings: Link[] = [];
  const actions: Link[] = [];
  const keywords: Partial<Record<View, string>> = {
    invoices: "faktura faktury doklady štítky",
    customers: "odběratel odběratelé adresář zákazník",
    appearance: "logo razítko podpis QR platba barva faktury šablona faktury",
    defaults: "nastavení faktur",
    team: "uživatelé a oprávnění účetní",
    notifications: "ranní souhrn nepřečtené" + (bankMatching ? " nespárované platby" : ""),
    matching: "párování plateb příchozí platby bankovní platby transakce",
    bank: "bankovní účet" + (bankMatching ? " avíza párování plateb automatické párování" : ""),
    integrations: "propojené aplikace integrace MCP WebMCP OAuth agent",
    account: "můj profil heslo fotka",
  };

  for (const view of Object.keys(icons) as (keyof typeof icons)[]) {
    if (view === "matching" && !bankMatching) continue;
    if (resolveView(view, owner) !== view) continue;
    const label = viewLabel(view, owner);
    const icon = icons[view];
    const section = isSettingsView(view);
    const targets =
      term.length >= 2 && !"nastaveni".startsWith(term)
        ? settingsSections(view).filter(({ label, keywords }) =>
            matches("Nastavení " + label + " " + keywords)
          )
        : [];
    if (targets.length) {
      for (const target of targets) {
        settings.push({
          label: target.label,
          detail: label,
          icon,
          href: viewHref(slug, view) + "#" + target.id,
        });
      }
    } else if (matches([section ? "Nastavení" : "", label, keywords[view]].join(" "))) {
      (section ? settings : pages).push({ label, icon, href: preferredViewHref(data, view) });
    }
  }

  if (term.length >= 2 && !"faktury".startsWith(term)) {
    for (const [status, icon] of [
      ["draft", FilePenLine],
      ["issued", FileText],
      ["unpaid", Clock],
      ["overdue", CircleAlert],
      ["paid", CircleCheck],
    ] as const) {
      const label = invoiceStatuses[status];
      if (matches(label + " faktury")) {
        pages.push({
          label,
          icon,
          detail: "Faktury",
          href: withParam(preferredViewHref(data, "invoices"), "status", status),
        });
      }
    }
  }

  if (profile.role !== "accountant") {
    const customer = contact && !contact.archived ? contact : undefined;
    // Navigating to the editor's own route cannot reset an unsaved document.
    const href = invoiceHref(slug, "nova");
    if (url.pathname !== href && matches("Nová faktura vytvořit vystavit přidat fakturu")) {
      actions.push({
        label: "Nová faktura",
        detail: customer?.name,
        icon: FilePlus2,
        href: customer ? withParam(href, "customer", customer.id) : href,
      });
    }
    if (matches("Nový kontakt přidat vytvořit odběratele zákazníka")) {
      actions.push({
        label: "Nový kontakt",
        icon: UserPlus,
        ...directoryAction(data, url, "customers"),
      });
    }
    if (matches("Nová položka ceníku přidat vytvořit položku službu zboží")) {
      actions.push({
        label: "Nová položka ceníku",
        icon: ListPlus,
        ...directoryAction(data, url, "catalog"),
      });
    }
    const recurring = recurringHref(slug, "nova");
    if (
      term &&
      url.pathname !== recurring &&
      matches("Nová pravidelná faktura vytvořit pravidelnou fakturu")
    ) {
      actions.push({
        label: "Nová pravidelná faktura",
        icon: Repeat2,
        href: recurring,
      });
    }
  }

  const create = { heading: "Rychlé akce", items: actions };
  const navigate = { heading: "Přejít na", items: pages };
  const preferences = { heading: "Nastavení", items: settings };
  // "Kontakt" goes to the address book. "Nový kontakt" goes directly to the editor.
  return (term ? [navigate, create, preferences] : [create, navigate, preferences]).filter(
    (group) => group.items.length
  );
}

// Fetch one extra record per type to distinguish a full group from a truncated one.
export const resultLimit = 4;
export function records(
  data: WorkspaceData,
  url: SearchUrl,
  query: string,
  hits: SearchHits
): Group[] {
  const { slug } = data.profile;
  // Show a named contact or product ahead of invoices that only mention it.
  // Keep the server’s document ordering, including credit notes and exact numbers.
  const term = normalize(query);
  const direct = (hit: SearchHits[number]) =>
    normalize(hit.view === "invoices" ? (hit.number ?? "") : hit.name).includes(term);
  const preferred = hits.find(direct)?.view;
  const groups: Group[] = [];
  for (const [view, heading, more] of [
    ["invoices", "Faktury", "Všechny nalezené faktury"],
    ["customers", "Kontakty", "Všechny nalezené kontakty"],
    ["catalog", "Ceník", "Všechny nalezené položky"],
  ] as const) {
    const matches = hits.filter((hit) => hit.view === view);
    if (!matches.length) continue;
    if (view !== "invoices") matches.sort((a, b) => Number(direct(b)) - Number(direct(a)));
    const items: Link[] = matches.slice(0, resultLimit).map(({ id, name, detail }) => ({
      label: name,
      detail,
      icon: icons[view],
      ...(view === "catalog"
        ? directoryAction(data, url, view, id)
        : { href: view === "invoices" ? invoiceHref(slug, id) : customerHref(slug, id) }),
    }));
    if (matches.length > resultLimit) {
      items.push({
        label: more,
        icon: ArrowRight,
        href: withParam(preferredViewHref(data, view), "search", query.trim()),
      });
    }
    if (view === preferred) groups.unshift({ heading, items });
    else groups.push({ heading, items });
  }
  return groups;
}

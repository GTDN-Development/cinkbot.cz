import { accountLabel } from "../account-label.ts";
import {
  applyRefresh,
  draftSnapshot,
  previewRefresh,
  type InvoiceInput,
  type InvoiceSources,
} from "@cinkbot/core/invoice";
import { money } from "./format.ts";
import { isBlankLine } from "./line.ts";

type Sources = InvoiceSources & Pick<InvoiceInput, "supplier">;
type Snapshot = Parameters<typeof previewRefresh>[0];
type Difference = ReturnType<typeof previewRefresh>;
type Group = {
  key: string;
  title: string;
  current: Snapshot;
  latest: Snapshot;
  required: boolean;
  locked: boolean;
  diff: Difference;
};

export const fieldLabels: Record<string, string> = {
  name: "Název",
  ico: "IČO",
  dic: "DIČ",
  subtitle: "Doplňující údaj",
  street: "Ulice a číslo",
  postalCode: "PSČ",
  city: "Obec",
  registry: "Zápis v rejstříku",
  email: "E-mail",
  phone: "Telefon",
  bankAccount: "Výchozí bankovní účet",
  vatStatus: "Režim DPH",
  description: "Podrobnosti",
  unit: "Jednotka",
  priceHalere: "Cena za jednotku",
};

export function displayValue(
  field: string,
  value: string | number,
  labels?: Record<string, string>
) {
  if (typeof value === "number") return money(value);
  if (field === "bankAccount" && value) return accountLabel(value, labels);
  if (field === "vatStatus")
    return value === "payer"
      ? "Plátce DPH"
      : value === "identified"
        ? "Identifikovaná osoba"
        : "Neplátce DPH";
  return value || "Nevyplněno";
}

export function compareSources(
  draft: InvoiceInput,
  saved: InvoiceInput | null,
  sources: Sources,
  manual = false
) {
  const groups: Group[] = [];
  const warnings: { text: string; lineId?: string }[] = [];

  function compare(
    key: string,
    title: string,
    current: Snapshot,
    latest: Snapshot,
    required: boolean
  ) {
    if (current.sourceVersion > latest.sourceVersion) return;
    if (current.sourceVersion === latest.sourceVersion) {
      // A manual comparison can revisit fields kept in an earlier partial update.
      // A partial refresh can leave a draft with the latest supplier version
      // but the old VAT status. Keep that difference visible on reopen.
      if (
        !manual &&
        !(
          current.kind === "supplier" &&
          latest.kind === "supplier" &&
          current.fields.vatStatus !== latest.fields.vatStatus
        )
      )
        return;
      required = false;
    }
    const diff = previewRefresh(current, latest);
    // Unrelated changes (e.g. invoice numbering) need no action. A new catalog
    // link, however, must always reference the version the user just reviewed.
    if (!diff.changes.length && !(current.kind === "catalog" && required)) return;
    // A linked item must reference the version the user reviewed. The agreed
    // price and other invoice fields remain editable even on a new document.
    const locked = required && current.kind !== "catalog";
    groups.push({ key, title, current, latest, required, locked, diff });
  }

  compare(
    "supplier",
    "Dodavatel",
    draft.supplier,
    sources.supplier,
    saved?.supplier.sourceVersion !== draft.supplier.sourceVersion
  );

  const buyer = draft.customer;
  if (buyer) {
    const required =
      saved?.customer?.sourceId !== buyer.sourceId ||
      saved.customer.sourceVersion !== buyer.sourceVersion;
    if (sources.customer?.sourceId === buyer.sourceId) {
      compare("customer", "Odběratel", buyer, sources.customer, required);
    } else if (required) {
      warnings.push({
        text: "Odběratel už není dostupný. Vyberte jiného nebo ho obnovte z archivu.",
      });
    }
  }

  const catalog = new Map(sources.catalog.map((source) => [source.sourceId, source]));
  const savedLines = new Map(saved?.items.map((line) => [line.id, line]));
  draft.items.forEach((line, index) => {
    const { id, sourceId, sourceVersion, name, description, unit, priceHalere } = line;
    if (!sourceId || !sourceVersion) return;
    const title = "Položka " + (index + 1);
    const before = savedLines.get(id);
    const required = before?.sourceId !== sourceId || before.sourceVersion !== sourceVersion;
    const latest = catalog.get(sourceId);
    if (!latest) {
      if (required) warnings.push({ text: title + " už není v aktivním ceníku.", lineId: id });
      return;
    }
    if (latest.sourceVersion < sourceVersion || (!manual && latest.sourceVersion === sourceVersion))
      return;
    const current = draftSnapshot.safeParse({
      kind: "catalog",
      organizationId: draft.organizationId,
      sourceId,
      sourceVersion,
      fields: { name, description, unit, priceHalere },
    });
    if (current.success) compare(id, title + " · " + name, current.data, latest, required);
    else
      warnings.push({
        text: title + " nejde porovnat s ceníkem. Zkontrolujte název, jednotku a cenu.",
        lineId: id,
      });
  });
  return { groups, warnings };
}

// Validate the whole selection first. An invalid VAT mode / VAT ID combination
// must leave every part of the working invoice unchanged.
export function mergeSources(
  draft: InvoiceInput,
  groups: Group[],
  selected: Record<string, boolean>,
  defaultUnit: string
) {
  const next = { ...draft, items: draft.items.map((item) => ({ ...item })) };
  for (const { key, current, latest, diff, required, locked } of groups) {
    const changes = diff.changes.filter((change) => locked || selected[key + "-" + change.field]);
    if (!required && !changes.length) continue;
    const applied = applyRefresh(current, latest, { ...diff, changes });
    if (applied.kind === "customer") next.customer = applied;
    else if (applied.kind === "supplier") {
      const wasPayer = draft.supplier.fields.vatStatus === "payer";
      const payer = applied.fields.vatStatus === "payer";
      if (payer !== wasPayer) {
        next.taxDate = payer ? draft.issueDate : "";
        for (const item of next.items) {
          if (!payer) item.vatRate = 0;
          else if (isBlankLine(item, defaultUnit)) item.vatRate = 21;
        }
      }
      next.supplier = applied;
    } else {
      const item = next.items.find((line) => line.id === key);
      if (!item || item.sourceId !== applied.sourceId) throw new RangeError("Stale invoice line.");
      for (const { field } of changes) {
        Object.assign(item, { [field]: applied.fields[field as keyof typeof applied.fields] });
      }
      item.sourceVersion = latest.sourceVersion;
    }
  }
  return next;
}

import type { Invoice, InvoiceDetail } from "./invoice.ts";

type Change = InvoiceDetail["events"][number]["changes"][number];
type Value = string | number | boolean | null | undefined;

const contact = ["name", "ico", "dic", "street", "city", "postalCode", "email", "phone"] as const;
const supplier = [...contact, "subtitle", "registry", "vatStatus", "bankAccount"] as const;
const lineFields = ["name", "description", "quantity", "unit", "priceHalere", "vatRate"] as const;

// Compare the copies that belong to the two revisions. Never fetch the current
// directory or report a source version bump as a change to the document.
export function invoiceChanges(before: Invoice, after: Invoice): Change[] {
  const changes: Change[] = [];
  function compare(field: string, previous: Value, next: Value, itemName?: string) {
    const from = String(previous ?? "");
    const to = String(next ?? "");
    if (from === to) return;
    changes.push({ field, before: from, after: to, ...(itemName ? { itemName } : {}) });
  }

  for (const field of ["grossHalere", "netHalere", "vatHalere"] as const) {
    compare("totals." + field, before.totals[field], after.totals[field]);
  }
  for (const field of [
    "number",
    "variableSymbol",
    "issueDate",
    "dueDate",
    "taxDate",
    "paymentMethod",
    "orderNumber",
    "intro",
    "note",
  ] as const) {
    compare(field, before[field], after[field]);
  }
  const account = (invoice: Invoice) =>
    invoice.bankAccountOverride ?? invoice.supplier.fields.bankAccount;
  compare("bankAccount", account(before), account(after));
  if (account(before) === account(after)) {
    compare("bankAccountOverride", before.bankAccountOverride, after.bankAccountOverride);
  }

  for (const field of contact) {
    compare("customer." + field, before.customer?.fields[field], after.customer?.fields[field]);
  }
  if (before.customer?.fields.name === after.customer?.fields.name) {
    compare("customer.sourceId", before.customer?.sourceId, after.customer?.sourceId);
  }
  for (const field of supplier) {
    if (field === "bankAccount" && !before.bankAccountOverride && !after.bankAccountOverride)
      continue;
    compare("supplier." + field, before.supplier.fields[field], after.supplier.fields[field]);
  }
  for (const field of ["template", "color", "qrPayment", "logoId", "stampId"] as const) {
    compare("appearance." + field, before.appearance?.[field], after.appearance?.[field]);
  }

  // Match by line UUID, not position. Inserting a row shouldn't mark every
  // subsequent row as edited. Only report reordering among surviving lines.
  const oldLines = new Map(before.items.map((item, index) => [item.id, { item, index }]));
  const remaining = new Set(after.items.map((item) => item.id));
  const previousOrder = before.items.filter((item) => remaining.has(item.id));
  let nextExisting = 0;
  after.items.forEach((item, index) => {
    const old = oldLines.get(item.id);
    const prefix = "items." + (index + 1) + ".";
    if (old) {
      if (previousOrder[nextExisting].id !== item.id)
        compare(prefix + "position", old.index + 1, index + 1, item.name);
      nextExisting++;
    }
    for (const field of lineFields) {
      // The rendered quantity uses a comma regardless of the input separator.
      if (
        field === "quantity" &&
        old?.item.quantity.replace(".", ",") === item.quantity.replace(".", ",")
      )
        continue;
      compare(prefix + field, old?.item[field], item[field], item.name);
    }
    if (old && old.item.name === item.name)
      compare(prefix + "sourceId", old.item.sourceId, item.sourceId, item.name);
  });
  before.items.forEach((item, index) => {
    if (remaining.has(item.id)) return;
    // A replacement may occupy exactly the same position in the new revision.
    for (const field of lineFields) {
      compare("removedItems." + (index + 1) + "." + field, item[field], null, item.name);
    }
  });
  return changes;
}

import { createHash, randomUUID } from "node:crypto";
import { isDeepStrictEqual } from "node:util";
import {
  and,
  desc,
  eq,
  gt,
  inArray,
  isNotNull,
  isNull,
  lte,
  notExists,
  or,
  sql,
} from "drizzle-orm";
import { z } from "zod";
import {
  catalogItem,
  customer,
  invoice,
  invoiceChange,
  invoiceLockEvent,
  invoicePayment as payment,
  organization,
  recurringInvoice,
  supplierSettings,
  user,
} from "@cinkbot/db";
import {
  calculateDraftTotals,
  creditNoteInput,
  creditTitle,
  copyCatalogItem,
  copyCustomer,
  copySupplier,
  hasNegativeLines,
  invoiceBankAccount,
  invoiceBankAccounts,
  invoiceChanges,
  invoiceCorrection,
  invoiceDetail,
  invoiceInput,
  invoiceBlocker,
  invoiceBlockers,
  invoiceTextIssue,
  isXmlText,
  invoicePreviewInput,
  invoiceRecord,
  invoiceSettlement,
  invoiceSources,
  invoiceSourcesInput,
  invoiceWrite,
  type CreditNoteInput,
  type Invoice,
  type InvoiceInput,
} from "./invoice.ts";
import {
  businessInput,
  defineOperation,
  OperationError,
  type Actor,
  type Transaction,
} from "./operations.ts";
import { groupVatMarker } from "./directory.ts";
import { billingCorrection, invoiceImport, invoiceImportPreview } from "./invoice-import.ts";
import { invoicePayment } from "./invoice-payment.ts";
import {
  currentPaymentState,
  paymentHistory,
  paymentTotals,
  settlement,
} from "./invoice-payment-operations.ts";
import { assignedInvoiceTags, changeInvoiceTags } from "./invoice-tag-operations.ts";
import { creditContents, creditDetails } from "./invoice-credit-operations.ts";
import {
  bankAccountLabels,
  defaultSupplierSettings,
  formatInvoiceNumber,
  formatVariableSymbol,
  invoiceAppearance,
} from "./supplier.ts";
import { pragueToday, supplierForYear } from "./supplier-operations.ts";
import { foldInvoice } from "./search-queries.ts";
import { searchText, toRecord } from "./invoice-record.ts";

export { searchText, toRecord } from "./invoice-record.ts";
export {
  exportInvoices,
  invoicePeriod,
  listInvoices,
  listInvoiceRows,
} from "./invoice-list-operations.ts";

const recordKey = businessInput.extend({ id: z.uuid() });
type Key = z.output<typeof recordKey>;
type Context = {
  tx: Transaction;
  actor: Actor | { userId: string; surface: "scheduler" };
  business: { id: string; name: string };
};

function key({ organizationId, id }: Key) {
  return and(eq(invoice.organizationId, organizationId), eq(invoice.id, id));
}

// Only the dedicated numbering operation can change these two fields. Record
// the exact transition in its receipt so an unrelated correction cannot
// silently substitute a different number or VS in an archived document.
export function numberingReceipt(
  before: Invoice,
  after: Pick<Invoice, "number" | "variableSymbol">
) {
  return createHash("sha256")
    .update(
      JSON.stringify([
        "renumber",
        before.organizationId,
        before.id,
        before.version,
        before.number,
        before.variableSymbol,
        after.number,
        after.variableSymbol,
      ])
    )
    .digest("hex");
}

function storedRevision(
  latest: Invoice,
  version: number,
  previousInvoice: unknown,
  requestHash: string
) {
  const snapshot = invoiceRecord.safeParse(previousInvoice);
  if (
    !snapshot.success ||
    snapshot.data.version !== version ||
    snapshot.data.id !== latest.id ||
    snapshot.data.organizationId !== latest.organizationId ||
    snapshot.data.supplier.organizationId !== latest.organizationId ||
    snapshot.data.customer?.organizationId !== latest.organizationId ||
    snapshot.data.status !== "issued" ||
    !snapshot.data.number ||
    ((snapshot.data.number !== latest.number ||
      snapshot.data.variableSymbol !== latest.variableSymbol) &&
      numberingReceipt(snapshot.data, latest) !== requestHash) ||
    snapshot.data.issuedAt !== latest.issuedAt
  )
    throw new OperationError("not_found");
  return snapshot.data;
}

// Used only with an authorized operation or a previously approved delivery.
// The worker must fail if the requested revision is unavailable.
export async function getIssuedRevision(
  tx: Pick<Transaction, "select">,
  input: Key & { version?: number }
): Promise<Invoice> {
  const { invoice: selected } = await documentRevision(tx, input, "issued");
  return selected;
}

async function documentRevision(
  tx: Pick<Transaction, "select">,
  input: Key & { version?: number },
  mode: "issued" | "pdf"
) {
  const [row] = await tx.select().from(invoice).where(key(input));
  if (!row) throw new OperationError("not_found");
  if (!row.number && mode === "issued") throw new OperationError("conflict");
  if (
    input.version !== undefined &&
    (!row.number || input.version < 1 || input.version > row.version)
  )
    throw new OperationError("not_found");
  const latest = toRecord(row);
  if (input.version === undefined || input.version === latest.version)
    return { invoice: latest, latestVersion: latest.version };
  const corrections = await tx
    .select({
      version: invoiceChange.version,
      previousInvoice: invoiceChange.previousInvoice,
      requestHash: invoiceChange.requestHash,
    })
    .from(invoiceChange)
    .where(
      and(
        eq(invoiceChange.organizationId, input.organizationId),
        eq(invoiceChange.invoiceId, input.id),
        gt(invoiceChange.version, input.version),
        // The delivery worker reads outside a transaction. A correction that
        // committed after the first SELECT is newer than our starting point.
        lte(invoiceChange.version, latest.version),
        eq(invoiceChange.type, "corrected")
      )
    )
    .orderBy(desc(invoiceChange.version));
  let revision = latest;
  for (const change of corrections) {
    if (revision.version !== change.version) throw new OperationError("not_found");
    revision = storedRevision(
      revision,
      change.version - 1,
      change.previousInvoice,
      change.requestHash
    );
  }
  if (revision.version !== input.version) throw new OperationError("not_found");
  return { invoice: revision, latestVersion: latest.version };
}

type TimelineEntry = Pick<
  typeof invoiceChange.$inferSelect,
  "type" | "version" | "requestHash" | "previousInvoice" | "surface"
> & { at: string; name: string | null };

// Keep the full invoice and its payment totals on a single row even when there
// are many revisions. PostgreSQL encodes the timestamps as ISO strings in JSON.
const invoiceTimeline = sql<TimelineEntry[]>`(
  select coalesce(json_agg(json_build_object(
    'type', ${invoiceChange.type}, 'version', ${invoiceChange.version},
    'requestHash', ${invoiceChange.requestHash}, 'previousInvoice', ${invoiceChange.previousInvoice},
    'at', ${invoiceChange.at}, 'name', ${user.name}, 'surface', ${invoiceChange.surface}
  ) order by ${invoiceChange.version} desc), '[]'::json)
  from ${invoiceChange} left join ${user} on ${invoiceChange.userId} = ${user.id}
  where ${invoiceChange.organizationId} = ${invoice.organizationId}
    and ${invoiceChange.invoiceId} = ${invoice.id}
)`;

function eventActor(name: string | null, surface: string) {
  if (surface === "scheduler") return "Automaticky podle šablony";
  const channel = surface === "ui" ? "" : surface === "webmcp" ? "WebMCP" : surface.toUpperCase();
  return [name || "Uživatel", channel].filter(Boolean).join(" · ");
}

export const readInvoice = defineOperation({
  name: "read_invoice",
  description:
    "Read a draft or issued invoice with its history. Supply a version to read a specific issued revision.",
  permission: "invoice:read",
  kind: "read",
  input: recordKey.extend({ version: invoiceRecord.shape.version.optional() }),
  output: invoiceDetail,
  async run({ tx }, input) {
    return (await loadInvoiceDetail(tx, input)).detail;
  },
});

async function loadInvoiceDetail(
  tx: Transaction,
  input: Key & { version?: number },
  includeLabels = false
) {
  const payments = paymentTotals(tx, input.organizationId, eq(payment.invoiceId, input.id));
  const [result] = await tx
    .select({
      row: invoice,
      totals: payments.fields,
      tags: assignedInvoiceTags,
      timeline: invoiceTimeline,
      labels: includeLabels
        ? sql<Record<string, string> | null>`(
            select ${supplierSettings.bankAccountLabels} from ${supplierSettings}
            where ${supplierSettings.organizationId} = ${input.organizationId}
          )`
        : sql<null>`null`,
      source: {
        id: recurringInvoice.id,
        name: recurringInvoice.name,
        status: recurringInvoice.status,
      },
    })
    .from(invoice)
    .leftJoin(payments.source, eq(invoice.id, payments.source.invoiceId))
    .leftJoin(
      recurringInvoice,
      and(
        eq(recurringInvoice.organizationId, invoice.organizationId),
        eq(recurringInvoice.id, invoice.recurringId)
      )
    )
    .where(key(input));
  if (!result) throw new OperationError("not_found");
  const { row, totals, tags, timeline, source } = result;
  if (input.version !== undefined && (!row.number || input.version > row.version))
    throw new OperationError("not_found");
  // Work back from the latest revision. Only the requested document and a
  // field-level diff for each correction leave the operation.
  const latest = toRecord(row);
  let after = latest;
  let selected = input.version === undefined || input.version === latest.version ? latest : null;
  const events: z.output<typeof invoiceDetail>["events"] = timeline.map(
    ({ type, version, previousInvoice, requestHash, at, name, surface }) => {
      let changes: ReturnType<typeof invoiceChanges> = [];
      if (type === "corrected") {
        if (version !== after.version) throw new OperationError("not_found");
        const before = storedRevision(after, version - 1, previousInvoice, requestHash);
        changes = invoiceChanges(before, after);
        after = before;
        if (input.version === after.version) selected = after;
      }
      return {
        type,
        version,
        changes,
        at: new Date(at).toISOString(),
        actor: eventActor(name, surface),
      };
    }
  );
  if (!selected) throw new OperationError("not_found");
  if (row.lockVersion) {
    const locks = await tx
      .select({ lock: invoiceLockEvent, name: user.name })
      .from(invoiceLockEvent)
      .leftJoin(user, eq(invoiceLockEvent.userId, user.id))
      .where(
        and(
          eq(invoiceLockEvent.organizationId, input.organizationId),
          eq(invoiceLockEvent.invoiceId, input.id)
        )
      );
    for (const { lock, name } of locks) {
      events.push({
        type: lock.locked ? "locked" : "unlocked",
        version: lock.version,
        lockVersion: lock.lockVersion,
        changes: [],
        at: lock.at.toISOString(),
        actor: eventActor(name, lock.surface),
      });
    }
    // The write order is authoritative even when two actions share a timestamp.
    events.sort((a, b) => b.version - a.version || (b.lockVersion ?? 0) - (a.lockVersion ?? 0));
  }
  const current = !!selected.number && selected.version === latest.version;
  const detail = {
    invoice: selected,
    tags,
    ...(source && row.recurringDate
      ? {
          recurring: {
            id: source.id,
            name: source.name,
            date: row.recurringDate,
            deleted: source.status === "deleted",
          },
        }
      : {}),
    latestVersion: latest.version,
    lockVersion: row.lockVersion,
    lockedAt: row.lockedAt?.toISOString() ?? null,
    events,
    settlement: current ? settlement(row.grossHalere, totals) : null,
    ...(current && !latest.credit ? await creditDetails(tx, latest, row.creditVersion) : {}),
  };
  return { detail, labels: result.labels };
}

// Read the page in one snapshot so its balance, revision and payment history agree.
export const readInvoicePage = defineOperation({
  name: "read_invoice_page",
  description: "Read the current invoice and its payment history for the detail page.",
  permission: "invoice:read",
  additionalPermissions: ["invoice:payments:read"],
  kind: "read",
  input: recordKey,
  output: z.strictObject({
    detail: invoiceDetail,
    payments: z.array(invoicePayment),
    bankAccountLabels: bankAccountLabels.optional(),
  }),
  async run(context, input) {
    const { detail, labels } = await loadInvoiceDetail(context.tx, input, true);
    const payments =
      !detail.invoice.credit && detail.settlement?.paymentVersion
        ? await paymentHistory(context.tx, input)
        : [];
    // A reader may see the accounts on this document, not the profile's directory.
    if (!labels || !Object.keys(labels).length) return { detail, payments };
    const numbers = new Set<string>();
    if (detail.invoice.paymentMethod === "bank") numbers.add(invoiceBankAccount(detail.invoice));
    for (const event of detail.events) {
      for (const change of event.changes) {
        if (["bankAccount", "bankAccountOverride", "supplier.bankAccount"].includes(change.field)) {
          numbers.add(change.before);
          numbers.add(change.after);
        }
      }
    }
    const matches = Object.entries(labels).filter(([number]) => numbers.has(number));
    if (matches.length) return { detail, payments, bankAccountLabels: Object.fromEntries(matches) };
    return { detail, payments };
  },
});

// PDF is another representation of read_invoice. Keep its input, authorization
// and audit name, but skip payment summaries, tags, change diffs and locks.
export const readInvoiceForPdf = defineOperation({
  ...readInvoice,
  output: invoiceDetail.pick({ invoice: true, latestVersion: true }),
  run: ({ tx }, input) => documentRevision(tx, input, "pdf"),
});

// Editing uses the saved snapshots. Only the suggested unit and optional
// replacement stamp come from today's profile. No revision diffs are needed.
export const readInvoiceForEdit = defineOperation({
  name: "read_invoice_for_edit",
  description: "Load the current invoice and profile options for the editor.",
  permission: "invoice:read",
  additionalPermissions: ["invoice:write"],
  kind: "read",
  input: recordKey,
  output: z
    .strictObject({
      invoice: invoiceRecord,
      paidHalere: invoiceSettlement.shape.paidHalere,
      paymentVersion: invoiceSettlement.shape.paymentVersion,
      defaultUnit: z.string(),
      profileStampId: invoiceAppearance.shape.stampId,
    })
    .nullable(),
  async run({ tx, business }, input) {
    const payments = paymentTotals(tx, business.id, eq(payment.invoiceId, input.id));
    const [result] = await tx
      .select({
        row: invoice,
        paidHalere: payments.fields.paidHalere,
        paymentVersion: payments.fields.paymentVersion,
        defaultUnit: supplierSettings.defaultUnit,
        profileStampId: sql<string | null>`${supplierSettings.appearance} ->> 'stampId'`,
      })
      .from(invoice)
      .leftJoin(payments.source, eq(invoice.id, payments.source.invoiceId))
      .leftJoin(supplierSettings, eq(supplierSettings.organizationId, invoice.organizationId))
      .where(key(input));
    if (!result) throw new OperationError("not_found");
    const { row, paidHalere, defaultUnit, profileStampId } = result;
    if (row.creditOfId || row.lockedAt || row.creditedHalere) return null;
    return {
      invoice: toRecord(row),
      paidHalere,
      paymentVersion: result.paymentVersion,
      defaultUnit: defaultUnit ?? defaultSupplierSettings(business.id, business.name).defaultUnit,
      profileStampId,
    };
  },
});

// The unit is a suggestion for new manual lines, not part of the issued document.
export const prepareInvoiceEditor = defineOperation({
  name: "prepare_invoice_editor",
  description: "Get the current invoice defaults and the unit for manual lines.",
  permission: "invoice:write",
  kind: "read",
  input: businessInput,
  output: z.strictObject({ draft: invoiceInput, defaultUnit: z.string() }),
  async run({ tx, business }) {
    const issueDate = pragueToday();
    // The editor doesn't display a number. Only allocate it under the issuance lock.
    const { supplier } = await supplierForYear(tx, business, Number(issueDate.slice(0, 4)), false);
    const date = new Date(issueDate);
    date.setUTCDate(date.getUTCDate() + supplier.dueDays);
    return {
      defaultUnit: supplier.defaultUnit,
      draft: {
        organizationId: business.id,
        supplier: copySupplier(business.id, supplier),
        customer: null,
        appearance: supplier.appearance,
        issueDate,
        dueDate: date.toISOString().slice(0, 10),
        taxDate: supplier.vatStatus === "payer" ? issueDate : "",
        paymentMethod: supplier.defaultPaymentMethod,
        bankAccountOverride: null,
        items: [],
        intro: supplier.defaultIntro,
        note: "",
        orderNumber: "",
      },
    };
  },
});

export const prepareInvoice = defineOperation({
  name: "prepare_invoice",
  description:
    "Get supplier billing fields, appearance, payment method, introduction and default dates for a new invoice, without saving it.",
  permission: "invoice:write",
  kind: "read",
  input: businessInput,
  output: invoiceInput,
  async run(context, input) {
    return (await prepareInvoiceEditor.run(context, input)).draft;
  },
});

// The internal picker may show private names. The API and agent catalog
// expose only payment destinations, just like the invoice snapshots.
export const listInvoiceAccountChoices = defineOperation({
  name: "list_invoice_account_choices",
  description: "Read the profile's bank accounts with internal labels for the invoice editor.",
  permission: "invoice:write",
  kind: "read",
  input: businessInput,
  output: invoiceBankAccounts.extend({ bankAccountLabels: bankAccountLabels.optional() }),
  async run({ tx, business }) {
    const [accounts] = await tx
      .select({
        bankAccount: supplierSettings.bankAccount,
        additionalBankAccounts: supplierSettings.additionalBankAccounts,
        bankAccountLabels: supplierSettings.bankAccountLabels,
      })
      .from(supplierSettings)
      .where(eq(supplierSettings.organizationId, business.id));
    if (!accounts) return { bankAccount: "", additionalBankAccounts: [] };
    const { bankAccountLabels, ...numbers } = accounts;
    return Object.keys(bankAccountLabels).length ? accounts : numbers;
  },
});

export const listInvoiceBankAccounts = defineOperation({
  name: "list_invoice_bank_accounts",
  description: "List the profile's default and additional CZK accounts for bank transfers.",
  permission: "invoice:write",
  kind: "read",
  input: businessInput,
  output: invoiceBankAccounts,
  async run(context, input) {
    const { bankAccount, additionalBankAccounts } = await listInvoiceAccountChoices.run(
      context,
      input
    );
    return { bankAccount, additionalBankAccounts };
  },
});

function activeCustomer(organizationId: string, buyer: typeof customer.$inferSelect | null) {
  if (!buyer || buyer.archived) return null;
  const { searchText: _, ...record } = buyer;
  return copyCustomer(organizationId, record);
}

function activeCatalogFilter(organizationId: string, catalogIds: string[]) {
  return and(
    eq(catalogItem.organizationId, organizationId),
    eq(catalogItem.archived, false),
    inArray(catalogItem.id, catalogIds)
  );
}

async function activeCatalog(tx: Transaction, organizationId: string, catalogIds: string[]) {
  const rows = catalogIds.length
    ? await tx.select().from(catalogItem).where(activeCatalogFilter(organizationId, catalogIds))
    : [];
  return rows.map(({ searchText: _, ...item }) => copyCatalogItem(organizationId, item));
}

export const readInvoiceSources = defineOperation({
  name: "read_invoice_sources",
  description:
    "Fetch current customer and catalog billing fields for review. Archived or missing sources are omitted.",
  permission: "directory:read",
  kind: "read",
  input: invoiceSourcesInput,
  output: invoiceSources,
  async run({ tx }, { organizationId, customerId, catalogIds }) {
    const [buyer] = customerId
      ? await tx
          .select()
          .from(customer)
          .where(
            and(
              eq(customer.organizationId, organizationId),
              eq(customer.archived, false),
              eq(customer.id, customerId)
            )
          )
      : [];
    return {
      customer: activeCustomer(organizationId, buyer ?? null),
      catalog: await activeCatalog(tx, organizationId, catalogIds),
    };
  },
});

type Copy = InvoiceInput["supplier"] | NonNullable<InvoiceInput["customer"]>;

// Trust persisted values and the actual profile-scoped source only. A partial refresh
// may replace selected fields with current source values while retaining the rest.
function validateCopy(input: Copy, saved: Copy | undefined, latest: Copy) {
  if (isDeepStrictEqual(saved, input)) return;
  if (
    input.sourceVersion > latest.sourceVersion ||
    input.sourceVersion < (saved?.sourceVersion ?? 0)
  )
    throw new OperationError("conflict");
  // An unrelated setting (e.g. a due-date default) can change the supplier's version.
  if (isDeepStrictEqual(input.fields, latest.fields)) return;
  if (!saved || input.sourceVersion !== latest.sourceVersion) throw new OperationError("conflict");
  const before: Record<string, string> = saved.fields;
  const current: Record<string, string> = latest.fields;
  for (const [field, value] of Object.entries(input.fields)) {
    if (value !== before[field] && value !== current[field]) throw new OperationError("conflict");
  }
}

function validateSources(
  input: InvoiceInput,
  previous: Invoice | undefined,
  latest: InvoiceInput["supplier"],
  policy: SnapshotPolicy,
  linked: typeof customer.$inferSelect | null,
  catalog: Record<string, number> | null
) {
  const { organizationId, supplier, customer: buyer } = input;
  if (
    supplier.organizationId !== organizationId ||
    (buyer && buyer.organizationId !== organizationId)
  ) {
    throw new OperationError("invalid_input");
  }
  if (policy === "live") validateCopy(supplier, previous?.supplier, latest);
  else if (supplier.sourceVersion > latest.sourceVersion) throw new OperationError("conflict");
  if (policy === "paidAccount") {
    // The owner-only batch already verified the approval and net payment.
    // Permit only a historical snapshot account and clearing the override.
    if (!previous || previous.paymentMethod !== "bank") throw new OperationError("conflict");
    const expected = z.object(invoiceInput.shape).parse(previous);
    expected.supplier.fields.bankAccount = supplier.fields.bankAccount;
    expected.bankAccountOverride = null;
    if (!isDeepStrictEqual(input, expected)) throw new OperationError("conflict");
  }
  if (
    policy === "billing" &&
    (!previous ||
      supplier.sourceVersion < previous.supplier.sourceVersion ||
      supplier.fields.bankAccount !== previous.supplier.fields.bankAccount ||
      supplier.fields.vatStatus !== previous.supplier.fields.vatStatus ||
      buyer?.sourceId !== previous.customer?.sourceId ||
      buyer?.sourceVersion !== previous.customer?.sourceVersion)
  )
    throw new OperationError("conflict");
  const savedBuyer =
    buyer && previous?.customer?.sourceId === buyer.sourceId ? previous.customer : undefined;
  if (policy === "historical" && buyer) {
    // History may predate archiving, but its link must still belong to this profile.
    if (!linked) throw new OperationError("not_found");
    if (buyer.sourceVersion > linked.version) throw new OperationError("conflict");
  }
  // Existing lines are independent of later catalog edits and archiving. Newly
  // selected items must belong to this profile and match the version the caller saw.
  const before = new Map(previous?.items.map((item) => [item.id, item]));
  const sources = new Map<string, number>();
  for (const item of input.items) {
    if (!item.sourceId || !item.sourceVersion) continue;
    const saved = before.get(item.id);
    if (saved?.sourceId === item.sourceId && saved.sourceVersion === item.sourceVersion) continue;
    if (sources.has(item.sourceId) && sources.get(item.sourceId) !== item.sourceVersion)
      throw new OperationError("conflict");
    sources.set(item.sourceId, item.sourceVersion);
  }
  if (buyer && policy === "live" && !isDeepStrictEqual(savedBuyer, buyer)) {
    const active = activeCustomer(organizationId, linked);
    if (!active) throw new OperationError("not_found");
    validateCopy(buyer, savedBuyer, active);
  }
  for (const id of sources.keys()) {
    if (catalog?.[id] === undefined) throw new OperationError("not_found");
  }
  for (const [id, version] of sources) {
    if (catalog?.[id] !== version) throw new OperationError("conflict");
  }
}

type ReviewedCorrection = "billing" | "paidAccount";
type SnapshotPolicy = "live" | "historical" | ReviewedCorrection;
type WriteMode = "save" | "issue" | "correct";
type FormTarget = "draft" | "correction";
type FormInput = z.output<typeof invoicePreviewInput> & { requestId?: string };

// Read the document, its idempotency keys and its two single-row sources in one
// round trip. The organization exists even for a brand new draft with no settings.
async function formState(tx: Transaction, input: FormInput) {
  const { organizationId, requestId, id, version } = input;
  const customerId = input.invoice.customer?.sourceId;
  const catalogIds = [...new Set(input.invoice.items.flatMap((item) => item.sourceId ?? []))];
  const [state] = await tx
    .select({
      stored: invoice,
      settings: supplierSettings,
      linked: customer,
      // Only new links need a version check. Manual invoices skip the catalog entirely.
      catalog: catalogIds.length
        ? sql<Record<string, number> | null>`(
            select json_object_agg(${catalogItem.id}, ${catalogItem.version})
            from ${catalogItem} where ${activeCatalogFilter(organizationId, catalogIds)}
          )`
        : sql<null>`null`,
      receipt: {
        requestHash: invoiceChange.requestHash,
        version: invoiceChange.version,
        id: invoiceChange.invoiceId,
      },
      // Deleting a draft keeps its receipts, so the ID cannot be reused.
      used: version
        ? sql<boolean>`false`
        : sql<boolean>`exists (
            select 1 from ${invoiceChange}
            where ${invoiceChange.organizationId} = ${organizationId} and ${invoiceChange.invoiceId} = ${id}
          )`,
    })
    .from(organization)
    .leftJoin(invoice, key(input))
    .leftJoin(supplierSettings, eq(supplierSettings.organizationId, organization.id))
    .leftJoin(
      customer,
      customerId
        ? and(eq(customer.organizationId, organization.id), eq(customer.id, customerId))
        : sql`false`
    )
    .leftJoin(
      invoiceChange,
      requestId
        ? and(
            eq(invoiceChange.organizationId, organizationId),
            eq(invoiceChange.requestId, requestId)
          )
        : sql`false`
    )
    .where(eq(organization.id, organizationId));
  if (!state) throw new OperationError("not_found");
  return state;
}

async function checkForm(
  { tx, business }: Context,
  input: FormInput,
  target: FormTarget,
  {
    policy = "live",
    allocateNumber = false,
    state,
  }: {
    policy?: SnapshotPolicy;
    allocateNumber?: boolean;
    state?: Awaited<ReturnType<typeof formState>>;
  } = {}
) {
  const { invoice: values, organizationId, version } = input;
  if (values.organizationId !== organizationId) throw new OperationError("invalid_input");
  const { stored, receipt, used, settings, linked, catalog } =
    state ?? (await formState(tx, input));
  if (version && !stored) throw new OperationError("not_found");
  if ((stored?.version ?? 0) !== version) throw new OperationError("conflict");
  if (stored?.lockedAt || stored?.creditOfId || stored?.creditVersion)
    throw new OperationError("conflict");
  if ((target === "correction") !== Boolean(stored?.number)) throw new OperationError("conflict");
  if (policy !== "historical" && !stored?.importSource && hasNegativeLines(values))
    throw new OperationError("invalid_input", [{ field: "invoice.items", code: "import_only" }]);
  // Import previews can specify a future request ID. Writes replay matching
  // receipts before reaching this point.
  if (!version && (used || (policy === "historical" && receipt)))
    throw new OperationError("conflict");
  const year = Number((values.issueDate || pragueToday()).slice(0, 4));
  const { supplier, nextNumber } = await supplierForYear(
    tx,
    business,
    year,
    allocateNumber,
    settings
  );
  // An import records the account printed on the original supplier snapshot.
  // Never add it to the profile. Live invoices still validate the complete
  // supplier in validateSources and a new override must be a saved account.
  // Removal from settings must not invalidate a previously saved choice.
  const account =
    values.bankAccountOverride === undefined
      ? (stored?.bankAccountOverride ?? null)
      : values.bankAccountOverride;
  if (
    account !== null &&
    account !== stored?.bankAccountOverride &&
    account !== supplier.bankAccount &&
    !supplier.additionalBankAccounts.includes(account)
  )
    throw new OperationError("conflict");
  const previous = stored ? toRecord(stored) : undefined;
  const latest = copySupplier(organizationId, supplier);
  validateSources(values, previous, latest, policy, linked, catalog);
  // An issued document without appearance uses the legacy template until
  // the user explicitly selects a new design.
  const savedAppearance = previous ? previous.appearance : supplier.appearance;
  const appearance = values.appearance
    ? { ...savedAppearance, ...values.appearance }
    : savedAppearance;
  // Never let a browser or integration attach a guessed key or swap image roles.
  for (const key of ["logoId", "stampId"] as const) {
    const id = appearance?.[key];
    if (id && id !== savedAppearance?.[key] && id !== supplier.appearance[key])
      throw new OperationError("conflict");
  }
  return {
    previous,
    supplier,
    nextNumber,
    year,
    bankAccountOverride: account,
    appearance,
    intro: values.intro ?? previous?.intro ?? supplier.defaultIntro,
    totals: calculateDraftTotals(values.items),
  };
}

const previewOutput = z.strictObject({
  invoice: invoiceInput,
  blockers: z
    .array(invoiceBlocker)
    .describe(
      "Content problems to fix before issuing or correcting. An empty array does not reserve a number or guarantee a later write."
    ),
  totals: invoiceRecord.shape.totals,
  number: invoiceRecord.shape.number.optional(),
  symbol: invoiceRecord.shape.variableSymbol.optional(),
});

async function preview(
  context: Context,
  input: z.output<typeof invoicePreviewInput>,
  target: FormTarget
) {
  const { previous, bankAccountOverride, appearance, intro, totals } = await checkForm(
    context,
    input,
    target
  );
  const values = { ...input.invoice, bankAccountOverride, appearance, intro };
  return {
    invoice: values,
    blockers: invoiceBlockers(values, { issued: target === "correction" ? previous : undefined }),
    totals,
    ...(previous?.number ? { number: previous.number, symbol: previous.variableSymbol } : {}),
  };
}

export const previewInvoice = defineOperation({
  name: "preview_invoice",
  description:
    "Preview a new invoice or incomplete draft. Check blockers before issuing. This does not save, assign or reserve a number.",
  permission: "invoice:write",
  kind: "read",
  input: invoicePreviewInput,
  output: previewOutput,
  run: (context, input) => preview(context, input, "draft"),
});

export const previewInvoiceCorrection = defineOperation({
  name: "preview_invoice_correction",
  description:
    "Preview changes to an issued invoice and calculate totals without saving a revision. Check blockers before submitting corrections.",
  permission: "invoice:corrections:write",
  kind: "read",
  input: invoiceCorrection.omit({ requestId: true }),
  output: previewOutput,
  run: (context, input) => preview(context, input, "correction"),
});

// A preview computes the same number, symbol and expected total as issuance.
// The final insert under the organization lock still decides availability.
function issueFields(
  {
    supplier,
    nextNumber,
    year,
    totals,
  }: Pick<Awaited<ReturnType<typeof checkForm>>, "supplier" | "nextNumber" | "year" | "totals">,
  imported?: z.output<typeof invoiceImportPreview>
) {
  if (
    imported?.expectedGrossHalere !== undefined &&
    imported.expectedGrossHalere !== totals.grossHalere
  )
    throw new OperationError("invalid_input", [{ field: "expectedGrossHalere", code: "custom" }]);
  const original = imported?.numbering === "original";
  if (!original && nextNumber > 999999) throw new OperationError("conflict");
  return {
    ...(imported ? { importSource: imported.source, importId: imported.externalId } : {}),
    number: imported?.number ?? formatInvoiceNumber({ ...supplier, nextNumber }, year),
    sequence: original ? null : nextNumber,
    seriesYear: original ? null : year,
    variableSymbol:
      imported?.variableSymbol !== undefined
        ? imported.variableSymbol
        : !original && supplier.variableSymbol
          ? formatVariableSymbol({ ...supplier, nextNumber }, year)
          : null,
  };
}

function validateIssuedNumber(number: string) {
  if (!isXmlText(number))
    throw new OperationError("invalid_input", [{ field: "number", code: "invalid_xml_character" }]);
}

function validateIssuedContent(
  values: InvoiceInput,
  number: string,
  options: Parameters<typeof invoiceBlockers>[1]
) {
  const blockers = invoiceBlockers(values, options);
  if (blockers.length) throw new OperationError("invalid_input", blockers.slice(0, 5));
  validateIssuedNumber(number);
}

export const previewInvoiceImport = defineOperation({
  name: "preview_invoice_import",
  description:
    "Validate a proposed historical import, including signed lines, source ID and number availability. Returns a proposed number, symbol and totals. No invoice, tag, payment, number or request ID is reserved. Recheck before writing with import_invoice.",
  permission: "invoice:write",
  additionalPermissions: ["invoice:read"],
  kind: "read",
  input: invoiceImportPreview,
  output: previewOutput,
  async run(context, input) {
    const checked = await checkForm(context, input, "draft", {
      policy: "historical",
      allocateNumber: input.numbering === "automatic",
    });
    const { bankAccountOverride, appearance, intro, totals } = checked;
    const values = { ...input.invoice, bankAccountOverride, appearance, intro };
    const { number, variableSymbol } = issueFields(checked, input);
    validateIssuedContent(values, number, { historical: true });
    const [existing] = await context.tx
      .select({ id: invoice.id })
      .from(invoice)
      .where(
        and(
          eq(invoice.organizationId, input.organizationId),
          or(
            eq(invoice.number, number),
            and(eq(invoice.importSource, input.source), eq(invoice.importId, input.externalId))
          )
        )
      )
      .limit(1);
    if (existing) throw new OperationError("duplicate");
    return { invoice: values, blockers: [], totals, number, symbol: variableSymbol };
  },
});

// Old receipts hashed UUIDs as supplied, before normalization. Only recover
// the spelling of the same reference from the matching saved revision.
function originalSourceCase<T extends { sourceId: string | null }>(value: T, stored: unknown) {
  const id = stored && typeof stored === "object" && "sourceId" in stored ? stored.sourceId : null;
  return typeof id === "string" && id.toLowerCase() === value.sourceId
    ? { ...value, sourceId: id }
    : value;
}

function invoiceRequestHash(
  type: string,
  input: z.output<typeof invoiceWrite>,
  legacy?: typeof invoice.$inferSelect
) {
  const payload = { ...input.invoice };
  if (legacy) {
    if (payload.customer) payload.customer = originalSourceCase(payload.customer, legacy.customer);
    const items = legacy.items;
    if (Array.isArray(items))
      payload.items = payload.items.map((item, index) => originalSourceCase(item, items[index]));
  }
  // Old clients always cleared an omitted override. Give both new draft
  // actions distinct receipts so neither can match the other's legacy fallback.
  const draft = !legacy && input.version > 0 && type !== "corrected";
  if (!draft && payload.bankAccountOverride === null) payload.bankAccountOverride = undefined;
  return createHash("sha256")
    .update(JSON.stringify([type, { ...input, invoice: payload }]))
    .update(draft && payload.bankAccountOverride === undefined ? "keep-draft-account" : "")
    .digest("hex");
}

async function persist(
  context: Context,
  input: z.output<typeof invoiceWrite> & { paymentVersion?: number },
  mode: WriteMode,
  {
    recurringId,
    correction,
    imported,
  }: {
    recurringId?: string;
    correction?: ReviewedCorrection;
    imported?: z.output<typeof invoiceImport>;
  } = {}
) {
  const { tx, actor } = context;
  const { organizationId, id, version, invoice: submitted, requestId } = input;
  const type =
    mode === "save" ? (version ? "updated" : "created") : mode === "issue" ? "issued" : "corrected";
  const requestHash = invoiceRequestHash(type, input);
  const state = await formState(tx, input);
  const { receipt, stored: existing } = state;
  if (receipt) {
    if (receipt.id !== id.toLowerCase()) throw new OperationError("conflict");
    if (!existing || receipt.version !== existing.version) throw new OperationError("conflict");
    if (
      receipt.requestHash !== requestHash &&
      ((submitted.bankAccountOverride == null && existing.bankAccountOverride !== null) ||
        receipt.requestHash !== invoiceRequestHash(type, input, existing))
    )
      throw new OperationError("conflict");
    return toRecord(existing);
  }
  const { previous, supplier, nextNumber, year, bankAccountOverride, appearance, intro, totals } =
    await checkForm(context, input, mode === "correct" ? "correction" : "draft", {
      policy: imported ? "historical" : correction,
      allocateNumber: mode === "issue" && imported?.numbering !== "original",
      state,
    });
  const values = { ...submitted, bankAccountOverride, intro };
  // Payments have their own version. Check it after receipt recovery, under
  // the same profile lock as the payment writer, only if the balance will change.
  if (mode === "correct" && previous && previous.totals.grossHalere !== totals.grossHalere) {
    const { settlement } = await currentPaymentState(tx, { organizationId, id });
    if (settlement.paymentVersion !== (input.paymentVersion ?? 0))
      throw new OperationError("conflict", [{ field: "paymentVersion", code: "stale" }]);
  }

  if (
    mode === "correct" &&
    previous &&
    !invoiceChanges(previous, { ...previous, ...values, appearance, intro, totals }).length
  )
    throw new OperationError("invalid_input");
  const now = new Date();
  const issuance =
    mode === "issue"
      ? { ...issueFields({ supplier, nextNumber, year, totals }, imported), issuedAt: now }
      : null;
  if (mode !== "save") {
    validateIssuedContent(values, issuance?.number ?? previous?.number ?? "", {
      historical: !!imported,
      issued: mode === "correct" ? previous : undefined,
    });
  }
  const changes = {
    ...values,
    appearance: appearance ?? null,
    ...totals,
    ...issuance,
    id,
    version: version + 1,
    issueDate: values.issueDate || null,
    dueDate: values.dueDate || null,
    taxDate: values.taxDate || null,
    customerId: values.customer?.sourceId ?? null,
    updatedAt: now,
    searchText: searchText(
      values,
      issuance?.number ?? previous?.number ?? null,
      issuance?.variableSymbol ?? previous?.variableSymbol ?? null,
      totals.grossHalere
    ),
  };
  // A new format may reproduce a number from another year. Draft updates
  // lack INSERT's ON CONFLICT, so check the same key under the profile lock.
  const numberAvailable =
    version && issuance
      ? notExists(
          tx
            .select({ id: invoice.id })
            .from(invoice)
            .where(
              and(eq(invoice.organizationId, organizationId), eq(invoice.number, issuance.number))
            )
        )
      : undefined;
  const [saved] = version
    ? await tx
        .update(invoice)
        .set(changes)
        .where(
          and(
            key(input),
            eq(invoice.version, version),
            isNull(invoice.lockedAt),
            numberAvailable,
            mode === "correct" ? isNotNull(invoice.number) : isNull(invoice.number)
          )
        )
        .returning()
    : await tx
        .insert(invoice)
        .values({
          ...changes,
          createdAt: now,
          ...(recurringId ? { recurringId, recurringDate: values.issueDate } : {}),
        })
        .onConflictDoNothing()
        .returning();
  if (!saved) throw new OperationError(imported ? "duplicate" : "conflict");
  if (imported?.tags?.length) await changeInvoiceTags(tx, organizationId, [id], imported.tags);
  await tx.insert(invoiceChange).values({
    organizationId,
    requestId,
    requestHash,
    invoiceId: id,
    version: saved.version,
    type,
    previousInvoice: mode === "correct" ? previous : null,
    at: now,
    userId: actor.userId,
    surface: actor.surface ?? "ui",
  });
  return toRecord(saved);
}

// Internal only. Called with the same organization lock as an interactive issue.
export function issueScheduledInvoice(
  tx: Transaction,
  business: Context["business"],
  userId: string,
  recurringId: string,
  values: z.output<typeof invoiceInput>
) {
  return persist(
    { tx, business, actor: { userId, surface: "scheduler" } },
    {
      organizationId: business.id,
      invoice: values,
      version: 0,
      id: randomUUID(),
      requestId: randomUUID(),
    },
    "issue",
    { recurringId }
  );
}

// A lost HTTP response is not a failed transaction. The editor may acknowledge
// only its own exact UI action while that revision is still current. Do not
// expose invoice contents, historical receipts, or the actions of other users.
export const readInvoiceWriteReceipt = defineOperation({
  name: "read_invoice_write_receipt",
  description: "Confirm the current editor's save after a lost response.",
  permission: "invoice:read",
  kind: "read",
  input: invoiceWrite.omit({ invoice: true }).extend({
    type: z.enum(["created", "updated", "issued", "corrected"]),
  }),
  output: invoiceRecord.pick({ version: true, updatedAt: true }).nullable(),
  async run({ tx, actor }, input) {
    const [saved] = await tx
      .select({ version: invoice.version, updatedAt: invoice.updatedAt })
      .from(invoice)
      .innerJoin(
        invoiceChange,
        and(
          eq(invoiceChange.organizationId, invoice.organizationId),
          eq(invoiceChange.invoiceId, invoice.id),
          eq(invoiceChange.version, invoice.version)
        )
      )
      .where(
        and(
          key(input),
          eq(invoice.version, input.version + 1),
          eq(invoiceChange.requestId, input.requestId),
          eq(invoiceChange.type, input.type),
          eq(invoiceChange.userId, actor.userId),
          eq(invoiceChange.surface, "ui")
        )
      );
    return saved ? { version: saved.version, updatedAt: saved.updatedAt.toISOString() } : null;
  },
});

export const saveInvoiceDraft = defineOperation({
  name: "save_invoice_draft",
  description:
    "Save a draft without assigning a number. Supply a UUID and version 0 for a new invoice. Retry the identical request with the same requestId.",
  permission: "invoice:write",
  kind: "write",
  input: invoiceWrite,
  output: invoiceRecord,
  run: (context, input) => persist(context, input, "save"),
});

export const issueInvoice = defineOperation({
  name: "issue_invoice",
  description:
    "Issue a new invoice or a draft at its current version. Assign a number from the profile series without sending email. If the response is lost, retry the exact input including id, requestId, version and all line IDs. Do not generate new IDs.",
  permission: "invoice:write",
  kind: "write",
  input: invoiceWrite,
  output: invoiceRecord,
  run: (context, input) => persist(context, input, "issue"),
});

export const importInvoice = defineOperation({
  name: "import_invoice",
  description:
    "Import a historical issued invoice without emailing. Check list_invoices by source and externalId before creating it. Preserve the original billing fields, number and variable symbol or choose automatic numbering. Use invoice.supplier.fields.bankAccount for the original domestic account even if absent from the profile, with bankAccountOverride null. Historical discounts and rounding may use negative priceHalere. Supply stable source, externalId and UUIDs. Retry the identical request with the same requestId.",
  permission: "invoice:write",
  kind: "write",
  input: invoiceImport,
  output: invoiceRecord,
  // Keep the entire parsed import in the receipt, including source, numbering, VS and tags.
  run: (context, input) => persist(context, input, "issue", { imported: input }),
});

export const correctInvoiceBilling = defineOperation({
  name: "correct_invoice_billing",
  description:
    "Correct only the specified supplier or customer billing fields on one issued invoice, retaining its number, variable symbol, bank account, VAT regime and previous versions. To restore a paid invoice's historical bank account, use preview_bulk_supplier_corrections then apply_bulk_supplier_corrections. Does not edit the profile or directory.",
  permission: "invoice:corrections:write",
  kind: "write",
  input: billingCorrection,
  output: invoiceRecord,
  async run(context, { organizationId, id, requestId, version, supplier, customer }) {
    const saved = await getIssuedRevision(context.tx, { organizationId, id, version });
    if (!saved.customer) throw new OperationError("conflict");
    const result = invoiceInput.safeParse({
      ...z.object(invoiceInput.shape).parse(saved),
      supplier: { ...saved.supplier, fields: { ...saved.supplier.fields, ...supplier } },
      customer: {
        ...saved.customer,
        fields: {
          ...saved.customer.fields,
          ...customer,
          dic:
            customer?.dic === groupVatMarker
              ? saved.customer.fields.dic
              : (customer?.dic ?? saved.customer.fields.dic),
        },
      },
    });
    if (!result.success) throw new OperationError("invalid_input");
    return persist(
      context,
      { organizationId, id, requestId, version, invoice: result.data },
      "correct",
      { correction: "billing" }
    );
  },
});

async function creditReceipt(tx: Transaction, organizationId: string, requestId: string) {
  const [receipt] = await tx
    .select({ hash: invoiceChange.requestHash, id: invoiceChange.invoiceId })
    .from(invoiceChange)
    .where(
      and(eq(invoiceChange.organizationId, organizationId), eq(invoiceChange.requestId, requestId))
    );
  return receipt;
}

// Preview and issue read the same invoice revision and remaining line amounts.
// The write rechecks everything under the profile lock before allocating a number.
async function prepareCredit(
  { tx, business }: Pick<Context, "tx" | "business">,
  input: Omit<CreditNoteInput, "requestId">
) {
  const payments = paymentTotals(tx, input.organizationId, eq(payment.invoiceId, input.id));
  const [result] = await tx
    .select({ row: invoice, balance: payments.fields })
    .from(invoice)
    .leftJoin(payments.source, eq(invoice.id, payments.source.invoiceId))
    .where(key(input));
  if (!result) throw new OperationError("not_found");
  const { row, balance } = result;
  if (!row.number || row.creditOfId)
    throw new OperationError("conflict", [{ field: "id", code: "expected_issued_invoice" }]);
  if (row.version !== input.version)
    throw new OperationError("conflict", [{ field: "version", code: "stale" }]);
  if (balance.paymentVersion !== input.paymentVersion)
    throw new OperationError("conflict", [{ field: "paymentVersion", code: "stale" }]);
  if (row.creditedHalere >= row.grossHalere)
    throw new OperationError("conflict", [{ field: "lines", code: "nothing_creditable" }]);
  const original = toRecord(row);
  const { creditable } = await creditDetails(tx, original, row.creditVersion);
  const { credit, items, totals } = creditContents(original, creditable, input);
  const year = Number(input.issueDate.slice(0, 4));
  const { supplier, nextNumber } = await supplierForYear(tx, business, year);
  if (nextNumber > 999999) throw new OperationError("duplicate");
  const number = formatInvoiceNumber({ ...supplier, nextNumber }, year);
  const problem = invoiceTextIssue({ ...original, items, intro: "", note: "" });
  if (problem)
    throw new OperationError("invalid_input", [
      { field: "invoice." + problem.field, code: "invalid_xml_character" },
    ]);
  validateIssuedNumber(number);
  if (!isXmlText(credit.originalNumber))
    throw new OperationError("invalid_input", [{ field: "id", code: "invalid_original_number" }]);
  const creditedHalere = row.creditedHalere - totals.grossHalere;
  return {
    row,
    original,
    balance,
    credit,
    items,
    totals,
    creditedHalere,
    year,
    nextNumber,
    number,
  };
}

export const previewCreditNote = defineOperation({
  name: "preview_credit_note",
  description:
    "Preview a VAT credit or non-VAT cancellation without saving, reserving a number, refunding or sending email. Use the original invoice version, settlement.paymentVersion and creditable lines from read_invoice. For issue_credit_note, retain these input versions and supply an unused requestId. You may reuse the ID from this preview.",
  permission: "invoice:credits:write",
  additionalPermissions: ["invoice:read"],
  kind: "read",
  input: creditNoteInput.extend({
    requestId: creditNoteInput.shape.requestId
      .optional()
      .describe("Optional future request ID. Checked but not reserved."),
  }),
  output: z.strictObject({
    type: z.enum(["credit", "cancellation"]),
    number: z
      .string()
      .describe("Proposed number. Another issue can take this number before posting."),
    issueDate: creditNoteInput.shape.issueDate,
    taxDate: creditNoteInput.shape.taxDate,
    credit: invoiceRecord.shape.credit.unwrap(),
    totals: invoiceRecord.shape.totals.describe("Signed credit totals in whole haléře."),
    settlementBefore: invoiceSettlement.describe("Current balance on the original invoice."),
    settlementAfter: invoiceSettlement.describe(
      "Projected balance on the original after crediting. Overpaid amounts are not automatically refunded."
    ),
  }),
  async run(context, input) {
    const { organizationId, requestId, issueDate, taxDate } = input;
    if (requestId && (await creditReceipt(context.tx, organizationId, requestId)))
      throw new OperationError("conflict", [{ field: "requestId", code: "already_used" }]);
    const { row, original, balance, credit, totals, creditedHalere, number } = await prepareCredit(
      context,
      input
    );
    // Issuance enforces uniqueness with the insert itself.
    const [existing] = await context.tx
      .select({ id: invoice.id })
      .from(invoice)
      .where(and(eq(invoice.organizationId, organizationId), eq(invoice.number, number)));
    if (existing) throw new OperationError("duplicate");
    return {
      type: original.supplier.fields.vatStatus === "payer" ? "credit" : "cancellation",
      number,
      issueDate,
      taxDate,
      credit,
      totals,
      settlementBefore: settlement(row.grossHalere, balance),
      settlementAfter: settlement(row.grossHalere, {
        ...balance,
        creditedHalere,
        paymentVersion: balance.paymentVersion + 1,
      }),
    } as const;
  },
});

export const issueCreditNote = defineOperation({
  name: "issue_credit_note",
  description:
    "Issue a separate numbered credit note or non-VAT cancellation against the latest invoice. Reduces the balance. Does not send email or refund money. Read the invoice first and supply positive net amounts for selected original lines. Review preview_credit_note when available.",
  permission: "invoice:credits:write",
  kind: "write",
  input: creditNoteInput,
  output: invoiceRecord,
  async run({ tx, business, actor }, input) {
    const { organizationId, requestId, issueDate, taxDate } = input;
    const requestHash = createHash("sha256")
      .update(JSON.stringify(["credit", input]))
      .digest("hex");
    const receipt = await creditReceipt(tx, organizationId, requestId);
    if (receipt) {
      if (receipt.hash !== requestHash) throw new OperationError("conflict");
      return getIssuedRevision(tx, { organizationId, id: receipt.id });
    }

    const { row, original, credit, items, totals, creditedHalere, year, nextNumber, number } =
      await prepareCredit({ tx, business }, input);
    const id = randomUUID();
    const now = new Date();
    const fields = {
      organizationId,
      supplier: original.supplier,
      customer: original.customer,
      issueDate,
      dueDate: issueDate,
      taxDate,
      paymentMethod: original.paymentMethod,
      bankAccountOverride: original.bankAccountOverride,
      // The pre-template renderer cannot issue credits. Keep its original
      // fallback independent of the current default for new invoices.
      appearance: {
        ...(original.appearance ?? { template: "classic-v1", color: "plum" }),
        qrPayment: false,
      },
      items,
      note: "",
      orderNumber: original.orderNumber,
    };
    const [created] = await tx
      .insert(invoice)
      .values({
        ...fields,
        ...totals,
        id,
        version: 1,
        number,
        taxDate: taxDate || null,
        seriesYear: year,
        sequence: nextNumber,
        creditOfId: row.id,
        credit,
        customerId: row.customerId,
        createdAt: now,
        updatedAt: now,
        issuedAt: now,
        searchText:
          searchText(fields, number, null, totals.grossHalere) +
          " " +
          foldInvoice(
            [
              creditTitle(original),
              original.supplier.fields.vatStatus === "payer" ? "dobropis" : "",
              row.number,
              credit.reason,
            ].join(" ")
          ),
      })
      .onConflictDoNothing()
      .returning();
    if (!created) throw new OperationError("duplicate");
    await tx
      .update(invoice)
      .set({
        creditedHalere,
        creditVersion: row.creditVersion + 1,
      })
      .where(key(input));
    await tx.insert(invoiceChange).values({
      organizationId,
      requestId,
      requestHash,
      invoiceId: id,
      version: 1,
      type: "issued",
      at: now,
      userId: actor.userId,
      surface: actor.surface ?? "ui",
    });
    return toRecord(created);
  },
});

// Only used for reviewed supplier changes. Other invoice edits retain live source checks.
export function correctSupplierSnapshot(
  context: Context,
  write: z.output<typeof invoiceWrite>,
  correction: ReviewedCorrection
) {
  return persist(context, write, "correct", { correction });
}

export const correctInvoice = defineOperation({
  name: "correct_invoice",
  description:
    "Correct an issued invoice at its current version. Submit all editable fields and a new requestId. The original number and prior revisions are preserved.",
  permission: "invoice:corrections:write",
  kind: "write",
  input: invoiceCorrection,
  output: invoiceRecord,
  run: (context, input) => persist(context, input, "correct"),
});

export const deleteInvoiceDraft = defineOperation({
  name: "delete_invoice_draft",
  description: "Delete a draft at its current version. Issued invoices cannot be deleted.",
  permission: "invoice:write",
  kind: "write",
  input: recordKey.extend({ version: invoiceRecord.shape.version }),
  output: z.strictObject({ id: z.uuid() }),
  async run({ tx }, input) {
    const [removed] = await tx
      .delete(invoice)
      .where(and(key(input), eq(invoice.version, input.version), isNull(invoice.number)))
      .returning({ id: invoice.id });
    if (removed) return removed;
    const [found] = await tx.select({ id: invoice.id }).from(invoice).where(key(input));
    throw new OperationError(found ? "conflict" : "not_found");
  },
});

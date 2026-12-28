import { sql } from "drizzle-orm";
import {
  bigint,
  boolean,
  check,
  date,
  foreignKey,
  index,
  integer,
  jsonb,
  pgTable,
  primaryKey,
  text,
  timestamp,
  uniqueIndex,
  uuid,
} from "drizzle-orm/pg-core";
import { member, organization } from "./schema.ts";
import { customer } from "./directory.ts";

function profile() {
  return text("organization_id")
    .notNull()
    .references(() => organization.id, { onDelete: "cascade" });
}

export const recurringInvoice = pgTable(
  "recurring_invoice",
  {
    organizationId: profile(),
    id: uuid("id").notNull(),
    version: integer("version").notNull(),
    userId: text("user_id").notNull(),
    name: text("name").notNull(),
    customerId: uuid("customer_id").notNull(),
    status: text("status", { enum: ["active", "paused", "ended", "blocked", "deleted"] }).notNull(),
    problem: text("problem"),
    startDate: date("start_date").notNull(),
    nextDate: date("next_date").notNull(),
    lastDate: date("last_date"),
    endDate: date("end_date"),
    unit: text("unit", { enum: ["days", "months"] }).notNull(),
    every: integer("every").notNull(),
    monthEnd: boolean("month_end").notNull(),
    anchorDay: integer("anchor_day").notNull(),
    // Only the agreed invoice fields, never a draft, number or delivery request.
    terms: jsonb("terms").notNull(),
    netHalere: bigint("net_halere", { mode: "number" }).notNull(),
  },
  (table) => [
    primaryKey({ columns: [table.organizationId, table.id] }),
    foreignKey({
      name: "recurring_invoice_profile_customer_fk",
      columns: [table.organizationId, table.customerId],
      foreignColumns: [customer.organizationId, customer.id],
    }),
    index("recurring_invoice_due_idx")
      .on(table.nextDate, table.organizationId, table.id)
      .where(sql`${table.status} = 'active'`),
    check(
      "recurring_invoice_period",
      sql`${table.anchorDay} between 1 and 31 and (
      (${table.unit} = 'days' and ${table.every} between 1 and 3650 and not ${table.monthEnd})
      or (${table.unit} = 'months' and ${table.every} between 1 and 120))`
    ),
    check(
      "recurring_invoice_state",
      sql`${table.version} > 0 and ${table.netHalere} >= 0
      and ${table.status} in ('active','paused','ended','blocked','deleted')
      and (${table.status} = 'blocked') = (${table.problem} is not null)
      and (${table.status} <> 'active' or (
        (${table.lastDate} is null or ${table.nextDate} > ${table.lastDate})
        and (${table.endDate} is null or ${table.nextDate} <= ${table.endDate})))`
    ),
  ]
);

// The original series reservation and timestamp stay fixed at issuance.
// The invoice row holds the latest revision, including any numbering repair.
export const invoice = pgTable(
  "invoice",
  {
    organizationId: profile(),
    id: uuid("id").notNull(),
    version: integer("version").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull(),
    // Immutable scheduling key, independent of corrections to issueDate.
    recurringId: uuid("recurring_id"),
    recurringDate: date("recurring_date"),
    importSource: text("import_source"),
    importId: text("import_id"),
    issuedAt: timestamp("issued_at", { withTimezone: true }),
    // Independent of the issued revision. Each lock or unlock advances this counter.
    lockedAt: timestamp("locked_at", { withTimezone: true }),
    lockVersion: integer("lock_version").default(0).notNull(),
    number: text("number"),
    // Reserve the new number as well as the original automatic sequence.
    numberCorrected: boolean("number_corrected").default(false).notNull(),
    seriesYear: integer("series_year"),
    sequence: integer("sequence"),
    variableSymbol: text("variable_symbol"),
    // Issued credits are separate documents. The original keeps its signed
    // totals and a balance updated atomically with every linked document.
    creditOfId: uuid("credit_of_id"),
    credit: jsonb("credit"),
    creditedHalere: bigint("credited_halere", { mode: "number" }).default(0).notNull(),
    creditVersion: integer("credit_version").default(0).notNull(),
    supplier: jsonb("supplier").notNull(),
    customerId: uuid("customer_id"),
    customer: jsonb("customer"),
    issueDate: date("issue_date"),
    dueDate: date("due_date"),
    taxDate: date("tax_date"),
    paymentMethod: text("payment_method", { enum: ["bank", "cash"] }).notNull(),
    bankAccountOverride: text("bank_account_override"),
    // NULL identifies invoices issued before the introduction of versioned templates.
    appearance: jsonb("appearance"),
    items: jsonb("items").notNull(),
    intro: text("intro").notNull().default(""),
    note: text("note").notNull(),
    orderNumber: text("order_number").notNull(),
    currency: text("currency").default("CZK").notNull(),
    netHalere: bigint("net_halere", { mode: "number" }).notNull(),
    vatHalere: bigint("vat_halere", { mode: "number" }).notNull(),
    grossHalere: bigint("gross_halere", { mode: "number" }).notNull(),
    searchText: text("search_text").notNull(),
  },
  (table) => [
    primaryKey({ columns: [table.organizationId, table.id] }),
    foreignKey({
      name: "invoice_profile_customer_fk",
      columns: [table.organizationId, table.customerId],
      foreignColumns: [customer.organizationId, customer.id],
    }),
    foreignKey({
      name: "invoice_recurring_fk",
      columns: [table.organizationId, table.recurringId],
      foreignColumns: [recurringInvoice.organizationId, recurringInvoice.id],
    }),
    index("invoice_symbol_idx")
      .on(table.organizationId, table.variableSymbol)
      .where(sql`${table.number} is not null and ${table.creditOfId} is null`),
    uniqueIndex("invoice_recurring_date_uidx")
      .on(table.organizationId, table.recurringId, table.recurringDate)
      .where(sql`${table.recurringId} is not null`),
    check(
      "invoice_recurring",
      sql`(${table.recurringId} is null and ${table.recurringDate} is null) or
      (${table.recurringId} is not null and ${table.recurringDate} is not null and ${table.number} is not null and ${table.creditOfId} is null)`
    ),
    uniqueIndex("invoice_number_uidx").on(table.organizationId, table.number),
    uniqueIndex("invoice_import_uidx").on(table.organizationId, table.importSource, table.importId),
    check(
      "invoice_import",
      sql`(${table.importSource} is null and ${table.importId} is null) or
        (${table.importSource} is not null and ${table.importId} is not null and ${table.number} is not null)`
    ),
    uniqueIndex("invoice_sequence_uidx").on(table.organizationId, table.seriesYear, table.sequence),
    index("invoice_updated_idx").on(table.organizationId, table.updatedAt, table.id),
    index("invoice_customer_idx")
      .on(table.organizationId, table.customerId)
      .where(sql`${table.customerId} is not null`),
    index("invoice_credit_idx")
      .on(table.organizationId, table.creditOfId)
      .where(sql`${table.creditOfId} is not null`),
    foreignKey({
      name: "invoice_credit_original_fk",
      columns: [table.organizationId, table.creditOfId],
      foreignColumns: [table.organizationId, table.id],
    }),
    check("invoice_version", sql`${table.version} > 0`),
    check(
      "invoice_lock_state",
      sql`${table.lockVersion} >= 0 and (${table.lockVersion} = 0 or ${table.number} is not null)
        and (${table.lockedAt} is not null) = (${table.lockVersion} % 2 = 1)`
    ),
    check(
      "invoice_appearance",
      sql`${table.appearance} is not null or ${table.number} is not null`
    ),
    check(
      "invoice_totals",
      sql`${table.grossHalere} = ${table.netHalere} + ${table.vatHalere} and (
        (${table.creditOfId} is null and ${table.credit} is null and ${table.netHalere} >= 0 and ${table.vatHalere} >= 0
          and ${table.creditedHalere} between 0 and ${table.grossHalere}
          and ((${table.creditVersion} = 0 and ${table.creditedHalere} = 0)
            or (${table.creditVersion} > 0 and ${table.creditedHalere} > 0 and ${table.number} is not null)))
        or (${table.creditOfId} is not null and ${table.creditOfId} <> ${table.id}
          and ${table.credit} is not null and (${table.credit}->>'originalId') is not distinct from ${table.creditOfId}::text
          and ${table.number} is not null and ${table.netHalere} < 0 and ${table.vatHalere} <= 0
          and ${table.creditVersion} = 0 and ${table.creditedHalere} = 0)
      )`
    ),
    check("invoice_customer", sql`(${table.customerId} is null) = (${table.customer} is null)`),
    check(
      "invoice_status",
      sql`(
    ${table.number} is null and ${table.issuedAt} is null and ${table.sequence} is null
    and ${table.seriesYear} is null and ${table.variableSymbol} is null
  ) or (
    ${table.number} is not null and ${table.issuedAt} is not null
    and ((${table.sequence} is not null and ${table.sequence} between 1 and 999999
          and ${table.seriesYear} is not null and ${table.seriesYear} between 1000 and 9999)
      or (${table.importSource} is not null and ${table.sequence} is null and ${table.seriesYear} is null))
    and ${table.issueDate} is not null and ${table.dueDate} >= ${table.issueDate} and ${table.dueDate} is not null
    and ${table.customerId} is not null
  )`
    ),
  ]
);

// Labels are organizational metadata, independent of financial revisions.
export const invoiceTag = pgTable(
  "invoice_tag",
  {
    organizationId: profile(),
    key: text("key").notNull(),
    name: text("name").notNull(),
    color: text("color").notNull(),
    // A custom color can share its exact HEX value with a palette swatch.
    paletteKey: text("palette_key"),
  },
  (table) => [
    primaryKey({ columns: [table.organizationId, table.key] }),
    check("invoice_tag_color", sql`${table.color} ~ '^#[0-9a-fA-F]{6}$'`),
  ]
);

export const invoiceTagLink = pgTable(
  "invoice_tag_link",
  {
    organizationId: text("organization_id").notNull(),
    invoiceId: uuid("invoice_id").notNull(),
    tagKey: text("tag_key").notNull(),
  },
  (table) => [
    primaryKey({ columns: [table.organizationId, table.invoiceId, table.tagKey] }),
    index("invoice_tag_lookup_idx").on(table.organizationId, table.tagKey, table.invoiceId),
    foreignKey({
      name: "invoice_tag_link_invoice_fk",
      columns: [table.organizationId, table.invoiceId],
      foreignColumns: [invoice.organizationId, invoice.id],
    }).onDelete("cascade"),
    foreignKey({
      name: "invoice_tag_link_tag_fk",
      columns: [table.organizationId, table.tagKey],
      foreignColumns: [invoiceTag.organizationId, invoiceTag.key],
    }).onDelete("cascade"),
  ]
);

export const invoiceLockEvent = pgTable(
  "invoice_lock_event",
  {
    organizationId: profile(),
    invoiceId: uuid("invoice_id").notNull(),
    lockVersion: integer("lock_version").notNull(),
    version: integer("version").notNull(),
    locked: boolean("locked").notNull(),
    at: timestamp("at", { withTimezone: true }).notNull(),
    userId: text("user_id").notNull(),
    surface: text("surface").notNull(),
    requestId: uuid("request_id").notNull(),
  },
  (table) => [
    primaryKey({ columns: [table.organizationId, table.invoiceId, table.lockVersion] }),
    foreignKey({
      name: "invoice_lock_event_invoice_fk",
      columns: [table.organizationId, table.invoiceId],
      foreignColumns: [invoice.organizationId, invoice.id],
    }).onDelete("cascade"),
    uniqueIndex("invoice_lock_event_request_uidx").on(table.organizationId, table.requestId),
  ]
);

// Internal notes never become part of a printable invoice or its saved revisions.
export const invoiceInternalNote = pgTable(
  "invoice_internal_note",
  {
    organizationId: profile(),
    invoiceId: uuid("invoice_id").notNull(),
    id: uuid("id").notNull(),
    userId: text("user_id").notNull(),
    text: text("text").notNull(),
    version: integer("version").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull(),
  },
  (table) => [
    primaryKey({ columns: [table.organizationId, table.invoiceId, table.id] }),
    foreignKey({
      name: "invoice_internal_note_invoice_fk",
      columns: [table.organizationId, table.invoiceId],
      foreignColumns: [invoice.organizationId, invoice.id],
    }).onDelete("cascade"),
    check("invoice_internal_note_version", sql`${table.version} > 0`),
  ]
);

// One receipt per successful transition, also the source of the detail timeline.
// Keep the request ID after a draft is deleted to reject a late network retry.
export const invoiceChange = pgTable(
  "invoice_change",
  {
    organizationId: profile(),
    requestId: uuid("request_id").notNull(),
    requestHash: text("request_hash").notNull(),
    invoiceId: uuid("invoice_id").notNull(),
    version: integer("version").notNull(),
    type: text("type", { enum: ["created", "updated", "issued", "corrected"] }).notNull(),
    // A correction records the superseded issued version, including its original appearance.
    previousInvoice: jsonb("previous_invoice"),
    at: timestamp("at", { withTimezone: true }).notNull(),
    userId: text("user_id").notNull(),
    surface: text("surface").notNull(),
  },
  (table) => [
    primaryKey({ columns: [table.organizationId, table.requestId] }),
    check(
      "invoice_change_snapshot",
      sql`(${table.type} = 'corrected') = (${table.previousInvoice} is not null)`
    ),
    uniqueIndex("invoice_change_version_uidx").on(
      table.organizationId,
      table.invoiceId,
      table.version
    ),
  ]
);

// Each explicit send or retry has its own receipt. Keep the approved message
// and the exact issued revision here. The queue only needs the delivery ID.
export const invoiceDelivery = pgTable(
  "invoice_delivery",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    organizationId: profile(),
    requestId: uuid("request_id").notNull(),
    requestHash: text("request_hash").notNull(),
    invoiceId: uuid("invoice_id").notNull(),
    version: integer("version").notNull(),
    kind: text("kind", { enum: ["invoice", "reminder"] })
      .default("invoice")
      .notNull(),
    // New invoice emails record zero when no credits were reviewed. Older
    // deliveries lack this snapshot and are safe only on uncredited invoices.
    creditVersion: integer("credit_version"),
    // A reminder must still refer to the approved balance at SMTP handoff.
    paymentVersion: integer("payment_version"),
    outstandingHalere: bigint("outstanding_halere", { mode: "number" }),
    recipient: text("recipient").notNull(),
    subject: text("subject").notNull(),
    message: text("message").notNull(),
    replyTo: text("reply_to").notNull(),
    fromAddress: text("from_address").notNull(),
    status: text("status", {
      enum: ["queued", "sending", "sent", "failed", "unknown", "cancelled", "bounced"],
    })
      .default("queued")
      .notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
    startedAt: timestamp("started_at", { withTimezone: true }),
    sentAt: timestamp("sent_at", { withTimezone: true }),
    bouncedAt: timestamp("bounced_at", { withTimezone: true }),
    userId: text("user_id").notNull(),
    surface: text("surface").notNull(),
    retryOf: uuid("retry_of"),
  },
  (table) => [
    foreignKey({
      name: "invoice_delivery_invoice_fk",
      columns: [table.organizationId, table.invoiceId],
      foreignColumns: [invoice.organizationId, invoice.id],
    }).onDelete("cascade"),
    foreignKey({
      name: "invoice_delivery_retry_fk",
      columns: [table.retryOf],
      foreignColumns: [table.id],
    }),
    check("invoice_delivery_version", sql`${table.version} > 0`),
    check(
      "invoice_delivery_kind",
      sql`(
        ${table.kind} = 'invoice' and (${table.creditVersion} is null or ${table.creditVersion} >= 0)
        and ${table.paymentVersion} is null and ${table.outstandingHalere} is null
      ) or (
        ${table.kind} = 'reminder' and ${table.creditVersion} is null
        and ${table.paymentVersion} is not null and ${table.paymentVersion} >= 0
        and ${table.outstandingHalere} is not null and ${table.outstandingHalere} between 1 and 9007199254740991
      )`
    ),
    check(
      "invoice_delivery_status",
      sql`(${table.status} in ('queued', 'sending', 'sent', 'failed', 'unknown', 'cancelled')
          and ${table.bouncedAt} is null)
        or (${table.status} = 'bounced' and ${table.sentAt} is not null and ${table.bouncedAt} is not null)`
    ),
    uniqueIndex("invoice_delivery_request_uidx").on(table.organizationId, table.requestId),
    uniqueIndex("invoice_delivery_retry_uidx").on(table.retryOf),
    uniqueIndex("invoice_delivery_pending_uidx")
      .on(table.organizationId, table.invoiceId, table.version, sql`lower(${table.recipient})`)
      .where(sql`${table.status} in ('queued', 'sending')`),
    index("invoice_delivery_history_idx").on(
      table.organizationId,
      table.invoiceId,
      table.createdAt
    ),
    index("invoice_delivery_rate_idx").on(table.organizationId, table.createdAt),
  ]
);

// Payments belong to the invoice across corrections. A reversal retains the
// original entry, both actors and both request receipts for safe retries.
export const invoicePayment = pgTable(
  "invoice_payment",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    organizationId: profile(),
    invoiceId: uuid("invoice_id").notNull(),
    version: integer("version").notNull(),
    amountHalere: bigint("amount_halere", { mode: "number" }).notNull(),
    refund: boolean("refund").default(false).notNull(),
    paidOn: date("paid_on").notNull(),
    method: text("method", { enum: ["bank", "cash"] }).notNull(),
    note: text("note").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
    userId: text("user_id").notNull(),
    surface: text("surface").notNull(),
    requestId: uuid("request_id").notNull(),
    requestHash: text("request_hash").notNull(),
    reversedAt: timestamp("reversed_at", { withTimezone: true }),
    reversedBy: text("reversed_by"),
    reversedSurface: text("reversed_surface"),
    reverseRequestId: uuid("reverse_request_id"),
    reverseRequestHash: text("reverse_request_hash"),
  },
  (t) => [
    foreignKey({
      name: "invoice_payment_invoice_fk",
      columns: [t.organizationId, t.invoiceId],
      foreignColumns: [invoice.organizationId, invoice.id],
    }).onDelete("cascade"),
    check("invoice_payment_version", sql`${t.version} > 0`),
    check("invoice_payment_amount", sql`${t.amountHalere} between 1 and 9007199254740991`),
    check("invoice_payment_method", sql`${t.method} in ('bank', 'cash')`),
    check(
      "invoice_payment_reversal",
      sql`num_nonnulls(${t.reversedAt}, ${t.reversedBy}, ${t.reversedSurface}, ${t.reverseRequestId}, ${t.reverseRequestHash}) in (0, 5)`
    ),
    uniqueIndex("invoice_payment_profile_uidx").on(t.organizationId, t.id),
    uniqueIndex("invoice_payment_request_uidx").on(t.organizationId, t.requestId),
    uniqueIndex("invoice_payment_reverse_request_uidx").on(t.organizationId, t.reverseRequestId),
    index("invoice_payment_history_idx").on(t.organizationId, t.invoiceId, t.createdAt),
  ]
);

// The routing address and optional, latest known balance live only as long
// as the connection. Receipts outlive disconnection and address rotation.
export const bankConnection = pgTable(
  "bank_connection",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    organizationId: profile(),
    memberId: text("member_id")
      .notNull()
      .references(() => member.id, { onDelete: "cascade" }),
    account: text("account").notNull(),
    address: text("address").notNull(),
    version: integer("version").notNull().default(1),
    activatedAt: timestamp("activated_at", { withTimezone: true }).defaultNow().notNull(),
    autoMatchSince: timestamp("auto_match_since", { withTimezone: true }),
    trackBalanceSince: timestamp("track_balance_since", { withTimezone: true }),
    lastReceivedAt: timestamp("last_received_at", { withTimezone: true }),
    problem: text("problem", { enum: ["format", "account", "conflict"] }),
    balanceHalere: bigint("balance_halere", { mode: "number" }),
    balanceKind: text("balance_kind", { enum: ["available", "booked", "current"] }),
    // Bank-reported minute, in local Czech time. Never use SMTP delivery order.
    balanceAsOf: text("balance_as_of"),
    balanceConflict: boolean("balance_conflict").notNull().default(false),
  },
  (t) => [
    uniqueIndex("bank_connection_address_uidx").on(t.address),
    uniqueIndex("bank_connection_account_uidx").on(t.organizationId, t.account),
    check(
      "bank_connection_balance",
      sql`
      (${t.balanceAsOf} is null and ${t.balanceKind} is null and ${t.balanceHalere} is null and not ${t.balanceConflict})
      or (${t.trackBalanceSince} is not null and ${t.balanceAsOf} is not null and ${t.balanceKind} is not null
      and (${t.balanceHalere} is null) = ${t.balanceConflict})`
    ),
  ]
);

// Keep the original receipt and discrepancy separate from ordinary payment history.
// A linked payment (including a reversed one) always consumes the receipt.
export const bankTransaction = pgTable(
  "bank_transaction",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    organizationId: profile(),
    source: text("source").$type<"test" | "airbank">().notNull(),
    externalId: text("external_id").notNull(),
    account: text("account").notNull(),
    variableSymbol: text("variable_symbol").notNull(),
    amountHalere: bigint("amount_halere", { mode: "number" }).notNull(),
    paidOn: date("paid_on").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
    userId: text("user_id").notNull(),
    expectedHalere: bigint("expected_halere", { mode: "number" }),
    reason: text("reason", {
      enum: [
        "missing_symbol",
        "unknown_symbol",
        "ambiguous",
        "cash",
        "account",
        "date",
        "settled",
        "partial",
        "overpayment",
        "possible_duplicate",
        "manual",
        "own_transfer",
        "reopened",
      ],
    }),
    paymentId: uuid("payment_id"),
    reviewVersion: integer("review_version").default(0).notNull(),
    reviewedAt: timestamp("reviewed_at", { withTimezone: true }),
    reviewedBy: text("reviewed_by"),
  },
  (t) => [
    uniqueIndex("bank_transaction_receipt_uidx").on(t.organizationId, t.source, t.externalId),
    uniqueIndex("bank_transaction_payment_uidx").on(t.paymentId),
    index("bank_transaction_history_idx").on(t.organizationId, t.createdAt),
    foreignKey({
      name: "bank_transaction_payment_fk",
      columns: [t.organizationId, t.paymentId],
      foreignColumns: [invoicePayment.organizationId, invoicePayment.id],
    }),
    check("bank_transaction_amount", sql`${t.amountHalere} between 1 and 9007199254740991`),
    check(
      "bank_transaction_review",
      sql`
      (${t.reviewedAt} is null) = (${t.reviewedBy} is null)
      and (${t.reason} is not null or (${t.paymentId} is not null and ${t.reviewedAt} is null))`
    ),
  ]
);

// Private tax preferences are independent of the invoice supplier snapshot.
export const accountingSettings = pgTable(
  "accounting_settings",
  {
    organizationId: profile().primaryKey(),
    version: integer("version").notNull(),
    method: text("method", { enum: ["flat-tax", "flat-expenses", "records", "books"] }),
    band: integer("band"),
    format: text("format", { enum: ["bundle", "pdf", "isdoc", "excel", "csv"] }).notNull(),
  },
  (t) => [
    check(
      "accounting_band",
      sql`${t.band} is null or (${t.method} is not distinct from 'flat-tax' and ${t.band} between 1 and 3)`
    ),
  ]
);

// Keep just the last complete selection per period. No invoices or file contents.
export const accountingExport = pgTable(
  "accounting_export",
  {
    organizationId: profile(),
    from: date("from_date").notNull(),
    to: date("to_date").notNull(),
    dateBy: text("date_by", { enum: ["issue", "tax"] }).notNull(),
    exportedAt: timestamp("exported_at", { withTimezone: true }).notNull(),
    documents: jsonb("documents")
      .$type<{ id: string; number: string; version: number }[]>()
      .notNull(),
  },
  (t) => [primaryKey({ columns: [t.organizationId, t.from, t.to, t.dateBy] })]
);

// Preserve the prior decision when a receipt becomes pending again. The old
// invoice payment, if any, stays in the ledger with its reversal.
export const bankReopening = pgTable(
  "bank_reopening",
  {
    transactionId: uuid("transaction_id")
      .notNull()
      .references(() => bankTransaction.id, { onDelete: "cascade" }),
    reviewVersion: integer("review_version").notNull(),
    organizationId: profile(),
    paymentId: uuid("payment_id"),
    reviewedAt: timestamp("reviewed_at", { withTimezone: true }),
    reviewedBy: text("reviewed_by"),
    reopenedAt: timestamp("reopened_at", { withTimezone: true }).defaultNow().notNull(),
    reopenedBy: text("reopened_by").notNull(),
  },
  (t) => [
    primaryKey({ columns: [t.transactionId, t.reviewVersion] }),
    foreignKey({
      name: "bank_reopening_payment_fk",
      columns: [t.organizationId, t.paymentId],
      foreignColumns: [invoicePayment.organizationId, invoicePayment.id],
    }),
  ]
);

import { randomUUID } from "node:crypto";
import { and, eq, inArray, lte, ne, sql } from "drizzle-orm";
import { z } from "zod";
import {
  customer,
  operationEvent,
  organization,
  recurringInvoice as template,
  supplierSettings,
  type Database,
} from "@cinkbot/db";
import {
  calculateDraftTotals,
  copyCustomer,
  copySupplier,
  draftSnapshot,
  invoiceInput,
  invoiceBlockers,
} from "./invoice.ts";
import { issueScheduledInvoice, previewInvoice } from "./invoice-operations.ts";
import {
  enqueueScheduledInvoice,
  invoiceFromAddress,
  scheduledMailProblem,
} from "./invoice-email-operations.ts";
import { defineOperation, OperationError, type Transaction } from "./operations.ts";
import { pragueToday, supplierForYear } from "./supplier-operations.ts";
import {
  expandRecurring,
  firstOnOrAfter,
  followingDate,
  forecast,
  offsetDate,
  previousMonthEnd,
  pragueTime,
  recurringChange,
  recurringKey,
  recurringList,
  recurringRecord,
  recurringSearch,
  recurringTerms,
  recurringInterval,
  recurringWrite,
  scheduleDate,
  type Interval,
  type RecurringInvoice,
} from "./recurring.ts";

type Key = z.output<typeof recurringKey>;
type Row = typeof template.$inferSelect;
type Business = { id: string; name: string };
type Terms = z.output<typeof recurringTerms>;

const key = (input: Key) =>
  and(eq(template.organizationId, input.organizationId), eq(template.id, input.id));
const buyerJoin = and(
  eq(template.organizationId, customer.organizationId),
  eq(template.customerId, customer.id)
);
const profileJoin = eq(supplierSettings.organizationId, template.organizationId);
const archivedProblem = "Odběratel je v archivu. Vyberte jiný kontakt nebo ho obnovte.";
const vatProblem = "Změnilo se plátcovství DPH. Zkontrolujte sazby DPH na položkách.";

// Show a known blocker before the next due date. This is a read projection
// only. Restoring the profile or contact before the run needs no repair.
function reviewReason() {
  return sql<string | null>`case
    when ${template.status} <> 'active' then null
    when ${customer.archived} then ${archivedProblem}
    when (${template.terms} ->> 'payer')::boolean <> coalesce(${supplierSettings.vatStatus} = 'payer', false)
      then ${vatProblem}
    when ${template.terms} ->> 'sendTime' is null then null
    when ${customer.email} = '' then 'V kontaktech doplňte e-mail odběratele.'
    when coalesce(${supplierSettings.email}, '') = '' then 'Ve fakturačním profilu doplňte e-mail pro odpovědi.'
    when ${!invoiceFromAddress()}::boolean then 'Odesílání faktur e-mailem není nastavené.'
  end`;
}

function period({ unit, every, monthEnd, anchorDay }: Interval) {
  return { unit, every, monthEnd, anchorDay };
}

function record(
  row: Row,
  buyer: typeof customer.$inferSelect,
  review: string | null = null
): RecurringInvoice {
  const {
    organizationId,
    id,
    version,
    name,
    customerId,
    startDate,
    nextDate,
    lastDate,
    endDate,
    status,
    problem,
  } = row;
  if (status === "deleted") throw new OperationError("not_found");
  const terms = recurringTerms.parse(row.terms);
  return {
    organizationId,
    id,
    version,
    name,
    customerId,
    startDate,
    nextDate,
    lastDate,
    endDate,
    status,
    problem: review ?? problem,
    interval: period(row),
    ...terms,
    totals: calculateDraftTotals(terms.items),
    // Archived contacts remain visible for repair, but cannot be used for issuance.
    customerArchived: buyer.archived,
    customer: {
      kind: "customer",
      organizationId,
      sourceId: buyer.id,
      sourceVersion: buyer.version,
      fields: draftSnapshot.options[1].shape.fields.parse(buyer),
    },
  };
}

async function find(tx: Transaction, input: Key) {
  const [result] = await tx
    .select({
      row: template,
      buyer: customer,
      review: reviewReason(),
      account: supplierSettings.bankAccount,
      labels: supplierSettings.bankAccountLabels,
    })
    .from(template)
    .innerJoin(customer, buyerJoin)
    .leftJoin(supplierSettings, profileJoin)
    .where(and(key(input), ne(template.status, "deleted")));
  if (!result) throw new OperationError("not_found");
  return result;
}

export const readRecurringInvoice = defineOperation({
  name: "read_recurring_invoice",
  description:
    "Read a recurring template. Use list_invoices with recurringId for its issued documents.",
  permission: "invoice:read",
  kind: "read",
  input: recurringKey,
  output: recurringRecord,
  async run({ tx }, input) {
    const { row, buyer, review } = await find(tx, input);
    return record(row, buyer, review);
  },
});

// Resolve the current account for display only. A template with no override
// must still follow future changes to the profile's default.
export const readRecurringPage = defineOperation({
  ...readRecurringInvoice,
  name: "read_recurring_page",
  output: z.strictObject({
    template: recurringRecord,
    namedAccount: z.object({ number: z.string(), label: z.string() }).optional(),
  }),
  async run(context, input) {
    const { row, buyer, review, account, labels } = await find(context.tx, input);
    const template = record(row, buyer, review);
    if (template.paymentMethod !== "bank") return { template };
    const number = template.bankAccountOverride ?? account;
    const label = number && labels?.[number];
    return number && label ? { template, namedAccount: { number, label } } : { template };
  },
});

function fold(text: string) {
  return text.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase().replace(/\s+/g, " ").trim();
}

export const listRecurringInvoices = defineOperation({
  name: "list_recurring_invoices",
  description:
    "Search recurring templates by name or customer, with the next twelve calendar months of expected net amounts for all matching active schedules.",
  permission: "invoice:read",
  kind: "read",
  input: recurringSearch,
  output: recurringList,
  async run({ tx }, input) {
    const { organizationId, search, offset, limit } = input;
    // Keep item descriptions and billing data out of the forecast scan.
    const rows = await tx
      .select({
        id: template.id,
        name: template.name,
        buyer: customer.name,
        status: template.status,
        review: reviewReason(),
        nextDate: template.nextDate,
        endDate: template.endDate,
        netHalere: template.netHalere,
        unit: template.unit,
        every: template.every,
        monthEnd: template.monthEnd,
        anchorDay: template.anchorDay,
      })
      .from(template)
      .innerJoin(customer, buyerJoin)
      .leftJoin(supplierSettings, profileJoin)
      .where(and(eq(template.organizationId, organizationId), ne(template.status, "deleted")))
      .orderBy(
        sql`case when (${reviewReason()}) is not null or ${template.status} = 'blocked' then 0
          when ${template.status} = 'active' then 1 when ${template.status} = 'paused' then 2 else 3 end`,
        template.nextDate,
        template.name,
        template.id
      );
    const query = fold(search);
    const matches = query
      ? rows.filter((row) => fold(row.name + " " + row.buyer).includes(query))
      : rows;
    const active = matches.filter((row) => row.status === "active" && !row.review);
    const page = matches.slice(offset, offset + limit);
    const details = page.length
      ? await tx
          .select({ row: template, buyer: customer })
          .from(template)
          .innerJoin(customer, buyerJoin)
          .where(
            and(
              eq(template.organizationId, organizationId),
              ne(template.status, "deleted"),
              inArray(
                template.id,
                page.map((t) => t.id)
              )
            )
          )
      : [];
    const byId = new Map(details.map((item) => [item.row.id, item]));
    return {
      items: page.flatMap(({ id, review }) => {
        const detail = byId.get(id);
        return detail ? [record(detail.row, detail.buyer, review)] : [];
      }),
      total: matches.length,
      activeCount: active.length,
      forecast: forecast(
        active.map((row) => ({ ...row, interval: period(row) })),
        pragueToday()
      ),
    };
  },
});

function contents(
  terms: Terms,
  issueDate: string,
  supplier: ReturnType<typeof copySupplier>,
  buyer: typeof customer.$inferSelect
) {
  const { organizationId } = supplier;
  const {
    dueDays,
    previousMonthTax,
    payer,
    items,
    intro,
    note,
    sendTime: _sendTime,
    ...rest
  } = terms;
  const expand = (text: string) => expandRecurring(text, issueDate);
  const { searchText: _, ...contact } = buyer;
  const result = invoiceInput.safeParse({
    organizationId,
    supplier,
    customer: copyCustomer(organizationId, contact),
    issueDate,
    dueDate: offsetDate(issueDate, dueDays),
    taxDate: payer ? (previousMonthTax ? previousMonthEnd(issueDate) : issueDate) : "",
    items: items.map((item) => ({
      ...item,
      name: expand(item.name),
      description: expand(item.description),
    })),
    note: expand(note),
    intro: expand(intro ?? ""),
    ...rest,
  });
  if (!result.success) throw new OperationError("invalid_input");
  const blockers = invoiceBlockers(result.data);
  if (blockers.length) throw new OperationError("invalid_input", blockers.slice(0, 5));
  return result.data;
}

async function update(tx: Transaction, row: Row, values: Partial<Row>) {
  const [updated] = await tx
    .update(template)
    .set({ ...values, version: row.version + 1 })
    .where(and(key(row), eq(template.version, row.version)))
    .returning();
  if (!updated) throw new OperationError("conflict");
  return updated;
}

// The caller holds the profile write lock. One occurrence, its number, audit
// entry and the schedule transition always commit together.
async function issueDue(
  tx: Transaction,
  business: Business,
  row: Row,
  buyer: typeof customer.$inferSelect
) {
  const { nextDate, organizationId, id, userId } = row;
  const block = (problem: string) => update(tx, row, { status: "blocked", problem });
  if (buyer.archived) return block(archivedProblem);
  const terms = recurringTerms.parse(row.terms);
  const { supplier } = await supplierForYear(tx, business, Number(nextDate.slice(0, 4)), false);
  if (terms.payer !== (supplier.vatStatus === "payer")) return block(vatProblem);
  if (terms.sendTime) {
    const problem = scheduledMailProblem(buyer.email, supplier.email);
    if (problem) return block(problem);
  }
  let queuing = false;
  try {
    const values = contents(terms, nextDate, copySupplier(organizationId, supplier), buyer);
    const next = followingDate(nextDate, period(row));
    // Roll back the number, invoice and job together before marking a rejected
    // occurrence as blocked. SMTP runs separately, only after the commit.
    return await tx.transaction(async (occurrence) => {
      const issued = await issueScheduledInvoice(occurrence, business, userId, id, values);
      await occurrence.insert(operationEvent).values({
        id: randomUUID(),
        organizationId,
        userId,
        surface: "scheduler",
        operation: "issue_recurring_invoice",
        recordId: issued.id,
      });
      if (terms.sendTime) {
        queuing = true;
        await enqueueScheduledInvoice(occurrence, issued, userId);
      }
      return update(occurrence, row, {
        lastDate: nextDate,
        nextDate: next,
        status: row.endDate && next > row.endDate ? "ended" : "active",
      });
    });
  } catch (cause) {
    if (!(cause instanceof OperationError || cause instanceof RangeError)) throw cause;
    if (cause instanceof OperationError && cause.code === "rate_limited")
      return block(
        "Vyčerpali jste limit 100 e-mailů za 24 hodin. Až se limit uvolní, šablonu znovu uložte."
      );
    if (queuing)
      return block("E-mail se nepodařilo připravit. Zkontrolujte adresy a e-mailovou šablonu.");
    return block(
      "Fakturu se nepodařilo vystavit. Zkontrolujte údaje dodavatele, účet, číslování a položky šablony."
    );
  }
}

function checkRecipient(email: string, replyTo: string, expected?: string) {
  if (expected !== undefined && expected !== email)
    throw new OperationError("conflict", [{ field: "expectedRecipient", code: "changed" }]);
  if (scheduledMailProblem(email, replyTo)) {
    const issue = !email
      ? { field: "customerId", code: "missing_email" }
      : !replyTo
        ? { field: "sendTime", code: "missing_reply_to" }
        : { field: "sendTime", code: "mail_unavailable" };
    throw new OperationError("invalid_input", [issue]);
  }
}

function manualLine(item: Terms["items"][number]) {
  return { ...item, sourceId: null, sourceVersion: null };
}

async function prepareRecurring(
  context: Parameters<typeof previewInvoice.run>[0],
  input: z.output<typeof recurringWrite>
) {
  const { tx, business, actor } = context;
  const {
    id,
    organizationId,
    version,
    customerId,
    name,
    nextDate: requested,
    endDate,
    unit,
    every,
    monthEnd,
    expectedRecipient,
    ...fields
  } = input;
  const saved = version ? (await find(tx, input)).row : null;
  if (saved && (saved.version !== version || saved.status === "ended"))
    throw new OperationError("conflict");
  const previous = saved ? recurringTerms.parse(saved.terms) : null;
  const sendTime = fields.sendTime === undefined ? (previous?.sendTime ?? null) : fields.sendTime;
  if (sendTime && !context.permissions.includes("invoice:send"))
    throw new OperationError("access_denied");
  const [buyer] = await tx
    .select()
    .from(customer)
    .where(
      and(
        eq(customer.id, customerId),
        eq(customer.organizationId, organizationId),
        eq(customer.archived, false)
      )
    );
  if (!buyer) throw new OperationError("not_found");
  // Editing a price in February must not turn a schedule for the 31st into the 28th.
  const interval = recurringInterval(
    requested,
    unit,
    every,
    monthEnd,
    saved ? { nextDate: saved.nextDate, interval: period(saved) } : null
  );
  const now = new Date();
  const today = pragueToday(now);
  const nextDate = scheduleDate(requested, interval);
  if (
    nextDate < today ||
    (saved?.lastDate && nextDate <= saved.lastDate) ||
    (endDate && endDate < nextDate)
  )
    throw new OperationError("invalid_input");
  const { supplier } = await supplierForYear(tx, business, Number(nextDate.slice(0, 4)), false);
  if (sendTime) checkRecipient(buyer.email, supplier.email, expectedRecipient);
  const payer = supplier.vatStatus === "payer";
  if (!payer && fields.previousMonthTax) throw new OperationError("invalid_input");
  const terms = {
    ...fields,
    sendTime,
    intro: fields.intro ?? (previous ? (previous.intro ?? "") : supplier.defaultIntro),
    payer,
  };
  let preview: Awaited<ReturnType<typeof previewInvoice.run>>;
  try {
    followingDate(nextDate, interval);
    const values = contents(terms, nextDate, copySupplier(organizationId, supplier), buyer);
    preview = await previewInvoice.run(context, {
      id: randomUUID(),
      organizationId,
      version: 0,
      invoice: values,
    });
  } catch (cause) {
    if (cause instanceof RangeError) throw new OperationError("invalid_input");
    throw cause;
  }
  // Validate catalog references on selection, then keep the agreed prices
  // independent of future edits or archival in the catalog.
  terms.items = terms.items.map(manualLine);
  const data = {
    organizationId,
    id,
    userId: actor.userId,
    customerId,
    name,
    // Omit the new JSON key entirely for issue-only templates so older
    // workers can continue to read those terms during a rolling upgrade.
    terms: { ...terms, sendTime: sendTime ?? undefined },
    ...interval,
    netHalere: preview.totals.netHalere,
    startDate: saved?.lastDate ? saved.startDate : nextDate,
    nextDate,
    endDate,
    status: saved?.status === "paused" ? ("paused" as const) : ("active" as const),
    problem: null,
  };
  return {
    saved,
    buyer,
    data,
    preview,
    issuesOnSave:
      data.status === "active" && nextDate === today && (!sendTime || sendTime <= pragueTime(now)),
  };
}

export const previewRecurringInvoice = defineOperation({
  name: "preview_recurring_invoice",
  description:
    "Preview the next invoice with current data, expanded placeholders, totals and whether saving the template would issue immediately. Never saves or assigns a number.",
  permission: "invoice:recurring:write",
  additionalPermissions: ["invoice:read", "invoice:write", "directory:read"],
  kind: "read",
  input: recurringWrite,
  output: previewInvoice.output.extend({
    nextDate: recurringWrite.shape.nextDate,
    sendTime: recurringRecord.shape.sendTime,
    issuesOnSave: z
      .boolean()
      .describe(
        "Saving this active template attempts to issue immediately. Number availability is checked at issuance."
      ),
  }),
  async run(context, input) {
    const { data, preview, issuesOnSave } = await prepareRecurring(context, input);
    if (!input.version) {
      // Mirror the create path's unique key check without reserving the ID.
      const [existing] = await context.tx
        .select({ id: template.id })
        .from(template)
        .where(key(input));
      if (existing) throw new OperationError("conflict");
    }
    return {
      ...preview,
      invoice: { ...preview.invoice, items: preview.invoice.items.map(manualLine) },
      nextDate: data.nextDate,
      sendTime: data.terms.sendTime ?? null,
      issuesOnSave,
    };
  },
});

export const saveRecurringInvoice = defineOperation({
  name: "save_recurring_invoice",
  description:
    "Preview first. Create with a new UUID and version 0 or edit at the current version. Active templates issue numbered invoices. Set sendTime (HH:mm, Prague) to issue and email the PDF at that time with invoice:send. Null disables email. If already due today, saving can issue and send immediately. Use {obdobi}, {minule_obdobi}, {mesic}, {rok}, {datum} in items or notes.",
  permission: "invoice:recurring:write",
  kind: "write",
  input: recurringWrite,
  output: recurringRecord,
  async run(context, input) {
    const { tx, business } = context;
    const { saved, buyer, data, issuesOnSave } = await prepareRecurring(context, input);
    let row = saved
      ? await update(tx, saved, data)
      : (
          await tx
            .insert(template)
            .values({ ...data, version: 1 })
            .onConflictDoNothing()
            .returning()
        )[0];
    if (!row) throw new OperationError("conflict");
    if (issuesOnSave) row = await issueDue(tx, business, row, buyer);
    return record(row, buyer);
  },
});

export const changeRecurringInvoice = defineOperation({
  name: "change_recurring_invoice",
  description:
    "Pause, resume or delete a recurring template. Resume skips paused dates and can issue today if due. Resuming automatic email requires invoice:send. Previously issued invoices are retained.",
  permission: "invoice:recurring:write",
  kind: "write",
  input: recurringChange,
  output: recurringKey
    .omit({ organizationId: true })
    .extend({ version: recurringRecord.shape.version }),
  async run({ tx, business, actor, permissions }, input) {
    const { row, buyer } = await find(tx, input);
    if (row.version !== input.version) throw new OperationError("conflict");
    let changed: Row;
    if (input.action === "delete")
      changed = await update(tx, row, { status: "deleted", problem: null });
    else if (input.action === "pause" && (row.status === "active" || row.status === "blocked"))
      changed = await update(tx, row, { status: "paused", problem: null });
    else if (input.action === "resume" && row.status === "paused") {
      const { sendTime } = recurringTerms.parse(row.terms);
      if (sendTime && !permissions.includes("invoice:send"))
        throw new OperationError("access_denied");
      const now = new Date();
      const today = pragueToday(now);
      const nextDate = firstOnOrAfter(row.nextDate, period(row), today);
      const ended = row.endDate && nextDate > row.endDate;
      if (sendTime && !ended) {
        const { supplier } = await supplierForYear(
          tx,
          business,
          Number(nextDate.slice(0, 4)),
          false
        );
        checkRecipient(buyer.email, supplier.email, input.expectedRecipient);
      }
      changed = await update(tx, row, {
        nextDate,
        userId: actor.userId,
        status: ended ? "ended" : "active",
      });
      if (
        changed.status === "active" &&
        nextDate === today &&
        (!sendTime || sendTime <= pragueTime(now))
      )
        changed = await issueDue(tx, business, changed, buyer);
    } else throw new OperationError("conflict");
    return { id: changed.id, version: changed.version };
  },
});

// One indexed scan per tick, then a short transaction per template. A restart
// catches up an overdue schedule one date at a time without flooding the queue.
export async function runRecurringInvoices(db: Database, day?: string) {
  const now = new Date();
  const today = day ?? pragueToday(now);
  // Filter before LIMIT so future slots cannot crowd out due templates.
  const dueByNow = and(
    eq(template.status, "active"),
    lte(template.nextDate, today),
    sql`(${template.nextDate} < ${today} or coalesce(${template.terms} ->> 'sendTime', '00:00') <= ${pragueTime(now)})`
  );
  const due = await db
    .select({ organizationId: template.organizationId, id: template.id, version: template.version })
    .from(template)
    .where(dueByNow)
    .orderBy(template.nextDate, template.organizationId, template.id)
    .limit(50);
  let issued = 0;
  const errors: unknown[] = [];
  for (const candidate of due) {
    try {
      const result = await db.transaction(async (tx) => {
        const [business] = await tx
          .select({ id: organization.id, name: organization.name })
          .from(organization)
          .where(eq(organization.id, candidate.organizationId))
          .for("no key update");
        if (!business) return;
        const [current] = await tx
          .select({ row: template, buyer: customer })
          .from(template)
          .innerJoin(customer, buyerJoin)
          .where(and(key(candidate), eq(template.version, candidate.version), dueByNow));
        if (!current) return;
        return issueDue(tx, business, current.row, current.buyer);
      });
      if (result?.status === "active" || result?.status === "ended") issued++;
    } catch (cause) {
      // The failed occurrence rolled back. Finish the batch before notifying
      // the worker so one broken template cannot starve the other profiles.
      errors.push(cause);
    }
  }
  if (errors.length) throw new AggregateError(errors, "Failed to process recurring invoices");
  return issued;
}

import { inArray, sql } from "drizzle-orm";
import {
  bankReopening,
  bankTransaction,
  invoice,
  invoiceDelivery,
  invoicePayment,
  notificationReceipt,
  recurringInvoice,
} from "@cinkbot/db";
import { bankSources } from "./bank-operations.ts";
import { signedPayment } from "./invoice-payment-operations.ts";
import { notificationKind } from "./notifications.ts";

export function availableKinds(role: string) {
  return notificationKind.options.filter(
    (kind) => kind !== "payment" || (role === "owner" && bankSources().length > 0)
  );
}

// All consumers derive alerts from the same current facts. Resolving a payment,
// a successful resend or fixing a schedule removes the alert for everyone.
// The stable source key identifies the event even when its balance changes.
export function notificationFeed(
  viewer: { organizationId: string; memberId: string; role: string },
  audience: "member" | "integration"
) {
  const { organizationId, memberId } = viewer;
  // Even an owner's integration (including WebMCP) has no access to bank notices.
  // Exclude them before counting and paging so neither can reveal their existence.
  const transfers =
    audience === "member" && availableKinds(viewer.role).includes("payment")
      ? sql`
      union all
      select 'payment:' || id || case when b.review_version = 0 then '' else ':' || b.review_version end,
        'payment', id, variable_symbol, coalesce(r.reopened_at, created_at), amount_halere, source
      from ${bankTransaction} b
      left join ${bankReopening} r on r.transaction_id = b.id and r.review_version = b.review_version
        and r.organization_id = b.organization_id
      where b.organization_id = ${organizationId} and ${inArray(sql`b.source`, bankSources())}
        and b.reviewed_at is null and b.payment_id is null`
      : sql``;
  return sql`
    with latest as (
      select distinct on (invoice_id, kind)
        id, invoice_id, kind, status, created_at, started_at, sent_at, bounced_at
      from ${invoiceDelivery}
      where organization_id = ${organizationId} and status not in ('queued', 'sending', 'cancelled')
      order by invoice_id, kind, created_at desc, id desc
    ),
    events(id, kind, target, reference, at, amount, detail) as (
      select 'delivery:' || d.id, 'delivery', i.id, i.number,
        coalesce(d.bounced_at, d.started_at, d.created_at), null::bigint, d.status
      from latest d
      join ${invoice} i on i.organization_id = ${organizationId} and i.id = d.invoice_id
      where d.status in ('failed', 'bounced', 'unknown')
      union all
      select 'reminder:' || d.id, 'reminder', i.id, i.number, d.sent_at, balance.outstanding, null
      from latest d
      join ${invoice} i on i.organization_id = ${organizationId} and i.id = d.invoice_id
      cross join lateral (
        select i.gross_halere - i.credited_halere - coalesce(sum(${signedPayment}), 0) as outstanding
        from ${invoicePayment}
        where organization_id = ${organizationId} and invoice_id = i.id and reversed_at is null
      ) balance
      where d.kind = 'reminder' and d.status = 'sent' and balance.outstanding > 0
        and i.due_date < (now() at time zone 'Europe/Prague')::date
        and (d.sent_at at time zone 'Europe/Prague')::date < (now() at time zone 'Europe/Prague')::date
      union all
      select 'recurring:' || id || ':' || version, 'recurring', id, name,
        next_date::timestamp at time zone 'Europe/Prague', null, problem
      from ${recurringInvoice}
      where organization_id = ${organizationId} and status = 'blocked'
      ${transfers}
    ),
    feed as (
      select e.*, r.opened_at, r.digest_on
      from events e
      left join ${notificationReceipt} r on r.member_id = ${memberId} and r.event_id = e.id
    )`;
}

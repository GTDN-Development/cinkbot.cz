ALTER TABLE "invoice_delivery" DROP CONSTRAINT "invoice_delivery_kind";--> statement-breakpoint
ALTER TABLE "invoice_delivery" DROP CONSTRAINT "invoice_delivery_status";--> statement-breakpoint
ALTER TABLE "invoice_delivery" ADD COLUMN "credit_version" integer;--> statement-breakpoint
ALTER TABLE "invoice_delivery" ADD CONSTRAINT "invoice_delivery_kind" CHECK ((
        "invoice_delivery"."kind" = 'invoice' and ("invoice_delivery"."credit_version" is null or "invoice_delivery"."credit_version" >= 0)
        and "invoice_delivery"."payment_version" is null and "invoice_delivery"."outstanding_halere" is null
      ) or (
        "invoice_delivery"."kind" = 'reminder' and "invoice_delivery"."credit_version" is null
        and "invoice_delivery"."payment_version" is not null and "invoice_delivery"."payment_version" >= 0
        and "invoice_delivery"."outstanding_halere" is not null and "invoice_delivery"."outstanding_halere" between 1 and 9007199254740991
      ));--> statement-breakpoint
ALTER TABLE "invoice_delivery" ADD CONSTRAINT "invoice_delivery_status" CHECK (("invoice_delivery"."status" in ('queued', 'sending', 'sent', 'failed', 'unknown', 'cancelled')
          and "invoice_delivery"."bounced_at" is null)
        or ("invoice_delivery"."status" = 'bounced' and "invoice_delivery"."sent_at" is not null and "invoice_delivery"."bounced_at" is not null));
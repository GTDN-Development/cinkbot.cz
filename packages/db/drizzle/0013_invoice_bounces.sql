ALTER TABLE "invoice_delivery" DROP CONSTRAINT "invoice_delivery_status";--> statement-breakpoint
ALTER TABLE "invoice_delivery" ADD COLUMN "bounced_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "invoice_delivery" ADD CONSTRAINT "invoice_delivery_status" CHECK ((("invoice_delivery"."status" in ('queued', 'sending', 'sent', 'failed', 'unknown')
          or ("invoice_delivery"."status" = 'cancelled' and "invoice_delivery"."kind" = 'reminder')) and "invoice_delivery"."bounced_at" is null)
        or ("invoice_delivery"."status" = 'bounced' and "invoice_delivery"."sent_at" is not null and "invoice_delivery"."bounced_at" is not null));
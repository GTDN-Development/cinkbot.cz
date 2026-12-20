ALTER TABLE "invoice" DROP CONSTRAINT "invoice_status";--> statement-breakpoint
ALTER TABLE "invoice_change" ADD COLUMN "previous_invoice" jsonb;--> statement-breakpoint
ALTER TABLE "invoice" ADD CONSTRAINT "invoice_status" CHECK ((
    "invoice"."number" is null and "invoice"."issued_at" is null and "invoice"."sequence" is null
    and "invoice"."series_year" is null and "invoice"."variable_symbol" is null
  ) or (
    "invoice"."number" is not null and "invoice"."issued_at" is not null
    and "invoice"."sequence" is not null and "invoice"."sequence" between 1 and 999999
    and "invoice"."issue_date" is not null and "invoice"."due_date" >= "invoice"."issue_date" and "invoice"."due_date" is not null
    and "invoice"."series_year" is not null and "invoice"."series_year" between 1000 and 9999
    and "invoice"."customer_id" is not null
  ));--> statement-breakpoint
ALTER TABLE "invoice_change" ADD CONSTRAINT "invoice_change_snapshot" CHECK (("invoice_change"."type" = 'corrected') = ("invoice_change"."previous_invoice" is not null));
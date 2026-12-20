ALTER TABLE "invoice" DROP CONSTRAINT "invoice_totals";--> statement-breakpoint
ALTER TABLE "invoice" ADD COLUMN "credit_of_id" uuid;--> statement-breakpoint
ALTER TABLE "invoice" ADD COLUMN "credit" jsonb;--> statement-breakpoint
ALTER TABLE "invoice" ADD COLUMN "credited_halere" bigint DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "invoice" ADD COLUMN "credit_version" integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "invoice_payment" ADD COLUMN "refund" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "invoice" ADD CONSTRAINT "invoice_credit_original_fk" FOREIGN KEY ("organization_id","credit_of_id") REFERENCES "public"."invoice"("organization_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "invoice_credit_idx" ON "invoice" USING btree ("organization_id","credit_of_id") WHERE "invoice"."credit_of_id" is not null;--> statement-breakpoint
ALTER TABLE "invoice" ADD CONSTRAINT "invoice_totals" CHECK ("invoice"."gross_halere" = "invoice"."net_halere" + "invoice"."vat_halere" and (
        ("invoice"."credit_of_id" is null and "invoice"."credit" is null and "invoice"."net_halere" >= 0 and "invoice"."vat_halere" >= 0
          and "invoice"."credited_halere" between 0 and "invoice"."gross_halere"
          and (("invoice"."credit_version" = 0 and "invoice"."credited_halere" = 0)
            or ("invoice"."credit_version" > 0 and "invoice"."credited_halere" > 0 and "invoice"."number" is not null)))
        or ("invoice"."credit_of_id" is not null and "invoice"."credit_of_id" <> "invoice"."id"
          and "invoice"."credit" is not null and ("invoice"."credit"->>'originalId') is not distinct from "invoice"."credit_of_id"::text
          and "invoice"."number" is not null and "invoice"."net_halere" < 0 and "invoice"."vat_halere" <= 0
          and "invoice"."credit_version" = 0 and "invoice"."credited_halere" = 0)
      ));
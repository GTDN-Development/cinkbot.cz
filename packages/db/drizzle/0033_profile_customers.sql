-- The unique index must exist before either composite foreign key.
CREATE UNIQUE INDEX "customer_profile_id_uidx" ON "customer" USING btree ("organization_id","id");
--> statement-breakpoint
ALTER TABLE "invoice" ADD CONSTRAINT "invoice_profile_customer_fk" FOREIGN KEY ("organization_id","customer_id") REFERENCES "public"."customer"("organization_id","id") ON DELETE no action ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "recurring_invoice" ADD CONSTRAINT "recurring_invoice_profile_customer_fk" FOREIGN KEY ("organization_id","customer_id") REFERENCES "public"."customer"("organization_id","id") ON DELETE no action ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "invoice" DROP CONSTRAINT "invoice_customer_id_customer_id_fk";
--> statement-breakpoint
ALTER TABLE "recurring_invoice" DROP CONSTRAINT "recurring_invoice_customer_id_customer_id_fk";

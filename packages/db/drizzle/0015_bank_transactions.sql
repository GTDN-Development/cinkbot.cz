CREATE TABLE "bank_transaction" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"organization_id" text NOT NULL,
	"source" text NOT NULL,
	"external_id" text NOT NULL,
	"account" text NOT NULL,
	"variable_symbol" text NOT NULL,
	"amount_halere" bigint NOT NULL,
	"paid_on" date NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"user_id" text NOT NULL,
	"expected_halere" bigint,
	"reason" text,
	"payment_id" uuid,
	"reviewed_at" timestamp with time zone,
	"reviewed_by" text,
	CONSTRAINT "bank_transaction_amount" CHECK ("bank_transaction"."amount_halere" between 1 and 9007199254740991),
	CONSTRAINT "bank_transaction_review" CHECK (
      ("bank_transaction"."reviewed_at" is null) = ("bank_transaction"."reviewed_by" is null)
      and ("bank_transaction"."reason" is not null or ("bank_transaction"."payment_id" is not null and "bank_transaction"."reviewed_at" is null)))
);
--> statement-breakpoint
ALTER TABLE "bank_transaction" ADD CONSTRAINT "bank_transaction_organization_id_organization_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organization"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "invoice_payment_profile_uidx" ON "invoice_payment" USING btree ("organization_id","id");--> statement-breakpoint
ALTER TABLE "bank_transaction" ADD CONSTRAINT "bank_transaction_payment_fk" FOREIGN KEY ("organization_id","payment_id") REFERENCES "public"."invoice_payment"("organization_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "bank_transaction_receipt_uidx" ON "bank_transaction" USING btree ("organization_id","source","external_id");--> statement-breakpoint
CREATE UNIQUE INDEX "bank_transaction_payment_uidx" ON "bank_transaction" USING btree ("payment_id");--> statement-breakpoint
CREATE INDEX "bank_transaction_history_idx" ON "bank_transaction" USING btree ("organization_id","created_at");--> statement-breakpoint
CREATE INDEX "invoice_symbol_idx" ON "invoice" USING btree ("organization_id","variable_symbol") WHERE "invoice"."number" is not null and "invoice"."credit_of_id" is null;--> statement-breakpoint

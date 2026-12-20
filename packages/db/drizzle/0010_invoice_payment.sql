CREATE TABLE "invoice_payment" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"organization_id" text NOT NULL,
	"invoice_id" uuid NOT NULL,
	"version" integer NOT NULL,
	"amount_halere" bigint NOT NULL,
	"paid_on" date NOT NULL,
	"method" text NOT NULL,
	"note" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"user_id" text NOT NULL,
	"surface" text NOT NULL,
	"request_id" uuid NOT NULL,
	"request_hash" text NOT NULL,
	"reversed_at" timestamp with time zone,
	"reversed_by" text,
	"reversed_surface" text,
	"reverse_request_id" uuid,
	"reverse_request_hash" text,
	CONSTRAINT "invoice_payment_version" CHECK ("invoice_payment"."version" > 0),
	CONSTRAINT "invoice_payment_amount" CHECK ("invoice_payment"."amount_halere" between 1 and 9007199254740991),
	CONSTRAINT "invoice_payment_method" CHECK ("invoice_payment"."method" in ('bank', 'cash')),
	CONSTRAINT "invoice_payment_reversal" CHECK (num_nonnulls("invoice_payment"."reversed_at", "invoice_payment"."reversed_by", "invoice_payment"."reversed_surface", "invoice_payment"."reverse_request_id", "invoice_payment"."reverse_request_hash") in (0, 5))
);
--> statement-breakpoint
ALTER TABLE "invoice_payment" ADD CONSTRAINT "invoice_payment_organization_id_organization_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organization"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "invoice_payment" ADD CONSTRAINT "invoice_payment_invoice_fk" FOREIGN KEY ("organization_id","invoice_id") REFERENCES "public"."invoice"("organization_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "invoice_payment_request_uidx" ON "invoice_payment" USING btree ("organization_id","request_id");--> statement-breakpoint
CREATE UNIQUE INDEX "invoice_payment_reverse_request_uidx" ON "invoice_payment" USING btree ("organization_id","reverse_request_id");--> statement-breakpoint
CREATE INDEX "invoice_payment_history_idx" ON "invoice_payment" USING btree ("organization_id","invoice_id","created_at");
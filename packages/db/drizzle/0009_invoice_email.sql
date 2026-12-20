CREATE TABLE "invoice_delivery" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"organization_id" text NOT NULL,
	"request_id" uuid NOT NULL,
	"request_hash" text NOT NULL,
	"invoice_id" uuid NOT NULL,
	"version" integer NOT NULL,
	"recipient" text NOT NULL,
	"subject" text NOT NULL,
	"message" text NOT NULL,
	"reply_to" text NOT NULL,
	"from_address" text NOT NULL,
	"status" text DEFAULT 'queued' NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"started_at" timestamp with time zone,
	"sent_at" timestamp with time zone,
	"user_id" text NOT NULL,
	"surface" text NOT NULL,
	"retry_of" uuid,
	CONSTRAINT "invoice_delivery_version" CHECK ("invoice_delivery"."version" > 0),
	CONSTRAINT "invoice_delivery_status" CHECK ("invoice_delivery"."status" in ('queued', 'sending', 'sent', 'failed', 'unknown'))
);
--> statement-breakpoint
ALTER TABLE "invoice_delivery" ADD CONSTRAINT "invoice_delivery_organization_id_organization_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organization"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "invoice_delivery" ADD CONSTRAINT "invoice_delivery_invoice_fk" FOREIGN KEY ("organization_id","invoice_id") REFERENCES "public"."invoice"("organization_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "invoice_delivery" ADD CONSTRAINT "invoice_delivery_retry_fk" FOREIGN KEY ("retry_of") REFERENCES "public"."invoice_delivery"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "invoice_delivery_request_uidx" ON "invoice_delivery" USING btree ("organization_id","request_id");--> statement-breakpoint
CREATE UNIQUE INDEX "invoice_delivery_retry_uidx" ON "invoice_delivery" USING btree ("retry_of");--> statement-breakpoint
CREATE UNIQUE INDEX "invoice_delivery_pending_uidx" ON "invoice_delivery" USING btree ("organization_id","invoice_id","version",lower("recipient")) WHERE "invoice_delivery"."status" in ('queued', 'sending');--> statement-breakpoint
CREATE INDEX "invoice_delivery_history_idx" ON "invoice_delivery" USING btree ("organization_id","invoice_id","created_at");--> statement-breakpoint
CREATE INDEX "invoice_delivery_rate_idx" ON "invoice_delivery" USING btree ("organization_id","created_at");
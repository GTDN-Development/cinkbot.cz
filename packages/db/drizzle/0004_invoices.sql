CREATE TABLE "invoice" (
	"organization_id" text NOT NULL,
	"id" uuid NOT NULL,
	"version" integer NOT NULL,
	"created_at" timestamp with time zone NOT NULL,
	"updated_at" timestamp with time zone NOT NULL,
	"issued_at" timestamp with time zone,
	"number" text,
	"series_year" integer,
	"sequence" integer,
	"variable_symbol" text,
	"supplier" jsonb NOT NULL,
	"customer_id" uuid,
	"customer" jsonb,
	"issue_date" date,
	"due_date" date,
	"tax_date" date,
	"payment_method" text NOT NULL,
	"items" jsonb NOT NULL,
	"note" text NOT NULL,
	"order_number" text NOT NULL,
	"currency" text DEFAULT 'CZK' NOT NULL,
	"net_halere" bigint NOT NULL,
	"vat_halere" bigint NOT NULL,
	"gross_halere" bigint NOT NULL,
	"search_text" text NOT NULL,
	CONSTRAINT "invoice_organization_id_id_pk" PRIMARY KEY("organization_id","id"),
	CONSTRAINT "invoice_version" CHECK ("invoice"."version" > 0),
	CONSTRAINT "invoice_totals" CHECK ("invoice"."net_halere" >= 0 and "invoice"."vat_halere" >= 0 and "invoice"."gross_halere" = "invoice"."net_halere" + "invoice"."vat_halere"),
	CONSTRAINT "invoice_customer" CHECK (("invoice"."customer_id" is null) = ("invoice"."customer" is null)),
	CONSTRAINT "invoice_status" CHECK ((
    "invoice"."number" is null and "invoice"."issued_at" is null and "invoice"."sequence" is null
    and "invoice"."series_year" is null and "invoice"."variable_symbol" is null
  ) or (
    "invoice"."number" is not null and "invoice"."issued_at" is not null
    and "invoice"."sequence" is not null and "invoice"."sequence" between 1 and 999999
    and "invoice"."issue_date" is not null and "invoice"."due_date" >= "invoice"."issue_date" and "invoice"."due_date" is not null
    and "invoice"."series_year" is not null and "invoice"."series_year" = extract(year from "invoice"."issue_date")
    and "invoice"."customer_id" is not null
  ))
);
--> statement-breakpoint
CREATE TABLE "invoice_change" (
	"organization_id" text NOT NULL,
	"request_id" uuid NOT NULL,
	"request_hash" text NOT NULL,
	"invoice_id" uuid NOT NULL,
	"version" integer NOT NULL,
	"type" text NOT NULL,
	"at" timestamp with time zone NOT NULL,
	"user_id" text NOT NULL,
	"surface" text NOT NULL,
	CONSTRAINT "invoice_change_organization_id_request_id_pk" PRIMARY KEY("organization_id","request_id")
);
--> statement-breakpoint
ALTER TABLE "supplier_settings" ADD COLUMN "series_year" integer DEFAULT extract(year from now() at time zone 'Europe/Prague')::integer NOT NULL;--> statement-breakpoint
ALTER TABLE "invoice" ADD CONSTRAINT "invoice_organization_id_organization_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organization"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "invoice" ADD CONSTRAINT "invoice_customer_id_customer_id_fk" FOREIGN KEY ("customer_id") REFERENCES "public"."customer"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "invoice_change" ADD CONSTRAINT "invoice_change_organization_id_organization_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organization"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "invoice_number_uidx" ON "invoice" USING btree ("organization_id","number");--> statement-breakpoint
CREATE UNIQUE INDEX "invoice_sequence_uidx" ON "invoice" USING btree ("organization_id","series_year","sequence");--> statement-breakpoint
CREATE INDEX "invoice_updated_idx" ON "invoice" USING btree ("organization_id","updated_at","id");--> statement-breakpoint
CREATE UNIQUE INDEX "invoice_change_version_uidx" ON "invoice_change" USING btree ("organization_id","invoice_id","version");
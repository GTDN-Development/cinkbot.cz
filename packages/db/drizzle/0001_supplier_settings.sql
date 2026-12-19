CREATE TABLE "supplier_settings" (
	"organization_id" text PRIMARY KEY NOT NULL,
	"version" integer NOT NULL,
	"ico" text NOT NULL,
	"dic" text NOT NULL,
	"subtitle" text NOT NULL,
	"street" text NOT NULL,
	"postal_code" text NOT NULL,
	"city" text NOT NULL,
	"registry" text NOT NULL,
	"email" text NOT NULL,
	"phone" text NOT NULL,
	"vat_status" text NOT NULL,
	"number_format" text NOT NULL,
	"number_prefix" text NOT NULL,
	"next_number" integer NOT NULL,
	"variable_symbol" boolean NOT NULL,
	"due_days" integer NOT NULL,
	"email_template" text NOT NULL,
	"bank_account" text NOT NULL,
	CONSTRAINT "supplier_version" CHECK ("supplier_settings"."version" > 0),
	CONSTRAINT "supplier_next_number" CHECK ("supplier_settings"."next_number" between 1 and 999999),
	CONSTRAINT "supplier_due_days" CHECK ("supplier_settings"."due_days" between 0 and 365),
	CONSTRAINT "supplier_vat_status" CHECK ("supplier_settings"."vat_status" in ('nonpayer', 'payer', 'identified')),
	CONSTRAINT "supplier_number_format" CHECK ("supplier_settings"."number_format" in ('year-dash', 'year', 'custom'))
);
--> statement-breakpoint
ALTER TABLE "supplier_settings" ADD CONSTRAINT "supplier_settings_organization_id_organization_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organization"("id") ON DELETE cascade ON UPDATE no action;
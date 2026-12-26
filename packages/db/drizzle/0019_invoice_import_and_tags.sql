CREATE TABLE "invoice_tag" (
	"organization_id" text NOT NULL,
	"key" text NOT NULL,
	"name" text NOT NULL,
	"color" text NOT NULL,
	CONSTRAINT "invoice_tag_organization_id_key_pk" PRIMARY KEY("organization_id","key"),
	CONSTRAINT "invoice_tag_color" CHECK ("invoice_tag"."color" ~ '^#[0-9a-fA-F]{6}$')
);
--> statement-breakpoint
CREATE TABLE "invoice_tag_link" (
	"organization_id" text NOT NULL,
	"invoice_id" uuid NOT NULL,
	"tag_key" text NOT NULL,
	CONSTRAINT "invoice_tag_link_organization_id_invoice_id_tag_key_pk" PRIMARY KEY("organization_id","invoice_id","tag_key")
);
--> statement-breakpoint
ALTER TABLE "invoice" DROP CONSTRAINT "invoice_status";--> statement-breakpoint
ALTER TABLE "invoice" ADD COLUMN "import_source" text;--> statement-breakpoint
ALTER TABLE "invoice" ADD COLUMN "import_id" text;--> statement-breakpoint
ALTER TABLE "invoice_tag" ADD CONSTRAINT "invoice_tag_organization_id_organization_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organization"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "invoice_tag_link" ADD CONSTRAINT "invoice_tag_link_invoice_fk" FOREIGN KEY ("organization_id","invoice_id") REFERENCES "public"."invoice"("organization_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "invoice_tag_link" ADD CONSTRAINT "invoice_tag_link_tag_fk" FOREIGN KEY ("organization_id","tag_key") REFERENCES "public"."invoice_tag"("organization_id","key") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "invoice_tag_lookup_idx" ON "invoice_tag_link" USING btree ("organization_id","tag_key","invoice_id");--> statement-breakpoint
CREATE UNIQUE INDEX "invoice_import_uidx" ON "invoice" USING btree ("organization_id","import_source","import_id");--> statement-breakpoint
ALTER TABLE "invoice" ADD CONSTRAINT "invoice_import" CHECK (("invoice"."import_source" is null and "invoice"."import_id" is null) or
        ("invoice"."import_source" is not null and "invoice"."import_id" is not null and "invoice"."number" is not null));--> statement-breakpoint
ALTER TABLE "invoice" ADD CONSTRAINT "invoice_status" CHECK ((
    "invoice"."number" is null and "invoice"."issued_at" is null and "invoice"."sequence" is null
    and "invoice"."series_year" is null and "invoice"."variable_symbol" is null
  ) or (
    "invoice"."number" is not null and "invoice"."issued_at" is not null
    and (("invoice"."sequence" is not null and "invoice"."sequence" between 1 and 999999
          and "invoice"."series_year" is not null and "invoice"."series_year" between 1000 and 9999)
      or ("invoice"."import_source" is not null and "invoice"."sequence" is null and "invoice"."series_year" is null))
    and "invoice"."issue_date" is not null and "invoice"."due_date" >= "invoice"."issue_date" and "invoice"."due_date" is not null
    and "invoice"."customer_id" is not null
  ));
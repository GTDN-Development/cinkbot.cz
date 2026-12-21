CREATE TABLE "notification_preferences" (
	"member_id" text PRIMARY KEY NOT NULL,
	"digest_kinds" text[] DEFAULT '{}' NOT NULL,
	"last_digest_on" date
);
--> statement-breakpoint
CREATE TABLE "notification_receipt" (
	"member_id" text NOT NULL,
	"event_id" text NOT NULL,
	"opened_at" timestamp with time zone,
	"digest_on" date,
	CONSTRAINT "notification_receipt_member_id_event_id_pk" PRIMARY KEY("member_id","event_id")
);
--> statement-breakpoint
CREATE TABLE "accounting_export" (
	"organization_id" text NOT NULL,
	"from_date" date NOT NULL,
	"to_date" date NOT NULL,
	"date_by" text NOT NULL,
	"exported_at" timestamp with time zone NOT NULL,
	"documents" jsonb NOT NULL,
	CONSTRAINT "accounting_export_organization_id_from_date_to_date_date_by_pk" PRIMARY KEY("organization_id","from_date","to_date","date_by")
);
--> statement-breakpoint
CREATE TABLE "accounting_settings" (
	"organization_id" text PRIMARY KEY NOT NULL,
	"version" integer NOT NULL,
	"method" text,
	"band" integer,
	"format" text NOT NULL,
	CONSTRAINT "accounting_band" CHECK ("accounting_settings"."band" is null or ("accounting_settings"."method" is not distinct from 'flat-tax' and "accounting_settings"."band" between 1 and 3))
);
--> statement-breakpoint
CREATE TABLE "invoice_internal_note" (
	"organization_id" text NOT NULL,
	"invoice_id" uuid NOT NULL,
	"id" uuid NOT NULL,
	"user_id" text NOT NULL,
	"text" text NOT NULL,
	"version" integer NOT NULL,
	"created_at" timestamp with time zone NOT NULL,
	"updated_at" timestamp with time zone NOT NULL,
	CONSTRAINT "invoice_internal_note_organization_id_invoice_id_id_pk" PRIMARY KEY("organization_id","invoice_id","id"),
	CONSTRAINT "invoice_internal_note_version" CHECK ("invoice_internal_note"."version" > 0)
);
--> statement-breakpoint
CREATE TABLE "invoice_lock_event" (
	"organization_id" text NOT NULL,
	"invoice_id" uuid NOT NULL,
	"lock_version" integer NOT NULL,
	"version" integer NOT NULL,
	"locked" boolean NOT NULL,
	"at" timestamp with time zone NOT NULL,
	"user_id" text NOT NULL,
	"surface" text NOT NULL,
	"request_id" uuid NOT NULL,
	CONSTRAINT "invoice_lock_event_organization_id_invoice_id_lock_version_pk" PRIMARY KEY("organization_id","invoice_id","lock_version")
);
--> statement-breakpoint
ALTER TABLE "supplier_settings" ADD COLUMN "number_digits" integer DEFAULT 3 NOT NULL;--> statement-breakpoint
ALTER TABLE "supplier_settings" ADD COLUMN "number_separator" text DEFAULT '-' NOT NULL;--> statement-breakpoint
ALTER TABLE "supplier_settings" ADD COLUMN "default_payment_method" text DEFAULT 'bank' NOT NULL;--> statement-breakpoint
ALTER TABLE "supplier_settings" ADD COLUMN "default_unit" text DEFAULT 'ks' NOT NULL;--> statement-breakpoint
ALTER TABLE "supplier_settings" ADD COLUMN "default_intro" text DEFAULT '' NOT NULL;--> statement-breakpoint
ALTER TABLE "supplier_settings" ADD COLUMN "email_subject" text DEFAULT '' NOT NULL;--> statement-breakpoint
ALTER TABLE "supplier_settings" ADD COLUMN "reminder_subject" text DEFAULT '' NOT NULL;--> statement-breakpoint
ALTER TABLE "supplier_settings" ADD COLUMN "reminder_template" text DEFAULT '' NOT NULL;--> statement-breakpoint
ALTER TABLE "invoice" ADD COLUMN "locked_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "invoice" ADD COLUMN "lock_version" integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "invoice" ADD COLUMN "intro" text DEFAULT '' NOT NULL;--> statement-breakpoint
ALTER TABLE "notification_preferences" ADD CONSTRAINT "notification_preferences_member_id_member_id_fk" FOREIGN KEY ("member_id") REFERENCES "public"."member"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "notification_receipt" ADD CONSTRAINT "notification_receipt_member_id_member_id_fk" FOREIGN KEY ("member_id") REFERENCES "public"."member"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "accounting_export" ADD CONSTRAINT "accounting_export_organization_id_organization_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organization"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "accounting_settings" ADD CONSTRAINT "accounting_settings_organization_id_organization_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organization"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "invoice_internal_note" ADD CONSTRAINT "invoice_internal_note_organization_id_organization_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organization"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "invoice_internal_note" ADD CONSTRAINT "invoice_internal_note_invoice_fk" FOREIGN KEY ("organization_id","invoice_id") REFERENCES "public"."invoice"("organization_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "invoice_lock_event" ADD CONSTRAINT "invoice_lock_event_organization_id_organization_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organization"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "invoice_lock_event" ADD CONSTRAINT "invoice_lock_event_invoice_fk" FOREIGN KEY ("organization_id","invoice_id") REFERENCES "public"."invoice"("organization_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "invoice_lock_event_request_uidx" ON "invoice_lock_event" USING btree ("organization_id","request_id");--> statement-breakpoint
ALTER TABLE "supplier_settings" ADD CONSTRAINT "supplier_number_digits" CHECK ("supplier_settings"."number_digits" between 1 and 6);--> statement-breakpoint
ALTER TABLE "supplier_settings" ADD CONSTRAINT "supplier_number_separator" CHECK ("supplier_settings"."number_separator" in ('-', '', '/', '.'));--> statement-breakpoint
ALTER TABLE "supplier_settings" ADD CONSTRAINT "supplier_default_payment_method" CHECK ("supplier_settings"."default_payment_method" in ('bank', 'cash'));--> statement-breakpoint
ALTER TABLE "invoice" ADD CONSTRAINT "invoice_lock_state" CHECK ("invoice"."lock_version" >= 0 and ("invoice"."lock_version" = 0 or "invoice"."number" is not null)
        and ("invoice"."locked_at" is not null) = ("invoice"."lock_version" % 2 = 1));
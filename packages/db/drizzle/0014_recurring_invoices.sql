CREATE TABLE "recurring_invoice" (
	"organization_id" text NOT NULL,
	"id" uuid NOT NULL,
	"version" integer NOT NULL,
	"user_id" text NOT NULL,
	"name" text NOT NULL,
	"customer_id" uuid NOT NULL,
	"status" text NOT NULL,
	"problem" text,
	"start_date" date NOT NULL,
	"next_date" date NOT NULL,
	"last_date" date,
	"end_date" date,
	"unit" text NOT NULL,
	"every" integer NOT NULL,
	"month_end" boolean NOT NULL,
	"anchor_day" integer NOT NULL,
	"terms" jsonb NOT NULL,
	"net_halere" bigint NOT NULL,
	CONSTRAINT "recurring_invoice_organization_id_id_pk" PRIMARY KEY("organization_id","id"),
	CONSTRAINT "recurring_invoice_period" CHECK ("recurring_invoice"."anchor_day" between 1 and 31 and (
      ("recurring_invoice"."unit" = 'days' and "recurring_invoice"."every" between 1 and 3650 and not "recurring_invoice"."month_end")
      or ("recurring_invoice"."unit" = 'months' and "recurring_invoice"."every" between 1 and 120))),
	CONSTRAINT "recurring_invoice_state" CHECK ("recurring_invoice"."version" > 0 and "recurring_invoice"."net_halere" >= 0
      and "recurring_invoice"."status" in ('active','paused','ended','blocked','deleted')
      and ("recurring_invoice"."status" = 'blocked') = ("recurring_invoice"."problem" is not null)
      and ("recurring_invoice"."status" <> 'active' or (
        ("recurring_invoice"."last_date" is null or "recurring_invoice"."next_date" > "recurring_invoice"."last_date")
        and ("recurring_invoice"."end_date" is null or "recurring_invoice"."next_date" <= "recurring_invoice"."end_date"))))
);
--> statement-breakpoint
ALTER TABLE "invoice" ADD COLUMN "recurring_id" uuid;--> statement-breakpoint
ALTER TABLE "invoice" ADD COLUMN "recurring_date" date;--> statement-breakpoint
ALTER TABLE "recurring_invoice" ADD CONSTRAINT "recurring_invoice_organization_id_organization_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organization"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "recurring_invoice" ADD CONSTRAINT "recurring_invoice_customer_id_customer_id_fk" FOREIGN KEY ("customer_id") REFERENCES "public"."customer"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "recurring_invoice_due_idx" ON "recurring_invoice" USING btree ("next_date","organization_id","id") WHERE "recurring_invoice"."status" = 'active';--> statement-breakpoint
ALTER TABLE "invoice" ADD CONSTRAINT "invoice_recurring_fk" FOREIGN KEY ("organization_id","recurring_id") REFERENCES "public"."recurring_invoice"("organization_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "invoice_recurring_date_uidx" ON "invoice" USING btree ("organization_id","recurring_id","recurring_date") WHERE "invoice"."recurring_id" is not null;--> statement-breakpoint
ALTER TABLE "invoice" ADD CONSTRAINT "invoice_recurring" CHECK (("invoice"."recurring_id" is null and "invoice"."recurring_date" is null) or
      ("invoice"."recurring_id" is not null and "invoice"."recurring_date" is not null and "invoice"."number" is not null and "invoice"."credit_of_id" is null));
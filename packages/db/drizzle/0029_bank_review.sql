CREATE TABLE "bank_reopening" (
	"transaction_id" uuid NOT NULL,
	"review_version" integer NOT NULL,
	"organization_id" text NOT NULL,
	"payment_id" uuid,
	"reviewed_at" timestamp with time zone,
	"reviewed_by" text,
	"reopened_at" timestamp with time zone DEFAULT now() NOT NULL,
	"reopened_by" text NOT NULL,
	CONSTRAINT "bank_reopening_transaction_id_review_version_pk" PRIMARY KEY("transaction_id","review_version")
);
--> statement-breakpoint
ALTER TABLE "bank_transaction" ADD COLUMN "review_version" integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "bank_reopening" ADD CONSTRAINT "bank_reopening_transaction_id_bank_transaction_id_fk" FOREIGN KEY ("transaction_id") REFERENCES "public"."bank_transaction"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "bank_reopening" ADD CONSTRAINT "bank_reopening_organization_id_organization_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organization"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "bank_reopening" ADD CONSTRAINT "bank_reopening_payment_fk" FOREIGN KEY ("organization_id","payment_id") REFERENCES "public"."invoice_payment"("organization_id","id") ON DELETE no action ON UPDATE no action;
ALTER TABLE "supplier_settings" ADD COLUMN "additional_bank_accounts" text[] DEFAULT '{}' NOT NULL;--> statement-breakpoint
ALTER TABLE "invoice" ADD COLUMN "bank_account_override" text;
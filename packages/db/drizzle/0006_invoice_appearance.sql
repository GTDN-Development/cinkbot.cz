ALTER TABLE "supplier_settings" ADD COLUMN "appearance" jsonb DEFAULT '{"template":"classic-v1","color":"plum","qrPayment":true}'::jsonb NOT NULL;--> statement-breakpoint
ALTER TABLE "invoice" ADD COLUMN "appearance" jsonb;--> statement-breakpoint
-- Keep the original renderer for previously issued invoices. Drafts are still editable.
UPDATE "invoice" SET "appearance" = '{"template":"classic-v1","color":"plum","qrPayment":true}'::jsonb WHERE "number" IS NULL;--> statement-breakpoint
ALTER TABLE "invoice" ADD CONSTRAINT "invoice_appearance" CHECK ("invoice"."appearance" is not null or "invoice"."number" is not null);

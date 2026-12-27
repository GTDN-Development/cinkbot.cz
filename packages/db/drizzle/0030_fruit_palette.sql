ALTER TABLE "organization" DROP CONSTRAINT "organization_profile_color";--> statement-breakpoint
ALTER TABLE "supplier_settings" ALTER COLUMN "appearance" SET DEFAULT '{"template":"classic-v3","color":"fruit-plum","qrPayment":true}'::jsonb;--> statement-breakpoint
ALTER TABLE "invoice_tag" ADD COLUMN "palette_key" text;--> statement-breakpoint
ALTER TABLE "organization" ADD CONSTRAINT "organization_profile_color" CHECK ("organization"."profile_color" in ('default', 'blue', 'teal', 'green', 'amber', 'orange', 'tomato', 'raspberry', 'rose', 'violet', 'indigo', 'lime', 'mono', 'slate'));
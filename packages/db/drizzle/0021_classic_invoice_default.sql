ALTER TABLE "supplier_settings" ALTER COLUMN "appearance" SET DEFAULT '{"template":"classic-v2","color":"plum","qrPayment":true}'::jsonb;
--> statement-breakpoint
-- Change only the profile default. Leave drafts, issues and archived revisions
-- intact, and reject stale edits from settings forms opened before the change.
UPDATE "supplier_settings"
SET "appearance" = jsonb_set("appearance", '{template}', '"classic-v2"'::jsonb),
    "version" = "version" + 1
WHERE "appearance"->>'template' = 'classic-v1';

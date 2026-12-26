ALTER TABLE "supplier_settings" ALTER COLUMN "appearance" SET DEFAULT '{"template":"classic-v3","color":"plum","qrPayment":true}'::jsonb;
--> statement-breakpoint
-- Refresh only profile preferences, invalidating stale settings forms. Saved
-- drafts, issued documents and their revisions retain their original layout.
UPDATE "supplier_settings"
SET "appearance" = jsonb_set("appearance", '{template}', to_jsonb(templates.next_id)),
    "version" = "version" + 1
FROM (VALUES
    ('classic-v2', 'classic-v3'),
    ('compact-v1', 'compact-v2'),
    ('bold-v1', 'bold-v2')
) AS templates(previous_id, next_id)
WHERE "appearance"->>'template' = templates.previous_id;

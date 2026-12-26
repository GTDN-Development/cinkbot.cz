ALTER TABLE "integration_grant" ADD COLUMN "enabled_scopes" text[];--> statement-breakpoint
ALTER TABLE "integration_grant" ADD COLUMN "version" integer DEFAULT 1 NOT NULL;--> statement-breakpoint
CREATE INDEX "operation_event_grant_time_idx" ON "operation_event" USING btree ("grant_id","created_at") WHERE "operation_event"."client_id" is not null;
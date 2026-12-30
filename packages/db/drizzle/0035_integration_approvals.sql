CREATE TABLE "approval_request" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"member_id" text NOT NULL,
	"grant_id" text,
	"grant_version" integer,
	"session_id" text,
	"area" text NOT NULL,
	"status" text DEFAULT 'pending' NOT NULL,
	"proposal" jsonb,
	"expires_at" timestamp with time zone NOT NULL,
	CONSTRAINT "approval_request_origin" CHECK (("approval_request"."grant_id" is null) <> ("approval_request"."session_id" is null))
);
--> statement-breakpoint
ALTER TABLE "notification_preferences" ADD COLUMN "defaults" jsonb DEFAULT '{}'::jsonb NOT NULL;--> statement-breakpoint
ALTER TABLE "notification_preferences" ADD COLUMN "version" integer DEFAULT 1 NOT NULL;--> statement-breakpoint
ALTER TABLE "approval_request" ADD CONSTRAINT "approval_request_member_id_member_id_fk" FOREIGN KEY ("member_id") REFERENCES "public"."member"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "approval_request" ADD CONSTRAINT "approval_request_grant_id_integration_grant_id_fk" FOREIGN KEY ("grant_id") REFERENCES "public"."integration_grant"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "approval_request" ADD CONSTRAINT "approval_request_session_id_session_id_fk" FOREIGN KEY ("session_id") REFERENCES "public"."session"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "approval_request_member_idx" ON "approval_request" USING btree ("member_id");--> statement-breakpoint
CREATE INDEX "approval_request_expiry_idx" ON "approval_request" USING btree ("expires_at");
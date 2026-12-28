CREATE TABLE "directory_receipt" (
	"organization_id" text NOT NULL,
	"request_id" uuid NOT NULL,
	"record_id" uuid NOT NULL,
	"request_hash" text NOT NULL,
	CONSTRAINT "directory_receipt_organization_id_request_id_pk" PRIMARY KEY("organization_id","request_id")
);
--> statement-breakpoint
ALTER TABLE "operation_event" ADD COLUMN "batch_id" uuid;--> statement-breakpoint
ALTER TABLE "operation_event" ADD COLUMN "membership_change" jsonb;--> statement-breakpoint
ALTER TABLE "directory_receipt" ADD CONSTRAINT "directory_receipt_organization_id_organization_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organization"("id") ON DELETE cascade ON UPDATE no action;
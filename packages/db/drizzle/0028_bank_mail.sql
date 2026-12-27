CREATE TABLE "bank_connection" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"organization_id" text NOT NULL,
	"member_id" text NOT NULL,
	"account" text NOT NULL,
	"address" text NOT NULL,
	"version" integer DEFAULT 1 NOT NULL,
	"activated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"auto_match_since" timestamp with time zone,
	"track_balance_since" timestamp with time zone,
	"last_received_at" timestamp with time zone,
	"problem" text,
	"balance_halere" bigint,
	"balance_kind" text,
	"balance_as_of" text,
	"balance_conflict" boolean DEFAULT false NOT NULL,
	CONSTRAINT "bank_connection_balance" CHECK (
      ("bank_connection"."balance_as_of" is null and "bank_connection"."balance_kind" is null and "bank_connection"."balance_halere" is null and not "bank_connection"."balance_conflict")
      or ("bank_connection"."track_balance_since" is not null and "bank_connection"."balance_as_of" is not null and "bank_connection"."balance_kind" is not null
      and ("bank_connection"."balance_halere" is null) = "bank_connection"."balance_conflict"))
);
--> statement-breakpoint
ALTER TABLE "bank_connection" ADD CONSTRAINT "bank_connection_organization_id_organization_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organization"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "bank_connection" ADD CONSTRAINT "bank_connection_member_id_member_id_fk" FOREIGN KEY ("member_id") REFERENCES "public"."member"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "bank_connection_address_uidx" ON "bank_connection" USING btree ("address");--> statement-breakpoint
CREATE UNIQUE INDEX "bank_connection_account_uidx" ON "bank_connection" USING btree ("organization_id","account");
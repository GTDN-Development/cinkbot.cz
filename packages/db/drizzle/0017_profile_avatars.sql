CREATE TABLE "profile_avatar" (
	"organization_id" text PRIMARY KEY NOT NULL,
	"id" text NOT NULL,
	"webp" "bytea" NOT NULL,
	CONSTRAINT "profile_avatar_id_unique" UNIQUE("id")
);
--> statement-breakpoint
ALTER TABLE "profile_avatar" ADD CONSTRAINT "profile_avatar_organization_id_organization_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organization"("id") ON DELETE cascade ON UPDATE no action;
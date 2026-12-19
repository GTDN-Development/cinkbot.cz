CREATE TABLE "catalog_item" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"organization_id" text NOT NULL,
	"version" integer DEFAULT 1 NOT NULL,
	"archived" boolean DEFAULT false NOT NULL,
	"name" text NOT NULL,
	"search_text" text NOT NULL,
	"description" text NOT NULL,
	"unit" text NOT NULL,
	"price_halere" bigint NOT NULL,
	CONSTRAINT "catalog_item_version" CHECK ("catalog_item"."version" > 0),
	CONSTRAINT "catalog_item_price" CHECK ("catalog_item"."price_halere" between 0 and 99999999999999)
);
--> statement-breakpoint
CREATE TABLE "customer" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"organization_id" text NOT NULL,
	"version" integer DEFAULT 1 NOT NULL,
	"archived" boolean DEFAULT false NOT NULL,
	"name" text NOT NULL,
	"search_text" text NOT NULL,
	"ico" text NOT NULL,
	"dic" text NOT NULL,
	"street" text NOT NULL,
	"postal_code" text NOT NULL,
	"city" text NOT NULL,
	"email" text NOT NULL,
	"phone" text NOT NULL,
	"note" text NOT NULL,
	CONSTRAINT "customer_version" CHECK ("customer"."version" > 0)
);
--> statement-breakpoint
ALTER TABLE "catalog_item" ADD CONSTRAINT "catalog_item_organization_id_organization_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organization"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "customer" ADD CONSTRAINT "customer_organization_id_organization_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organization"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "catalog_item_profile_idx" ON "catalog_item" USING btree ("organization_id","archived");--> statement-breakpoint
CREATE INDEX "customer_profile_idx" ON "customer" USING btree ("organization_id","archived");--> statement-breakpoint
CREATE UNIQUE INDEX "customer_profile_ico_uidx" ON "customer" USING btree ("organization_id","ico") WHERE "customer"."ico" <> '';
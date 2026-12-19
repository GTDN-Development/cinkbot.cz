import { sql } from "drizzle-orm";
import {
  bigint,
  boolean,
  check,
  index,
  integer,
  pgTable,
  text,
  uniqueIndex,
  uuid,
} from "drizzle-orm/pg-core";
import { organization } from "./schema.ts";

function directoryColumns() {
  return {
    id: uuid("id").defaultRandom().primaryKey(),
    organizationId: text("organization_id")
      .notNull()
      .references(() => organization.id, { onDelete: "cascade" }),
    version: integer("version").default(1).notNull(),
    archived: boolean("archived").default(false).notNull(),
    name: text("name").notNull(),
    searchText: text("search_text").notNull(),
  };
}

export const customer = pgTable(
  "customer",
  {
    ...directoryColumns(),
    ico: text("ico").notNull(),
    dic: text("dic").notNull(),
    street: text("street").notNull(),
    postalCode: text("postal_code").notNull(),
    city: text("city").notNull(),
    email: text("email").notNull(),
    phone: text("phone").notNull(),
    note: text("note").notNull(),
  },
  (table) => [
    index("customer_profile_idx").on(table.organizationId, table.archived),
    uniqueIndex("customer_profile_ico_uidx")
      .on(table.organizationId, table.ico)
      .where(sql`${table.ico} <> ''`),
    check("customer_version", sql`${table.version} > 0`),
  ]
);

export const catalogItem = pgTable(
  "catalog_item",
  {
    ...directoryColumns(),
    description: text("description").notNull(),
    unit: text("unit").notNull(),
    priceHalere: bigint("price_halere", { mode: "number" }).notNull(),
  },
  (table) => [
    index("catalog_item_profile_idx").on(table.organizationId, table.archived),
    check("catalog_item_version", sql`${table.version} > 0`),
    check("catalog_item_price", sql`${table.priceHalere} between 0 and 99999999999999`),
  ]
);

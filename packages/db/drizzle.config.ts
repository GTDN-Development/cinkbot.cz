import { defineConfig } from "drizzle-kit";

export default defineConfig({
  dialect: "postgresql",
  schema: ["./src/schema.ts", "./src/directory.ts", "./src/invoices.ts"],
  out: "./drizzle",
});
